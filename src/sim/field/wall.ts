// Light walls, and what breaks on them.

import type { Point } from '../space/motion.ts';
import { isExposed, isLoose, structures } from '../world/bodies.ts';
import type { Wall } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damageShip } from '../ship/hull.ts';
import { shootDown } from '../projectile/hits.ts';

/** Light walls whose time is up are gone. */
export function fadeSpentWalls(world: World): void {
  for (const w of world.walls) {
    w.t -= world.dt;
    if (w.t <= 0) w.alive = false;
  }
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
    if (w.alive) breakOnProjectile(world, w);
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

function breakOnProjectile(world: World, w: Wall): void {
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
    world.damage(d, w.damage, d.x, d.y, w.owner);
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
    world.damage(d, w.damage, d.x, d.y, w.owner);
    return;
  }
}
