#!/usr/bin/env node
// Asks each author of a run for its next version, and stops before the cap on what the whole run may cost.
// It has access to our accounts, and never runs what it is sent. See pilots/authors/README.md.
//
//   node pilots/authors/ask.ts <folder> --cap 5 --models claude-haiku-5.5 --pilots 1    # a new run
//   node pilots/authors/ask.ts <folder> --cap 5                                         # the next round

import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { brief } from './brief.ts';
import { CONTESTANTS, mostItCosts, type Contestant } from './contestants.ts';
import { alone, authorOf, codeIn, isDone, loadEntries, saveEntry, spentOn, type Entry } from './entries.ts';
import { ask as askModel, Failed, type Answer, type Ask } from './models.ts';

/** How many questions are out at once. */
const AT_ONCE = 6;

export interface Round {
  answered: number;
  /** What went wrong, for each pilot that has no answer. */
  problems: string[];
}

/** Add these pilots to a run, if they aren't in it yet. */
export async function enter(folder: string, ids: readonly string[], pilots: number): Promise<void> {
  await mkdir(folder, { recursive: true });
  const there = new Set((await loadEntries(folder)).map((e) => e.name));
  for (const contestant of ids)
    for (let n = 1; n <= pilots; n++) {
      const name = `${contestant}-${n}`;
      if (there.has(name)) continue;
      const first = await brief();
      await saveEntry(folder, {
        name,
        contestant,
        messages: [{ role: 'user', content: first }],
        rounds: [],
        asked: true,
        lost: 0,
        out: 0,
      });
    }
}

/** One question to every author who has one waiting. Never spends more than `cap` dollars on the whole folder. */
export const askAll = (folder: string, cap: number, ask: Ask = askModel): Promise<Round> =>
  alone(folder, async () => {
    const entries = await loadEntries(folder),
      problems: string[] = [];
    // Nobody is asking, so these were out when somebody died. They may have been charged for.
    for (const e of entries.filter((one) => one.out)) {
      e.lost += e.out;
      e.out = 0;
      await saveEntry(folder, e);
    }
    let answered = 0;
    const out = new Set<Promise<void>>();
    for (const e of entries.filter((one) => one.asked && !isDone(one))) {
      const author = authorOf(e);
      if (!author) {
        problems.push(`${e.name}: no such model any more: ${e.contestant}`);
        continue;
      }
      const most = mostItCosts(author, e.messages),
        room = () => spentOn(entries) + most <= cap;
      // (What is still out mostly costs less than it could, so there may be room later.)
      while (out.size >= AT_ONCE || (out.size && !room())) await Promise.race(out);
      if (!room()) {
        problems.push(
          `${e.name}: not asked, as it could cost $${most.toFixed(2)}, and $${spentOn(entries).toFixed(2)} of the $${cap} are spent`,
        );
        continue;
      }
      e.out = most;
      const one = question(folder, e, author, ask)
        .then(
          () => {
            answered++;
          },
          (error: Error) => {
            problems.push(`${e.name}: ${error.message}`);
          },
        )
        .finally(() => {
          out.delete(one);
        });
      out.add(one);
    }
    await Promise.all(out);
    return { answered, problems };
  });

async function question(folder: string, e: Entry, author: Contestant, ask: Ask): Promise<void> {
  // (Saved before it is asked, so that it counts even if we never hear of it again.)
  await saveEntry(folder, e);
  let answer: Answer;
  try {
    answer = await ask(author, e.messages);
  } catch (error) {
    e.lost += error instanceof Failed && !error.charged ? error.spent : e.out;
    e.out = 0;
    await saveEntry(folder, e);
    throw error;
  }
  const { text, cut, message, dollars, written } = answer;
  if (message) e.messages.push(message);
  e.rounds.push({ code: codeIn(text, cut), cut, dollars, written });
  e.asked = false;
  e.out = 0;
  await saveEntry(folder, e);
}

export const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

/** What the command line says, checked. */
export async function readArguments(): Promise<{ folder: string; cap: number; ids: string[]; pilots: number }> {
  const options = { cap: { type: 'string' }, models: { type: 'string' }, pilots: { type: 'string' } } as const;
  const read = () => {
    try {
      return parseArgs({ allowPositionals: true, options });
    } catch (e) {
      return fail((e as Error).message);
    }
  };
  const { values, positionals } = read(),
    cap = Number(values.cap),
    pilots = Number(values.pilots ?? 1),
    ids = values.models?.split(',') ?? [];
  if (positionals.length !== 1) return fail('Say which folder the run goes in, and only that');
  const [folder] = positionals;
  if (!(cap > 0)) fail('Say with --cap how many dollars the whole run may cost');
  if (!Number.isInteger(pilots) || pilots < 1)
    fail(`--pilots must be a whole number, 1 or more, not "${values.pilots}"`);
  for (const id of ids)
    if (!CONTESTANTS.some((c) => c.id === id))
      fail(`No such model: ${id}. There are ${CONTESTANTS.map((c) => c.id).join(', ')}`);
  if (values.pilots && !ids.length) fail('Say with --models who writes the pilots');
  if (!ids.length && !(await loadEntries(folder).catch(() => [])).length)
    fail(`There is no run in ${folder}. To start one, say who writes with --models`);
  return { folder, cap, ids, pilots };
}

if (import.meta.main) {
  const { folder, cap, ids, pilots } = await readArguments();
  await enter(folder, ids, pilots);
  const { answered, problems } = await askAll(folder, cap).catch((e: Error) => fail(e.message));
  console.log(`${answered} answers, $${spentOn(await loadEntries(folder)).toFixed(2)} spent in all`);
  // (2: the run can go on with those who answered. 3: nobody did.)
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = answered ? 2 : 3;
  }
}
