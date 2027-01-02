// Blinks and dives: a ship that is somewhere else at once, or goes through what is in its way.

import type { BlinkAbility } from '../../config/types.ts';
import { Ray } from '../space/ray.ts';
import { hullId, isLoose } from '../world/bodies.ts';
import type { Asteroid, Projectile, Ship, Target } from '../world/entities.ts';
import { onceAllHaveActed, withAttacks } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { shootDown } from '../projectile/hits.ts';
import { teleportTo } from './teleport.ts';

export function blink(world: World, s: Ship, ab: BlinkAbility): void {
  const from = { x: s.x, y: s.y };
  const reach = blinkReach(world, s, ab.distance);
  const landing = reach === null ? null : world.arena.pointFrom(s, s.angle, reach);
  if (ab.pathDamage) {
    const path = new Ray(world.arena, s.x, s.y, s.angle),
      length = reach ?? 0;
    const strike = () => dive(world, s, ab, path, length);
    withAttacks(world, strike);
  }
  if (landing) teleportTo(s, landing);
  if (ab.invulnerableTime) s.invuln = ab.invulnerableTime;
  world.emit({ type: 'teleport', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
}

/** How far ahead a blink of `distance` takes the ship: never into the central body or a singularity, so it keeps going until clear of it. Null if it finds nowhere to land. */
function blinkReach(world: World, s: Ship, distance: number): number | null {
  let d = distance;
  for (let i = 0; i < 20; i++) {
    if (world.clearOfSolidBodies(world.arena.pointFrom(s, s.angle, d), s.r + 10)) return d;
    d += 40;
  }
  return null;
}

/**
 * A dive (blink with pathDamage): everything the ship passes through on the
 * way, within its own width, takes pathDamage, from where it sets off to
 * where it lands `distance` on, including what it overlaps at either end.
 * Enemy projectiles in the way are destroyed. A dive that finds nowhere to land
 * goes nowhere (`distance` 0) and hurts only what the ship is touching.
 * An enemy that teleports in the same step, without firing first, is met where it lands.
 */
function dive(world: World, s: Ship, ab: BlinkAbility, path: Ray, distance: number): void {
  const met = metOnDive(world, s, path, distance);
  for (const { t, entry } of met) {
    // (Of a flagship, what it comes to first.)
    if (isHullMetSooner(met, t, entry)) continue;
    const { x: hx, y: hy } = path.pointAt(entry);
    onceAllHaveActed(world, () => {
      if (t.kind === 'projectile') shootDown(world, t, hx, hy);
      else if (t.kind === 'asteroid') damageAsteroid(world, t, ab.pathDamage);
      else world.damage(t, ab.pathDamage, { at: { x: hx, y: hy }, from: s });
    });
  }
}

/** What a dive can hurt or shoot down. */
type DiveTarget = Target | Asteroid | Projectile;
/** One of them that is in the way, and how far along the way the ship comes to it. */
interface Met {
  t: DiveTarget;
  entry: number;
}

function metOnDive(world: World, s: Ship, path: Ray, distance: number): Met[] {
  const pool: DiveTarget[] = [
    ...world.hostileTargets(s),
    ...world.solidAsteroids(),
    ...world.projectiles.filter((p) => isLoose(p) && p.owner.side !== s.side),
  ];
  return pool.flatMap((t) => {
    const entry = t.alive ? path.entry(t, t.r + s.r * 0.7, distance) : null;
    return entry === null ? [] : [{ t, entry }];
  });
}

/** Does the dive come to another part of the same hull first (or, of two as far, the one with the lower id)? */
const isHullMetSooner = (met: Met[], t: DiveTarget, entry: number): boolean =>
  met.some((o) => o.t !== t && hullId(o.t) === hullId(t) && (o.entry < entry || (o.entry === entry && o.t.id < t.id)));
