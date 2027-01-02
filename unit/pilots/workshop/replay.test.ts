// Playing a fight of two pilots again (pilots/workshop/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/read-json.ts';
import { flyAll } from '../../../pilots/pool.ts';
import { COMPUTERS } from '../../../pilots/bouts.ts';
import { replay } from '../../../pilots/workshop/replay.ts';
import '../../support/chance.ts';

test('a fight that is played again goes as it went', async () => {
  const seats = [{ name: 'a', code: await readFile('pilots/examples/hunter.js', 'utf8') }, COMPUTERS[1]];
  const {
    results: [result],
  } = await flyAll(
    seats,
    [{ seats: [0, 1], ship: 'talon_interceptor', otherShip: 'golden_improbability', seed: 5, arena: 0, record: true }],
    { threads: 1 },
  );
  const world = replay(loadConfig(readJson), { result, seats }, () => {});
  assert.deepEqual(
    [world.time, ...world.ships.map((s) => Math.max(0, s.crew))],
    [result.seconds, ...result.ends.map((e) => e.crew)],
  );
});
