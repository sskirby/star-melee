// Asks a model for its next answer: Claude through Anthropic's library, the others through OpenRouter. This is the only
// part of the arena that has access to anybody's account, and it never runs what the models write.

import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { costOf, DEAREST, EFFORT, MOST_WRITTEN, mostParts, type Contestant } from './contestants.ts';

export interface Answer {
  text: string;
  /** Why it stopped, if not because it was done: it ran out of tokens, or wouldn't answer. */
  cut: 'length' | 'refused' | null;
  /** The answer as the model wants it back with the next question, its thinking included. Null if there is nothing to give back. */
  message: unknown;
  dollars: number;
  written: number;
  /** The tools it wants used. Only a model that was given some has any. */
  calls?: Call[];
  /** How long the talk is now, in tokens, with this answer. */
  length?: number;
}

/** A tool that a model wants used, with what it said to it: nobody has checked that yet. */
export interface Call {
  id: string;
  tool: string;
  input: unknown;
}

/** How to ask, where that isn't as in the rounds of pilots/authors/ask.ts. */
export interface Manner {
  tools?: readonly Anthropic.Tool[];
  effort?: 'low' | 'medium' | 'high';
  /** The most tokens it may write. */
  most?: number;
}

/** A question that failed. `charged` says whether it can have cost something that nobody told us, `spent` what we know it did, and `busy` whether to try again in a while. */
export class Failed extends Error {
  readonly charged: boolean;
  readonly busy: boolean;
  readonly spent: number;
  constructor(
    message: string,
    { charged, busy = false, spent = 0 }: { charged: boolean; busy?: boolean; spent?: number },
  ) {
    super(message.replace(/\p{C}/gu, ' ').slice(0, 300));
    this.charged = charged;
    this.busy = busy;
    this.spent = spent;
  }
}

export type Ask = (c: Contestant, messages: readonly unknown[]) => Promise<Answer>;

/** Waits before trying again when the service is busy, in milliseconds. */
const WAITS = [5_000, 20_000, 60_000, 60_000];

export async function ask(
  c: Contestant,
  messages: readonly unknown[],
  waits: readonly number[] = WAITS,
  manner: Manner = {},
): Promise<Answer> {
  if (c.via !== 'claude' && manner.tools) throw new Failed('only Claude can be given tools so far', { charged: false });
  return c.via === 'claude'
    ? patiently(() => askClaude(c, messages, manner), waits)
    : askOpenRouter(c, messages, waits);
}

/** Tries again while the service is busy. */
async function patiently<T>(what: () => Promise<T>, waits: readonly number[]): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await what();
    } catch (e) {
      if (!(e instanceof Failed && e.busy) || tries >= waits.length) throw e;
      await new Promise((go) => setTimeout(go, waits[tries]));
    }
  }
}

const isBusy = (status: number) => status === 429 || status >= 500;

