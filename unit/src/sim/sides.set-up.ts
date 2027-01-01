// Fights of several sides, for the tests of them.
import { World } from '../../../src/sim/sim.ts';
import { radians } from '../../../src/maths/angles.ts';
import { byId, weightless, seated } from './arena.ts';

/** Without gravity, or damage from bumping into things: only weapons hurt. */
const rules = { ...weightless, collisions: { ...weightless.collisions, minDamageSpeed: Infinity } };

/** Ship 0 points at its ally 250 to its right. Their enemy is far off, straight behind ship 0. */
export function allies(id: string, sides = [0, 0, 1]) {
  const w = new World(rules, seated([byId(id), byId('bastion_carrier'), byId('bastion_carrier')], { sides }), {
    seed: 2,
  });
  const [s, ally, enemy] = w.ships;
  Object.assign(s, { x: 0, y: 800, angle: radians(0) });
  Object.assign(ally, { x: 250, y: 800, angle: radians(0) });
  Object.assign(enemy, { x: -1500, y: 800, angle: radians(0) });
  return { w, s, ally, enemy };
}

/** A world where ship 1, an ally of ship 0 or an enemy, has just launched fighters and fired. Neither ship is near the planet, nor the other. */
export function launched(id: string, allied: boolean) {
  const w = new World(
    weightless,
    seated([id, 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [0, allied ? 0 : 1, 1] }),
    { seed: 2 },
  );
  const [s, other, far] = w.ships;
  for (const [i, ship] of [s, other, far].entries())
    Object.assign(ship, { x: -1500 + i * 1500, y: 900, vx: 0, vy: 0, angle: radians(0) });
  w.useAbility(other, 'secondary');
  w.useAbility(other, 'primary');
  return { w, s, other, drone: w.drones[0], shot: w.projectiles[0] };
}
