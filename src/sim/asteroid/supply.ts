// Where asteroids come from and where they go: the fight's asteroid field
// (a belt or a shower, rolled in src/sim/world/theme.ts) decides where a new
// asteroid appears and how it moves; a shower's asteroids wrap round like everything
// else, and once they have, leave where nobody sees them go while new ones come
// in upwind; destroyed asteroids come back after a while if the
// config says so (in a shower too, at the upwind edge). Breaking asteroids up is in src/sim/asteroid/breaking.ts.

import type { GameConfig } from '../../config/types.ts';
import { FULL_TURN, degrees, radians, times, toRadians, turned } from '../../maths/angles.ts';
import { rampUp } from '../../maths/curves.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { speedOf } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import { isWhole } from '../world/bodies.ts';
import type { Asteroid, EveryField } from '../world/entities.ts';
import { unseen } from '../world/framing.ts';
import { MOST_ASTEROIDS } from '../world/hazard-level.ts';
import { beltReachAt } from '../world/theme.ts';
import type { AsteroidField } from '../world/theme.ts';
import type { World } from '../world/world.ts';
import { willHit } from './forecast.ts';

/** Keep a new asteroid at least this far from a ship's hull. */
const SHIP_CLEARANCE = 160;
/** Keep a new asteroid this far from the others already there. */
const ASTEROID_CLEARANCE = 20;
/** Seconds a new asteroid takes to grow in, or a shower asteroid to shrink away once it has wrapped and is out of sight. */
const FADE = 0.4;
/** At the start, a ship keeps at least this far from the belt's reach. */
const START_CLEARANCE = 100;
/** A ship that starts inside the belt is at least this many central-body radii from its centre. */
const START_MIN_BODY_RADII = 3;
/** Tries at finding a clear spot before taking the last one. */
const PLACE_TRIES = 30;
/** How asteroids fly in a config without a shower, when there is no belt either or no room for one. */
const PLAIN_SHOWER = { speed: [100, 150], spread: degrees(0) } as const;

/**
 * A new asteroid: at a given place and speed, or where the fight's asteroid
 * field puts one (placeAsteroid), at the start of the fight or arriving later.
 */
export function spawnAsteroid(world: World, at?: Moving & { r: number }, when: 'start' | 'later' = 'later'): Asteroid {
  const a = world.game.asteroids;
  const r = at?.r ?? (when === 'later' ? boulderRadius(world) : null) ?? world.rng.range(a.minRadius, a.maxRadius);
  const { x, y, vx, vy } = at ?? placeAsteroid(world, r, when);
  const hp = Math.max(1, Math.ceil(r * a.hpPerRadius * a.healthMultiplier));
  const ast: EveryField<Asteroid> = {
    id: world.nextId++,
    kind: 'asteroid',
    x,
    y,
    vx,
    vy,
    r,
    mass: a.density * r * r,
    hp,
    maxHp: hp,
    alive: true,
    carried: undefined,
    presence: 1,
    bending: undefined,
    sent: undefined,
    lapped: undefined,
    leaving: undefined,
  };
  world.add(world.asteroids, ast);
  return ast;
}

/**
 * Where a new asteroid of radius `r` goes and how fast it moves, for the
 * fight's asteroid field: at the start of the fight, or arriving later (a
 * shower's later asteroids come in at the upwind edge).
 */
export function placeAsteroid(world: World, r: number, when: 'start' | 'later'): Moving {
  const field = world.theme.asteroidField;
  if (field.layout === 'shower') return when === 'start' ? showerStart(world, r) : showerEntry(world, r);
  const belt = world.game.asteroids.layouts.belt;
  if (!belt) return showerStart(world, r); // the theme only rolls a belt when there is one
  return beltPlace(world, r, field, belt);
}

/** A spot in the belt's ring, clear of the ships and the other asteroids, on a near-circular orbit: all the same way round. */
function beltPlace(
  world: World,
  r: number,
  field: Extract<AsteroidField, { layout: 'belt' }>,
  belt: NonNullable<GameConfig['asteroids']['layouts']['belt']>,
): Moving {
  const rng = world.rng;
  let x = 0,
    y = 0;
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    const dist = field.radius + (rng() - 0.5) * belt.width;
    const th = rng() * FULL_TURN;
    x = world.centralBody.x + cos(th) * dist;
    y = world.centralBody.y + sin(th) * dist;
    if (clearSpot(world, { x, y, r })) break;
  }
  const dx = x - world.centralBody.x,
    dy = y - world.centralBody.y;
  const d = hypot(dx, dy);
  const v = Math.sqrt(world.GM / d) * rng.range(belt.orbitalFraction[0], belt.orbitalFraction[1]);
  return { x, y, vx: (-dy / d) * v * field.turn, vy: (dx / d) * v * field.turn };
}

