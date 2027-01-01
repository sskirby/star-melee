// When the computer pilot starts a buff: a ram, an evasive field, a dead stop or a boost.

import { fromDegrees } from '../maths/angles.ts';
import type { Ship } from '../sim/sim.ts';
import type { BuffAbility } from '../config/types.ts';
import { shipsToCome } from '../sim/gates.ts';
import { isGuarded } from '../sim/damage.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { guardLeft } from './weapons.ts';
import { beamOnMe, incoming } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Start an evasive buff when a shot is this many seconds from hitting: sooner than a shield (SHIELD_WARNING), since one may still get through it. */
const EVADE_WARNING = 0.4;
/** With no more of us than this left, a hard knock is the end of us, so we may as well make it count. */
const KAMIKAZE_CREW = 3;
/** Ram an enemy within this distance: from further off the charge runs out first. */
const RAM_DISTANCE = 520;
/** Line up the prow for a ram only with this much more energy than it costs... */
const RAM_SPARE_ENERGY = 4;
/** ...and charge once it is this near to pointing at them. */
const RAM_AIM = fromDegrees(12);
/** Use a boost to catch an enemy further off than this... */
const BOOST_DISTANCE = 600;
/** ...when pointing this near the aim. */
const BOOST_AIM = fromDegrees(20);

export const buff: AbilityRules<BuffAbility> = {
  wasted: ({ ship: s }, ab, _, { guard, gap }) =>
    !!ab.ramDamage && s.buff?.ab !== ab && guard > gap / Math.max(1, s.cfg.maxSpeed * ab.maxSpeedMultiplier),
  want: (pilot, ab, sit, { affordable }) => wantBuff(pilot, ab, sit, affordable),
};

/** Start a buff (a ram, an evasive field, a dead stop or a boost)? Also steers a ram, through `sit`. */
function wantBuff(pilot: AIPilot, ab: BuffAbility, sit: Situation, affordable: boolean): boolean {
  const s = pilot.ship;
  const { enemy, distance, danger } = sit;
  // Already charging: keep the prow on the enemy, whether or not another charge is ready.
  if (ab.ramDamage && s.buff?.ab === ab) {
    sit.thrustOverride = sit.ramming = true;
    return false;
  }
  // With too few of us left to live through a hard knock, charge them, with or without the energy for the boost.
  if (enemy && !danger && distance <= RAM_DISTANCE && lastChargePays(pilot, ab, enemy, sit)) {
    sit.thrustOverride = sit.ramming = true;
    return affordable && sit.noseWithin(RAM_AIM);
  }
  if (!affordable) return false;
  if (ab.ramDamage) {
    // Line up the prow first (only when there's energy to spare), then charge.
    if (!enemy || danger || distance > RAM_DISTANCE) return false;
    if (s.energy >= ab.energyCost + RAM_SPARE_ENERGY) sit.ramming = true;
    return sit.noseWithin(RAM_AIM);
  }
  if (ab.evadeChance) return incoming(pilot, EVADE_WARNING) || (guardLeft(s) < EVADE_WARNING && beamOnMe(pilot));
  if (ab.zeroVelocity) return sit.fallingIntoBody(1);
  if (danger) {
    sit.thrustOverride = true;
    return true;
  }
  return !!enemy && distance > BOOST_DISTANCE && sit.aimedWithin(BOOST_AIM);
}

/** Is it time to die ramming this enemy? Only if that takes them along, or as the last of our side, with no more to come; not while there is a power-up to fetch. */
function lastChargePays(pilot: AIPilot, ab: BuffAbility, enemy: Ship, sit: Situation): boolean {
  const w = pilot.world,
    s = pilot.ship;
  if (
    !ab.kamikaze ||
    s.crew > KAMIKAZE_CREW ||
    sit.fetch ||
    pilot.isTransport(enemy) ||
    isGuarded(enemy) ||
    s.side === w.tasked
  )
    return false;
  return (
    enemy.crew <= ab.kamikaze ||
    !w.ships.some((o) => o.side === s.side && ((o !== s && o.alive) || shipsToCome(w, o) > 0))
  );
}
