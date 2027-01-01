// What the computer pilot sees coming at its ship: shots, bombs, drones and beams.

import { autoTargets } from '../sim/beam/targets.ts';
import { angularRadius, degrees, fromDegrees, normAngle, toRadians, within } from '../maths/angles.ts';
import type { Ship, Projectile } from '../sim/world/world.ts';
import type { BeamAbility, ChannelAbility } from '../config/types.ts';
import { beamHalfWidth } from '../sim/space/beam-shape.ts';
import { courseOf, separationAfter, speedOf, speedToward, timeOfClosestApproach } from '../sim/space/motion.ts';
import { isPowered } from '../sim/abilities/use.ts';
import { isExposed, isLoose } from '../sim/world/bodies.ts';
import { arcsOnTo, behindSolidBody, trackedTarget } from '../sim/beam/targets.ts';
import { lightPasses } from '../sim/beam/beam.ts';
import { chasesDecoys } from '../sim/drone/drone.ts';
import { Ray } from '../sim/space/ray.ts';
import { sparesOwnerYet } from '../sim/projectile/bomb.ts';
import { hypot } from '../maths/trig.ts';
import { lasts, guardLeft, tripsFrom, burns, isBeam } from './weapons.ts';
import type { AIPilot } from './ai.ts';

/** A shot that would pass this close to our hull still counts as about to hit: neither of us flies perfectly straight. */
const NEAR_MISS_MARGIN = 12;
/** How many shots an enemy drone near us is worth, to an effector or any other area that clears the space around us: it keeps coming back. */
const DRONE_THREAT = 2;
/** Defend ourselves when a shot is this many seconds from hitting: a shield or a stroke of improbability first... */
export const SHIELD_WARNING = 0.3;
/** ...a jump out of its way (or back in time) at the last moment, which is all it needs. */
export const JUMP_WARNING = 0.2;
/** The enemy's beam is a threat when its nose is this near to pointing at us (or further off, if the beam sweeps or aims itself)... */
const BEAM_THREAT_AIM = fromDegrees(10);
/** ...and it is firing or charging already, or has the energy to and is ready within this many seconds. */
const BEAM_THREAT_TIME = 0.05;
/** One that its pilot lets go of may come at any moment once it is charged: it is a threat from this long before. */
const HELD_BEAM_WARNING = 0.15;
/** We are hunted (`beingSought`) when a homing or orbiting shot, or a mine that chases, is within this distance... */
const DECOY_SHOT_DISTANCE = 500;
/** ...or a drone worth drawing off within this one. */
const DECOY_DRONE_DISTANCE = 450;

/** Is any enemy shot or drone within `range` of us? */
export function hostileWithin(pilot: AIPilot, range: number): boolean {
  const w = pilot.world,
    s = pilot.ship;
  return (
    w.projectiles.some((p) => isLoose(p) && p.owner.side !== s.side && w.arena.distance(s, p) < range) ||
    w.drones.some((d) => isExposed(d) && d.owner.side !== s.side && w.arena.distance(s, d) < range)
  );
}

/** How much is coming at us within `radius`: one for each enemy shot (without those that our own shield will stop, or, if we want `toTurn` them, those on a chain, which nothing turns), DRONE_THREAT for each drone that isn't on a hull. */
export function threatsWithin(pilot: AIPilot, radius: number, toTurn = false): number {
  const w = pilot.world,
    s = pilot.ship;
  let threats = 0;
  for (const p of w.projectiles)
    if (
      isLoose(p) &&
      p.owner.side !== s.side &&
      w.arena.distance(s, p) < radius &&
      (toTurn ? !p.tether : !shieldStops(pilot, p))
    )
      threats++;
  for (const d of w.drones)
    if (isExposed(d) && d.owner.side !== s.side && w.arena.distance(s, d) < radius) threats += DRONE_THREAT;
  return threats;
}

/** Is something that hunts us (a homing or orbiting shot, a mine that chases, or a drone that isn't on us yet) close enough for a decoy to help? Not a leech: a decoy costs more than it saves us from one. */
export function beingSought(pilot: AIPilot): boolean {
  const w = pilot.world,
    s = pilot.ship;
  return (
    w.projectiles.some(
      (p) =>
        isLoose(p) &&
        p.owner.side !== s.side &&
        (p.homing || p.orbit || p.drift) &&
        w.arena.distance(s, p) < DECOY_SHOT_DISTANCE,
    ) ||
    w.drones.some(
      (d) =>
        d.owner.side !== s.side &&
        chasesDecoys(d) &&
        d.type !== 'leech' &&
        w.arena.distance(s, d) < DECOY_DRONE_DISTANCE,
    )
  );
}

/** Is a beam of any enemy we can see bearing on us, in range and able to fire? */
export function beamOnMe(pilot: AIPilot): boolean {
  return pilot.visibleEnemies().some((e) => beamOf(pilot, e));
}

