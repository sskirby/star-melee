import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPairs } from '../../../src/gauntlet/opponents.ts';
import { makeRng } from '../../../src/maths/util.ts';

const SHIPS = Array.from({ length: 12 }, (_, i) => ({ id: `ship ${i}`, score: 10 + Math.floor(i / 4) }));
const FIGHTS = [10, 11, 12].map((score) => ({ score: [score, score] as [number, number] }));

/** Who comes for the players of ships 0 and 5, as chance has it in twenty runs. */
const MINE = [SHIPS[0], SHIPS[5]];
const RUNS = Array.from({ length: 20 }, (_, seed) => drawPairs(MINE, SHIPS, FIGHTS, makeRng(seed)));

test('a run of two brings two ships with the right score to each fight', () => {
  for (const pairs of RUNS)
    assert.deepEqual(
      pairs.map((s) => s.score),
      [10, 10, 11, 11, 12, 12],
    );
});

test("neither player's own ship comes in a run of two", () => {
  assert.ok(RUNS.every((pairs) => !pairs.some((s) => MINE.includes(s))));
});

test('no ship comes twice in a run of two', () => {
  assert.ok(RUNS.every((pairs) => new Set(pairs).size === pairs.length));
});
