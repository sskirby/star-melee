// Projectiles that circle their ship until it lets them go (`orbit`).

import { angleOf, normAngle, toRadians, turnIn } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import type { Projectile, Target } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { visibleHomingTarget } from '../ship/targets.ts';
import { loseProjectile } from './projectile.ts';

/**
 * A knife missile circling its ship (orbit {radius, degPerSecond, strikeRange, strikeTime}).
 * When an enemy (or its decoy, while it has one out) comes within strikeRange it breaks off and homes in, for strikeTime seconds or
 * what is left of its lifetime since it was thrown, whichever is less.
 */
export function orbitProjectile(world: World, p: Projectile): void {
  const o = p.owner;
  if (!o.alive) {
    loseProjectile(world, p);
    return;
  }
  goRoundShip(world, p);
  const t = visibleHomingTarget(world, o, p);
  if (t && world.arena.distance(p, t) <= p.orbit!.strikeRange) strikeAt(world, p, t);
}

/** A knife goes a step further round its ship, its nose the way it circles. */
function goRoundShip(world: World, p: Projectile): void {
  const o = p.owner,
    ob = p.orbit!;
  p.theta = normAngle(p.theta + turnIn(ob.degPerSecond, world.dt));
  const w = toRadians(ob.degPerSecond);
  world.arena.placeFrom(p, o, p.theta, ob.radius);
  p.vx = o.vx - sin(p.theta) * ob.radius * w;
  p.vy = o.vy + cos(p.theta) * ob.radius * w;
  p.angle = angleOf(p.vx - o.vx, p.vy - o.vy);
}

/** A knife that circles its ship breaks off, straight at this target. */
export function strikeAt(world: World, p: Projectile, t: Target): void {
  const o = p.owner,
    ob = p.orbit!;
  p.launched = true;
  // It has this long to find its mark, or what is left of its life if that is less.
  if (ob.strikeTime) {
    p.lifetime ||= p.age + ob.strikeTime; // (a lifetime of 0 is no limit)
    p.age = Math.max(p.age, p.lifetime - ob.strikeTime);
  }
  const a = world.arena.bearing(p, t);
  p.vx = o.vx + cos(a) * p.speed;
  p.vy = o.vy + sin(a) * p.speed;
  p.angle = a;
  world.emit({ type: 'launch', id: o.id, x: p.x, y: p.y, color: p.color });
}

/** Can this projectile fly all the way round the arena? Then it would come back at the ship that fired it, from behind. (One with a lifetime of 0 flies on for ever.) */
export const goesRound = ({ arena }: World, speed = 0, lifetime = 0): boolean =>
  speed > 0 && (!lifetime || speed * lifetime >= Math.min(arena.width, arena.height));
