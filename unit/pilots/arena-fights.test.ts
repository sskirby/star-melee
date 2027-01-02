// Flying the fights of the pilot arena's page anew, and telling which of the saved ones still go as they did (pilots/arena-fights.ts).
import '../support/chance.ts';
import '../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arenaBouts, flyArenaFights, goesAsItDid } from '../../pilots/arena-fights.ts';
import { loadConfig } from '../../src/config/config.ts';
import { flown } from '../src/replay/flown.set-up.ts';
import { readJson } from '../support/read-json.ts';

test('every two pilots have three fights to watch, in different ships, and neither always sits first', () => {
  const bouts = arenaBouts(4);
  for (let a = 0; a < 4; a++)
    for (let b = a + 1; b < 4; b++) {
      const theirs = bouts.filter(({ seats }) => seats.includes(a) && seats.includes(b));
      assert.deepEqual(
        [theirs.length, new Set(theirs.map((f) => f.ship)).size, new Set(theirs.map((f) => f.seats[0])).size],
        [3, 3, 2],
      );
    }
  assert.equal(new Set(bouts.map((b) => b.ship)).size, 6);
});

/** Fights by who won them. (Without the computer pilot at its skill, the last two go another way.) */
const FIRST_WON = await flown(4),
  SECOND_WON = await flown(1),
  BOTH_DIED = await flown(2);
const shipped = loadConfig(readJson),
  { game, ships } = shipped;
const tougher = ships.map((s) => ({ ...s, crew: s.crew * 100 }));

for (const [name, fight, points] of [
  ['the first seat won', FIRST_WON, 1],
  ['the second seat won', SECOND_WON, 0],
  ['nobody won', BOTH_DIED, 0.5],
] as const) {
  test(`a saved fight that ${name} goes as it did while the rules are the same`, () => {
    assert.equal(fight.points, points);
    assert.ok(goesAsItDid(shipped, fight));
  });
  test(`a saved fight that ${name} doesn't go as it did once both survive it`, () =>
    assert.ok(!goesAsItDid({ game, ships: tougher }, fight)));
}

test("a saved fight in a ship that is gone doesn't go as it did", () => {
  assert.ok(!goesAsItDid({ game, ships: ships.filter((s) => s.id !== FIRST_WON.ship) }, FIRST_WON));
});

test("the arena's fights aren't saved when a pilot takes too long", async () => {
  await assert.rejects(flyArenaFights({ patience: 1, seconds: 1, threads: 2 }), /Took too long: .*Nothing was saved/);
});