/** Is a beam of this one? */
function beamOf(pilot: AIPilot, enemy: Ship): boolean {
  const w = pilot.world,
    s = pilot.ship;
  const distance = w.arena.distance(s, enemy);
  return (['primary', 'secondary'] as const).some((slot) => {
    const beam = enemy.cfg[slot];
    if (!isBeam(beam) && !burns(beam)) return false;
    const held = isBeam(beam) && beam.firesOnRelease; // it waits for a clear shot
    const hidden = (held || enemy.charging?.ab !== beam) && behindSolidBody(w, enemy, s, beam.range); // (one that is charging may come round the central body before it fires)
    const touches =
      !hidden &&
      distance <= enemy.r + beam.range + s.r &&
      beamBears(pilot, enemy, beam, distance) &&
      ((isBeam(beam) && beam.pierces) || !behindAShip(pilot, enemy, distance)); // it starts at the enemy's nose
    // (Lightning can also get to us from whatever it hits first.)
    if (!touches && !(isBeam(beam) && lightningFinds(pilot, enemy, beam))) return false;
    if (held) return enemy.charging?.ab === beam && enemy.charging.t <= HELD_BEAM_WARNING;
    if (enemy.charging?.ab === beam) return true;
    if (enemy.sweep?.ab === beam && !enemy.sweep.hit.has(s.id)) return true; // it hits each ship once, but the next sweep may follow at once
    if (enemy.status.shutdown > BEAM_THREAT_TIME || (beam.type === 'beam' && (enemy.spool || enemy.charging)))
      return false;
    return isPowered(w, enemy, slot) && enemy.cd[slot] <= BEAM_THREAT_TIME;
  });
}

/** Does another ship, which its beams don't pass through, cover the whole of ours, as this enemy sees us? */
function behindAShip(pilot: AIPilot, enemy: Ship, distance: number): boolean {
  const { arena, ships } = pilot.world,
    toUs = arena.bearing(enemy, pilot.ship),
    ours = angularRadius(pilot.ship.r, distance);
  return ships.some((o) => {
    if (o === pilot.ship || !o.alive || o.side === enemy.side || lightPasses(o)) return false;
    const d = arena.distance(enemy, o);
    return d < distance && within(normAngle(arena.bearing(enemy, o) - toUs), angularRadius(o.r, d) - ours);
  });
}

/** Would this beam, fired now, arc on to us from the first thing it hits? (Of one that sweeps, we judge only where the nose points.) */
function lightningFinds(pilot: AIPilot, enemy: Ship, beam: BeamAbility): boolean {
  const w = pilot.world;
  if (beam.autoAim && !beam.sweepArc && beam.chargeTime <= 0) {
    const targets = autoTargets(w, enemy, beam);
    return targets.some((target, i) =>
      arcsOnTo(
        w,
        enemy,
        pilot.ship,
        beam,
        w.arena.bearing(enemy, target),
        beam.width,
        new Set(targets.slice(0, i).map((t) => t.id)),
      ),
    ); // (it passes the shots that those before it hit)
  }
  return arcsOnTo(w, enemy, pilot.ship, beam, enemy.angle, beam.width);
}

/**
 * Would this beam, fired now from an enemy this far off, touch us? Most go where the enemy's nose points,
 * and one that sweeps, or tracks and has found nobody yet, covers its arc to each side of it. One that aims itself picks its own target, which may
 * be a shot or a drone of ours, with us in the way. (One that charges first does neither, as in `useAbility`.)
 */
function beamBears(pilot: AIPilot, enemy: Ship, beam: BeamAbility | ChannelAbility, distance: number): boolean {
  const { arena } = pilot.world,
    s = pilot.ship;
  const toUs = arena.bearing(enemy, s);
  const width = beam.width * Math.sqrt(enemy.charging?.ab === beam ? (enemy.charging.mult ?? 1) : 1); // the whole battery makes it wider, as in `fireChargedBeam`
  const touch = s.r + beamHalfWidth(beam.look, width, distance - enemy.r, beam.range);
  const hull = angularRadius(touch, Math.sqrt(Math.max(0, distance * distance - touch * touch))); // to the line that just touches us
  const instant = isBeam(beam) && beam.chargeTime <= 0 ? beam : null;
  if (instant?.autoAim && !instant.sweepArc) {
    return autoTargets(pilot.world, enemy, instant).some(
      (target) =>
        target === s ||
        (arena.distance(enemy, target) > distance && within(normAngle(arena.bearing(enemy, target) - toUs), hull)),
    );
  }
  const tracked = beam.type === 'channel' ? trackedTarget(pilot.world, enemy, beam) : null;
  if (tracked) return tracked.target === s || within(normAngle(toUs - enemy.angle - tracked.aim), hull);
  const arc = toRadians(degrees((instant?.sweepArc ?? (beam.type === 'channel' ? beam.trackArc : 0)) / 2));
  return within(normAngle(toUs - enemy.angle), Math.max(BEAM_THREAT_AIM, arc + hull));
}

