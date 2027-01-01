// How the computer pilot uses boosts and changes of shape.
import { test } from 'node:test';
import { BOOST_ROWS } from './boosts.set-up.ts';
import { asGuardian, both, checkRow, enemyAt, enemyRising, rowName, scene, think, type Setup } from './ai.set-up.ts';
import { byId, withAbility } from '../sim/arena.ts';
import assert from 'node:assert/strict';
import { radians, toDegrees } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';

for (const row of BOOST_ROWS) test(rowName(row), () => checkRow(row));

/** Does a Kestrel on its way in fire at an enemy this far off, with this much of its battery spent? */
function firesOnItsWayIn(distance: number, spent: number, ...setups: Setup[]) {
  const at = scene(byId('variable_kestrel'));
  both(enemyAt(distance), ...setups)(at);
  at.s.energy = at.s.cfg.energy.max - spent;
  return think(at).primary;
}

test('a Kestrel on its way in fires only what its full battery would waste', () => {
  assert.deepEqual([firesOnItsWayIn(600, 0), firesOnItsWayIn(600, 1), firesOnItsWayIn(900, 0)], [true, false, false]);
  assert.deepEqual(
    [firesOnItsWayIn(300, 1), firesOnItsWayIn(300, 1, asGuardian)],
    [true, true],
    'close in it needs no full battery',
  );
});

test('a Kestrel reaches less far as a Guardian, whose shots end sooner', () => {
  assert.equal(firesOnItsWayIn(600, 0, asGuardian), false);
});

test('a ship on its way in to a mode that hits no harder fires whatever its battery', () => {
  const at = scene(withAbility('variable_kestrel', 'secondary', { damageMultiplier: 1 }));
  enemyAt(600)(at);
  at.s.energy = 10;
  assert.equal(think(at).primary, true);
});

test('a Guardian leads an enemy only as far as its shots fly, a Fighter further', () => {
  const lead = (...setups: Setup[]) => {
    const at = scene(byId('variable_kestrel'));
    both(enemyAt(800), enemyRising(200), ...setups)(at);
    return new AIPilot(at.w, at.s).leadFor(at.s.cfg.primary, at.t);
  };
  // (800 away and rising at 200, the enemy is 14.036243 degrees up after the Fighter's 1 s, and 7.829076 after the Guardian's 0.55 s.)
  const further = toDegrees(radians(lead() - lead(asGuardian)));
  assert.ok(Math.abs(further - 6.207167) < 5e-5, `${further}`);
});