/** How near and how far from the central body's centre the fight's belt can reach (see beltReachAt). Null for a shower. */
export function beltReach(world: World): { inner: number; outer: number } | null {
  const field = world.theme.asteroidField;
  if (field.layout !== 'belt' || !world.game.asteroids.layouts.belt) return null;
  return beltReachAt(world.game, field.radius);
}

/**
 * Where a ship starts: its configured spot, unless the belt reaches it. Then
 * it moves along the same line from the central body to just inside or just outside
 * the belt, whichever is nearer its spot and fits: inside means not too close
 * to the central body, and outside means still nearer the other ship through the
 * middle than round the arena's edges. `r` is the biggest hull in the fight,
 * so every ship is placed the same way, on the same side of the belt.
 */
export function startClearOfBelt(world: World, p: Point, r: number): Point {
  const reach = beltReach(world);
  if (!reach) return p;
  const { arena, centralBody: body } = world;
  const d = arena.distance(body, p),
    bearing = arena.bearing(body, p);
  if (d - r >= reach.outer + START_CLEARANCE || d + r <= reach.inner - START_CLEARANCE) return p;
  const inside = reach.inner - START_CLEARANCE - r,
    outside = reach.outer + START_CLEARANCE + r;
  const choices = [
    { at: inside, fits: inside >= body.r * START_MIN_BODY_RADII + r },
    { at: outside, fits: outside <= arena.toEdge(body, bearing) / 2 },
  ]
    .filter((c) => c.fits)
    .sort((a, b) => Math.abs(a.at - d) - Math.abs(b.at - d));
  // Neither fits (only in a tweaked config): inside if that is clear of the central body, else where configured.
  const at = choices[0]?.at ?? (inside > body.r + r ? inside : d);
  return arena.pointFrom(body, bearing, at);
}

/** Whether a new asteroid here would be clear of the ships, one to protect too, and of the other asteroids, also once it has grown in, if it flies at this `speed`. */
function clearSpot(world: World, asteroid: Point & { r: number }, speed = 0): boolean {
  const clearance = Math.max(SHIP_CLEARANCE, asteroid.r + speed * FADE + ASTEROID_CLEARANCE);
  return (
    world.ships.every((s) => !s.alive || world.arena.distance(s, asteroid) > clearance + s.r) &&
    world.wards.every((w) => world.arena.distance(w, asteroid) > clearance + w.r) &&
    world.asteroids.every((a) => !a.alive || !world.arena.touching(asteroid, a, ASTEROID_CLEARANCE))
  );
}

/** A shower asteroid's velocity: the shower's heading, strayed by up to its spread, at a speed in its range. */
function showerVelocity(world: World): { vx: number; vy: number } {
  const field = world.theme.asteroidField;
  const shower = world.game.asteroids.layouts.shower ?? PLAIN_SHOWER;
  const heading = field.layout === 'shower' ? field.heading : radians(0);
  const spread = toRadians(shower.spread);
  const [lo, hi] = shower.speed;
  const course = turned(heading, times(spread, world.rng() * 2 - 1));
  const speed = world.rng.range(lo, hi) * worse(world, world.theme.storm?.speed);
  return { vx: cos(course) * speed, vy: sin(course) * speed };
}

/** A shower at the start of a fight is already under way: asteroids anywhere clear of the central body and ships. */
function showerStart(world: World, r: number): Moving {
  const minDist = world.game.asteroids.spawnMinDistanceFromCentralBody + r;
  let p: Point = { x: 0, y: 0 };
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    p = world.arena.pointAt(world.rng(), world.rng());
    if (world.arena.distance(p, world.centralBody) > minDist && clearSpot(world, { ...p, r })) break;
  }
  return { ...p, ...showerVelocity(world) };
}

/**
 * A new shower asteroid coming in at the edge upwind: out of sight if any spot
 * there is, else anywhere on that edge clear of the central body, ships and asteroids.
 */
function showerEntry(world: World, r: number): Moving {
  const v = showerVelocity(world);
  let p: Point = { x: 0, y: 0 },
    clear: Point | null = null;
  for (let tries = 0; tries < PLACE_TRIES; tries++) {
    p = world.arena.entryPoint(v.vx, v.vy, world.rng(), world.rng());
    const asteroid = { ...p, r };
    if (world.arena.touching(asteroid, world.centralBody) || !clearSpot(world, asteroid, speedOf(v))) continue;
    if (hidden(world, asteroid)) return { ...p, ...v };
    clear ??= p;
  }
  return { ...(clear ?? p), ...v };
}

