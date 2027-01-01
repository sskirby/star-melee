// Fights with drones, for the tests of them.
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { destroy, duel, hold } from '../arena.ts';
import type { ShipConfig } from '../../../../src/config/types.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Drone, Ship } from '../../../../src/sim/world/world.ts';

/** A Ravager Hulk that has just sent its boarders at an enemy 400 to its right. `crew` is what it had. */
export function boardersSent({ aCfg, crew }: { aCfg?: ShipConfig; crew?: number } = {}) {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg });
  const ab = ability(s.cfg, 'secondary', 'summon');
  t.x = 400;
  if (crew !== undefined) s.crew = crew;
  w.step([{ secondary: true }]);
  return { w, s, t, ab };
}

/** Boarders that have had the time to latch on to the enemy. */
export function boardersAboard(opts: Parameters<typeof boardersSent>[0] = {}) {
  const all = boardersSent(opts),
    { w, s, t } = all;
  hold(w, 1.5, [{}], s, t);
  return all;
}

/** Boarders that had all latched on to an enemy, a step after it blew up. */
export function boardersOffAWreck() {
  const all = boardersAboard(),
    { w, s, t, ab } = all;
  assert.ok(w.drones.length === ab.count && w.drones.every((d) => d.attached === t));
  destroy(w, t);
  hold(w, w.dt, [{}], s, t);
  return all;
}

/** The ship launches the drones of its secondary, of which one is kept. */
export function oneDrone(w: Fight, s: Ship): Drone {
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  return w.drones[0];
}
