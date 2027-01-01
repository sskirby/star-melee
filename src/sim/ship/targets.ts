// What a ship's drones and its homing projectiles go for, decoys included.

import type { Point } from '../space/motion.ts';
import { isCloaked } from '../world/bodies.ts';
import type { Ship, Target } from '../world/entities.ts';
import { isNew } from '../world/turns.ts';
import type { World } from '../world/world.ts';

/** The enemy an ability of `s` that seeks one out, starting `from` a point, finds: none while it is cloaked. */
export function enemyToSeek(world: World, s: Ship, from: Point = s): Ship | null {
  const enemy = world.enemyOf(s, from);
  return enemy && !isCloaked(enemy) ? enemy : null;
}

/** To whoever chooses a target, a decoy is this many times as far away as it really is. */
const DECOY_LOUDNESS = 0.5;

/**
 * The enemy that somebody who only looks would aim at, a pilot or a projectile as it banks: the enemy ship, or transport of a convoy,
 * nearest to `from`, unless a decoy is louder. Decoys count as half their real distance away.
 * (What steers itself is fooled more easily: see `homingTargetOf`.)
 */
export function aimTargetOf(world: World, owner: Ship, from: Point = owner): Target | null {
  let best: Target | null = world.enemyOf(owner, from);
  let bestD = best && !isCloaked(best) ? world.arena.distance(from, best) : Infinity;
  for (const d of world.drones) {
    if (!d.alive || d.type !== 'decoy' || d.owner.side === owner.side || isNew(world, d)) continue; // (one launched in these very turns, the ship that comes first would not see, and the next would)
    const dd = world.arena.distance(from, d) * DECOY_LOUDNESS;
    if (dd < bestD) {
      bestD = dd;
      best = d;
    }
  }
  // (A platform is no lure: it is not what the fight is about.)
  for (const t of world.transports) {
    const d = world.arena.distance(from, t);
    if (t.alive && t.side !== owner.side && d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/**
 * The enemy that something which steers itself (a homing projectile, a mine that chases, a drone) goes for: as `aimTargetOf`, but never a
 * ship that has a decoy out, however far off that is. (The choice is among the decoys and the ships without one, so that another
 * enemy close by still counts, and nothing turns back and forth between two ships whose decoys are elsewhere.)
 * `shipsOnly` is for what does nothing to the transports of a convoy.
 */
export function homingTargetOf(world: World, owner: Ship, from: Point, shipsOnly = false): Target | null {
  const decoys = world.drones.filter(
    (d) => d.alive && d.type === 'decoy' && d.owner.side !== owner.side && !isNew(world, d),
  );
  if (!decoys.length) return shipsOnly ? world.enemyOf(owner, from) : aimTargetOf(world, owner, from);
  let best: Target = decoys[0],
    bestD = Infinity;
  const consider = (t: Target, distance: number) => {
    if (distance < bestD) {
      bestD = distance;
      best = t;
    }
  };
  for (const d of decoys) consider(d, world.arena.distance(from, d) * DECOY_LOUDNESS);
  for (const s of world.ships) {
    if (s.alive && s.side !== owner.side && !isCloaked(s) && !decoys.some((d) => d.owner === s))
      consider(s, world.arena.distance(from, s));
  }
  if (!shipsOnly)
    for (const t of world.transports) if (t.alive && t.side !== owner.side) consider(t, world.arena.distance(from, t));
  return best;
}

/** What homingTargetOf finds, unless that is cloaked. */
export function visibleHomingTarget(world: World, owner: Ship, from: Point, shipsOnly = false): Target | null {
  const target = homingTargetOf(world, owner, from, shipsOnly);
  return target && !isCloaked(target) ? target : null;
}
