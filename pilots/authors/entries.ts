// The folder of a run: for each pilot the whole talk with its author, and the code of each round. It is all that the two
// halves of a run share (pilots/authors/ask.ts and practise.ts), so they can run on different machines, and a run that
// stopped goes on where it was.

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MAX_CODE } from '../../src/ai/guest-pilot.ts';
import { CONTESTANTS, ROUNDS, type Contestant } from './contestants.ts';
import type { Answer } from './models.ts';

/** One round: what its author answered with. */
export interface Round {
  code: string | null;
  cut: Answer['cut'];
  dollars: number;
  written: number;
  /** Once its code has been tried: whether it could be loaded and started, and wasn't disqualified. */
  flies?: boolean;
}

export interface Entry {
  /** The pilot's name: that of its author, and which of the author's pilots it is. */
  name: string;
  contestant: string;
  /** The talk, in the form its author's service wants it. It only ever grows. */
  messages: unknown[];
  rounds: Round[];
  /** The last answer has been tried out, and the talk ends with a question. */
  asked: boolean;
  /** What failed questions may have cost. */
  lost: number;
  /** The most that a question can cost which is out now. If its asker died, it stays here, and counts. */
  out: number;
}

export const authorOf = (e: Entry): Contestant | undefined => CONTESTANTS.find(({ id }) => id === e.contestant);

export const isTooLong = (code: string): boolean => code.length > MAX_CODE;
/** The round whose code counts: the last that isn't known to be unable to fly. If none of it can, the last there is. */
export const countingRound = (e: Entry): Round | undefined =>
  e.rounds.findLast((r) => r.code !== null && r.flies !== false && !isTooLong(r.code)) ??
  e.rounds.findLast((r) => r.code !== null);
export const codeOf = (e: Entry): string | null => countingRound(e)?.code ?? null;
export const isDone = (e: Entry): boolean => e.rounds.length >= ROUNDS;
export const spentOn = (entries: readonly Entry[]): number =>
  entries.reduce((t, e) => t + e.lost + e.out + e.rounds.reduce((d, r) => d + r.dollars, 0), 0);

export async function loadEntries(folder: string): Promise<Entry[]> {
  const files = (await readdir(folder)).filter((f) => f.endsWith('.json')).sort();
  return Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(folder, f), 'utf8')) as Entry));
}

export async function saveEntry(folder: string, e: Entry): Promise<void> {
  // (Written beside it first: a run stopped halfway through writing would lose a talk that was paid for.)
  const file = path.join(folder, `${e.name}.json`);
  await writeFile(`${file}.new`, JSON.stringify(e, null, 1));
  await rename(`${file}.new`, file);
  const last = e.rounds.at(-1)?.code,
    now = codeOf(e);
  if (last) await writeCode(path.join(folder, 'code'), `${e.name}-round-${e.rounds.length}.js`, last);
  // (Of an author who isn't done, too: a run that reaches its cap still has pilots to rate.)
  if (now) await writeCode(path.join(folder, 'final'), `${e.name}.js`, now);
}

async function writeCode(folder: string, name: string, code: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, name), code);
}

/** Do this while nobody else asks for this run, or both would pay for the same answers. */
export async function alone<T>(folder: string, what: () => Promise<T>): Promise<T> {
  const lock = path.join(folder, 'asking'),
    mine = String(process.pid);
  const other = await readFile(lock, 'utf8').catch(() => '');
  if (other && isRunning(Number(other)))
    throw new Error(`somebody is asking for this run already (process ${other}). If not, delete ${lock}`);
  if (other) await rm(lock, { force: true });
  await writeFile(lock, mine, { flag: 'wx' });
  try {
    return await what();
  } finally {
    await rm(lock, { force: true });
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM';
  }
}

/** The program in an answer: the last block of code that makes a `think`. Null if there is none, or if the answer was cut off in the middle of a block. */
export function codeIn(answer: string, cut: Answer['cut'] = null): string | null {
  const blocks: string[] = [];
  let open: { fence: string; indent: number; lines: string[] } | null = null;
  for (const line of answer.split(/\r?\n/)) {
    const [, indent, fence, more] = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!open) {
      if (fence) open = { fence, indent: indent.length, lines: [] };
      continue;
    }
    if (fence?.startsWith(open.fence) && !more.trim()) {
      blocks.push(open.lines.join('\n'));
      open = null;
      continue;
    }
    // (A block in a list is set in, and so is each of its lines.)
    open.lines.push(line.slice(0, open.indent).trim() ? line : line.slice(open.indent));
  }
  if (cut === 'refused' || (cut && open)) return null;
  if (open) blocks.push(open.lines.join('\n'));
  return blocks.findLast((code) => /\bfunction\s*\*?\s*think\b|\bthink\s*=/.test(code)) ?? null;
}
