// When computer pilots use their abilities (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { duel } from '../sim/arena.ts';

test('the computer pilot drives a ram on from the moment it starts, before another is ready', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'iron_swarm');
  s.y = t.y = 1100; // too far from the planet to be burning away from that
  w.step([{ secondary: true }]);
  assert.ok(s.buff && s.cd.secondary > 0);
  assert.equal(new AIPilot(w, s).update().thrust, true);
});
