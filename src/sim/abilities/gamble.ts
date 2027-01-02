// The chance engine, which does one of several things, by chance.

import type { GambleAbility, GambleEffect } from '../../config/types.ts';
import { normAngle } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { rollByWeight } from '../../maths/util.ts';
import { courseOf, speedOf } from '../space/motion.ts';
import { canBeHitBy } from '../world/bodies.ts';
import type { Ship } from '../world/entities.ts';
import { onceAllHaveActed, withAttacks } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { spawnAsteroid } from '../asteroid/supply.ts';
import { enemyToSeek } from '../ship/targets.ts';
import { teleport, teleportTo } from './teleport.ts';

/**
 * Gamble: one effect from `effects` [{kind, weight}], picked at random:
 * swap (trade places with the enemy), vanish (every enemy projectile in flight
 * is gone), asteroid (a big asteroid appears in the enemy's path),
 * refill (the battery refills), spin (the enemy is turned around, course and all)
 * or teleport (to a random place away from the enemy). With no enemy to be found (gone, or cloaked),
 * the ones that need an enemy come out as a refill.
 */
export function gamble(world: World, s: Ship, ab: GambleAbility): void {
  const effects: GambleAbility['effects'] = ab.effects?.length ? ab.effects : [{ kind: 'teleport', weight: 1 }];
  const { kind } = rollByWeight(world.rng, effects, (e) => e.weight ?? 1)!;
  // Its own ship teleports or gets its energy as others switch theirs on; what it does to others comes once all attacks have landed.
  // (Swaps go before the rest, so that two in one step come out the same whichever ship is first.)
  const { turns } = world,
    soon = !turns?.strikes; // it waited for the attacks already
  if (!turns || (!soon && (kind === 'teleport' || kind === 'refill'))) happen(world, s, ab, kind);
  else
    withAttacks(world, () =>
      onceAllHaveActed(
        world,
        () => {
          if (s.alive) happen(world, s, ab, kind);
        },
        (soon ? 2 : 7) + (kind === 'swap' ? 0 : 1),
      ),
    );
}

function happen(world: World, s: Ship, ab: GambleAbility, rolled: GambleEffect): void {
  const t = enemyToSeek(world, s);
  let kind = t || rolled === 'teleport' ? rolled : 'refill';
  switch (kind) {
    case 'swap':
      swapPlaces(world, s, t!, ab);
      break;
    case 'vanish':
      makeEnemyProjectilesVanish(world, s);
      break;
    case 'asteroid':
      if (sendAsteroid(world, t!, ab)) break;
      s.energy = s.cfg.energy.max; // (no room for it)
      kind = 'refill';
      break;
    case 'spin':
      spinRound(t!);
      break;
    case 'teleport':
      teleport(
        world,
        s,
        { destination: 'random', minDistanceFromEnemy: ab.teleportDistance ?? 600, color: ab.color },
        ab,
      );
      break;
    default: // refill
      kind = 'refill';
      s.energy = s.cfg.energy.max;
  }
  // (A teleport has landed by then: it is shown where the ship is now.)
  onceAllHaveActed(world, () =>
    world.emit({ type: 'gamble', id: s.id, kind, x: (t ?? s).x, y: (t ?? s).y, color: ab.color }),
  );
}

/** The two ships trade places and velocities. */
function swapPlaces(world: World, s: Ship, t: Ship, ab: GambleAbility): void {
  const from = { x: s.x, y: s.y };
  teleportTo(s, t);
  teleportTo(t, from);
  [s.vx, s.vy, t.vx, t.vy] = [t.vx, t.vy, s.vx, s.vy];
  world.emit({ type: 'teleport', id: s.id, fromX: from.x, fromY: from.y, x: s.x, y: s.y, color: ab.color, by: ab });
  world.emit({ type: 'teleport', id: t.id, fromX: s.x, fromY: s.y, x: t.x, y: t.y, color: ab.color, by: ab });
}

/** Every enemy projectile in flight is gone. */
function makeEnemyProjectilesVanish(world: World, s: Ship): void {
  for (const p of world.projectiles) {
    if (canBeHitBy(p, s.side)) {
      p.alive = false;
      world.emit({ type: 'fizzle', x: p.x, y: p.y, color: '#ff7ad8' });
    }
  }
}

/** A big asteroid appears in the path of `t`, coming at it. False if there is no room for one there. */
function sendAsteroid(world: World, t: Ship, ab: GambleAbility): boolean {
  const sp = speedOf(t);
  const dir = sp > 30 ? courseOf(t) : t.angle;
  const d = ab.asteroidDistance ?? 260,
    r = ab.asteroidRadius ?? 40;
  const at = world.arena.pointFrom(t, dir, d);
  if (!world.clearOfSolidBodies(at, r + 20)) return false;
  spawnAsteroid(world, { ...at, r, vx: t.vx - cos(dir) * 120, vy: t.vy - sin(dir) * 120 });
  return true;
}

/** The ship is turned around, course and all. */
function spinRound(t: Ship): void {
  t.angle = normAngle(t.angle + Math.PI);
  t.vx = -t.vx;
  t.vy = -t.vy;
}
