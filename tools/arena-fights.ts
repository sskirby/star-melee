#!/usr/bin/env node
// Flies the fights that the pilot arena's page shows (arena.html), by the rules of this checkout, and saves what was pressed.
// A saved fight only plays right by the rules it was flown by, so each deploy flies them anew (.github/workflows/pages.yml), and
// so does the dev server when it is first asked for them (vite.config.ts).
//
//   node tools/arena-fights.ts dist/arena-fights.json     (or - to print them)

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ARENA_PILOTS, WATCHED } from '../src/arena-results.ts';
import type { SavedFights } from '../src/saved-fight.ts';
import { RATED_SHIPS, schedule, type Bout, type Entrant } from '../pilots/bouts.ts';
import { flyAll } from '../pilots/pool.ts';

/** How many arenas each pair meets in. They are flown once, not from both places as when they count. */
const ARENAS = 3;
/** Not the arenas that were rated in, or the page would only show what is known. */
const SEED = 20_261_226;
/** A deploy waits for this: a pilot that is too slow is left out sooner than in a rating, in milliseconds. */
const PATIENCE = 60_000;

/** The fights to fly: each pair ARENAS times, taking turns in the first seat. */
export const arenaBouts = (entrants: number): Bout[] => schedule(entrants, RATED_SHIPS, ARENAS, SEED)
  .filter(({ seats: [a, b], arena }) => (a < b) === (arena % 2 === 0))
  // (Or every pair would have the same three ships.)
  .map((b) => ({ ...b, ship: RATED_SHIPS[(b.arena + b.seats[0] + b.seats[1]) % RATED_SHIPS.length], record: true }));

async function flyArenaFights(): Promise<SavedFights> {
  const entrants = await Promise.all(WATCHED.map(async ({ id, skill }): Promise<Entrant> => (
    skill ? { name: id, skill } : { name: id, code: await readFile(new URL(`../pilots/arena/${id}.js`, import.meta.url), 'utf8') })));
  const { results, disqualified } = await flyAll(entrants, arenaBouts(entrants.length), { patience: PATIENCE });
  for (const n of disqualified) console.warn(`${entrants[n].name} took too long, and is left out`);
  return {
    release: process.env.GITHUB_SHA ?? 'dev', // (as vite.config.ts stamps it into the page)
    fights: results.map(({ seats, ship, seed, keys, points, seconds }) => ({ seats: [entrants[seats[0]].name, entrants[seats[1]].name], ship, seed, keys: keys!, points, seconds })),
  };
}

if (import.meta.main) {
  const [file] = process.argv.slice(2);
  if (!file) { console.error('Where to? Give the file to write, such as dist/arena-fights.json'); process.exit(1); }
  const saved = await flyArenaFights();
  if (file === '-') process.stdout.write(JSON.stringify(saved));
  else {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(saved));
    console.log(`${saved.fights.length} fights of ${ARENA_PILOTS.length} rated pilots in ${file}`);
  }
}
