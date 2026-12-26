// A ship to protect (WorldOptions.ward): it stays where it is while its jump drive powers up, and rocks are sent at it from
// far off, one after another and faster and faster. Whoever is on its side shoots them, or knocks them off their course.
// Shots go past it and ships fly over it: only rocks hurt it. It jumps away once its side has lasted (src/sim/hold-out.ts),
// and if it is destroyed before that the battle is lost. `incoming` forecasts which rocks will hit it, and along which path:
// what the screen marks, and what the computer pilots go for.

import { FULL_TURN, radians, turned } from '../angles.ts';
import { lerp, rampUp } from '../curves.ts';
import { speedOf } from '../motion.ts';
import { unseen } from '../framing.ts';
import { cos, sin } from '../trig.ts';
import { destroyAsteroid } from './damage.ts';
import { SIZE } from './gates.ts';
import type { World } from '../sim.ts';
import type { Asteroid, Moving, Point, Ward } from '../entities.ts';
import type { ShipConfig, WardConfig } from '../types.ts';

/** `look`: the ship that it is. */
export interface WardPlan { side: number; spec: WardConfig; look: Ward['look'] }

/** How far round the central body it is from where its side starts. */
const ASIDE = 0.35;
/** The forecast: how far it looks ahead, in seconds, and how many steps of the simulation it takes at a time. */
export const LOOK_AHEAD = 11;
const STRIDE = 3;
/** Tries at finding a way for a rock to come, and how often its aim is put right by how far it would miss. */
const TRIES = 40, AIMS = 6;
/** They come at their fastest once this share of the time is over. */
const WORST_AT = 0.75;
/** With no way found, seconds until the next try. */
const TRY_AGAIN = 0.5;

/** What will hit the ward: in how many seconds, and where the rock is until then, from now on, every so often. */
export interface Incoming { rock: Asteroid; seconds: number; path: Point[] }

export function placeWard(world: World, { side, spec, look }: WardPlan): void {
  const { arena, centralBody: body, rng } = world, near = world.ships[Math.max(0, world.sides.indexOf(side))];
  const way = turned(arena.bearing(body, near), radians(rng() < 0.5 ? ASIDE : -ASIDE));
  world.add(world.wards, {
    id: world.nextId++, kind: 'ward', side, spec, look, ...arena.pointFrom(body, way, body.r + spec.height), vx: 0, vy: 0, r: spec.radius, mass: 0, alive: true,
    angle: way, hp: spec.hp, maxHp: spec.hp, next: spec.rocks.first,
  });
}

/** It was there to be protected, and it is gone, not by its own jump. */
export const wardLost = (world: World): boolean => !!world.ward && !world.wards.length && !world.held;

export function updateWards(world: World): void {
  for (const w of world.wards) {
    if (world.held) { jump(world, w); continue; }
    for (const a of world.solidAsteroids()) if (w.alive && !a.held && world.arena.touching(a, w)) strike(world, w, a);
    if (!w.alive || world.endTimer !== null) continue;
    w.next -= world.dt;
    if (w.next <= 0) w.next += sendRock(world, w) ? lerp(...w.spec.rocks.every, share(world)) : TRY_AGAIN;
  }
  world.wards = world.wards.filter((w) => w.alive);
}

/** How far along it is, from 0 to 1. The rocks come at their fastest from there on. */
const share = (world: World): number => rampUp(world.time, (world.holdOut?.seconds ?? 0) * WORST_AT);

/** The rock breaks up on it. */
function strike(world: World, w: Ward, a: Asteroid): void {
  destroyAsteroid(world, a, false);
  world.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
  w.hp -= a.r * w.spec.damagePerRadius;
  if (w.hp > 0) return;
  w.alive = false;
  world.emit({ type: 'explosion', x: w.x, y: w.y, size: w.r * 4, color: w.spec.color, what: 'ship' });
}

