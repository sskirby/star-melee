#!/usr/bin/env node
// Flies the fights that the pilot arena's page shows (arena.html), by the rules of this checkout, and saves what was pressed
// in public/arena-fights.json, to commit. Run it by hand when enough of them no longer go as they did.
//
//   node pilots/arena-fights.ts           # fly them all anew (about a minute)
//   node pilots/arena-fights.ts check     # how many of the saved ones still go as they did?

import { readFile, writeFile } from 'node:fs/promises';
import { ARENA_PILOTS, WATCHED } from '../src/ai/arena-results.ts';
import { recordingOf, winnerOf, type SavedFight, type SavedFights } from '../src/replay/saved-fight.ts';
import { RATED_SHIPS, schedule, type Bout, type Entrant } from './bouts.ts';
import { flyAll, type Limits } from './pool.ts';
import type { Config } from '../src/config/types.ts';
import { loadConfig } from '../src/config/config.ts';
import { readShipped } from '../src/config/shipped-config.ts';

const FILE = new URL('../public/arena-fights.json', import.meta.url);
/** How many arenas each pair meets in. They are flown once, not from both places as when they count. */
const ARENAS = 3;
/** Not the arenas that were rated in, or the page would only show what is known. */
const SEED = 20_261_226;

/** The fights to fly: each pair ARENAS times, taking turns in the first seat. */
export const arenaBouts = (entrants: number): Bout[] =>
  schedule(entrants, RATED_SHIPS, ARENAS, SEED)
    .filter(({ seats: [a, b], arena }) => a < b === (arena % 2 === 0))
    // (Or every pair would have the same three ships.)
    .map((b) => ({ ...b, ship: RATED_SHIPS[(b.arena + b.seats[0] + b.seats[1]) % RATED_SHIPS.length], record: true }));

/** Flies them all, or throws if a pilot takes too long: its fights would be missing. */
export async function flyArenaFights(limits?: Limits): Promise<SavedFights> {
  const entrants = await Promise.all(
    WATCHED.map(
      async ({ id, skill }): Promise<Entrant> =>
        skill
          ? { name: id, skill }
          : { name: id, code: await readFile(new URL(`arena/${id}.js`, import.meta.url), 'utf8') },
    ),
  );
  const { results, disqualified } = await flyAll(entrants, arenaBouts(entrants.length), limits);
  if (disqualified.length)
    throw new Error(`Took too long: ${disqualified.map((n) => entrants[n].name).join(', ')}. Nothing was saved.`);
  return {
    fights: results.map(({ seats, ship, seed, keys, points, seconds }) => ({
      seats: [entrants[seats[0]].name, entrants[seats[1]].name],
      ship,
      seed,
      keys: keys!,
      points,
      seconds,
    })),
  };
}

/** Does the fight still have the same winner, or none, by these rules? */
export function goesAsItDid({ game, ships }: Pick<Config, 'game' | 'ships'>, fight: SavedFight): boolean {
  if (!ships.some((s) => s.id === fight.ship)) return false;
  const winner = winnerOf(
    recordingOf(
      game,
      ships,
      fight,
      fight.seats.map((id) => ARENA_PILOTS.find((p) => p.id === id)?.skill),
    ),
  );
  return winner === (fight.points === 0.5 ? 'nobody' : 1 - fight.points);
}

if (import.meta.main) {
  const [what] = process.argv.slice(2);
  if (what === 'check') {
    const { fights } = JSON.parse(await readFile(FILE, 'utf8')) as SavedFights,
      roster = loadConfig(readShipped);
    console.log(
      `${fights.filter((f) => goesAsItDid(roster, f)).length} of ${fights.length} fights still end as they did`,
    );
  } else if (what) {
    console.error('Usage: node pilots/arena-fights.ts [check]');
    process.exit(1);
  } else {
    const saved = await flyArenaFights();
    await writeFile(FILE, `{"fights":[\n${saved.fights.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`); // (a line each, for git)
    console.log(`Saved ${saved.fights.length} fights of ${WATCHED.length} pilots in public/arena-fights.json`);
  }
}