/**
 * Is an enemy shot about to hit us within `t` seconds? A shot that is
 * closing on us but will pass wide of everything it could hurt us with
 * doesn't count, unless it steers. Nor does one that our own shield stops. A mine hits from as far off as it goes off,
 * and one that we would shoot down, if it is among `toShoot`, from as far off as the blast, storm or cloud it leaves can hurt us. (Then only those count.)
 * A bomb on a timer hits when it goes off, if we are still in its blast then: a shield raised sooner may not last until it.
 */
export function incoming(pilot: AIPilot, t: number, toShoot: readonly Projectile[] | null = null): boolean {
  const w = pilot.world,
    s = pilot.ship;
  for (const p of toShoot ?? w.projectiles) {
    if (!isLoose(p) || p.owner.side === s.side) continue;
    const dx = w.arena.dx(s, p),
      dy = w.arena.dy(s, p);
    const distance = hypot(dx, dy);
    if (p.fuse && p.lifetime && !toShoot) {
      const left = untilBlast(pilot, p);
      if (
        left < t &&
        !shieldStops(pilot, p) &&
        separationAfter(dx, dy, p.vx - s.vx, p.vy - s.vy, left) < s.r + p.r + harmReach(p)
      )
        return true;
      continue;
    }
    // Our velocity as the shot sees it: how fast the gap between us is closing.
    const closingSpeed = speedToward(s.vx - p.vx, s.vy - p.vy, dx, dy, Math.max(distance, 1));
    if (!(closingSpeed > 0 && (distance - s.r - (toShoot ? harmReach(p) : tripsFrom(p))) / closingSpeed < t)) continue;
    if (shieldStops(pilot, p)) continue;
    if (steers(p)) return true;
    // How near will it come, if we both keep going straight?
    const rvx = p.vx - s.vx,
      rvy = p.vy - s.vy;
    const when = timeOfClosestApproach(dx, dy, rvx, rvy);
    // Hardly moving relative to us and this close: it is as near as it will get.
    if (!Number.isFinite(when)) return true;
    if (separationAfter(dx, dy, rvx, rvy, Math.max(0, when)) < s.r + p.r + harmReach(p)) return true;
  }
  return false;
}

/** Is our own shield up, and will it still be when this shot has done all it can to us? (What works through a shield, a tether or a gravity well, it never stops.) */
export function shieldStops(pilot: AIPilot, p: Projectile): boolean {
  const { arena } = pilot.world,
    s = pilot.ship,
    guard = guardLeft(s);
  if (guard <= 0 || p.tether || p.well) return false;
  const dx = arena.dx(s, p),
    dy = arena.dy(s, p),
    distance = hypot(dx, dy);
  const closingSpeed = speedToward(s.vx - p.vx, s.vy - p.vy, dx, dy, Math.max(distance, 1));
  const arrival = p.fuse
    ? p.lifetime
      ? untilBlast(pilot, p)
      : Infinity
    : Math.max(0, distance - s.r - (sparesOwnerYet(pilot.world, p) ? p.triggerRadius : tripsFrom(p))) /
      Math.max(1, closingSpeed);
  return guard > arrival + (p.zone?.duration ?? 0) + (p.flak?.duration ?? 0); // a storm goes on for a while
}

/** In how many seconds this bomb on a timer goes off: when its time is up, or on the central body or a singularity if it flies into one first. */
export function untilBlast(pilot: AIPilot, p: Projectile): number {
  const { arena } = pilot.world,
    left = p.lifetime - p.age,
    speed = speedOf(p);
  if (!(speed > 0)) return left;
  const way = new Ray(arena, p.x, p.y, courseOf(p));
  return Math.min(
    left,
    ...pilot.world.solidBodies().map((b) => {
      const landing = (way.entry(b, b.r + p.r, speed * left) ?? Infinity) / speed;
      return lasts(b, landing) ? landing : left;
    }),
  );
}

/** Can this shot still turn toward us? Then where it is heading now says little about whether it will hit. */
export function steers(p: Projectile): boolean {
  return !!(p.homing || p.drift || p.orbit || p.returns);
}

/**
 * How far beyond its own edge a shot can hurt: the blast of a bomb, the
 * trigger distance of a mine, the storm, flak cloud or gravity well it will leave. For a
 * plain shot, just the margin we allow for neither of us flying dead straight.
 */
function harmReach(p: Projectile): number {
  return Math.max(
    NEAR_MISS_MARGIN,
    p.triggerRadius,
    p.explode?.radius ?? 0,
    p.zone?.radius ?? 0,
    p.flak?.radius ?? 0,
    p.well?.radius ?? 0,
  );
}
