// The talk with an author in the workshop: asks the model, has the bench do what it wants, tells it what came of that, and so
// on until it is done or its money is. This part has access to our account, and never runs a pilot: the bench is another program.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { costOf, type Contestant } from '../authors/contestants.ts';
import { ask as askModel, Failed, type Answer, type Call, type Manner } from '../authors/models.ts';
import type { Remote } from './bench.ts';
import { brief } from './brief.ts';
import { forClaude } from './tools.ts';

/** How hard the authors are asked to think. */
export const EFFORT = 'medium';
/** The most tokens in one answer, and too few to go on with. */
const MOST_WRITTEN = 64_000, LEAST_WRITTEN = 4_000;
/** The most answers, and how long a talk may get in tokens. Both are there for a model that goes round in circles. */
const MOST_ANSWERS = 300, LONGEST = 800_000;
/** Below this part of its money an author is told to save its work. Above the other, one that says it is done is asked once whether it is sure. */
const NEARLY_OUT = 0.15, PLENTY = 0.4;
/** After so many failed questions in a row we give up for now. */
const TRIES = 4;

export interface Talk {
  name: string; contestant: string; budget: number;
  /** All that was said, as Claude wants it back. It only ever grows. */
  messages: unknown[];
  /** The tools that the last answer wants used. */
  calls: Call[];
  /** Whether that answer was cut off, so that they can't be trusted to be whole. */
  cut: boolean;
  /** For each answer: what it cost, how many tokens it wrote, and the tools it used. */
  answers: { dollars: number; written: number; tools: string[] }[];
  /** How long the talk was after the last answer, in tokens. */
  length: number;
  /** What failed questions may have cost, and what the one that is out now may. */
  lost: number; out: number;
  sure: boolean;
  /** Why it ended, once it has. */
  ended: 'done' | 'money' | 'long' | 'refused' | null;
}

export type Ask = (c: Contestant, messages: readonly unknown[], manner: Manner) => Promise<Answer>;
const ASK: Ask = (c, messages, manner) => askModel(c, messages, undefined, manner);

export const spentBy = (t: Talk): number => t.lost + t.out + t.answers.reduce((sum, a) => sum + a.dollars, 0);

const fileOf = (folder: string, name: string) => path.join(folder, `${name}.talk.json`);

export async function loadTalk(folder: string, name: string): Promise<Talk | null> {
  const text = await readFile(fileOf(folder, name), 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
  return text === null ? null : JSON.parse(text) as Talk;
}

async function save(folder: string, t: Talk): Promise<void> {
  await writeFile(`${fileOf(folder, t.name)}.new`, JSON.stringify(t));
  await rename(`${fileOf(folder, t.name)}.new`, fileOf(folder, t.name));
}

const says = (...texts: string[]) => texts.map((text) => ({ type: 'text', text }));

/** The talk with this author, from where it was to its end. It costs no more than `budget` dollars, unless the service forgets the talk and reads it all anew. */
export async function build(folder: string, name: string, c: Contestant, budget: number, bench: Remote, { ask = ASK, onAnswer }: { ask?: Ask; onAnswer?: (t: Talk) => void } = {}): Promise<Talk> {
  await mkdir(folder, { recursive: true });
  const t: Talk = await loadTalk(folder, name) ?? {
    name, contestant: c.id, budget, messages: [{ role: 'user', content: says(await brief(budget)) }], calls: [], cut: false, answers: [], length: 0, lost: 0, out: 0, sure: false, ended: null,
  };
  if (t.contestant !== c.id) throw new Error(`${name} is by ${t.contestant}, not ${c.id}`);
  // (It was out when somebody died, and may have been charged for.)
  t.lost += t.out;
  t.out = 0;
  const tools = forClaude(), left = () => t.budget - spentBy(t);
  let failed = 0;
  while (!t.ended) {
    if (t.calls.length) { t.messages.push({ role: 'user', content: await used(t, bench, left()) }); t.calls = []; await save(folder, t); }
    // What it hasn't read yet has fewer tokens than one for every two characters. The rest it has stored, so that costs little.
    const fresh = t.length ? JSON.stringify(t.messages.at(-1)).length / 2 : JSON.stringify([t.messages, tools]).length / 2;
    const reading = costOf(c, { read: 0, stored: fresh, cached: t.length, written: 0 }), each = costOf(c, { read: 0, stored: fresh, cached: t.length, written: 1000 }) - reading;
    const most = Math.min(MOST_WRITTEN, Math.floor((left() - reading) / each * 1000));
    if (most < LEAST_WRITTEN) { t.ended = 'money'; break; }
    if (t.answers.length >= MOST_ANSWERS || t.length > LONGEST) { t.ended = 'long'; break; }
    t.out = reading + each * most / 1000;
    // (Saved before it is asked, so that it counts even if we never hear of it again.)
    await save(folder, t);
    let answer: Answer;
    try { answer = await ask(c, t.messages, { tools, effort: EFFORT, most }); failed = 0; } catch (e) {
      t.lost += e instanceof Failed && !e.charged ? e.spent : t.out;
      t.out = 0;
      await save(folder, t);
      if (!(e instanceof Failed) || !e.charged || ++failed >= TRIES) throw e;
      continue;
    }
    hear(t, answer, left);
    await save(folder, t);
    onAnswer?.(t);
  }
  await save(folder, t);
  return t;
}

/** Takes in an answer: what it wants done is for the next turn. */
function hear(t: Talk, { message, calls = [], cut, dollars, written, length = 0 }: Answer, left: () => number): void {
  t.out = 0;
  t.answers.push({ dollars, written, tools: calls.map((call) => call.tool) });
  if (message) { t.messages.push(message); t.length = length; }
  if (cut === 'refused') { t.ended = 'refused'; return; }
  t.calls = message ? calls : [];
  t.cut = cut === 'length';
  if (t.calls.length) return;
  if (t.cut) t.messages.push({ role: 'user', content: says(`Your answer was cut off after ${written} tokens. Go on, in smaller steps.`) });
  else if (!t.sure && left() > PLENTY * t.budget) {
    t.sure = true;
    t.messages.push({ role: 'user', content: says(`You have $${left().toFixed(2)} left. If you see something that would make your pilot better, go on. If not, say so without using a tool, and you are done.`) });
  } else t.ended = 'done';
}

/** What came of the tools, as the next thing said to the author. */
async function used(t: Talk, bench: Remote, left: number): Promise<unknown[]> {
  // (One that was cut off may be missing its end, so none is used.)
  const { texts, fightsLeft } = await bench.answer(t.cut ? [] : t.calls);
  const cut = 'Your answer was cut off before it was whole, so this wasn\'t done. Take smaller steps.';
  const results = t.calls.map(({ id }, n) => ({ type: 'tool_result', tool_use_id: id, content: t.cut ? cut : texts[n], ...(t.cut ? { is_error: true } : {}) }));
  const money = `You have $${left.toFixed(2)} of $${t.budget} and ${fightsLeft} fights left.`;
  return [...results, ...says(left < NEARLY_OUT * t.budget ? `${money} That is nearly all, so save your best version now if you haven't.` : money)];
}
