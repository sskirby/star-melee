// The talk with an author in the workshop: asks the model, has the bench do what it wants, tells it what came of that, and so
// on until it is done or its money is. This part has access to our account, and never runs a pilot: the bench is another program.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { costOf, type Contestant } from '../authors/contestants.ts';
import { ask as askModel, Failed, type Answer, type Call, type Manner } from '../authors/models.ts';
import type { Remote } from './bench.ts';
import { brief } from './brief.ts';
import { MOST_ANSWERS } from './terms.ts';
import { forClaude } from './tools.ts';

/** How hard authors can be asked to think, and how hard they are if nobody says. */
export const EFFORTS = ['low', 'medium', 'high'] as const;
export type Effort = (typeof EFFORTS)[number];
const EFFORT: Effort = 'medium';
/** The most tokens in one answer, and too few to go on with. */
const MOST_WRITTEN = 64_000,
  LEAST_WRITTEN = 4_000;
/** How long a talk may get, in tokens. */
const LONGEST = 800_000;
/** With less than this part left of its money, its answers or the talk, an author is told that the end is near. */
const NEARLY_OUT = 0.15;
/** An author that stops with more than this part of its money left is sent back to work, if it can still fly fights: a cheap model tends to be happy with its first try.
 * But not once it has stopped so many times running, or so many times in all: what comes of it then is one more small change each time. */
const PLENTY = 0.4,
  INSISTS = 3,
  INSISTS_IN_ALL = 6;
/** How long to wait after a question that broke off, in milliseconds. After one more we give up for now, as each counts for all it can have cost. */
const WAIT = 60_000;

export interface Talk {
  name: string;
  contestant: string;
  budget: number;
  effort: Effort;
  /** All that was said, as Claude wants it back. It only ever grows. */
  messages: unknown[];
  /** The tools that the last answer wants used. */
  calls: Call[];
  /** Whether that answer was cut off, so that they can't be trusted to be whole. */
  cut: boolean;
  /** For each answer: what it cost, how many tokens it wrote, and the tools it used. */
  answers: { dollars: number; written: number; tools: string[] }[];
  /** How long the talk was after the last answer, in tokens, how many of them that answer wrote, and how many messages that was. */
  length: number;
  wrote: number;
  heard: number;
  /** What failed questions may have cost, and what the one that is out now may. */
  lost: number;
  out: number;
  /** How many times running it has said that it is done. */
  stopped: number;
  /** How many times it was sent back to work, and how many fights it has left, once it has used a tool. */
  sentBack: number;
  fights?: number;
  /** Why it ended, once it has. */
  ended: 'done' | 'money' | 'long' | 'refused' | null;
}

export type Ask = (c: Contestant, messages: readonly unknown[], manner: Manner) => Promise<Answer>;

export const spentBy = (t: Talk): number => t.lost + t.out + t.answers.reduce((sum, a) => sum + a.dollars, 0);

const fileOf = (folder: string, name: string) => path.join(folder, `${name}.talk.json`);

