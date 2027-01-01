// How things move: speed, heading, steering and gravity's falloff, as named
// pieces the simulation's steps are written with. Pure numbers in, numbers out
// (or one body changed in place); only `pointAheadAndLeft` allocates.

//
// The short names used here and through the simulation come in pairs, the x
// and y parts of one arrow:
//   vx, vy    velocity: how far a body moves each second.
//   dx, dy    "delta": the arrow from one thing to another, the short way round
//             the arena. Its length (hypot(dx, dy)) is the distance, d.
//   nx, ny    "normal": a direction, an arrow exactly one unit long, usually
//             dx / d and dy / d. In a collision it lies along the line between
//             the two centres, which is the line they bounce along.
//   rvx, rvy  "relative velocity": one body's velocity minus another's, how
//             the first moves as seen from the second.
// And r is a radius.

import { angleOf, normAngle, radians } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import type { Arena } from './arena.ts';

/** How fast a body is going. */
export function speedOf(e: Pick<Moving, 'vx' | 'vy'>): number {
  return hypot(e.vx, e.vy);
}

/** The direction a body is travelling in (not where its nose points). */
export function courseOf(e: Pick<Moving, 'vx' | 'vy'>): Radians {
  return angleOf(e.vx, e.vy);
}

/** Send a body off in `heading` at `speed`, replacing whatever velocity it had. */
export function setCourse(e: Moving, heading: Radians, speed: number): void {
  e.vx = cos(heading) * speed;
  e.vy = sin(heading) * speed;
}

/** Turn the way a body travels by `angle`, at the speed it has. */
export function turnCourse(e: Moving, angle: Radians): void {
  const { vx, vy } = e,
    c = cos(angle),
    s = sin(angle);
  e.vx = vx * c - vy * s;
  e.vy = vx * s + vy * c;
}

/** Where you get from a point, facing `heading`, by going so far ahead and then so far to the left: a muzzle on a ship, say. (Not wrapped round the arena.) */
export function pointAheadAndLeft(from: Point, heading: Radians, ahead: number, left: number): Point {
  const c = cos(heading),
    s = sin(heading);
  return { x: from.x + ahead * c - left * s, y: from.y + ahead * s + left * c };
}

/** Slow a body down to `cap` if it is going faster, keeping its direction. */
export function limitSpeed(e: Moving, cap: number): void {
  const speed = speedOf(e);
  if (speed > cap) {
    e.vx *= cap / speed;
    e.vy *= cap / speed;
  }
}

/** `heading` turned toward `want` the short way round, by at most `maxTurn`. */
export function turnToward(heading: Radians, want: Radians, maxTurn: Radians): Radians {
  return radians(heading + clamp(normAngle(want - heading), -maxTurn, maxTurn));
}

/**
 * Inverse-square pull, softened so it stays finite at the centre. Multiply the
 * offset to the mass by this to get the acceleration toward it.
 */
export function pullPerDistance(gm: number, distanceSquared: number, softening: number): number {
  const s2 = distanceSquared + softening * softening;
  return gm / (s2 * Math.sqrt(s2));
}

/** One over a body's mass: how much a push moves it. 0 for something that can't be moved. */
export function inverseMass(e: { mass: number }): number {
  return e.mass > 0 && Number.isFinite(e.mass) ? 1 / e.mass : 0;
}

/**
 * How fast `a` is moving relative to `b` along the direction (nx, ny), which
 * must be one unit long. With (nx, ny) pointing from a to b, positive means
 * a is closing on b.
 */
export function speedAlong(a: Moving, b: Moving, nx: number, ny: number): number {
  return (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
}

/**
 * Change a body's velocity by `amount` in the direction (nx, ny); backwards when
 * negative. Every push in the simulation goes through here: thrust, gravity,
 * bounces, blasts, tractor beams and recoil.
 */
export function kick(e: Moving, nx: number, ny: number, amount: number): void {
  e.vx += nx * amount;
  e.vy += ny * amount;
}

/**
 * Move two bodies `distance` further apart along (nx, ny), which points from a
 * to b: a goes back by its share of the distance and b forward by its own.
 * A negative distance draws them together.
 */
export function moveApart(
  arena: Arena,
  a: Moving,
  b: Moving,
  nx: number,
  ny: number,
  distance: number,
  shareA: number,
  shareB: number,
): void {
  arena.shift(a, -nx * distance * shareA, -ny * distance * shareA);
  arena.shift(b, nx * distance * shareB, ny * distance * shareB);
}

/**
 * How fast something moving at (vx, vy) is getting closer to a point that lies
 * (dx, dy) away, `distance` being the length of that arrow. Negative when it
 * is moving away.
 */
export function speedToward(vx: number, vy: number, dx: number, dy: number, distance: number): number {
  return (vx * dx + vy * dy) / distance;
}

/**
 * Which way to shoot from something moving at (vx, vy), whose projectiles leave at `speed` on top of that, so that
 * the projectile flies along (dx, dy): into the drift, by just enough to cancel it. Moving sideways faster than
 * the projectile leaves, it can't be cancelled, and this is square on against it.
 */
export function aimAgainstDrift(dx: number, dy: number, vx: number, vy: number, speed: number): Radians {
  const distance = hypot(dx, dy);
  if (distance === 0) return angleOf(dx, dy);
  const nx = dx / distance,
    ny = dy / distance;
  const across = clamp((vx * ny - vy * nx) / speed, -1, 1); // the part of the projectile's own speed spent on it, to the left
  const along = Math.sqrt(1 - across * across);
  return angleOf(nx * along - ny * across, ny * along + nx * across);
}

/**
 * Seconds until two things pass closest to each other, if both keep going
 * straight: (dx, dy) is the arrow from the first to the second and (rvx, rvy)
 * the second's velocity relative to the first. Negative when they have already
 * passed; Infinity when they are hardly moving relative to each other.
 */
export function timeOfClosestApproach(dx: number, dy: number, rvx: number, rvy: number): number {
  const relativeSpeedSquared = rvx * rvx + rvy * rvy;
  if (relativeSpeedSquared < 1) return Infinity;
  return -(dx * rvx + dy * rvy) / relativeSpeedSquared;
}

/**
 * Seconds until something that leaves now, straight and at `speed`, can meet a target that keeps going straight:
 * (dx, dy) is the arrow to it now and (rvx, rvy) its velocity, less what the thing that leaves already has of its own.
 * It starts `ahead` of us on its way, as a projectile does from a muzzle. For a target that is never caught, the time to where it is now.
 */
export function timeToMeet(dx: number, dy: number, rvx: number, rvy: number, speed: number, ahead = 0): number {
  const c = dx * dx + dy * dy - ahead * ahead;
  if (c <= 0) return 0; // it is at the muzzle already
  // |d + rv t| = ahead + speed t: a t^2 + 2 b t + c = 0, of which this is the first root to come, if any does.
  const a = rvx * rvx + rvy * rvy - speed * speed,
    b = dx * rvx + dy * rvy - ahead * speed;
  const root = b * b - a * c,
    t = root < 0 ? -1 : c / (Math.sqrt(root) - b);
  return t >= 0 && t < Infinity ? t : (hypot(dx, dy) - ahead) / speed;
}

/** How far apart those two things will be `seconds` from now. */
export function separationAfter(dx: number, dy: number, rvx: number, rvy: number, seconds: number): number {
  return hypot(dx + rvx * seconds, dy + rvy * seconds);
}

/** Anything with a place and a velocity. */
export interface Point {
  x: number;
  y: number;
}
export interface Moving extends Point {
  vx: number;
  vy: number;
}
