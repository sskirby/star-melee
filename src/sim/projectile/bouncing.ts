// Projectiles that bounce: discs off whatever they hit, and bank shots off asteroids and the central body.

import { hypot } from '../../maths/trig.ts';
import { kick, setCourse, speedAlong, speedOf } from '../space/motion.ts';
import type { Asteroid, Body, Projectile, SolidBody } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { bankCourse, hardnessOf } from '../ship/gear.ts';
import { hitByProjectile } from './hits.ts';

/**
 * Whether a projectile banks off this body. What goes through asteroids still does, as does breaking them with a bomb made for that:
 * only the central body and a singularity turn those back. A knife on its circle isn't flying anywhere yet.
 */
export const banks = (p: Projectile, body: Body | SolidBody): boolean =>
  !!p.banks &&
  !(p.orbit && !p.launched) &&
  (body.kind === 'centralBody' || body.kind === 'well' || !(p.pierces || p.piercesRocks || p.explode?.chain));

/** Bounce a projectile off a round body (central body, singularity or asteroid), mirror-like. */
export function ricochet(world: World, p: Projectile, body: Body | SolidBody): void {
  mirrorOff(world, p, body);
  if (banks(p, body)) {
    p.banks!--;
    bankOff(world, p, body);
  } else if (p.bounces > 0) p.bounces--;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: hitByProjectile(p) });
}

/** A projectile has bounced off a body: it turns on the enemy, if that is on this side of it, hits harder from its first bounce on, and has all its time again (but a knife only what is left of its strike). It can't hurt its own ship any more. */
function bankOff(world: World, p: Projectile, body: Body | SolidBody): void {
  const way = bankCourse(world, p.owner, p, body as Asteroid | SolidBody, speedOf(p)),
    bank = p.owner.cfg.gear?.bankShot;
  if (way !== null) setCourse(p, way, speedOf(p));
  if (bank && p.banks === bank.bounces - 1) {
    // (its first bounce)
    p.damage *= hardnessOf(bank);
    p.mult *= hardnessOf(bank);
  }
  if (!p.fuse && !p.orbit) p.age = 0;
  p.noFriendly = true;
  if (p.explode?.hurtsOwner) p.explode = { ...p.explode, hurtsOwner: false };
}

/** Turn a projectile's way about the face of a round body that it hit, and put it just outside. */
function mirrorOff(world: World, p: Projectile, body: Body | SolidBody): void {
  const dx = world.arena.dx(body, p),
    dy = world.arena.dy(body, p);
  const d = hypot(dx, dy) || 1,
    nx = dx / d,
    ny = dy / d;
  const away = speedAlong(p, body, nx, ny); // negative while it is still heading in
  if (away < 0) kick(p, nx, ny, -2 * away);
  const out = body.r + p.r + 1 - d;
  if (out > 0) world.arena.shift(p, nx * out, ny * out);
}