/** Whether an asteroid here is out of sight on every player's screen (see unseen in src/sim/world/framing.ts). */
function hidden(world: World, asteroid: Point & { r: number }): boolean {
  return unseen(world, asteroid);
}

/**
 * Move every asteroid. In a shower, an asteroid that goes over an edge wraps round
 * like anything else, but has passed through: once it is out of sight of every
 * player it shrinks away and is gone, and a new one grows in upwind. So the
 * shower keeps its heading, nobody sees an asteroid vanish, and none blinks in or
 * out where the seam is on screen.
 */
export function moveAsteroids(world: World): void {
  const shower = world.theme.asteroidField.layout === 'shower';
  const fade = world.dt / FADE;
  let arriving = 0;
  for (const a of world.asteroids) {
    const before = { x: a.x, y: a.y };
    world.integrate(a, { gravity: true });
    // One destroyed earlier in this step is not passing through: it respawns (or not) as any destroyed asteroid.
    if (!a.alive) continue;
    if (shower && world.arena.crossedEdge(before, a)) a.lapped = true;
    if (startLeaving(world, a)) arriving++;
    growOrShrink(a, fade);
  }
  // Each asteroid that passed through makes way for a new one upwind, at once
  // (unless fragments already make up the number).
  for (; arriving > 0 && inPlay(world) + world.asteroidRespawnTimers.length < asteroidsWanted(world); arriving--)
    arrive(world);
}

/** An asteroid that has passed through leaves, once nobody can see it go. Returns whether it has just begun to. */
function startLeaving(world: World, a: Asteroid): boolean {
  // (One that is marked as on its way to a ship to protect gets there.)
  if (!a.lapped || a.leaving || !hidden(world, a) || willHit(world, a)) return false;
  a.leaving = true;
  return true;
}

/** One that is leaving shrinks away and is gone, and a new one grows in. `fade`: how much of its size that takes in this step. */
function growOrShrink(a: Asteroid, fade: number): void {
  if (a.leaving) {
    a.presence -= fade;
    if (a.presence <= 0) a.alive = false;
  } else if (!isWhole(a)) a.presence = Math.min(1, a.presence + fade);
}

/** How many times as much of something there is by now, in a storm that has `most` times as much at its worst: 1 without one. */
function worse({ theme: { storm }, time }: World, most = 1): number {
  return storm ? 1 + (most - 1) * rampUp(time, storm.seconds) : 1;
}

/** How many asteroids there should be by now. */
function asteroidsWanted(world: World): number {
  const { asteroidCount, storm } = world.theme;
  return storm ? Math.min(MOST_ASTEROIDS, Math.round(asteroidCount * worse(world, storm.asteroids))) : asteroidCount;
}

/** The radius of the next asteroid to arrive if it is one of a storm's boulders, or null. */
export function boulderRadius({ theme: { storm }, time, rng }: World): number | null {
  return storm && rng() < storm.boulders.share * rampUp(time, storm.seconds)
    ? rng.range(...storm.boulders.radius)
    : null;
}

/** Asteroids that count toward the fight's number: alive, not on their way out of a shower, and not sent besides the others. */
const inPlay = (world: World): number => world.asteroids.filter((a) => a.alive && !a.leaving && !a.sent).length;

/** A new asteroid where the field puts one (a shower's at the upwind edge), growing in rather than popping up. */
function arrive(world: World): void {
  spawnAsteroid(world).presence = 0;
}

/**
 * Destroyed asteroids (shot, or into the central body) come back asteroids.respawnDelay
 * seconds later, if asteroids.respawn is on: where the field puts new ones, so
 * a shower's come in at the upwind edge. In a storm there are more to come, and they come sooner.
 */
export function replaceLostAsteroids(world: World): void {
  const cfg = world.game.asteroids;
  if (!cfg.respawn) return;
  const wanted = asteroidsWanted(world),
    delay = cfg.respawnDelay / worse(world, world.theme.storm?.asteroids);
  queueMissing(world, wanted, delay);
  for (let due = countDownRespawns(world); due > 0 && inPlay(world) < wanted; due--) arrive(world);
}

/** Every asteroid that is wanted and neither in play nor on its way is to arrive `delay` seconds from now. */
function queueMissing(world: World, wanted: number, delay: number): void {
  for (let i = inPlay(world) + world.asteroidRespawnTimers.length; i < wanted; i++)
    world.add(world.asteroidRespawnTimers, delay);
}

/** One step of the wait for the asteroids that are on their way. Returns how many are due. */
function countDownRespawns(world: World): number {
  const timers = world.asteroidRespawnTimers.map((t) => t - world.dt),
    waiting = timers.filter((t) => t > 0);
  world.asteroidRespawnTimers = waiting;
  return timers.length - waiting.length;
}
