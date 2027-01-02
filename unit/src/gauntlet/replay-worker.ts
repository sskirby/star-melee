// Worker for gauntlet-fights.replays.test.ts: replays some matchups and reports, for each one,
//   - whether a world saved mid-fight and loaded into another World carries on
//     exactly like the original (online play depends on it), and
//   - the world's fingerprint at the end, which gauntlet-fights.replays.test.ts compares with the
//     recorded ones in unit/golden/replays.json (see there).
// Each worker also flies the AI-vs-AI matchups it is given, so the AI's decisions
// are covered by the recording too, and whole gauntlet runs, whose pilots have other skills and whose crew and
// points carry over (the leaderboard's balance version goes up with them: src/leaderboard/balance-version.ts). The test spreads every matchup over one worker
// per core. Matchups take turns at each hazard level (low, normal, high), so all
// three are recorded. Not a test file itself (`node --test` runs *.test.ts).
import { parentPort, workerData } from 'node:worker_threads';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { saveWorld, loadWorld, hashWorld } from '../../../src/sim/netstate.ts';
import { hashText } from '../../../src/maths/util.ts';
import { HAZARD_LEVELS } from '../../../src/sim/world/hazard-level.ts';
import { chance } from '../../../src/maths/chance.ts';
import { readJson, randomInputs } from '../../support/helpers.ts';
import { stopWorld } from '../../../src/gauntlet/gauntlet-fights.ts';
import { GauntletRun } from '../../../src/gauntlet/gauntlet.ts';
import { resultOf } from '../../../src/fight-setup/teams.ts';
import type { Input } from '../../../src/config/types.ts';

/** Ticks before the save (most random-input fights are still on), and after it. */
const SAVE_AT = 600,
  RUN_ON = 600;
/** Ticks an AI-vs-AI recording runs (30 seconds). */
const AI_TICKS = 1800;

export interface ReplayResult {
  failures: string[];
  /** World fingerprint at the end of each replay, by name ("a vs b", or "ai: a vs b"). */
  hashes: Record<string, number>;
}

// Two computers have to see the same fight, so nothing in one may be drawn by any chance but the world's own. (unit/support/helpers.ts makes the rest the
// same in each worker, which would hide it here.)
Math.random = () => {
  throw new Error('Math.random in a fight: use world.rng');
};
const chanceBefore = chance.state;

const config = loadConfig(readJson),
  { game, ships } = config;
const { pairs, aiPairs, runs } = workerData as {
  pairs: [number, number][];
  aiPairs: [number, number][];
  runs: number[];
};
const out: ReplayResult = { failures: [], hashes: {} };
const hazardsOf = (i: number, j: number) => HAZARD_LEVELS[(i + j) % HAZARD_LEVELS.length];

/** Fly until the fight is over. */
function flyToEnd(world: Fight, pilots: AIPilot[]): void {
  while (!world.over) {
    world.step(pilots.map((p) => p.update()));
    world.events.length = 0;
  }
}

/** Two ships with random keys, saved halfway and loaded into another world, which then has to carry on the same. */
function replaySaved(i: number, j: number): void {
  const hazardLevel = hazardsOf(i, j);
  const a = new Fight(game, [ships[i], ships[j]], { seed: i * 31 + j, hazardLevel });
  const b = new Fight(game, [ships[i], ships[j]], { seed: 999, hazardLevel });
  const p1 = randomInputs(i * 7 + j),
    p2 = randomInputs(i * 7 + j + 1000);
  const inputs: Input[][] = Array.from({ length: SAVE_AT + RUN_ON }, () => [p1(), p2()]);
  for (let t = 0; t < SAVE_AT; t++) {
    a.step(inputs[t]);
    a.events.length = 0;
  }
  loadWorld(b, JSON.parse(JSON.stringify(saveWorld(a))));
  for (let t = SAVE_AT; t < SAVE_AT + RUN_ON; t++) {
    a.step(inputs[t]);
    b.step(inputs[t]);
    a.events.length = 0;
    b.events.length = 0;
  }
  const name = `${ships[i].id} vs ${ships[j].id}`;
  out.hashes[name] = hashWorld(a);
  if (hashWorld(b) !== hashWorld(a)) out.failures.push(`${name}: hashes differ`);
  else if (!isDeepStrictEqual(saveWorld(b), saveWorld(a))) out.failures.push(`${name}: saved states differ`);
}

function replayComputers(i: number, j: number): void {
  const world = new Fight(game, [ships[i], ships[j]], { seed: 5000 + i * 31 + j, hazardLevel: hazardsOf(i, j) });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  // (For all its ticks, also past the end of the fight.)
  for (let t = 0; t < AI_TICKS; t++) {
    world.step(pilots.map((p) => p.update()));
    world.events.length = 0;
  }
  out.hashes[`ai: ${ships[i].id} vs ${ships[j].id}`] = hashWorld(world);
}

/** A whole gauntlet run of a ship, flown by computers, taking one offer or another. */
function replayRun(i: number): void {
  const run = new GauntletRun(ships[i], config, 9000 + i),
    ends: number[] = [];
  while (!run.over) {
    if (run.choosing) {
      run.take((i + run.won) % (run.offers.length || run.ways.length));
      continue;
    }
    const { start } = run,
      world = stopWorld(game, start),
      pilots = world.ships.map((s, k) => new AIPilot(world, s, k ? start.seats[k].skill : 'hard'));
    flyToEnd(world, pilots);
    ends.push(hashWorld(world));
    const { crew, failed } = resultOf(world);
    run.finishFight(crew[0], { failed });
  }
  out.hashes[`gauntlet: ${ships[i].id}`] = Number.parseInt(hashText(JSON.stringify([ends, run.points, run.crew])), 16);
}

for (const [i, j] of pairs) replaySaved(i, j);
for (const [i, j] of aiPairs) replayComputers(i, j);
for (const i of runs) replayRun(i);
if (chance.state !== chanceBefore) out.failures.push('a fight was decided by src/maths/chance.ts: use world.rng');
parentPort!.postMessage(out);
