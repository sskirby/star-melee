// When the computer pilot fires its guns. As all tables of decisions: for each ability, a position where the pilot must press the
// button and one where it must not. Whole fights: unit/src/ai/ai.fights.test.ts.
import { byId, withAbility } from '../sim/arena.ts';
import { test } from 'node:test';
import { GUN_ROWS } from './guns.set-up.ts';
import { both, checkRow, decide, enemyAt, enemyRising, facing, firesUpTo, rowName, type Setup } from './ai.set-up.ts';
import type { FittedShip } from '../../../src/config/types.ts';
import assert from 'node:assert/strict';
import { angleOf, toDegrees } from '../../../src/maths/angles.ts';

for (const row of GUN_ROWS) test(rowName(row), () => checkRow(row));

/** What the computer in a Torch Corvette, with its spiral of flames and its railgun, presses. */
const corvette = (setup: Setup) => decide(setup, byId('torch_corvette'));

for (const off of [0, 90, 160, -90]) {
  test(`the computer fires its spiral at an enemy in reach ${off} degrees off its nose`, () => {
    assert.equal(corvette(enemyAt(200, off)).primary, true);
  });
}

test('the computer does not fire its spiral at an enemy out of reach', () => {
  assert.equal(corvette(enemyAt(350)).primary, false);
});

test('the computer turns its nose, not the tail gun of its spiral, to the enemy for the railgun', () => {
  const { left, right } = corvette(enemyAt(100, 170));
  assert.deepEqual([left, right], [true, false]);
});

test('the computer leads an enemy that crosses with its railgun', () => {
  // Crossing at 200, the enemy has gone 57 further by the time a slug has flown 250.
  const { left, right, secondary } = corvette(
    both(enemyAt(250), enemyRising(200), facing(toDegrees(angleOf(880, 200)))),
  );
  assert.deepEqual([left, right, secondary], [false, false, true]);
});

test('the computer holds its railgun until an enemy is near enough to be worth the energy, however far the slug flies', () => {
  const fires = (distance: number) => decide(enemyAt(distance), byId('torch_corvette')).secondary;
  assert.equal(fires(1000), true);
  assert.equal(fires(1300), false);
  assert.equal(fires(2000), false);
});

/** A ship that saves its long shots, whose main gun is worth firing from 1190. */
const savesLongShots: FittedShip = {
  ...withAbility('kharr_raptor', 'primary', { speed: 700, lifetime: 2 }),
  ai: { preferredRange: 400, savesLongShots: true },
};

test('the computer in a ship that saves its long shots fires from no further once an upgrade has lengthened the gun', () => {
  assert.equal(firesUpTo({ ...savesLongShots, rangeGained: 2 }), 590);
});

test('the computer in a ship that saves its long shots fires from as far as a gun reaches that came so', () => {
  assert.equal(firesUpTo(savesLongShots), 1180);
});
