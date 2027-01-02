#!/usr/bin/env node
// Has pilots fight each other and the game's own computer pilots, and rates them. See pilots/README.md.
//
//   node pilots/run.ts pilots/examples/hunter.js          # a pilot against the computer pilots, in the practice ships
//   node pilots/run.ts one.js two.js --arenas 60          # 60 arenas for each pair (each is flown twice), not 24
//   node pilots/run.ts one.js --logs                      # also print what a pilot logged in its first fight
//   node pilots/run.ts one.js --rated                     # in the ships that count (don't tune a pilot on these)
//
//   --mixed        fights between two kinds of ships, each flown again with the pilots in each other's ship
//   --seed 5000    other arenas than the usual ones. The same seed always gives the same fights. With --rated it is drawn by
//                  lot unless given, so that no pilot can have been written for it, and printed.
//   --save results.json    write the ratings to a file too, as the arena's page reads them (pilots/arena/results.json)
//   --threads 2    how many fights to fly at once (default: one per core)

import { readFile, writeFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { COMPUTERS, pairsOf, PRACTICE_SHIPS, RATED_SHIPS, schedule, type Entrant } from './bouts.ts';
import { flyAll } from './pool.ts';
import { rate } from './ratings.ts';
import { balanceOf } from '../src/leaderboard/balance-version.ts';
import type { SavedRatings } from '../src/ai/arena-results.ts';

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        arenas: { type: 'string', default: '24' },
        seed: { type: 'string' },
        threads: { type: 'string', default: String(availableParallelism()) },
        rated: { type: 'boolean', default: false },
        mixed: { type: 'boolean', default: false },
        logs: { type: 'boolean', default: false },
        save: { type: 'string' },
      },
    });
  } catch (e) {
    return fail((e as Error).message);
  }
}
const { values, positionals } = readArguments();
const wholeNumber = (name: 'arenas' | 'seed' | 'threads', least: number): number => {
  const text = values[name] ?? '',
    n = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(n) && n >= least
    ? n
    : fail(`--${name} must be a whole number, ${least} or more, not "${text}"`);
};
const arenas = wholeNumber('arenas', 1),
  usualSeed = values.rated ? randomInt(2 ** 32) : 1000,
  seed = values.seed === undefined ? usualSeed : wholeNumber('seed', 0),
  threads = wholeNumber('threads', 1);
if (!positionals.length) fail('Which pilots? Give the files with their code, such as pilots/examples/hunter.js');

const guests = await Promise.all(
  positionals.map(async (file): Promise<Entrant> => {
    const short = (f: string) => path.basename(f, '.js');
    // (By its whole path if another file has the same name.)
    const name = positionals.filter((f) => short(f) === short(file)).length > 1 ? file : short(file);
    try {
      return { name, code: await readFile(file, 'utf8') };
    } catch (e) {
      return fail(`Can't read ${file}: ${(e as Error).message}`);
    }
  }),
);
const entrants = [...guests, ...COMPUTERS],
  normal = entrants.findIndex((e) => e.skill === 'normal');
const ships = values.rated ? RATED_SHIPS : PRACTICE_SHIPS;
const { results, disqualified } = await flyAll(
  entrants,
  schedule(entrants.length, values.mixed ? pairsOf(ships) : ships, arenas, seed),
  { threads },
);

const wide = Math.max(...entrants.map((e) => e.name.length));
console.log(
  `${results.length} fights, with seed ${seed}, in ${[...new Set(results.map((r) => (r.otherShip ? `${r.ship} against ${r.otherShip}` : r.ship)))].join(', ')}. The computer pilot at Normal is rated 1000.\n\n${'pilot'.padEnd(wide)}  rating  95% between    points  fights  faults`,
);
const ratings = rate(results, normal);
for (const { entrant, rating, low, high, share, fights } of ratings) {
  const faults = results.reduce(
    (t, r) => t + (r.seats.includes(entrant) ? r.faults[r.seats.indexOf(entrant)].count : 0),
    0,
  );
  console.log(
    `${entrants[entrant].name.padEnd(wide)}  ${rating.toFixed(0).padStart(6)}  ${`${low.toFixed(0)} - ${high.toFixed(0)}`.padStart(11)}  ${`${(share * 100).toFixed(0)}%`.padStart(8)}  ${String(fights).padStart(6)}  ${String(faults).padStart(6)}`,
  );
}
for (const n of disqualified) console.log(`${entrants[n].name}: disqualified, as its code took far too long`);
for (const [n, { name }] of guests.entries()) {
  const mine = results.filter((r) => r.seats.includes(n)),
    at = (r: (typeof mine)[number]) => r.seats.indexOf(n);
  const bad = mine.find((r) => r.faults[at(r)].first);
  if (bad) console.log(`\n${name} went wrong, ${bad.faults[at(bad)].first}`);
  if (values.logs && mine[0])
    console.log(
      `\n${name} logged, against ${entrants[mine[0].seats[1 - at(mine[0])]].name}:\n${mine[0].logs[at(mine[0])].join('\n')}`,
    );
}
if (values.save) {
  const saved: SavedRatings = {
    date: new Date().toISOString().slice(0, 10),
    balance: balanceOf(fileURLToPath(new URL('..', import.meta.url))),
    seed,
    fights: results.length,
    ...(values.mixed ? { mixed: true } : {}),
    ratings: ratings.map(({ entrant, rating, low, high, share }) => ({
      id: entrants[entrant].name,
      rating: Math.round(rating),
      low: Math.round(low),
      high: Math.round(high),
      share: Number(share.toFixed(3)),
    })),
  };
  await writeFile(values.save, `${JSON.stringify(saved, null, 2)}\n`);
}
