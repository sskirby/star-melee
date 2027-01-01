// Lingering areas: psionic storms, flak clouds and light walls. Also when a singularity ends.

import { shootDown } from './projectiles.ts';
import { damage, damageShip, damageAsteroid, FIRE, FLAK } from './damage.ts';
import { isExposed, isLoose, living } from './common.ts';
import { structures } from './platforms.ts';
import type { World } from './sim.ts';
import { hullId, oncePerHull } from './flagship.ts';
import type { TearConfig } from '../config/abilities/maneuver.ts';
import type { TeleportAbility } from '../config/abilities/teleport.ts';
import type { Drone, Moving, Point, Projectile, Ship, Target, Wall, Zone } from './entities.ts';

/** Singularities whose time is up collapse. */
export function collapseSpentWells(world: World): void {
  for (const w of world.wells) {
    w.t -= world.dt;
    if (w.t <= 0) {
      w.alive = false;
      world.emit({ type: 'collapse', x: w.x, y: w.y, color: w.color });
    }
  }
  world.wells = living(world.wells);
}

/** Light walls whose time is up are gone. */
export function fadeSpentWalls(world: World): void {
  for (const w of world.walls) {
    w.t -= world.dt;
    if (w.t <= 0) w.alive = false;
  }
}

/** Lingering areas run down, and do their harm to what is in them. */
export function zonesTakeEffect(world: World): void {
  for (const z of world.zones) {
    z.t -= world.dt;
    if (z.t <= 0 || (z.look === 'fold' && !z.owner.alive)) {
      z.alive = false;
      continue;
    }
    if (z.look === 'fire') {
      scorch(world, z);
      continue;
    }
    if (z.damage || z.shredsShots) flakHits(world, z);
    if (z.dps) wearDown(world, z);
  }
  world.zones = world.zones.filter((z) => z.alive);
}

/** A field's damage per second, done to all in it a whole point at a time: `acc` keeps the rest for each. */
function wearDown(world: World, z: Zone): void {
  for (const t of within(world, z)) {
    const id = hullId(t)!,
      acc = (z.acc[id] ?? 0) + z.dps * world.dt;
    const whole = Math.floor(acc);
    z.acc[id] = acc - whole;
    if (whole > 0) damage(world, t, whole, t.x, t.y, z.owner);
  }
}

/** The enemy things in this field: of a flagship, only what is nearest to its middle. */
const within = (world: World, z: Zone): Target[] =>
  oncePerHull(
    world,
    z,
    world.hostileTargets(z.owner).filter((t) => world.arena.distance(z, t) <= z.radius + t.r),
  );

/**
 * A flak cloud's shrapnel: each enemy ship, drone and rock touching it is hit
 * once for the cloud's damage, and every enemy shot in it is shot down.
 */
export function flakHits(world: World, z: Zone): void {
  if (z.damage) {
    for (const t of within(world, z)) {
      if (z.hit[hullId(t)!]) continue;
      z.hit[hullId(t)!] = true;
      damage(world, t, z.damage, t.x, t.y, z.owner, FLAK);
    }
    for (const a of world.solidAsteroids()) {
      if (!a.alive || z.hit[a.id] || world.arena.distance(z, a) > z.radius + a.r) continue;
      z.hit[a.id] = true;
      damageAsteroid(world, a, z.damage);
    }
  }
  if (z.shredsShots) {
    for (const q of world.projectiles) {
      if (isLoose(q) && q.owner.side !== z.owner.side && world.arena.distance(z, q) <= z.radius + q.r)
        shootDown(world, q);
    }
  }
}

/** Seconds between two burns of a ship that stays in fire, however much of it there is. */
const BURN_EVERY = 0.3;

/** The fire a hot exhaust left: it burns the enemy ships in it again and again, and each drone once. */
export function scorch(world: World, z: Zone): void {
  for (const t of within(world, z)) {
    const s = t.kind === 'part' ? t.owner : t;
    if (s.kind === 'ship') {
      if (s.burnCooldown) continue;
      s.burnCooldown = BURN_EVERY;
    } else if (z.hit[t.id]) continue;
    z.hit[t.id] = true;
    damage(world, t, z.damage, t.x, t.y, z.owner, FIRE);
  }
}

/** Seconds a tear takes to close, also when a newer one takes its place. */
export const TEAR_CLOSES = 0.35;

