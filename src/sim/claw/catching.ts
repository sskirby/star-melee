// What a claw catches: the ships, asteroids and power-ups it touches on either way. Enemy projectiles and drones in its way it destroys, and flies on.

import { isLoose, isWhole, structures } from '../world/bodies.ts';
import type { Projectile, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damageShip, evades } from '../ship/hull.ts';
import { attachTether } from '../ship/tether.ts';
import { afflict, push, hitByProjectile } from '../projectile/hits.ts';
import { cargoOf, everyCargo, hangOn, smash } from './cargo.ts';

/** Everything the claws touch, before any projectile hits anything: projectiles and drones they destroy, ships they hold, and all the asteroids and power-ups in their way (the nearest claw's, if two touch it). */
export function clawsCatch(world: World, ships: Ship[]): void {
  if (!world.projectiles.some((p) => p.tether)) return;
  for (const p of world.projectiles) if (p.tether && isLoose(p)) smash(world, p);
  const claws = world.projectiles.filter((p) => p.tether && isLoose(p) && !p.whirl && !p.spun);
  if (!claws.length) return;
  turnBackAtSolidBodies(world, claws);
  turnBackAtStructures(world, claws);
  grabCargo(world, claws);
  for (const p of claws) catchShip(world, p, ships);
  for (const p of claws) if (!p.returning && cargoOf(world, p).length) p.returning = true;
}

/** A claw goes no further than the central body or a singularity. */
function turnBackAtSolidBodies(world: World, claws: Projectile[]): void {
  for (const p of claws) {
    if (p.returning || world.clearOfSolidBodies(p, p.r)) continue;
    p.returning = true;
    world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: hitByProjectile(p) });
  }
}

/** A claw damages an enemy platform or flagship part that it meets on the way out, and turns back: it has no hold on something so heavy. */
function turnBackAtStructures(world: World, claws: Projectile[]): void {
  for (const p of claws) {
    const at = p.returning
      ? undefined
      : structures(world).find((d) => d.alive && d.side !== p.owner.side && world.arena.touching(p, d));
    if (!at) continue;
    p.returning = true;
    world.damage(at, p.damage, { at: p, by: hitByProjectile(p), from: p.owner });
  }
}

/** Each asteroid and power-up that claws touch hangs on to the nearest of them. */
function grabCargo(world: World, claws: Projectile[]): void {
  const { arena } = world;
  for (const c of everyCargo(world)) {
    if (!c.alive || c.carried || !isWhole(c)) continue; // (it is still arriving, or leaving)
    let by: Projectile | null = null;
    for (const p of claws) {
      if (arena.touching(p, c) && (!by || arena.distance(p, c) < arena.distance(by, c))) by = p;
    }
    if (by) hangOn(world, by, c);
  }
}

function catchShip(world: World, p: Projectile, ships: Ship[]): void {
  const { arena } = world;
  const touched = ships.filter((s) => s.alive && s.side !== p.owner.side && !p.hits!.has(s.id) && arena.touching(p, s));
  for (const s of touched.sort((a, b) => arena.distance(p, a) - arena.distance(p, b))) {
    p.hits!.add(s.id); // once it has let go of a ship (or missed it), it doesn't catch that one again
    if (evades(world, s, p.x, p.y)) continue;
    push(p, s);
    damageShip(world, s, p.damage, { at: p, by: hitByProjectile(p), from: p.owner });
    afflict(world, p, s);
    p.returning = true;
    if (s.crew > 0 && p.owner.alive && !p.owner.tether) {
      attachTether(world, p.owner, s, p.tether!);
      p.grip = s;
    }
    return;
  }
}
