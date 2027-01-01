// Every matchup, played out and compared with the recorded fights (golden/replays.json) and with a copy
// saved and loaded halfway. In a file of its own because it takes most of a minute of every core.
import { test } from 'node:test';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import type { ReplayResult } from './replay-worker.ts';
import { clamp } from '../../../src/maths/util.ts';

const GOLDEN = new URL('../../golden/replays.json', import.meta.url);

const { ships } = loadConfig(readJson);

/**
 * Every ordered pair of ships with random keys, plus each ship AI vs AI against the next and every third through a
 * gauntlet, dealt out into so many shares.
 */
function dealOut(count: number) {
  const shares = Array.from({ length: count }, () => ({
    pairs: [] as [number, number][],
    aiPairs: [] as [number, number][],
    runs: [] as number[],
  }));
  let n = 0;
  const next = () => shares[n++ % count];
  for (let i = 0; i < ships.length; i++) for (let j = 0; j < ships.length; j++) next().pairs.push([i, j]);
  for (let i = 0; i < ships.length; i++) next().aiPairs.push([i, (i + 1) % ships.length]);
  // (Those whose crew flies out in drones, too: it counts as saved.)
  for (let i = 0; i < ships.length; i++)
    if (i % 3 === 0 || JSON.stringify(ships[i]).includes('"crewFromShip":true')) next().runs.push(i);
  return shares;
}

const replayInWorker = (share: ReturnType<typeof dealOut>[number]) =>
  new Promise<ReplayResult>((resolve, reject) => {
    const w = new Worker(new URL('./replay-worker.ts', import.meta.url), { workerData: share });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`replay worker exited with code ${code}`)));
  });

/** Every matchup replayed once, one worker per core, shared by the two tests below (see replay-worker.ts). */
const replays = (async (): Promise<ReplayResult> => {
  const results = await Promise.all(dealOut(clamp(availableParallelism(), 1, 16)).map(replayInWorker));
  return { failures: results.flatMap((r) => r.failures), hashes: Object.assign({}, ...results.map((r) => r.hashes)) };
})();
replays.catch(() => {}); // reported by the tests that await it

test('a saved world continues exactly like the original, for every matchup', async () => {
  assert.deepEqual((await replays).failures, []);
});

test('every matchup plays out exactly as recorded', async () => {
  // A refactor must not change a single step of any fight. When a change to the
  // rules, the AI or a ship is meant to change how fights go, record the new
  // fights with `mise run record-replays` and commit unit/golden/replays.json.
  const { hashes } = await replays;
  const sorted = Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
  if (process.env.RECORD_REPLAYS) {
    await writeFile(GOLDEN, JSON.stringify(sorted, null, 1) + '\n');
    return;
  }
  const recorded = JSON.parse(await readFile(GOLDEN, 'utf8')) as Record<string, number>;
  const changed = Object.keys({ ...recorded, ...sorted }).filter((k) => recorded[k] !== sorted[k]);
  assert.deepEqual(
    changed,
    [],
    `${changed.length} fights no longer play out as recorded. If that is intended, run \`mise run record-replays\`.`,
  );
});
