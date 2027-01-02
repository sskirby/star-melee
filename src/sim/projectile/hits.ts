// What a projectile does to what it hits besides its damage, and what happens to the projectile.

import { kick } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import type { Body, Hit, HitBy, Projectile, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { isGuarded } from '../ship/hull.ts';
import { applyStatus } from '../ship/status.ts';
import { goesOff, goOff } from './bomb.ts';
import { endProjectile } from './projectile.ts';

/** A projectile, as the sound tells hits apart. */
export const hitByProjectile = (p: Projectile): HitBy => ({ look: p.look, kinetic: p.mass > 0 });

/** What is known of a projectile's hit, for whoever takes the damage. */
export const hitOf = (p: Projectile): Hit => ({ at: p, by: hitByProjectile(p), from: p.owner });

/** A spark in the colour of this projectile, with the sound of its hit: where it is, unless it was met elsewhere. */
export const emitSpark = (world: World, p: Projectile, { x, y }: Point = p): void =>
  world.emit({ type: 'impact', x, y, color: p.color, by: hitByProjectile(p) });

/** Another weapon hits a projectile, and destroys it unless it takes more than that. Bombs go off when hit, flak shells burst. */
export function shootDown(world: World, p: Projectile, x = p.x, y = p.y): void {
  if (!p.alive) return;
  if (--p.hitPoints > 0) {
    emitSpark(world, p, { x, y });
    return;
  }
  p.alive = false;
  if (goesOff(p)) {
    goOff(world, p);
    return;
  }
  world.turns?.destroyed.add(p);
  emitSpark(world, p, { x, y });
}

/** Corrosion and status effects a projectile leaves on the ship it hit. */
export function afflict(world: World, p: Projectile, s: Ship): void {
  if (!s.alive || s.crew <= 0 || isGuarded(s)) return;
  if (p.corrode) startCorroding(world, p, s);
  applyStatus(world, s, p.status, p.color);
}

/** The projectile's acid goes on eating at the ship, a tick at a time. */
function startCorroding(world: World, p: Projectile, s: Ship): void {
  const { damage, ticks, interval } = p.corrode!;
  world.record?.corrode(s, p.owner);
  s.dots.push({ damage: damage * p.mult, left: ticks, interval, next: interval, color: p.color });
}

/** A projectile that has just shot another down is used up, as on anything else it hits, and leaves there what it carries. */
export function spendOnProjectile(world: World, p: Projectile, on: Projectile): void {
  // Piercing projectiles and flak fly on, and so do a mine and a fused bomb, which go off in their own time.
  if (!p.alive || p.pierces || p.destroysProjectiles || p.triggerRadius || p.fuse) return;
  if (!on.alive && !p.explode && !p.returns && (on.explode || (on.flak && !p.flak)))
    p.alive = false; // the bomb or shell it set off takes it along
  else if (goesOff(p)) goOff(world, p);
  else if (p.returns) p.returning = true;
  else endProjectile(world, p);
}

/** Momentum transfer from a kinetic projectile (mass 0 = energy weapon, no push). */
export function push(p: Projectile, target: Body): void {
  if (!p.mass || !target.mass) return;
  const k = p.mass / target.mass;
  kick(target, p.vx - target.vx, p.vy - target.vy, k);
}