export async function loadTalk(folder: string, name: string): Promise<Talk | null> {
  const text = await readFile(fileOf(folder, name), 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  return text === null ? null : (JSON.parse(text) as Talk);
}

const says = (...texts: string[]) => texts.map((text) => ({ type: 'text', text }));

/** The talk with this author, from where it was to its end. It costs no more than `budget` dollars, unless the service forgets the talk and reads it all anew. */
export async function build(
  folder: string,
  name: string,
  c: Contestant,
  budget: number,
  bench: Remote,
  {
    ask = ASK,
    effort = EFFORT,
    wait = WAIT,
    onAnswer,
  }: { ask?: Ask; effort?: Effort; wait?: number; onAnswer?: (t: Talk) => void } = {},
): Promise<Talk> {
  await mkdir(folder, { recursive: true });
  const t: Talk = (await loadTalk(folder, name)) ?? (await newTalk(name, c, budget, effort));
  takeUp(t, c, budget, effort);
  const tools = forClaude(),
    left = () => t.budget - spentBy(t);
  let failed = false;
  while (!t.ended) {
    if (t.calls.length) {
      t.messages.push({ role: 'user', content: await used(t, bench) });
      t.calls = [];
      await save(folder, t);
    }
    const { most, mayCost } = nextQuestion(c, t, tools, left());
    if (most < LEAST_WRITTEN) {
      t.ended = 'money';
      break;
    }
    if (t.answers.length >= MOST_ANSWERS || t.length > LONGEST) {
      t.ended = 'long';
      break;
    }
    t.out = mayCost;
    // (Saved before it is asked, so that it counts even if we never hear of it again.)
    await save(folder, t);
    let answer: Answer;
    try {
      answer = await ask(c, t.messages, { tools, effort, most });
      failed = false;
    } catch (e) {
      countLost(t, e);
      await save(folder, t);
      if (!(e instanceof Failed) || !e.charged || failed) throw e;
      failed = true;
      await new Promise((go) => setTimeout(go, wait));
      continue;
    }
    hear(t, answer);
    await save(folder, t);
    onAnswer?.(t);
  }
  await save(folder, t);
  return t;
}

const ASK: Ask = (c, messages, manner) => askModel(c, messages, undefined, manner);

/** A talk that is yet to begin: the brief is all that has been said. */
async function newTalk(name: string, c: Contestant, budget: number, effort: Effort): Promise<Talk> {
  return {
    name,
    contestant: c.id,
    budget,
    effort,
    messages: [{ role: 'user', content: says(await brief(budget)) }],
    calls: [],
    cut: false,
    answers: [],
    length: 0,
    wrote: 0,
    heard: 0,
    lost: 0,
    out: 0,
    stopped: 0,
    sentBack: 0,
    ended: null,
  };
}

/** Takes a talk up again, with this much money in all. Throws if it was with another author, or another effort. */
function takeUp(t: Talk, c: Contestant, budget: number, effort: Effort): void {
  if (t.contestant !== c.id) throw new Error(`${t.name} is by ${t.contestant}, not ${c.id}`);
  if (t.effort !== effort) throw new Error(`${t.name} was begun with ${t.effort} thinking, not ${effort}`);
  // (It may be given more, or less, as it goes on.)
  if (t.ended === 'money' && budget > t.budget) t.ended = null;
  // (If tools are still to be used, what they say comes first, with what is left.)
  if (budget !== t.budget && !t.ended && !t.calls.length)
    t.messages.push({
      role: 'user',
      content: says(`You now have $${budget} in all, and $${(budget - spentBy(t)).toFixed(2)} of it left. Go on.`),
    });
  t.budget = budget;
  // (It was out when somebody died, and may have been charged for.)
  t.lost += t.out;
  t.out = 0;
}

async function save(folder: string, t: Talk): Promise<void> {
  await writeFile(`${fileOf(folder, t.name)}.new`, JSON.stringify(t));
  await rename(`${fileOf(folder, t.name)}.new`, fileOf(folder, t.name));
}

/** The most tokens that the next answer may have with this much money left, and what asking for that many can cost. */
function nextQuestion(c: Contestant, t: Talk, tools: unknown, left: number): { most: number; mayCost: number } {
  // It has stored what it read for its last answer, so that costs little now. That answer itself is stored only now, with what was
  // said since, which has fewer tokens than one for every two characters.
  const since = JSON.stringify(t.heard ? t.messages.slice(t.heard) : [t.messages, tools]).length / 2;
  const tokens = { read: 0, stored: t.wrote + since, cached: t.length - t.wrote },
    reading = costOf(c, { ...tokens, written: 0 }),
    each = costOf(c, { ...tokens, written: 1000 }) - reading;
  const most = Math.min(MOST_WRITTEN, Math.floor(((left - reading) / each) * 1000));
  return { most, mayCost: reading + (each * most) / 1000 };
}

/** The question that is out failed: counts what it may have cost. */
function countLost(t: Talk, failure: unknown): void {
  t.lost += failure instanceof Failed && !failure.charged ? failure.spent : t.out;
  t.out = 0;
}

/** Takes in an answer: what it wants done is for the next turn. */
function hear(t: Talk, { message, calls = [], cut, dollars, written, length = 0 }: Answer): void {
  t.out = 0;
  t.answers.push({ dollars, written, tools: calls.map((call) => call.tool) });
  if (message) {
    t.messages.push(message);
    t.length = length;
    t.wrote = written;
    t.heard = t.messages.length;
  }
  if (cut === 'refused') {
    t.ended = 'refused';
    return;
  }
  t.calls = message ? calls : [];
  t.cut = cut === 'length';
  if (t.calls.length) {
    t.stopped = 0;
    return;
  }
  const left = t.budget - spentBy(t);
  if (t.cut)
    t.messages.push({
      role: 'user',
      content: says(`Your answer was cut off after ${written} tokens. Go on, in smaller steps.`),
    });
  else if (++t.stopped < INSISTS && mayBeSentBack(t, left)) sendBack(t, left);
  else t.ended = 'done';
}

/** Whether there is reason to send an author that says it is done back to work. */
const mayBeSentBack = (t: Talk, left: number): boolean =>
  t.sentBack < INSISTS_IN_ALL && t.fights !== 0 && left > PLENTY * t.budget;

function sendBack(t: Talk, left: number): void {
  t.sentBack++;
  t.messages.push({
    role: 'user',
    content: says(
      `You have used ${Math.round((1 - left / t.budget) * 100)}% of your money, so the work isn't done: $${left.toFixed(2)} is there to make your pilot better. ` +
        'Take what costs it the most points now, look into some of the fights it lost for that, change the program, and compare. If small changes no longer help, build something bigger that it lacks.',
    ),
  });
}

/** What came of the tools, as the next thing said to the author. */
async function used(t: Talk, bench: Remote): Promise<unknown[]> {
  // (One that was cut off may be missing its end, so none is used.)
  const { texts, fightsLeft } = await bench.answer(t.cut ? [] : t.calls);
  t.fights = fightsLeft;
  const cut = "Your answer was cut off before it was whole, so this wasn't done. Take smaller steps.";
  const results = t.calls.map(({ id }, n) => ({
    type: 'tool_result',
    tool_use_id: id,
    content: t.cut ? cut : texts[n],
    ...(t.cut ? { is_error: true } : {}),
  }));
  const left = t.budget - spentBy(t),
    answers = MOST_ANSWERS - t.answers.length;
  const have = `You have $${left.toFixed(2)} of $${t.budget}, ${fightsLeft} fights and ${answers} answers left.`;
  const nearly = Math.min(left / t.budget, answers / MOST_ANSWERS, 1 - t.length / LONGEST) < NEARLY_OUT;
  return [
    ...results,
    ...says(nearly ? `${have} The end is near, so save your best version now if you haven't.` : have),
  ];
}
