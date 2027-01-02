// What a beam that aims itself goes for, and what gets in its way.

import type { BeamAbility, ChannelAbility } from '../../config/types.ts';
import { angularRadius, normAngle, radians, times, toRadians, turned } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { clamp } from '../../maths/util.ts';
import type { Point } from '../space/motion.ts';
import { clearLength, hullId, isCloaked, isExposed, isLoose, isSolidBody, structures } from '../world/bodies.ts';
import type { Asteroid, Projectile, Ship, Target } from '../world/entities.ts';
import { isNew } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { isBehindEscortShield } from '../ship/flagship-hull.ts';
import { arcs } from './arcs.ts';
import { beamHits, fromNose, sideOf, touches } from './beam.ts';
import type { BeamHit, BeamTarget } from './beam.ts';

/** Would a chain beam, fired now this way, arc on to `target` from whatever it hits first? It passes the projectiles that the beams it goes with have `hit`, and ends on an asteroid that they have. */
export function arcsOnTo(
  world: World,
  s: Ship,
  target: Point & { id: number },
  ab: BeamAbility,
  angle: Radians,
  hit: ReadonlySet<number> = new Set(),
): boolean {
  if (!ab.chain) return false;
  const ray = fromNose(world, s, angle),
    hits = beamHits(world, s, ab, ray, ab.width).filter(({ t }) => stillInWay(t, hit, ab)),
    first = hits[0];
  const isTarget = (t: object) => 'id' in t && t.id === target.id; // (the pilot has a stand-in for a transport)
  if (!first || isTarget(first.t) || (!isSolidBody(first.t) && hit.has(hullId(first.t)!))) return false;
  const from = isSolidBody(first.t) ? { ...ray.pointAt(first.at), r: 0 } : first.t;
  const passed = passedOver(hits, hit, ab);
  for (const next of arcs(world, s, from, ab.chain, passed)) if (isTarget(next)) return true;
  return false;
}

/** Does a beam still meet this, when the beams it goes with have `hit` these? */
const stillInWay = (t: BeamTarget, hit: ReadonlySet<number>, ab: BeamAbility): boolean =>
  isSolidBody(t) || (t.kind === 'asteroid' && !ab.pierces) || !hit.has(hullId(t)!);

/** What no arc goes to: what the beam goes through itself (of the `hits` in its way), or another has `hit`. */
function passedOver(hits: BeamHit[], hit: ReadonlySet<number>, ab: BeamAbility): Set<number> {
  const passed = new Set(hit);
  if (ab.pierces)
    for (const { t } of hits) {
      if (isSolidBody(t)) break;
      passed.add(hullId(t)!);
    }
  return passed;
}

/**
 * Would the central body or a singularity stop a beam that leaves the nose this way before it gets to this target? Only those count:
 * a beam breaks most asteroids at once, so firing at one that is in the way clears it.
 */
export function stopsOnSolidBody(
  world: World,
  s: Ship,
  target: Point & { r: number },
  range: number,
  angle: Radians,
): boolean {
  const ray = fromNose(world, s, angle),
    at = clearLength(world, ray, range);
  return at < range && at < (ray.entry(target, target.r, range) ?? ray.along(target)); // (level with one that it only grazes, as in beamHits)
}

/** Do the central body and singularities cover the whole of this target from the ship's beams, both edges of its hull as well as its middle? */
export function behindSolidBody(world: World, s: Ship, target: Point & { r: number }, range: number): boolean {
  const { arena } = world,
    distance = arena.distance(s, target),
    toMiddle = arena.bearing(s, target);
  const toEdge = angularRadius(target.r, Math.sqrt(Math.max(0, distance * distance - target.r * target.r)));
  return [-1, 0, 1].every((side) => stopsOnSolidBody(world, s, target, range, turned(toMiddle, times(toEdge, side))));
}

