// Shots that go off in a blast (`explode`), or near an enemy.

import { proximityOf } from '../../config/abilities/projectile.ts';
import { rampDown } from '../../maths/curves.ts';
import { hypot } from '../../maths/trig.ts';
import { kick } from '../space/motion.ts';
import { hullId, isExposed, isLoose, oncePerHull, structures } from '../world/bodies.ts';
import type { Blast, Body, HitBy, Projectile } from '../world/entities.ts';
import { afterTurns, together } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid, destroyAsteroid } from '../asteroid/breaking.ts';
import { damageShip } from '../ship/hull.ts';
import { startChain } from './chain-reaction.ts';
import { burstFlak } from './payloads.ts';

export const BLAST: HitBy = { look: 'blast', kinetic: true };

/** Is an enemy near enough to set off this bomb's proximity trigger? */
export function proximityTripped(world: World, p: Projectile): boolean {
  const reach = proximityOf(p);
  if (!reach || p.age <= world.game.combat.projectileArmTime || sparesOwnerYet(world, p)) return false;
  return world.hostileTargets(p.owner).some((t) => t.kind !== 'mine' && world.arena.distance(p, t) < reach + t.r);
}

/** Does this bomb's proximity trigger still wait, because its blast would catch the ship that threw it? */
export function sparesOwnerYet(world: World, p: Projectile): boolean {
  return (
    !!p.explode?.hurtsOwner && p.owner.alive && inBlast(world, { x: p.x, y: p.y, radius: p.explode.radius }, p.owner)
  );
}

/** A bomb or a flak shell goes off. (Two that do so in the same step both do, though each is in the other's blast.) */
export function goOff(world: World, p: Projectile): void {
  p.alive = false;
  if (!p.explode) afterTurns(world, () => burstFlak(world, p));
  else if (!p.explode.chain)
    afterTurns(world, () => blast(world, p, { x: p.x, y: p.y, radius: p.explode!.radius }, new Set()));
  else if (world.turns) startChain(world, p, world.turns);
  else together(world, () => startChain(world, p, world.turns!));
}

/**
 * One blast of a bomb's explosion (explode {radius, damage, push, hurtsOwner, chain}): the bomb's own, or one that its chain reaction set off.
 * Hurts enemy ships, drones and platforms in it, except those in `hurt`, which another blast of the same bomb has reached; cracks rocks, or
 * with chain destroys them; and wipes out enemy shots.
 */
export function blast(world: World, p: Projectile, at: Blast, hurt: Set<number>): void {
  const ex = p.explode!,
    owner = p.owner;
  const dmg = ex.damage * p.mult;
  world.emit({ type: 'explosion', x: at.x, y: at.y, size: at.radius, color: p.color, debris: true, what: 'blast' });
  const shove = (e: Body, k = 1) => {
    if (!ex.push) return;
    const dx = world.arena.dx(at, e),
      dy = world.arena.dy(at, e),
      d = hypot(dx, dy) || 1;
    const f = ex.push * k * rampDown(d, at.radius + e.r);
    kick(e, dx / d, dy / d, f);
  };
  // Of a flagship, only what is nearest is hit.
  const caught = new Set(
    oncePerHull(
      world,
      at,
      [...world.ships, ...world.parts].filter((t) => t.alive && inBlast(world, at, t)),
    ),
  );
  for (const t of world.ships) {
    if (!t.alive || hurt.has(t.id) || !caught.has(t)) continue;
    if (t.side === owner.side && !(ex.hurtsOwner && t === owner)) continue;
    hurt.add(t.id);
    shove(t);
    damageShip(world, t, dmg, t.x, t.y, null, BLAST, false, owner);
  }
  for (const d of world.drones) {
    if (isExposed(d) && !hurt.has(d.id) && d.owner.side !== owner.side && inBlast(world, at, d)) {
      hurt.add(d.id);
      world.damage(d, dmg, d.x, d.y, owner, BLAST);
    }
  }
  for (const d of structures(world)) {
    if (
      !d.alive ||
      hurt.has(hullId(d)!) ||
      d.side === owner.side ||
      !inBlast(world, at, d) ||
      (d.kind === 'part' && !caught.has(d))
    )
      continue;
    hurt.add(hullId(d)!);
    if (d.kind === 'part') shove(d.owner);
    world.damage(d, dmg, d.x, d.y, owner, BLAST);
  }
  for (const q of world.projectiles) {
    if (!isLoose(q) || q === p || q.owner.side === owner.side || !inBlast(world, at, q)) continue;
    q.alive = false;
    world.turns?.destroyed.add(q);
    world.emit({ type: 'fizzle', x: q.x, y: q.y, color: q.color });
  }
  for (const a of world.solidAsteroids()) {
    if (!inBlast(world, at, a)) continue;
    if (ex.chain) {
      destroyAsteroid(world, a, false);
      continue;
    }
    shove(a, 0.5);
    damageAsteroid(world, a, dmg);
  }
}

export const inBlast = (world: World, at: Blast, e: Body): boolean => world.arena.distance(at, e) < at.radius + e.r;
