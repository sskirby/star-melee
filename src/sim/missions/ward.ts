// A ship to protect (WorldOptions.ward): it stays where it is while its jump drive powers up, and asteroids are sent at it from
// far off, one after another and faster and faster. Whoever is on its side shoots them, or knocks them off their course.
// Projectiles go past it and ships fly over it: only asteroids hurt it. It jumps away once its side has lasted (src/sim/missions/hold-out.ts),
// and if it is destroyed before that the fight is lost. `incoming` forecasts which asteroids will hit it, and along which path:
// what the screen marks, and what the computer pilots go for.

import type { ShipConfig } from '../../config/types.ts';
import { FULL_TURN, radians, turned } from '../../maths/angles.ts';
import { lerp, rampUp } from '../../maths/curves.ts';
import { cos, sin } from '../../maths/trig.ts';
import type { Moving, Point } from '../space/motion.ts';
import type { Asteroid, Ward } from '../world/entities.ts';
import { unseen } from '../world/framing.ts';
import { MOST_ASTEROIDS } from '../world/hazard-level.ts';
import type { WardPlan } from '../world/plans.ts';
import type { World } from '../world/world.ts';
import { destroyAsteroid } from '../asteroid/breaking.ts';
import { arrival, forecast } from '../asteroid/forecast.ts';
import type { Incoming } from '../asteroid/forecast.ts';
import { spawnAsteroid } from '../asteroid/supply.ts';
import { SIZE } from '../gates/gates.ts';
import { endHoldOut, holdOutTask } from './hold-out.ts';
import type { Task } from './task.ts';
import { NO_SIDE } from '../world/sides.ts';
import { shipNumber } from '../world/seats.ts';

/** How far round the central body it is from where its side starts. */
const ASIDE = 0.35;

/** Places looked at for an asteroid to come from, how many of them it is aimed from at most, and how often its aim is put right by how far it would miss. */
const PLACES = 40,
  TRIES = 8,
  AIMS = 6;
/** They come at their fastest once this share of the time is over. */
const WORST_AT = 0.75;
/** With no way found, seconds until the next try. */
const TRY_AGAIN = 0.5;

/** To hold out, with a ship to protect meanwhile. */
export const wardTask: Task = {
  ...holdOutTask,
  isIn: ({ ward }) => !!ward,
  wonBy: (world) => (wardLost(world) ? NO_SIDE : holdOutTask.wonBy(world)),
  hasFailed: wardLost,
  advance: (world) => {
    if (!wardLost(world)) endHoldOut(world);
  },
};

export function placeWard(world: World, { side, spec, look }: WardPlan): void {
  const { arena, centralBody: body, rng } = world,
    near = world.ships[Math.max(0, world.sides.indexOf(side))];
  const way = turned(arena.bearing(body, near), radians(rng() < 0.5 ? ASIDE : -ASIDE));
  world.add(world.wards, {
    id: world.nextId++,
    kind: 'ward',
    side,
    spec,
    look,
    ...arena.pointFrom(body, way, body.r + spec.height),
    vx: 0,
    vy: 0,
    r: spec.radius,
    mass: 0,
    alive: true,
    angle: way,
    hp: spec.hp,
    maxHp: spec.hp,
    next: spec.rocks.first,
  });
}

/** It was there to be protected, and it is gone, not by its own jump. */
export function wardLost(world: World): boolean {
  return !!world.ward && !world.wards.length && !world.decided;
}

/** One step of what there is to protect: asteroids strike it, more are sent at it, and it jumps away once it has been protected. */
export function advanceWards(world: World): void {
  for (const w of world.wards) {
    if (world.decided) {
      jump(world, w);
      continue;
    }
    for (const a of world.solidAsteroids())
      if (w.alive && !a.carried && world.arena.touching(a, w)) strike(world, w, a);
    if (!w.alive || world.endTimer !== null) continue;
    w.next -= world.dt;
    if (w.next <= 0) w.next += sendAsteroid(world, w) ? lerp(...w.spec.rocks.every, share(world)) : TRY_AGAIN;
  }
  for (const { id, x, y, r, alive } of world.wards) if (!alive) world.wardGone = { id, x, y, r };
  world.wards = world.wards.filter((w) => w.alive);
}

/** How far along it is, from 0 to 1. The asteroids come at their fastest from there on. */
const share = (world: World): number => rampUp(world.time, (world.holdOut?.seconds ?? 0) * WORST_AT);

/** The asteroid breaks up on it. */
function strike(world: World, w: Ward, a: Asteroid): void {
  destroyAsteroid(world, a, { canSplit: false });
  world.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
  w.hp -= a.r * w.spec.damagePerRadius;
  if (w.hp > 0) return;
  w.alive = false;
  world.emit({ type: 'explosion', x: w.x, y: w.y, size: w.r * 4, color: w.spec.color, what: 'ship' });
}

/** Its drive is ready. */
function jump(world: World, w: Ward): void {
  w.alive = false;
  const player = shipNumber(Math.max(0, world.sides.indexOf(w.side)));
  world.add(world.gates, { id: world.nextId++, kind: 'gate', player, x: w.x, y: w.y, r: w.r * SIZE, t: 0 });
  world.emit({ type: 'gate', player, x: w.x, y: w.y });
}

/** One more asteroid on its way, from out of sight if there is such a way, aimed so that gravity brings it there. */
function sendAsteroid(world: World, w: Ward): boolean {
  if (world.asteroids.length >= MOST_ASTEROIDS) return false;
  const { rng } = world,
    { speed, radius, boulders } = w.spec.rocks;
  const r = rng.range(...(rng() < boulders.share ? boulders.radius : radius)),
    pace = rng.range(...speed);
  for (const p of placesToTry(world, w, r)) {
    const at = aimed(world, w, p, r, pace);
    if (!at) continue;
    Object.assign(spawnAsteroid(world, { ...at, r }), { presence: 0, sent: true });
    return true;
  }
  return false;
}

/** Places, as far from the ward as asteroids come from, to try an asteroid of radius `r` from: those out of sight first. */
function placesToTry(world: World, w: Ward, r: number): Point[] {
  const { arena, rng } = world,
    { away } = w.spec.rocks;
  const from = Array.from({ length: PLACES }, () => arena.pointFrom(w, radians(rng() * FULL_TURN), away)),
    hidden = from.filter((p) => unseen(world, { ...p, r }));
  return [...hidden, ...from.filter((one) => !hidden.includes(one))].slice(0, TRIES);
}

/** How an asteroid has to fly from here to hit the ward, or null if none of the ways tried does. */
function aimed(world: World, w: Ward, from: Point, r: number, pace: number): Moving | null {
  const { arena } = world;
  let way = arena.bearing(from, w);
  for (let i = 0; i < AIMS; i++) {
    const at: Moving = { ...from, vx: cos(way) * pace, vy: sin(way) * pace },
      { hits, miss } = forecast(world, { ...at, r }, w);
    if (hits) return at;
    if (!miss) return null; // (something is in the way)
    // By as much as it went past, seen from where it starts.
    way = turned(way, radians(miss));
  }
  return null;
}

/** Every asteroid that will hit the ward as things are, soonest first. */
export function incoming(world: World): Incoming[] {
  return world.asteroids.flatMap((asteroid) => arrival(world, asteroid) ?? []).sort((a, b) => a.seconds - b.seconds);
}

/** What the ward's look needs of a ship. */
export const lookOf = ({ id, model, radius }: ShipConfig): Ward['look'] => ({ id, model, radius });
