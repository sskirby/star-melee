// When the computer pilot sets off a field around its ship.

import type { Projectile, Ship } from '../sim/world/world.ts';
import type { AreaAbility } from '../config/types.ts';
import { isGuarded } from '../sim/ship/hull.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { threatsWithin } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Set off an area that clears the space around us when at least this many threats are inside the area. (One that turns shots around is worth it for a single one, unless knives circle us that it may throw away.) */
const AREA_THREATS = 2;
/** It throws the knives that circle it at an enemy out of their reach once it has this many... */
const KNIVES_TO_THROW = 5;
/** ...and the enemy is within this share of how far they can fly. */
const KNIFE_REACH = 0.6;
/** It does so only with this share of its battery full, as it has to make new ones after that. */
const KNIFE_ENERGY = 0.85;
/** Set off an area that disables the enemy's ship once it is inside this share of the radius, so that it doesn't slip out... */
const AREA_STATUS_REACH = 0.9;
/** ...and one that pushes the enemy away only from nearer still, where the push is worth its energy. */
const AREA_PUSH_REACH = 0.8;

export const area: AbilityRules<AreaAbility> = {
  atTransport: (pilot, ab, { affordable }) => {
    if (ab.status) return false;
    return ab.subvert ? undefined : affordable && threatsWithin(pilot, ab.radius) >= AREA_THREATS;
  },
  want: (pilot, ab, sit, { affordable }) => affordable && wantArea(pilot, ab, sit),
};

/** Set off a field around us, with the energy for it? */
function wantArea(pilot: AIPilot, ab: AreaAbility, sit: Situation): boolean {
  const s = pilot.ship;
  const { enemy, distance } = sit;
  if (ab.status) {
    const { kind } = ab.status; // (measured to the ships themselves: `distance` may be to a decoy, on which it is lost)
    return pilot
      .visibleEnemies()
      .some(
        (e) =>
          e.status[kind] <= 0 &&
          (ab.push > 0 || !isGuarded(e)) &&
          pilot.world.arena.distance(s, e) < ab.radius * AREA_STATUS_REACH + e.r,
      );
  }
  if (ab.throwsKnives && enemy && s.energy >= s.cfg.energy.max * KNIFE_ENERGY && wantKnives(pilot, enemy)) return true;
  // Turning shots around is worth it behind a shield too; clearing them away isn't.
  const threats = threatsWithin(pilot, ab.radius, ab.subvert);
  if (threats >= (ab.subvert && !(ab.throwsKnives && circlingKnives(pilot).length) ? 1 : AREA_THREATS)) return true;
  return (
    (!ab.subvert || ab.push > 0) &&
    !!enemy &&
    !pilot.isTransport(enemy) &&
    distance < ab.radius * AREA_PUSH_REACH + enemy.r
  );
}

/** The knives that circle our ship. */
const circlingKnives = ({ world, ship }: AIPilot): Projectile[] =>
  world.projectiles.filter((p) => p.alive && p.owner === ship && p.orbit && !p.launched);

/** Are enough knives circling us, and the enemy near enough for them to get to but not for them to go by themselves, to throw them all at once? */
function wantKnives(pilot: AIPilot, enemy: Ship): boolean {
  const w = pilot.world,
    s = pilot.ship,
    knives = circlingKnives(pilot);
  if (knives.length < KNIVES_TO_THROW || enemy.cloak > 0 || isGuarded(enemy)) return false;
  const { orbit, speed } = knives[0],
    gap = w.arena.distance(s, enemy);
  return gap > orbit!.strikeRange && gap < speed * (orbit!.strikeTime || Infinity) * KNIFE_REACH;
}
