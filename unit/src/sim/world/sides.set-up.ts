// Fights of several sides, for the tests of them.
import { Fight } from '../../../../src/sim/fight.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { byId, put, weightless, seated } from '../arena.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

/** Without gravity, or damage from bumping into things: only weapons hurt. */
const rules = { ...weightless, collisions: { ...weightless.collisions, minDamageSpeed: Infinity } };

/** Ship 0 points at its ally 250 to its right. Their enemy is far off, straight behind ship 0. */
export function allies(id: string, sides = [OURS, OURS, THEIRS]) {
  const w = new Fight(rules, seated([byId(id), byId('bastion_carrier'), byId('bastion_carrier')], { sides }), {
    seed: 2,
  });
  const [s, ally, enemy] = w.ships;
  put(s, 0, 800, { angle: radians(0) });
  put(ally, 250, 800, { angle: radians(0) });
  put(enemy, -1500, 800, { angle: radians(0) });
  return { w, s, ally, enemy };
}

/** A world where ship 1, an ally of ship 0 or an enemy, has just launched fighters and fired. Neither ship is near the planet, nor the other. */
export function launched(id: string, allied: boolean) {
  const w = new Fight(
    weightless,
    seated([id, 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [OURS, allied ? OURS : THEIRS, THEIRS] }),
    { seed: 2 },
  );
  const [s, other, far] = w.ships;
  for (const [i, ship] of [s, other, far].entries()) put(ship, -1500 + i * 1500, 900, { angle: radians(0) });
  w.useAbility(other, 'secondary');
  w.useAbility(other, 'primary');
  return { w, s, other, drone: w.drones[0], shot: w.projectiles[0] };
}
