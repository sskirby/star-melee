// What a projectile leaves where it ends: more projectiles, a storm, a cloud of flak (and what that does, as it does it at once), a singularity.

import { FULL_TURN, radians } from '../../maths/angles.ts';
import { hullId, isLoose, oncePerHull } from '../world/bodies.ts';
import type { HitBy, Projectile, Target, Zone } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { shootDown, hitByProjectile } from './hits.ts';
import { spawnProjectile } from './projectile.ts';

export const FLAK: HitBy = { look: 'flak', kinetic: true };

/** The enemy things in this zone: of a flagship, only what is nearest to its middle. */
export const targetsIn = (world: World, z: Zone): Target[] =>
  oncePerHull(
    world,
    z,
    world.hostileTargets(z.owner).filter((t) => world.arena.distance(z, t) <= z.radius + t.r),
  );

/**
 * A flak cloud's shrapnel: each enemy ship, drone and asteroid touching it is hit
 * once for the cloud's damage, and every enemy projectile in it is shot down.
 */
export function flakHits(world: World, z: Zone): void {
  if (z.damage) {
    for (const t of targetsIn(world, z)) {
      if (z.hit[hullId(t)!]) continue;
      z.hit[hullId(t)!] = true;
      world.damage(t, z.damage, { by: FLAK, from: z.owner });
    }
    for (const a of world.solidAsteroids()) {
      if (!a.alive || z.hit[a.id] || world.arena.distance(z, a) > z.radius + a.r) continue;
      z.hit[a.id] = true;
      damageAsteroid(world, a, z.damage);
    }
  }
  if (z.shredsProjectiles) {
    for (const q of world.projectiles) {
      if (isLoose(q) && q.owner.side !== z.owner.side && world.arena.distance(z, q) <= z.radius + q.r)
        shootDown(world, q);
    }
  }
}

export function burst(world: World, p: Projectile): void {
  const b = p.burst!;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: hitByProjectile(p) });
  for (let i = 0; i < b.count; i++) {
    const a = radians((i * FULL_TURN) / b.count + p.angle);
    spawnProjectile(world, p.owner, {
      x: p.x,
      y: p.y,
      angle: a,
      speed: b.speed,
      vx: p.vx,
      vy: p.vy,
      ab: {
        damage: b.damage,
        radius: 2.5,
        lifetime: b.lifetime,
        color: p.color,
        look: 'shard',
        gravity: p.gravity,
        mass: 0.1,
      },
      mult: p.mult,
      noFriendly: true,
    });
  }
}

/** A lingering zone (zone {radius, damagePerSecond, duration}) where the projectile stopped. */
export function openZone(world: World, p: Projectile): void {
  p.alive = false;
  const z = p.zone!;
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: p.owner,
    x: p.x,
    y: p.y,
    vx: 0,
    vy: 0,
    look: 'storm',
    radius: z.radius,
    dps: z.damagePerSecond * p.mult,
    damage: 0,
    shredsProjectiles: false,
    t: z.duration,
    duration: z.duration,
    acc: {},
    hit: {},
    color: p.color,
    alive: true,
  });
  world.emit({ type: 'zone', x: p.x, y: p.y, radius: z.radius, color: p.color });
}

/**
 * A flak shell bursts (flak {radius, damage, duration}): a cloud of shrapnel
 * hangs where it went off, hitting each enemy thing that touches it once and
 * shredding enemy projectiles. It hits whatever is already inside straight away.
 */
export function burstFlak(world: World, p: Projectile): void {
  p.alive = false;
  const f = p.flak!;
  const cloud: Zone = {
    id: world.nextId++,
    kind: 'zone',
    owner: p.owner,
    x: p.x,
    y: p.y,
    vx: 0,
    vy: 0,
    look: 'flak',
    radius: f.radius,
    dps: 0,
    damage: f.damage * p.mult,
    shredsProjectiles: true,
    t: f.duration,
    duration: f.duration,
    acc: {},
    hit: {},
    color: p.color,
    alive: true,
  };
  world.add(world.zones, cloud);
  world.emit({ type: 'flak', x: p.x, y: p.y, radius: f.radius, color: p.color });
  flakHits(world, cloud);
}

/** A singularity: a short-lived pocket of gravity where the charge stopped, round a small black hole. (It is there once all projectiles have had their go, or it would pull only at those that come after.) */
export function openWell(world: World, p: Projectile): void {
  const w = p.well!;
  p.alive = false;
  onceAllHaveActed(world, () =>
    world.add(world.wells, {
      id: world.nextId++,
      kind: 'well',
      owner: p.owner,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      r: w.coreRadius ?? 0,
      GM: w.strength,
      radius: w.radius,
      softening: w.softening ?? 40,
      t: w.duration,
      duration: w.duration,
      color: p.color,
      alive: true,
    }),
  );
  world.emit({ type: 'well', x: p.x, y: p.y, radius: w.radius, color: p.color });
}
