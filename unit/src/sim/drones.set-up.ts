// Fights with drones, for the tests of them.
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { duel, hold } from './arena.ts';

/** Boarders that had all latched on to an enemy, a step after it blew up. */
export function boardersOffAWreck() {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'summon');
  t.x = 400;
  w.step([{ secondary: true }]);
  hold(w, 1.5, [{}], s, t);
  assert.ok(w.drones.length === ab.count && w.drones.every((d) => d.attached === t));
  w.damageShip(t, 999);
  hold(w, w.dt, [{}], s, t);
  return { w, s, t, ab };
}
