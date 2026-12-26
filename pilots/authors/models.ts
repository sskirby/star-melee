// Asks a model for its next answer: Claude through Anthropic's library, the others through OpenRouter. This is the only
// part of the arena that has access to anybody's account, and it never runs what the models write.

import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { costOf, DEAREST, EFFORT, mostWritten, type Contestant } from './contestants.ts';

export interface Answer {
  text: string;
  /** Why it stopped, if not because it was done: it ran out of tokens, or wouldn't answer. */
  cut: 'length' | 'refused' | null;
  /** The answer as the model wants it back with the next question, its thinking included. Null if there is nothing to give back. */
  message: unknown;
  dollars: number;
  written: number;
}

/** A question that failed. `charged` says whether it can have cost something, and `busy` whether to try again in a while. */
export class Failed extends Error {
  readonly charged: boolean;
  readonly busy: boolean;
  constructor(message: string, { charged, busy = false }: { charged: boolean; busy?: boolean }) {
    super(message.replace(/\p{C}/gu, ' ').slice(0, 300));
    this.charged = charged;
    this.busy = busy;
  }
}

export type Ask = (c: Contestant, messages: readonly unknown[]) => Promise<Answer>;

/** Waits before trying again when the service is busy, in milliseconds. */
const WAITS = [5_000, 20_000, 60_000, 60_000];

export async function ask(c: Contestant, messages: readonly unknown[], waits: readonly number[] = WAITS): Promise<Answer> {
  for (let tries = 0; ; tries++) {
    try { return await (c.via === 'claude' ? askClaude : askOpenRouter)(c, messages); } catch (e) {
      if (!(e instanceof Failed && e.busy) || tries >= waits.length) throw e;
      await new Promise((go) => setTimeout(go, waits[tries]));
    }
  }
}

const isBusy = (status: number) => status === 429 || status >= 500;

/** There was no connection, so nobody can have charged for it. */
function neverSent(e: unknown): boolean {
  const codes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
  for (let at = e as { code?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at) if (codes.includes(at.code ?? '')) return true;
  return false;
}

let claude: Anthropic | undefined;

/** It signs in with what it finds: a profile of `ant auth login`, say, or a GitHub job's identity. */
async function askClaude(c: Contestant, messages: readonly unknown[]): Promise<Answer> {
  // (No model may stand in for one that refuses: the pilot would be somebody else's.)
  let begun = false;
  try {
    // (The library would also ask again after a connection that broke, and not say so, though both may be charged for.)
    claude ??= new Anthropic({ maxRetries: 0, fetch: (...what) => fetch(...what) }); // (looked up each time, for the tests)
    const stream = claude.messages.stream({
      model: c.model, max_tokens: mostWritten(c), thinking: { type: 'adaptive' }, output_config: { effort: EFFORT },
      // (A round takes longer than the five minutes that it would otherwise remember the talk.)
      cache_control: { type: 'ephemeral', ttl: '1h' }, messages: messages as Anthropic.MessageParam[],
    });
    stream.on('connect', () => { begun = true; });
    const { content: all, stop_reason, usage } = await stream.finalMessage();
    const cut = stop_reason === 'max_tokens' ? 'length' : stop_reason === 'refusal' ? 'refused' : null;
    // (An empty text can't be sent back, nor may thoughts be that lead to nothing, of an answer that was cut off as it began.)
    const content = all.filter((b) => b.type !== 'text' || b.text), text = content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
    return {
      text, cut,
      message: cut === 'refused' || !text ? null : { role: 'assistant', content },
      dollars: costOf(c, { read: usage.input_tokens, stored: usage.cache_creation_input_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0, written: usage.output_tokens }),
      written: usage.output_tokens,
    };
  } catch (e) {
    const status = e instanceof APIError && !begun ? e.status as number | undefined : undefined;
    // (What fails before it is sent, such as signing in, is no APIError.)
    const charged = begun || (e instanceof APIError && status === undefined && !neverSent(e));
    throw new Failed((e as Error).message, { charged, busy: status !== undefined && isBusy(status) });
  }
}

interface Piece { type: string; id?: string | null; index?: number; text?: string; summary?: string; data?: string }
interface Chunk {
  choices?: { delta?: { content?: string | null; refusal?: string | null; reasoning_details?: Piece[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
  error?: { message?: string };
}

async function askOpenRouter(c: Contestant, messages: readonly unknown[]): Promise<Answer> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Failed('there is no OPENROUTER_API_KEY', { charged: false });
  const max_price = { prompt: c.price.read * DEAREST, completion: c.price.written * DEAREST };
  const body = JSON.stringify({ model: c.model, max_tokens: mostWritten(c), reasoning: { effort: EFFORT }, stream: true, provider: { max_price }, messages });
  let response: Response;
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body });
  } catch (e) { throw new Failed(String((e as Error).cause ?? e), { charged: !neverSent(e) }); }
  if (!response.ok || !response.body) {
    // (Only its message: the rest can say whose account it is.)
    const why = await response.json().then((r) => (r as Chunk).error?.message, () => undefined);
    throw new Failed(`${response.status}: ${why ?? response.statusText}`, { charged: false, busy: isBusy(response.status) });
  }
  let text = '', finish: string | null = null, usage: Chunk['usage'];
  const thoughts: Piece[] = [];
  try {
    for await (const line of linesOf(response.body)) {
      if (line === 'data: [DONE]') break;
      if (!line.startsWith('data: ')) continue; // (only keeps the line open)
      const chunk = JSON.parse(line.slice(6)) as Chunk, [choice] = chunk.choices ?? [];
      if (chunk.error) throw new Error(chunk.error.message);
      text += choice?.delta?.content ?? '';
      for (const piece of choice?.delta?.reasoning_details ?? []) addPiece(thoughts, piece);
      if (choice?.delta?.refusal) finish = 'content_filter';
      finish ??= choice?.finish_reason ?? null;
      usage = chunk.usage ?? usage;
    }
  } catch (e) { throw new Failed((e as Error).message, { charged: true }); }
  if (!usage || !finish || finish === 'error') throw new Failed('the answer broke off', { charged: true });
  const cut = finish === 'length' ? 'length' : finish === 'content_filter' ? 'refused' : null;
  return {
    text, cut, written: usage.completion_tokens,
    message: cut === 'refused' || !text ? null : { role: 'assistant', content: text, ...(thoughts.length ? { reasoning_details: thoughts } : {}) },
    dollars: usage.cost ?? costOf(c, { read: usage.prompt_tokens, written: usage.completion_tokens }),
  };
}

async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n');
    rest = lines.pop()!;
    yield* lines.map((l) => l.trimEnd());
  }
  if (rest) yield rest;
}

/** A thought comes in pieces, which have to go back as one. */
function addPiece(thoughts: Piece[], piece: Piece): void {
  const begun = thoughts.find((t) => t.type === piece.type && t.index === piece.index && (!t.id || !piece.id || t.id === piece.id));
  if (!begun) { thoughts.push({ ...piece }); return; }
  const { text, summary, data } = begun;
  Object.assign(begun, Object.fromEntries(Object.entries(piece).filter(([, v]) => v != null)));
  if (piece.text !== undefined) begun.text = (text ?? '') + (piece.text ?? '');
  if (piece.summary !== undefined) begun.summary = (summary ?? '') + (piece.summary ?? '');
  if (piece.data !== undefined) begun.data = (data ?? '') + (piece.data ?? '');
}
