// What the computer pilot sees: cloaked enemies and decoys.
import { test } from 'node:test';
import { both, cloaked, decide, enemyAt, facing, type Setup } from './ai.set-up.ts';
import { byId } from '../sim/arena.ts';
import assert from 'node:assert/strict';

test('the computer pilot goes for a decoy that looks closer than its enemy', () => {
  const decoy: Setup = (at) => {
    const { w, s, t } = at;
    Object.assign(t, { cfg: byId('red_marlin'), energy: 24 });
    enemyAt(300, 90)(at);
    w.useAbility(t, 'secondary');
    enemyAt(400, -90)(at);
    assert.ok(w.drones.length === 1 && w.arena.distance(s, w.drones[0]) < 350);
  };
  assert.equal(decide(enemyAt(400, -90)).right, true, 'the enemy itself');
  assert.equal(decide(decoy).left, true, 'the decoy');
});

test('the computer pilot cannot see a cloaked enemy until it is close', () => {
  assert.equal(decide(enemyAt(400)).primary, true, 'uncloaked');
  assert.equal(decide(both(enemyAt(400), cloaked)).primary, false, 'cloaked');
  assert.equal(decide(both(enemyAt(200), cloaked)).primary, true, 'cloaked but close');
});

test('the computer pilot cruises while it cannot see its enemy', () => {
  // Nose along the orbit it cruises in: it burns until it is up to speed.
  const cruise = decide(both(enemyAt(400), cloaked, facing(180)));
  assert.deepEqual([cruise.thrust, cruise.left, cruise.right], [true, false, false]);
});
