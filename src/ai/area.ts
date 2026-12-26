// When the computer pilot sets off a field around its ship.

import type { Ship } from '../sim.ts';
import type { AreaAbility } from '../types.ts';
import { isGuarded } from '../sim/damage.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { threatsWithin } from './threats.ts';
import type { AIPilot } from '../ai.ts';

/** Turn a single shot around only with this share of the battery full; two are always worth it. */
const EFFECTOR_SPARE_ENERGY = 0.6;
/** Set off an area that clears the space around us when at least this many threats are inside the area. */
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
    return ab.subvert ? undefined : affordable && threatsWithin(pilot, ab.radius, true) >= AREA_THREATS;
  },
  wasted: (_, ab) => !!ab.status && !ab.push,
  want: (pilot, ab, sit, { affordable }) => affordable && wantArea(pilot, ab, sit),
};

/** Set off a field around us, with the energy for it? */
function wantArea(pilot: AIPilot, ab: AreaAbility, sit: Situation): boolean {
  const s = pilot.ship;
  const { enemy, distance } = sit;
  if (ab.status) return !!enemy && distance < ab.radius * AREA_STATUS_REACH + enemy.r;
  if (ab.throwsKnives && enemy && s.energy >= s.cfg.energy.max * KNIFE_ENERGY && wantKnives(pilot, enemy)) return true;
  // Turning shots around is worth it behind a shield too; clearing them away isn't.
  const threats = threatsWithin(pilot, ab.radius, !ab.subvert);
  if (threats >= AREA_THREATS || (ab.subvert && threats >= 1 && s.energy >= s.cfg.energy.max * EFFECTOR_SPARE_ENERGY)) return true;
  return (!ab.subvert || ab.push > 0) && !!enemy && !pilot.isTransport(enemy) && distance < ab.radius * AREA_PUSH_REACH + enemy.r;
}

/** Are enough knives circling us, and the enemy near enough for them to get to but not for them to go by themselves, to throw them all at once? */
function wantKnives(pilot: AIPilot, enemy: Ship): boolean {
  const w = pilot.world, s = pilot.ship, knives = w.projectiles.filter((p) => p.alive && p.owner === s && p.orbit && !p.launched);
  if (knives.length < KNIVES_TO_THROW || enemy.cloak > 0 || isGuarded(enemy)) return false;
  const { orbit, speed } = knives[0], gap = w.arena.distance(s, enemy);
  return gap > orbit!.strikeRange && gap < speed * (orbit!.strikeTime || Infinity) * KNIFE_REACH;
}