/** Tear spacetime open where the ship is. The oldest of its tears closes if there would be too many. */
export function tearOpen(world: World, s: Ship, tear: TearConfig): void {
  const open = world.zones.filter((z) => z.pace !== undefined && z.owner === s && z.t > TEAR_CLOSES);
  for (const z of open.slice(0, Math.max(0, open.length + 1 - tear.most))) z.t = TEAR_CLOSES;
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    x: s.x,
    y: s.y,
    vx: 0,
    vy: 0,
    look: 'tear',
    radius: tear.radius,
    dps: 0,
    damage: 0,
    shredsShots: false,
    pace: tear.pace,
    t: tear.duration,
    duration: tear.duration,
    acc: {},
    hit: {},
    color: tear.color,
    alive: true,
  });
}

/** How much wider than the ship the mark of its way back is. */
const WAY_BACK_SIZE = 1.5;

/** The place that this ship may still jump back to with this ability (wayBack), if there is one. */
export const wayBackOf = (world: World, s: Ship, ab: TeleportAbility): Zone | undefined =>
  ab.wayBack > 0 ? world.zones.find((z) => z.alive && z.look === 'fold' && z.owner === s) : undefined;

/** Leave a way back open here for a while, in place of any other. */
export function openWayBack(world: World, s: Ship, at: Point, ab: TeleportAbility): void {
  for (const z of world.zones) if (z.look === 'fold' && z.owner === s) z.alive = false;
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    x: at.x,
    y: at.y,
    vx: 0,
    vy: 0,
    look: 'fold',
    radius: s.r * WAY_BACK_SIZE,
    dps: 0,
    damage: 0,
    shredsShots: false,
    t: ab.wayBack,
    duration: ab.wayBack,
    acc: {},
    hit: {},
    color: ab.color,
    alive: true,
  });
}

/** What share of its speed a body moves at: less than 1 for a ship, shot or drone in an enemy's tear. Two tears in one place slow it no more than the slower. */
export function paceOf(world: World, e: Moving & { kind?: string }): number {
  let pace = 1;
  if (!world.zones.length) return pace;
  if (e.kind !== 'ship' && e.kind !== 'projectile' && e.kind !== 'drone') return pace;
  const side = e.kind === 'ship' ? (e as Ship).side : (e as Projectile | Drone).owner?.side;
  if (side === undefined) return pace; // a forecast's stand-in
  for (const z of world.zones)
    if (z.pace !== undefined && z.pace < pace && z.owner.side !== side && world.arena.distance(z, e) <= z.radius)
      pace = z.pace;
  return pace;
}

/** Distance from a body to a wall segment, across the wrap. */
export function wallDist(world: World, w: Wall, e: Point): number {
  return world.arena.distanceToSegment(e, w, w.dx, w.dy);
}

/** Seconds between two hits of a ship that flies through a wall. */
const WALL_HIT_EVERY = 0.4;

export function collideWalls(world: World): void {
  for (const w of world.walls) {
    if (w.alive) breakOnShip(world, w);
    if (w.alive) breakOnShot(world, w);
    if (w.alive) breakOnDrone(world, w);
    if (w.alive) breakOnStructure(world, w);
  }
}

/** An enemy ship that flies into a wall breaks it, and loses crew unless a wall has just hit it. */
function breakOnShip(world: World, w: Wall): void {
  for (const s of world.ships) {
    if (!s.alive || s.side === w.owner.side || wallDist(world, w, s) > s.r) continue;
    w.alive = false;
    if (s.wallHitCooldown > 0) return;
    s.wallHitCooldown = WALL_HIT_EVERY;
    const at = world.arena.nearestOnSegment(s, w, w.dx, w.dy);
    damageShip(world, s, w.damage, at.x, at.y, null, undefined, false, w.owner);
    world.emit({ type: 'impact', x: s.x, y: s.y, color: w.color });
    return;
  }
}

function breakOnShot(world: World, w: Wall): void {
  for (const p of world.projectiles) {
    if (!isLoose(p) || p.owner.side === w.owner.side || wallDist(world, w, p) > p.r + 2) continue;
    w.alive = false;
    shootDown(world, p);
    return;
  }
}

function breakOnDrone(world: World, w: Wall): void {
  for (const d of world.drones) {
    if (!isExposed(d) || d.owner.side === w.owner.side || wallDist(world, w, d) > d.r) continue;
    w.alive = false;
    damage(world, d, w.damage, d.x, d.y, w.owner);
    return;
  }
}

/** A platform, or a part of a flagship, that a wall runs into. */
function breakOnStructure(world: World, w: Wall): void {
  for (const d of structures(world)) {
    if (!d.alive || d.side === w.owner.side || wallDist(world, w, d) > d.r) continue;
    w.alive = false;
    if (d.kind === 'part') {
      // (a hull flies through a wall like any other ship)
      if (d.owner.wallHitCooldown > 0) return;
      d.owner.wallHitCooldown = WALL_HIT_EVERY;
    }
    damage(world, d, w.damage, d.x, d.y, w.owner);
    return;
  }
}
