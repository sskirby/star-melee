// How the computer pilot flies at its enemy and round what is in its way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { both, decide, enemyAt, rockInTheWay, rushingIn, scene } from './ai.set-up.ts';
import { byId } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';

test('the computer pilot burns toward a distant enemy', () => {
  assert.equal(decide(enemyAt(700)).thrust, true);
});

test('the computer pilot stops burning once near its enemy or fast enough', () => {
  assert.equal(decide(enemyAt(200)).thrust, false, 'near');
  assert.equal(decide(both(enemyAt(700), rushingIn)).thrust, false, 'fast enough');
});

test('the computer pilot turns aside from an asteroid in its way, and shoots it', () => {
  const blocked = decide(both(enemyAt(700, 180), rockInTheWay(100)));
  assert.deepEqual([blocked.left, blocked.primary], [true, true]);
  assert.equal(decide(both(enemyAt(700, 180), rockInTheWay(600))).primary, false, 'too far off to matter');
});

test('a pilot knows when it is getting out of the way of something', () => {
  const at = scene(byId('talon_interceptor')),
    pilot = new AIPilot(at.w, at.s);
  pilot.think();
  assert.equal(pilot.inDanger, false, 'at rest, far out');
  Object.assign(at.s, { y: 420, vy: -250 });
  pilot.think();
  assert.equal(pilot.inDanger, true, 'falling into the central body');
});
