// When the computer pilot starts a buff: a ram, an evasive field, a dead stop or a boost.

import { fromDegrees, normAngle, times, turnIn, within, type Radians } from '../maths/angles.ts';
import type { Ship, World } from '../sim/world/world.ts';
import type { BuffAbility } from '../config/types.ts';
import type { Moving } from '../sim/space/motion.ts';
import { shipsToCome } from '../sim/world/fleets.ts';
import { isGuarded } from '../sim/ship/hull.ts';
import { aimAgainstDrift, speedAlong, turnToward } from '../sim/space/motion.ts';
import { burnEngine, flyOn, statMultiplier } from '../sim/ship/engine.ts';
import type { AbilityRules } from './rule.ts';
import { THRUST_CONE, type Situation } from './situation.ts';
import { guardLeft, topSpeed } from './weapons.ts';
import { beamOnMe, incoming } from './threats.ts';
import type { AIPilot } from './ai.ts';

/** Start an evasive buff when a shot is this many seconds from hitting: sooner than a shield (SHIELD_WARNING), since one may still get through it. */
const EVADE_WARNING = 0.4;
/** With no more of us than this left, a hard knock is the end of us, so we may as well make it count. */
const KAMIKAZE_CREW = 3;
/** Ram an enemy within this distance: from further off they have time to turn away, however well the charge is aimed. */
const RAM_DISTANCE = 520;
/** Step of the forecast of a charge: coarser than the simulation's own, which would be slow. */
const RAM_FORECAST_STEP = 0.05;
/** In a last charge: start the boost once the prow is this near to pointing at them. */
const KAMIKAZE_AIM = fromDegrees(12);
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
  // (A ram is for the ship itself, never for its decoy, which nothing bumps into: `distance` may be to that.)
  const gap = enemy ? pilot.world.arena.distance(s, enemy) : Infinity;
  // Already charging: keep the prow on where we'd meet them, whether or not another charge is ready.
  if (ab.ramDamage && s.buff?.ab === ab) {
    sit.thrustOverride = true;
    if (enemy) sit.ramHeading = chargeHeading(pilot.world, s, enemy);
    return false;
  }
  // With too few of us left to live through a hard knock, charge them, with or without the energy for the boost.
  if (enemy && !danger && gap <= RAM_DISTANCE && lastChargePays(pilot, ab, enemy, sit)) {
    sit.thrustOverride = true;
    sit.ramHeading = pilot.world.arena.bearing(s, enemy);
    return affordable && within(normAngle(sit.ramHeading - s.angle), KAMIKAZE_AIM);
  }
  if (!affordable) return false;
  if (ab.ramDamage) return !!enemy && !danger && gap <= RAM_DISTANCE && startsRam(pilot, ab, enemy, sit);
  if (ab.evadeChance) return incoming(pilot, EVADE_WARNING) || (guardLeft(s) < EVADE_WARNING && beamOnMe(pilot));
  if (ab.zeroVelocity) return sit.fallingIntoBody(1);
  if (danger) {
    sit.thrustOverride = true;
    return true;
  }
  return !!enemy && distance > BOOST_DISTANCE && sit.aimedWithin(BOOST_AIM);
}

/** Start a ram, if it would land: steer for the enemy from now on. */
function startsRam(pilot: AIPilot, ab: BuffAbility, enemy: Ship, sit: Situation): boolean {
  const charging: Ship = { ...pilot.ship, buff: { ab, t: ab.duration } };
  if (!chargeLands(pilot, charging, ab, enemy)) return false;
  sit.thrustOverride = true;
  sit.ramHeading = chargeHeading(pilot.world, charging, enemy);
  return true;
}

/** Which way a ship that burns at full speed has to point to run into a target that flies straight on: into its own drift. */
export function chargeHeading({ arena }: World, s: Ship, target: Moving): Radians {
  return aimAgainstDrift(arena.dx(s, target), arena.dy(s, target), s.vx - target.vx, s.vy - target.vy, topSpeed(s));
}

/** Would our ship, as it will be while it charges, hit this enemy, the turn to them included, hard enough to hurt before it runs out, if they only coast? */
function chargeLands(pilot: AIPilot, charging: Ship, ab: BuffAbility, enemy: Ship): boolean {
  const w = pilot.world,
    us = { ...charging },
    { x, y, vx, vy, r } = enemy,
    isShip = !pilot.isTransport(enemy),
    them = isShip ? { ...enemy } : { x, y, vx, vy, r }, // (a tear slows only ships)
    theyFall = isShip && !enemy.buff?.ab.ignoreGravity; // (a rock falls too, but hardly in this time)
  const turn = turnIn(times(us.cfg.turnRate, statMultiplier(us, 'turnMultiplier')), RAM_FORECAST_STEP),
    solid = w.solidBodies();
  for (let t = 0; t < ab.duration; t += RAM_FORECAST_STEP) {
    const heading = chargeHeading(w, us, them);
    us.angle = turnToward(us.angle, heading, turn);
    if (within(normAngle(heading - us.angle), THRUST_CONE)) burnEngine(w, us, us, RAM_FORECAST_STEP);
    flyOn(w, us, !ab.ignoreGravity, RAM_FORECAST_STEP);
    flyOn(w, them, theyFall, RAM_FORECAST_STEP);
    if (solid.some((b) => w.arena.touching(us, b))) return false;
    if (w.arena.touching(us, them)) return impactSpeed(w, us, them) >= w.game.collisions.minDamageSpeed;
  }
  return false;
}

/** How fast these two that touch run into each other. */
function impactSpeed({ arena }: World, us: Moving, them: Moving): number {
  const apart = arena.distance(us, them) || 1;
  return speedAlong(us, them, arena.dx(us, them) / apart, arena.dy(us, them) / apart);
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
