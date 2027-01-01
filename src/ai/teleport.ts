// When the computer pilot teleports, folds in behind an enemy, or takes the way back from a jump.

import { clamp } from '../maths/util.ts';
import { fromDegrees, normAngle, turned, times, toRadians, within, type Radians } from '../maths/angles.ts';
import type { Ship } from '../sim/world/world.ts';
import type { Ability, TeleportAbility } from '../config/types.ts';
import type { Point } from '../sim/space/motion.ts';
import { separationAfter, timeOfClosestApproach } from '../sim/space/motion.ts';
import { foldSpot } from '../sim/abilities/teleport.ts';
import { wayBackOf } from '../sim/field/tear.ts';
import { statMultiplier } from '../sim/ship/engine.ts';
import type { AbilityRules } from './rule.ts';
import type { Situation } from './situation.ts';
import { isWeapon, shotCost } from './weapons.ts';
import type { AIPilot } from './ai.ts';

/** Don't fold in behind an enemy until this long after the start, to give a person time to look up before the first hit. */
const FOLD_HOLD_BACK = 3;
/** Jump to an enemy only from beyond this distance (or well beyond where the jump would land us, if that is further): nearer, we may as well fly. */
const FOLD_MIN_DISTANCE = 500;
/** ...and with energy left over for this many shots of the main weapon once there. */
const FOLD_SHOTS_TO_SPARE = 2;
/** ...and only if this many seconds after landing... */
const FOLD_DRIFT_TIME = 1;
/** ...our drift would still have us within this many times the distance we like to fight at (or the jump's own distance, if longer), without hitting them on the way. */
const FOLD_DRIFT_RANGES = 1.5;
/** ...and only if we can line up with the enemy's heading, which is where our nose must point to have them ahead of us, to this near while the drive spools up. */
const FOLD_AIM = fromDegrees(12);
/** Teleport away once inside this share of the central body's safe distance: later than turning away, which may still work and is free... */
const TELEPORT_FALL_SHARE = 0.7;
/** ...or when down to this share of our crew with the enemy this close. */
const TELEPORT_LOW_CREW = 0.35;
const TELEPORT_ENEMY_DISTANCE = 320;

export const teleport: AbilityRules<TeleportAbility> = {
  // (The way back from a jump need leave no energy for a shot, and takes a new press as well.)
  first: (pilot, ab, sit, { slot, other }) =>
    wayBackOf(pilot.world, pilot.ship, ab) ? !pilot.ship.prev[slot] && wantWayBack(pilot, sit, other) : undefined,
  atTransport: (_, ab) => (ab.destination === 'behindEnemy' ? false : undefined),
  wasted: (_pilot, ab, _sit, { guard }) => ab.destination === 'behindEnemy' && guard > ab.spoolTime,
  want: (pilot, ab, sit, { slot, affordable, other }) =>
    affordable && !(ab.wayBack > 0 && pilot.ship.prev[slot]) && wantTeleport(pilot, ab, sit, other), // (one with a way back takes a new press)
};

/** Teleport, with the energy for it: in behind a distant enemy, or away from trouble? `other` is our other ability. */
function wantTeleport(pilot: AIPilot, ab: TeleportAbility, sit: Situation, other: Ability | undefined): boolean {
  const s = pilot.ship;
  const { enemy, distance } = sit;
  if (ab.destination === 'behindEnemy') return wantFold(pilot, ab, sit, other);
  if (sit.bodyDistance < sit.bodySafeDistance * TELEPORT_FALL_SHARE) return true;
  return !!enemy && s.crew < s.crewMax * TELEPORT_LOW_CREW && distance < TELEPORT_ENEMY_DISTANCE;
}

/** Jump in behind a distant enemy, with energy left for a few shots there? */
function wantFold(pilot: AIPilot, ab: TeleportAbility, sit: Situation, other: Ability | undefined): boolean {
  const { enemy, distance, danger } = sit;
  return (
    pilot.world.time >= FOLD_HOLD_BACK &&
    !!enemy &&
    !danger &&
    distance > Math.max(FOLD_MIN_DISTANCE, ab.behindDistance * FOLD_DRIFT_RANGES) &&
    pilot.ship.energy >= ab.energyCost + (other?.energyCost ?? 0) * FOLD_SHOTS_TO_SPARE &&
    foldsInWell(pilot, ab, enemy, sit.preferredRange)
  );
}

/**
 * If we folded in behind this enemy now, could we have our nose on them as we land, and would our own drift keep us near enough to fight
 * for a while, clear of the enemy and out of the central body? (A jump changes neither.) Counts on the enemy flying straight on while the drive spools up, and turning as it does now.
 */
function foldsInWell(pilot: AIPilot, ab: TeleportAbility, enemy: Ship, preferredRange: number): boolean {
  const w = pilot.world,
    s = pilot.ship;
  const then = { x: enemy.x, y: enemy.y };
  w.arena.shift(then, enemy.vx * ab.spoolTime, enemy.vy * ab.spoolTime);
  const facing = facingAfter(enemy, ab.spoolTime);
  if (!canTurnTo(s, facing, ab.spoolTime)) return false; // we'd land with our nose off the enemy
  const landing = foldSpot(w, s, then, facing, ab.behindDistance);
  if (!landing) return false; // too near the central body: the jump would go somewhere random
  const reach = Math.max(preferredRange, ab.behindDistance) * FOLD_DRIFT_RANGES;
  return staysNear(pilot, landing, enemy, then, reach) && !pilot.fallsIn(0, landing);
}

/** Can this ship have its nose this way, or as good as, in so many seconds? */
const canTurnTo = (s: Ship, facing: Radians, seconds: number): boolean =>
  within(
    normAngle(facing - s.angle),
    toRadians(times(s.cfg.turnRate, seconds * statMultiplier(s, 'turnMultiplier'))) + FOLD_AIM,
  );

/** From this landing, with the enemy at `then`: would our drift still have us within `reach` of them a while later, without hitting them on the way? */
function staysNear(
  { world: { arena }, ship: s }: AIPilot,
  landing: Point,
  enemy: Ship,
  then: Point,
  reach: number,
): boolean {
  const dx = arena.dx(landing, then),
    dy = arena.dy(landing, then),
    rvx = enemy.vx - s.vx,
    rvy = enemy.vy - s.vy;
  if (separationAfter(dx, dy, rvx, rvy, FOLD_DRIFT_TIME) > reach) return false;
  const closest = clamp(timeOfClosestApproach(dx, dy, rvx, rvy), 0, FOLD_DRIFT_TIME);
  return !(separationAfter(dx, dy, rvx, rvy, closest) < s.r + enemy.r);
}

/** Which way this enemy will face that many seconds from now, if it keeps turning as it does now. */
export function facingAfter(enemy: Ship, seconds: number): Radians {
  const turning = Number(!!enemy.prev.left) - Number(!!enemy.prev.right);
  return turned(
    enemy.angle,
    times(toRadians(enemy.cfg.turnRate), turning * statMultiplier(enemy, 'turnMultiplier') * seconds),
  );
}

/** Jump back to where we came from? Once there is no energy left to shoot with here, or if we fall. (The drive takes too long to get away from a shot.) */
function wantWayBack(pilot: AIPilot, sit: Situation, other: Ability | undefined): boolean {
  return sit.fromBody() || (isWeapon(other) && pilot.ship.energy < shotCost(other));
}
