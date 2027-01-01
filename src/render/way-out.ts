// Which way to burn to get out of the central body's well, for a ship too deep in it to climb straight up.
// Gravity near the body is many times stronger than any engine, but a burn mostly along the way the
// ship is circling builds up speed, and the ship spirals out.

import { angleOf, fromDegrees, times, turned, within, normAngle, type Radians } from '../maths/angles.ts';
import { clamp01, lerp } from '../maths/curves.ts';
import { pullPerDistance, speedOf } from '../sim/space/motion.ts';
import { engineThrust, flyOn } from '../sim/ship/engine.ts';
import { hypot } from '../maths/trig.ts';
import type { Ship, World } from '../sim/world/world.ts';

/**
 * How far to the side of straight up to burn: nearly sideways at the surface, more and more upward toward where the engine
 * beats gravity. A fixed 75 degrees is as quick from the surface, but leaves the slowest ships circling a big black hole halfway up.
 */
const SLANT_AT_SURFACE = 75;
const SLANT_AT_TOP = 30;
/** Circling slower than this (units a second), a ship can still go round either way. */
const CIRCLING = 40;

/** How much more than it needs to a ship must beat gravity by, or be coasting further out, before its arrow goes, so that the arrow doesn't flicker (a frame's positions are up to a step older than its speeds). */
const CLEARLY = 1.25;

/** Playing out a fall: its step, and the longest it is followed, in seconds. */
const FALL_STEP = 1 / 60;
const FALL_LONGEST = 10;

/** Halvings of a distance: enough to find it to within a fraction of a unit. */
const HALVINGS = 12;

/** A way round the central body: 1 is anticlockwise, -1 clockwise. */
export type Side = 1 | -1;

export interface WayOut {
  heading: Radians;
  side: Side;
}

/** What an arrow showed the last time: the side it sent the ship round, and whether it was there at all. */
export interface LastWay {
  side?: Side;
  shown: boolean;
}

/**
 * The way out for `s`, or null if it needs none: its engine beats gravity here, or it is already moving fast enough to
 * coast to where that is so without hitting the body. Null too while it is shut down and no key would do anything.
 * It keeps to the `last` side until it is clearly circling the other way.
 */
export function wayOut(world: World, s: Ship, last?: LastWay): WayOut | null {
  const body = world.centralBody;
  if (!s.alive || s.status.shutdown > 0 || s.buff?.ab.ignoreGravity) return null;
  const dx = world.arena.dx(body, s),
    dy = world.arena.dy(body, s),
    d = hypot(dx, dy);
  const thrust = engineThrust(world, s, d);
  if (!(thrust > 0)) return null;
  const margin = last?.shown ? CLEARLY : 1;
  if (!(d > 0)) return null;
  const spin = dx * s.vy - dy * s.vx; // distance times how fast it circles
  const surface = body.r + s.r,
    top = whereEngineWins(world, s, surface);
  if (d >= top && gravity(world, d) * margin <= thrust) return null;
  if (coastsClear(world, s, top * margin, surface * margin)) return null;
  const up = angleOf(dx, dy),
    side = circles(spin, d) ?? last?.side ?? noseSide(s, up);
  return { heading: turned(up, times(slantAt(d, surface, top), side)), side };
}

/** Which way round something `d` from the centre clearly circles, if it does. */
function circles(spin: number, d: number): Side | undefined {
  if (Math.abs(spin) <= CIRCLING * d) return undefined;
  return spin > 0 ? 1 : -1;
}

/** The side of straight `up` that the ship's nose points to. */
const noseSide = (s: Ship, up: Radians): Side => (normAngle(s.angle - up) >= 0 ? 1 : -1);

/** How far to the side of straight up to burn, `d` from the centre, between the surface and the `top`, where the engine wins. */
function slantAt(d: number, surface: number, top: number): Radians {
  const height = top > surface ? clamp01((d - surface) / (top - surface)) : 1;
  return fromDegrees(lerp(SLANT_AT_SURFACE, SLANT_AT_TOP, height));
}

/**
 * How far from the central body's centre `s`'s engine beats gravity from there on out. The engine is stronger further in
 * (the slingshot zone), so that can be nearer than where it would on its strength out of the zone. Round a heavy body, a
 * slow ship's engine may beat gravity in the middle of the zone and lose to it again at the edge: then only the outer place counts.
 */
function whereEngineWins(world: World, s: Ship, surface: number): number {
  let near = surface,
    far = Math.max(surface, Math.sqrt(world.GM / engineThrust(world, s, Infinity)));
  const edge = Math.max(surface, world.centralBody.r * (world.game.centralBody.slingshot?.radiusMultiplier ?? 0));
  if (gravity(world, edge) > engineThrust(world, s, edge)) near = edge;
  else if (engineThrust(world, s, surface) >= gravity(world, surface))
    return 0; // from anywhere
  else far = Math.min(far, edge);
  for (let i = 0; i < HALVINGS; i++) {
    const middle = (near + far) / 2;
    if (gravity(world, middle) > engineThrust(world, s, middle)) near = middle;
    else far = middle;
  }
  return far;
}

/** How hard the central body pulls this far from its centre. */
function gravity(world: World, d: number): number {
  return d * pullPerDistance(world.GM, d * d, world.game.physics.gravitySoftening);
}

/**
 * How far off the way out a burn still helps. It is wide because a slow ship close in circles faster than it can turn: held
 * to 20 degrees, the slowest ship took twice as long to get out of a sun, and never left the biggest black hole.
 */
const GOOD_ENOUGH = fromDegrees(60);

/** Whether `s` points near enough the way out for a burn to help. */
export function onTheWayOut(s: Ship, way: WayOut): boolean {
  return within(normAngle(way.heading - s.angle), GOOD_ENOUGH);
}

/** Whether `s` coasts out as far as `clear`, without passing nearer than `nearest` if it is still on its way in. */
function coastsClear(world: World, s: Ship, clear: number, nearest: number): boolean {
  const body = world.centralBody,
    ghost = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
  const height = () => {
    const dx = world.arena.dx(body, ghost),
      dy = world.arena.dy(body, ghost);
    return { d: hypot(dx, dy), climb: dx * ghost.vx + dy * ghost.vy, spin: dx * ghost.vy - dy * ghost.vx };
  };
  let at = height();
  // A ship falls faster than plain gravity takes it (flyOn), so its fall is played out. The climb is an ordinary orbit.
  for (let t = 0; at.climb < 0; t += FALL_STEP) {
    if (at.d < nearest || t > FALL_LONGEST) return false;
    flyOn(world, ghost, { gravity: true, seconds: FALL_STEP });
    at = height();
  }
  return furthestOut(world.GM, at.d, speedOf(ghost), at.spin) >= clear;
}

/** How far out something `d` from the centre coasts at `speed`: its orbit's furthest point. */
function furthestOut(gm: number, d: number, speed: number, spin: number): number {
  const energy = (speed * speed) / 2 - gm / d;
  if (energy >= 0) return Infinity;
  const p = (spin * spin) / gm,
    e = Math.sqrt(Math.max(0, 1 + (2 * energy * p) / gm));
  return (gm / (-2 * energy)) * (1 + e);
}