/** There was no connection, so nobody can have charged for it. */
function neverSent(e: unknown): boolean {
  const codes = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
  for (let at = e as { code?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at)
    if (codes.includes(at.code ?? '')) return true;
  return false;
}

let claude: Anthropic | undefined;

/** It signs in with what it finds: a profile of `ant auth login`, say, or a GitHub job's identity. */
async function askClaude(
  c: Contestant,
  messages: readonly unknown[],
  { tools, effort = EFFORT, most = MOST_WRITTEN }: Manner,
): Promise<Answer> {
  // (No model may stand in for one that refuses: the pilot would be somebody else's.)
  let begun = false;
  try {
    // (The library would also ask again after a connection that broke, and not say so, though both may be charged for.)
    claude ??= new Anthropic({ maxRetries: 0, fetch: (...what) => fetch(...what) }); // (looked up each time, for the tests)
    const stream = claude.messages.stream({
      model: c.model,
      max_tokens: most,
      thinking: { type: 'adaptive' },
      output_config: { effort },
      // (A round takes longer than the five minutes that it would otherwise remember the talk.)
      cache_control: { type: 'ephemeral', ttl: '1h' },
      messages: messages as Anthropic.MessageParam[],
      ...(tools ? { tools: [...tools] } : {}),
    });
    stream.on('connect', () => {
      begun = true;
    });
    return claudeAnswer(c, await stream.finalMessage());
  } catch (e) {
    throw claudeFailure(e, begun);
  }
}

/** Why Claude's answer isn't whole. */
const CLAUDE_CUT: Record<string, Answer['cut']> = { max_tokens: 'length', refusal: 'refused' };

/** ...and that of the others. */
const OTHERS_CUT: Record<string, Answer['cut']> = { length: 'length', content_filter: 'refused' };

/** Claude's message as an answer. */
function claudeAnswer(c: Contestant, { content: all, stop_reason, usage }: Anthropic.Message): Answer {
  const cut = CLAUDE_CUT[stop_reason ?? ''] ?? null;
  // (An empty text can't be sent back, nor may thoughts be that lead to nothing, of an answer that was cut off as it began.)
  const content = all.filter((b) => b.type !== 'text' || b.text),
    text = content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
  const calls = content.flatMap((b): Call[] =>
    b.type === 'tool_use' ? [{ id: b.id, tool: b.name, input: b.input }] : [],
  );
  const read = usage.input_tokens,
    stored = usage.cache_creation_input_tokens ?? 0,
    cached = usage.cache_read_input_tokens ?? 0,
    written = usage.output_tokens;
  return {
    text,
    cut,
    calls: cut === 'refused' ? [] : calls,
    message: cut === 'refused' || !(text || calls.length) ? null : { role: 'assistant', content },
    length: read + stored + cached + written,
    dollars: costOf(c, { read, stored, cached, written }),
    written,
  };
}

/** What asking Claude failed with. `begun`: the request had reached it. */
function claudeFailure(e: unknown, begun: boolean): Failed {
  const status = e instanceof APIError && !begun ? (e.status as number | undefined) : undefined;
  // (What fails before it is sent, such as signing in, is no APIError.)
  const charged = begun || (e instanceof APIError && status === undefined && !neverSent(e));
  return new Failed((e as Error).message, { charged, busy: status !== undefined && isBusy(status) });
}

interface Piece {
  type: string;
  id?: string | null;
  index?: number;
  text?: string;
  summary?: string;
  data?: string;
}
interface Chunk {
  choices?: {
    delta?: { content?: string | null; refusal?: string | null; reasoning_details?: Piece[] };
    finish_reason?: string | null;
    native_finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
  error?: { message?: string };
}

/** With this among its thoughts, a Google model that has written all it can for one request says how to go on. The last one counts, and it goes back as it came. */
const TO_GO_ON = 'gemini-continuation';

const totalOf = (parts: readonly Part[], of: (p: Part) => number): number => parts.reduce((t, p) => t + of(p), 0);

/** One answer, which takes a few requests if it is longer than the model writes for one. */
async function askOpenRouter(c: Contestant, messages: readonly unknown[], waits: readonly number[]): Promise<Answer> {
  const parts = await askInParts(c, messages, waits);
  const sum = (of: (p: Part) => number) => totalOf(parts, of);
  const text = parts.map((p) => p.text).join(''),
    { cut } = parts.at(-1)!;
  // (Each part numbers its thoughts from the start.)
  const thoughts =
    parts.length > 1 ? parts.flatMap((p) => p.thoughts).map((t, index) => ({ ...t, index })) : parts[0].thoughts;
  return {
    text,
    cut,
    written: sum((p) => p.written),
    dollars: sum((p) => p.dollars),
    message:
      cut === 'refused' || !text
        ? null
        : { role: 'assistant', content: text, ...(thoughts.length ? { reasoning_details: thoughts } : {}) },
  };
}

/** Asks for an answer, and for the rest of it as long as there is more to come. */
async function askInParts(c: Contestant, messages: readonly unknown[], waits: readonly number[]): Promise<Part[]> {
  const parts = [await patiently(() => askForPart(c, messages), waits)];
  for (let last = parts[0]; last.goOn && parts.length < mostParts(c); last = parts.at(-1)!) {
    const begun = { role: 'assistant', content: last.text, reasoning_details: [last.goOn] };
    try {
      parts.push(await patiently(() => askForPart(c, [...messages, begun]), waits));
    } catch (e) {
      throw new Failed((e as Error).message, {
        charged: !(e instanceof Failed) || e.charged,
        spent: totalOf(parts, (p) => p.dollars),
      });
    }
  }
  return parts;
}

interface Part extends Omit<Answer, 'message'> {
  thoughts: Piece[];
  /** What to send back to have it go on, if there is more to come. */
  goOn: Piece | null;
}

async function askForPart(c: Contestant, messages: readonly unknown[]): Promise<Part> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Failed('there is no OPENROUTER_API_KEY', { charged: false });
  const max_price = { prompt: c.price.read * DEAREST, completion: c.price.written * DEAREST };
  const body = JSON.stringify({
    model: c.model,
    max_tokens: MOST_WRITTEN,
    reasoning: { effort: EFFORT },
    stream: true,
    provider: { max_price },
    messages,
  });
  return readPart(c, await sendToOpenRouter(key, body));
}

/** Sends a question. Answers with the stream of its answer. */
async function sendToOpenRouter(key: string, body: string): Promise<ReadableStream<Uint8Array>> {
  let response: Response;
  try {
    response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body,
    });
  } catch (e) {
    throw new Failed(String((e as Error).cause ?? e), { charged: !neverSent(e) });
  }
  if (!response.ok || !response.body) {
    // (Only its message: the rest can say whose account it is.)
    const why = await response.json().then(
      (r) => (r as Chunk).error?.message,
      () => undefined,
    );
    throw new Failed(`${response.status}: ${why ?? response.statusText}`, {
      charged: false,
      busy: isBusy(response.status),
    });
  }
  return response.body;
}

