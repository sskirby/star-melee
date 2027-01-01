// Projectiles that turn towards the enemy.

import { turnIn } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import { courseOf, kick, limitSpeed, setCourse, speedOf, turnToward } from '../space/motion.ts';
import type { Projectile } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { visibleHomingTarget } from '../ship/targets.ts';

/** A homing projectile turns toward its target, as far as it can in a step, and speeds up. With none to see it flies straight on. */
export function homeIn(world: World, p: Projectile): void {
  const { turnRate, maxSpeed, acceleration } = p.homing!,
    target = visibleHomingTarget(world, p.owner, p);
  let heading = courseOf(p);
  if (target) heading = turnToward(heading, world.arena.bearing(p, target), turnIn(turnRate, world.dt));
  setCourse(p, heading, Math.min(maxSpeed, speedOf(p) + acceleration * world.dt));
}

/**
 * A drifting projectile is pulled toward flying straight at the enemy. A launch faster than maxSpeed keeps its speed if it is
 * already heading there, and loses it in the turn if not. (A pull at the enemy itself would leave its
 * sideways speed alone, and the projectile could circle it for ever.)
 */
export function driftToEnemy(world: World, p: Projectile): void {
  const { maxSpeed, acceleration } = p.drift!,
    target = visibleHomingTarget(world, p.owner, p);
  if (!target) return;
  const d = Math.max(1e-6, world.arena.distance(p, target));
  const top = Math.max(speedOf(p), maxSpeed);
  const wantX = (world.arena.dx(p, target) / d) * top - p.vx,
    wantY = (world.arena.dy(p, target) / d) * top - p.vy;
  const change = hypot(wantX, wantY);
  if (change > 0) kick(p, wantX / change, wantY / change, Math.min(change, acceleration * world.dt));
  limitSpeed(p, top);
}
