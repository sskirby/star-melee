// Drones that fly home and dock.

import { turnIn } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import { courseOf, setCourse, speedOf, turnToward } from '../space/motion.ts';
import type { Drone } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { HOME_SPEED } from './fighting.ts';
import { turnAwayFromSolidBody, roundSolidBodies } from './flying.ts';

/** Head back to the mothership and dock on contact, returning the crew that came off a ship. */
export function flyHome(world: World, d: Drone): void {
  const home = d.owner,
    dt = world.dt;
  const tx = world.arena.dx(d, home),
    ty = world.arena.dy(d, home);
  if (hypot(tx, ty) < d.r + home.r + 4) {
    // Too late for a ship that boarders destroy in the same step, whichever of them were launched first.
    onceAllHaveActed(
      world,
      () => {
        if (home.alive) dock(world, d);
      },
      2,
    );
    return;
  }
  // Fast enough to catch a mothership that is running away.
  const speed = Math.max(d.ab.speed, speedOf(home) * HOME_SPEED);
  // (One that was on guard may have been circling close by a solid body.)
  const heading =
    (home.recalled ? turnAwayFromSolidBody(world, d, speed) : null) ??
    turnToward(courseOf(d), roundSolidBodies(world, d, tx, ty), turnIn(d.ab.turnRate, dt));
  setCourse(d, heading, speed);
  d.angle = heading;
  world.integrate(d, { gravity: false });
}

export function dock(world: World, d: Drone): void {
  const s = d.owner;
  const crew = (d.ab.crewFromShip ? Math.max(0, Math.round(d.crew)) : 0) + (d.captives ?? 0);
  s.crew = Math.min(s.crewMax, s.crew + crew);
  d.alive = false;
  world.emit({ type: 'dock', id: s.id, x: d.x, y: d.y, crew, color: d.color });
}