/** Puts together the part of an answer that comes in these lines. */
async function readPart(c: Contestant, body: ReadableStream<Uint8Array>): Promise<Part> {
  let text = '',
    finish: string | null = null,
    native: string | null = null,
    goOn: Piece | null = null,
    usage: Chunk['usage'];
  const thoughts: Piece[] = [];
  try {
    for await (const line of linesOf(body)) {
      if (line === 'data: [DONE]') break;
      if (!line.startsWith('data: ')) continue; // (only keeps the line open)
      const chunk = JSON.parse(line.slice(6)) as Chunk,
        [choice] = chunk.choices ?? [];
      if (chunk.error) throw new Error(chunk.error.message);
      text += choice?.delta?.content ?? '';
      for (const piece of choice?.delta?.reasoning_details ?? [])
        if (piece.id === TO_GO_ON) goOn = piece;
        else addPiece(thoughts, piece);
      if (choice?.delta?.refusal) finish = 'content_filter';
      finish ??= choice?.finish_reason ?? null;
      native ??= choice?.native_finish_reason ?? null;
      usage = chunk.usage ?? usage;
    }
  } catch (e) {
    throw new Failed((e as Error).message, { charged: true });
  }
  if (!usage || !finish || finish === 'error') throw new Failed('the answer broke off', { charged: true });
  const cut = OTHERS_CUT[finish] ?? null;
  return {
    text,
    cut,
    thoughts,
    written: usage.completion_tokens,
    // (It can also go on from MAX_TOKENS, but then it has written all that it may.)
    goOn: cut === 'length' && native !== 'MAX_TOKENS' ? goOn : null,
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
  const begun = thoughts.find(
    (t) => t.type === piece.type && t.index === piece.index && (!t.id || !piece.id || t.id === piece.id),
  );
  if (!begun) {
    thoughts.push({ ...piece });
    return;
  }
  const { text, summary, data } = begun;
  Object.assign(begun, Object.fromEntries(Object.entries(piece).filter(([, v]) => v != null)));
  if (piece.text !== undefined) begun.text = (text ?? '') + (piece.text ?? '');
  if (piece.summary !== undefined) begun.summary = (summary ?? '') + (piece.summary ?? '');
  if (piece.data !== undefined) begun.data = (data ?? '') + (piece.data ?? '');
}
