// Discs that fly back to the ship that threw them, and are caught there (`returns`).

import { angleOf, degrees, turnIn } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import { courseOf, setCourse, speedOf, turnToward } from '../space/motion.ts';
import type { Projectile } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { loseProjectile } from './projectile.ts';

/** A thrown disc turns back to the hand that threw it, and is caught there. */
export function flyBack(world: World, p: Projectile): void {
  const o = p.owner,
    back = p.returns!;
  if (!o.alive) {
    loseProjectile(world, p);
    return;
  }
  const dx = world.arena.dx(p, o),
    dy = world.arena.dy(p, o);
  if (hypot(dx, dy) < o.r + p.r + CATCH_REACH) {
    catchDisc(world, p);
    return;
  }
  const heading = turnToward(courseOf(p), angleOf(dx, dy), turnIn(back.turnRate ?? degrees(360), world.dt));
  setCourse(p, heading, Math.max(p.speed, speedOf(o) * CATCH_UP));
}
/** How far off its hull a ship catches its disc. */
const CATCH_REACH = 4;
/** How many times as fast as its ship a disc flies back at least, to catch up with it. */
const CATCH_UP = 1.3;

/** The ship takes its disc back, and with it some of the energy it cost. */
function catchDisc(world: World, p: Projectile): void {
  const o = p.owner;
  p.alive = false;
  o.energy = Math.min(o.cfg.energy.max, o.energy + (p.returns!.refund ?? 0));
  world.emit({ type: 'catch', id: o.id, x: p.x, y: p.y, color: p.color });
}
