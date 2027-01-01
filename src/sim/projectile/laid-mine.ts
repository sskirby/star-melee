// Mines that a ship lays: they wait, and go off when an enemy comes near (`trigger`).

import { oncePerHull } from '../world/bodies.ts';
import type { Projectile } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** Is an enemy within this mine's trigger distance? */
export const enemyTrips = (world: World, p: Projectile): boolean =>
  world.hostileTargets(p.owner).some((t) => t.kind !== 'mine' && world.arena.distance(p, t) < p.triggerRadius + t.r);

/** Whether this projectile is a mine that something can set off by now. */
export const isArmedMine = (world: World, p: Projectile): boolean =>
  p.triggerRadius > 0 && p.age > world.game.combat.projectileArmTime * 2;

/** A mine that a ship laid goes off, and hurts every enemy within its trigger distance. */
export function setOffMine(world: World, p: Projectile): void {
  p.alive = false;
  world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.triggerRadius, color: p.color, debris: true, what: 'mine' });
  const caught = world.hostileTargets(p.owner).filter((u) => world.arena.distance(p, u) < p.triggerRadius + u.r);
  for (const u of oncePerHull(world, p, caught)) world.damage(u, p.damage, { at: p, from: p.owner, past: true });
}
