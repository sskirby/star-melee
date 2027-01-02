// Fights with a claw, for the tests of it.
import { duel, weightless } from '../arena.ts';

/** A Crusher with nobody in front of it, and its claw just thrown. */
export function thrown(enemy = 'red_marlin', rules = weightless) {
  const d = duel('scrap_crusher', enemy, { rules });
  Object.assign(d.t, { x: -900, y: -900 });
  d.w.step([{ secondary: true }]);
  return { ...d, claw: d.w.projectiles[0] };
}