export function inRange(world: World, s: Ship, t: Target | null, range: number): boolean {
  return !!t && t.alive && !isCloaked(t) && world.arena.distance(s, t) <= range + t.r;
}

/**
 * What an auto-aimed laser fires at: the nearest enemy projectile, else the nearest drone, else the nearest ship, else the nearest platform.
 * One with a beam for every projectile (everyShot) fires at all the projectiles in range, nearest first. One with a beam for every asteroid
 * (everyAsteroid) fires at those as well, last (the computer pilot counts on that), but not at what a claw of its own side holds or one that a solid body would stop its beam short of.
 */
export function autoTargets(world: World, s: Ship, ab: BeamAbility): (Projectile | Target | Asteroid)[] {
  const inReach = <T extends Projectile | Target | Asteroid>(list: T[]): T[] => {
    const found: { t: T; d: number }[] = [];
    for (const t of list) {
      if (!t.alive || isNew(world, t) || sideOf(t) === s.side || isCloaked(t) || isBehindEscortShield(t)) continue;
      const d = world.arena.distance(s, t) - t.r;
      if (d <= ab.range) found.push({ t, d });
    }
    return found.sort((a, b) => a.d - b.d).map(({ t }) => t);
  };
  const projectiles = inReach(world.projectiles.filter(isLoose));
  const asteroids = ab.everyAsteroid
    ? inReach(world.solidAsteroids()).filter((a) => !stopsOnSolidBody(world, s, a, ab.range, world.arena.bearing(s, a)))
    : [];
  if (ab.everyShot && projectiles.length) return [...projectiles, ...asteroids];
  for (const list of [
    projectiles,
    inReach(world.drones.filter(isExposed)),
    inReach(world.ships),
    inReach(structures(world)),
  ])
    if (list.length) return [list[0], ...asteroids];
  return asteroids;
}

/** A held beam that burns is drawn as this unless its `look` says otherwise, so it hits as wide as one. */
export const HELD_LOOK = 'projector';

/**
 * What a held beam that tracks (trackArc) stays on, and how far off the nose that has it point (`aim`): the nearest
 * enemy ship or decoy that it can touch without leaving the arc, else the nearest of whatever else it can damage: a drone, a mine, a platform... Null if there is none.
 * (Something in between may still stop it.)
 */
export function trackedTarget(world: World, s: Ship, ab: ChannelAbility): { target: Target; aim: Radians } | null {
  if (!(ab.trackArc > 0)) return null;
  const half = times(toRadians(ab.trackArc), 0.5);
  let best: { target: Target; aim: Radians } | null = null,
    bestShip = false,
    bestD = Infinity;
  for (const t of world.hostileTargets(s)) {
    if (isCloaked(t) || isBehindEscortShield(t)) continue;
    const d = world.arena.distance(s, t),
      aim = aimWithin(world, s, t, half);
    if (!heldBeamTouches(world, s, t, ab, aim)) continue;
    const ship = passesForShip(t);
    if (bestShip && !ship) continue;
    if (ship === bestShip && d >= bestD) continue;
    best = { target: t, aim };
    bestShip = ship;
    bestD = d;
  }
  return best;
}

/** How far off the nose to point to be nearest to straight at this, going no more than `half` to either side. */
const aimWithin = (world: World, s: Ship, t: Point, half: Radians): Radians =>
  radians(clamp(normAngle(world.arena.bearing(s, t) - s.angle), -half, half));

/** Would the ship's held beam, pointed this far off its nose, touch that? */
const heldBeamTouches = (world: World, s: Ship, t: Target, ab: ChannelAbility, aim: Radians): boolean =>
  touches(fromNose(world, s, turned(s.angle, aim)), t, { look: ab.look ?? HELD_LOOK, range: ab.range }, ab.width);

/** A ship, or a decoy, which is taken for one. */
const passesForShip = (t: Target): boolean => t.kind === 'ship' || (t.kind === 'drone' && t.type === 'decoy');