/** Its drive is ready. */
function jump(world: World, w: Ward): void {
  w.alive = false;
  const player = Math.max(0, world.sides.indexOf(w.side));
  world.add(world.gates, { id: world.nextId++, kind: 'gate', player, x: w.x, y: w.y, r: w.r * SIZE, t: 0 });
  world.emit({ type: 'gate', player, x: w.x, y: w.y });
}

/** One more rock on its way, from out of sight if there is such a way, aimed so that gravity brings it there. */
function sendRock(world: World, w: Ward): boolean {
  const { arena, rng } = world, { away, speed, radius, boulders } = w.spec.rocks;
  const r = rng.range(...(rng() < boulders.share ? boulders.radius : radius)), pace = rng.range(...speed);
  let seen: Moving | null = null;
  for (let tries = 0; tries < TRIES; tries++) {
    const from = arena.pointFrom(w, radians(rng() * FULL_TURN), away), at = aimed(world, w, from, r, pace);
    if (!at) continue;
    if (unseen(world, { ...at, r })) { arrive(world, at, r); return true; }
    seen ??= at;
  }
  if (seen) arrive(world, seen, r);
  return !!seen;
}

function arrive(world: World, at: Moving, r: number): void {
  world.spawnAsteroid({ ...at, r }).presence = 0;
}

/** How a rock has to fly from here to hit the ward, or null if none of the ways tried does. */
function aimed(world: World, w: Ward, from: Point, r: number, pace: number): Moving | null {
  const { arena } = world;
  let way = arena.bearing(from, w);
  for (let i = 0; i < AIMS; i++) {
    const at: Moving = { ...from, vx: cos(way) * pace, vy: sin(way) * pace }, { hits, miss } = forecast(world, w, { ...at, r });
    if (hits) return at;
    if (!miss) return null; // (something is in the way)
    // By as much as it went past, seen from where it starts.
    way = turned(way, radians(miss));
  }
  return null;
}

/**
 * Where a rock goes until it hits the ward. `miss`: if it doesn't, how far round to turn its way at the start to bring it
 * nearer. Null if it ends before that, on the central body or a singularity. (It knows nothing of what else could knock it about.)
 */
function forecast(world: World, w: Ward, rock: Moving & { r: number }): { hits: boolean; path: Point[]; seconds: number; miss: number | null } {
  const { arena } = world, dt = world.dt * STRIDE, solid = world.solidBodies(), ghost = { x: rock.x, y: rock.y, vx: rock.vx, vy: rock.vy };
  const path: Point[] = [{ x: rock.x, y: rock.y }];
  let nearest = Infinity, miss = 0, gone = 0;
  for (let seconds = 0; seconds < LOOK_AHEAD; seconds += dt) {
    world.integrate(ghost, true, dt);
    path.push({ x: ghost.x, y: ghost.y });
    gone += speedOf(ghost) * dt;
    const d = arena.distance(ghost, w);
    if (d < w.r + rock.r) return { hits: true, path, seconds: seconds + dt, miss: null };
    if (d < nearest) { nearest = d; miss = (ghost.vx * arena.dy(ghost, w) - ghost.vy * arena.dx(ghost, w)) / (Math.max(speedOf(ghost), 1) * Math.max(gone, 1)); }
    if (solid.some((b) => arena.distance(ghost, b) < b.r + rock.r)) return { hits: false, path, seconds, miss: null };
  }
  return { hits: false, path, seconds: LOOK_AHEAD, miss };
}

/** Every rock that will hit the ward as things are, soonest first. */
export function incoming(world: World): Incoming[] {
  const [w] = world.wards;
  if (!w || world.held || world.endTimer !== null) return [];
  return world.asteroids.flatMap((rock) => {
    if (!rock.alive || rock.leaving || rock.held) return [];
    const { hits, seconds, path } = forecast(world, w, rock);
    return hits ? [{ rock, seconds, path }] : [];
  }).sort((a, b) => a.seconds - b.seconds);
}

/** What the ward's look needs of a ship. */
export const lookOf = ({ id, model, radius }: ShipConfig): Ward['look'] => ({ id, model, radius });
