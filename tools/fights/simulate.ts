#!/usr/bin/env node
// Headless computer-vs-computer tournament for balancing. Runs the real simulation with
// no graphics, and prints how often each ship wins, how sure that number is, the score
// it suggests, and how the ship dies.
//
//   node tools/fights/simulate.ts                                       # every pair of ships, 20 fights each
//   node tools/fights/simulate.ts 100                                   # 100 fights each
//   node tools/fights/simulate.ts 40 stasis_warden                      # one ship against all the others
//   node tools/fights/simulate.ts talon_interceptor bastion_carrier     # these ships against each other
//   node tools/fights/simulate.ts --against-all talon_interceptor bastion_carrier   # each against all the others
//
//   --seed 5000    other fights than the usual ones. The same seed always gives the same fights.
//   --pairings     also list every pairing when the whole roster flies
//   --threads 2    how many fights to fly at once (default: one per core)

import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { fitScores, recordOf, type FightResult, type ShipRecord } from './fights.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readShipped } from '../../src/config/shipped-config.ts';
import { ROSTER_LINE, scoreAt } from '../../src/pages/shared/score-line.ts';
import type { Batch, Orders } from './fight-worker.ts';

/** Fights handed to a thread at a time. */
const BATCH = 10;

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        seed: { type: 'string', default: '1000' },
        threads: { type: 'string', default: String(availableParallelism()) },
        'against-all': { type: 'boolean', default: false },
        pairings: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    return fail((e as Error).message);
  }
}
const { values, positionals } = readArguments();

function wholeNumber(text: string, what: string, least: number): number {
  const n = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(n) && n >= least
    ? n
    : fail(`${what} must be a whole number, ${least} or more, not "${text}"`);
}

// The number of fights comes first and may be left out; everything else is a ship.
const fights = /^\d+$/.test(positionals[0] ?? '') ? wholeNumber(positionals.shift()!, 'The number of fights', 1) : 20;
const seed = wholeNumber(values.seed, '--seed', 0);
const threads = wholeNumber(values.threads, '--threads', 1);

const { ships } = loadConfig(readShipped);
const unknown = positionals.filter((id) => !ships.some((s) => s.id === id));
if (unknown.length) fail(`No such ship: ${unknown.join(', ')}\nShips: ${ships.map((s) => s.id).join(', ')}`);
const twice = positionals.filter((id, n) => positionals.indexOf(id) < n);
if (twice.length) fail(`Named twice: ${twice.join(', ')}`);

const chosen = positionals.length ? ships.filter((s) => positionals.includes(s.id)) : ships;
const wholeRoster = chosen.length === ships.length;
const againstAll = wholeRoster || values['against-all'] || chosen.length === 1;

const pairings: Batch['pairing'][] = [];
for (let i = 0; i < ships.length; i++) {
  for (let j = i + 1; j < ships.length; j++) {
    const known = [ships[i], ships[j]].filter((s) => chosen.includes(s)).length;
    if (known === 2 || (againstAll && known === 1)) pairings.push([i, j]);
  }
}

/** Fly every pairing, spread over the threads; returns each pairing's fights. */
async function flyAll(): Promise<FightResult[][]> {
  const batches = batchesOf();
  const flown: FightResult[][] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(threads, batches.length) }, () => flyOnThread(batches, () => next++, flown)),
  );
  return pairings.map((pairing) => flown.filter((_, n) => batches[n].pairing === pairing).flat());
}

/** Each pairing's fights, cut into pieces that a thread flies in one go. */
const batchesOf = (): Batch[] =>
  pairings.flatMap((pairing) =>
    Array.from({ length: Math.ceil(fights / BATCH) }, (_, n) => ({
      pairing,
      from: n * BATCH,
      to: Math.min(fights, (n + 1) * BATCH),
    })),
  );

/** A thread that flies the batches that `take` gives it, one after another, until there are none. */
const flyOnThread = (batches: readonly Batch[], take: () => number, flown: FightResult[][]): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL('./fight-worker.ts', import.meta.url), {
      workerData: { seed } satisfies Orders,
    });
    let at = -1;
    const more = () => {
      at = take();
      if (at < batches.length) worker.postMessage(batches[at]);
      else {
        resolve();
        void worker.terminate();
      }
    };
    worker.on('message', (done: FightResult[]) => {
      flown[at] = done;
      more();
    });
    worker.on('error', reject);
    more();
  });

/** Lay out rows under their headings: the first column to the left, numbers to the right. */
function table(rows: string[][]): string {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  return rows
    .map((r) =>
      r
        .map((cell, c) => (c ? cell.padStart(widths[c]) : cell.padEnd(widths[c])))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

// Someone who reads only the first lines (`| head`) closes the pipe: not an error.
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code !== 'EPIPE') throw e;
});

const flown = await flyAll();
console.log(`${fights} fights per pairing, computer against computer, sides alternate, seed ${seed}\n`);

if (!wholeRoster || values.pairings) {
  console.log(
    table([
      ['pairing', 'wins', 'wins', 'draws', 'seconds'],
      ...pairings.map(([i, j], n) => {
        const wins = (id: string) => flown[n].filter((f) => f.sides.some((s) => s.ship === id && s.won)).length;
        // With one ship chosen, it comes first in every row.
        const [a, b] = (chosen.includes(ships[i]) ? [ships[i], ships[j]] : [ships[j], ships[i]]).map((s) => s.id);
        return [
          `${a} vs ${b}`,
          String(wins(a)),
          String(wins(b)),
          String(fights - wins(a) - wins(b)),
          (flown[n].reduce((t, f) => t + f.seconds, 0) / fights).toFixed(1),
        ];
      }),
    ]) + '\n',
  );
}

const all = flown.flat();
const records = chosen.map((s) => ({ ...recordOf(s.id, all), score: s.score })).sort((a, b) => b.winRate - a.winRate);
const rosterLine = againstAll ? ROSTER_LINE : null,
  line = wholeRoster ? fitScores(records) : rosterLine;
const row = (r: ShipRecord & { score: number }) => [
  r.ship,
  percent(r.winRate),
  percent(r.error),
  String(r.score),
  line ? scoreAt(line, r.winRate).toFixed(1) : '-',
  percent(r.draws),
  percent(r.killedBy.centralBody),
  percent(r.killedBy.singularity),
  percent(r.killedBy.asteroid),
  percent(r.killedBy.combat),
  percent(r.winRateAt.planet),
  percent(r.winRateAt.star),
  percent(r.winRateAt.blackHole),
  percent(r.specialUnused),
  r.seconds.toFixed(0),
];

const percent = (share: number | null) => (share === null ? '-' : (share * 100).toFixed(1));

console.log(
  table([
    [
      'ship',
      'win %',
      '+-',
      'score',
      'fits',
      'draw %',
      'died: body',
      'singularity',
      'rock',
      'combat',
      'win %: planet',
      'star',
      'black hole',
      'special unused',
      'seconds',
    ],
    ...records.map(row),
  ]),
);
console.log(`
+- is one standard error of the win rate. Deaths are the % of its fights in which the ship
died, by flying into the central body, a singularity or an asteroid, or in the fighting. If both ships
die the fight is a draw. "special unused" is the % of its fights in which it never used
its special.`);
if (line) {
  console.log(
    `"fits" is the score that goes with the win rate: ${line.base.toFixed(1)} + ${line.perWin.toFixed(1)} x win rate, ${wholeRoster ? 'fitted to this run' : 'as when the scores were last set (ROSTER_LINE in src/pages/shared/score-line.ts)'}.`,
  );
}
