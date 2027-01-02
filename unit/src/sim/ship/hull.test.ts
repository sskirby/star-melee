// What is known of a ship that was lost (src/sim/ship/hull.ts). How it is hit: the tests of what hits it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damageShip, whatDestroyed } from '../../../../src/sim/ship/hull.ts';
import { duel } from '../arena.ts';

test('nothing destroyed a ship that lives', () => {
  const { s } = duel('iron_swarm', 'talon_interceptor');
  assert.equal(whatDestroyed(s), null);
});

test('a ship that flew into an asteroid was destroyed by that', () => {
  const { w, s } = duel('iron_swarm', 'talon_interceptor');
  damageShip(w, s, s.crew, { crash: { what: 'asteroid', speed: 300 } });
  assert.equal(whatDestroyed(s), 'asteroid');
});

test('a ship that flew into nothing was destroyed in the fighting', () => {
  const { w, s } = duel('iron_swarm', 'talon_interceptor');
  damageShip(w, s, s.crew);
  assert.equal(whatDestroyed(s), 'combat');
});
