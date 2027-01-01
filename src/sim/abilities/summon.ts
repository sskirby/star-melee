// Launching drones, and calling them back.

import type { ProjectileAbility, SummonAbility } from '../../config/types.ts';
import { radians, toRadians, turned } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { setCourse } from '../space/motion.ts';
import { isOwn } from '../world/bodies.ts';
import type { Drone, EveryField, Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { countActive } from '../projectile/projectile.ts';

/** Would launching these take the ship's last hands? */
export const shortOfHands = (world: World, s: Ship, ab: SummonAbility): boolean =>
  ab.crewFromShip && s.crew <= ab.droneCrew * launchSize(world, s, ab);

/** Are there any of these out that aren't on their way home to dock? */
const fightersOut = (world: World, s: Ship, ab: SummonAbility): boolean =>
  world.drones.some((d) => d.alive && !d.returning && isOwn(d, s, ab));

/** Does the key call the fighters back, or send them out again, as there are some out and no more can go? */
export function canRecall(world: World, s: Ship, ab: SummonAbility): boolean {
  return (
    ab.recall &&
    ab.drone === 'fighter' &&
    fightersOut(world, s, ab) &&
    (allOut(world, s, ab) || shortOfHands(world, s, ab))
  );
}

/** Call the ship's fighters back to guard it, or send them at the enemy again. */
export function recall(world: World, s: Ship, ab: SummonAbility): void {
  s.recalled = !s.recalled;
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}

/** Does the ship have as many of these shots or drones out as it may? */
export function allOut(world: World, s: Ship, ab: ProjectileAbility | SummonAbility): boolean {
  return !!ab.maxActive && countActive(world, s, ab) >= ab.maxActive;
}

/** How many drones a launch sends out: the usual number, or as many as there is still room for. */
function launchSize(world: World, s: Ship, ab: SummonAbility): number {
  const count = ab.count ?? 1;
  return ab.maxActive ? Math.min(count, ab.maxActive - countActive(world, s, ab)) : count;
}

export function summon(world: World, s: Ship, ab: SummonAbility): void {
  if (s.recalled && !fightersOut(world, s, ab)) s.recalled = false; // (new ones go for the enemy)
  const size = launchSize(world, s, ab);
  // Each goes to the side with fewer out, so that fighters circle both ways. (Those on their way home circle no more.)
  let balance = world.drones.reduce(
    (sum, d) => (d.alive && !d.returning && isOwn(d, s, ab) ? sum + d.orbitWay : sum),
    0,
  );
  const { sides } = ab,
    out = sides ? countActive(world, s, ab) : 0;
  for (let i = 0; i < size; i++) {
    const orbitWay = balance > 0 ? -1 : 1;
    balance += orbitWay;
    // From its sides if it has any, one after another (with more drones than sides, next to each other). If not, from beside its nose, straight ahead.
    const way = sides ? turned(s.angle, toRadians(sides[(out + i) % sides.length])) : s.angle;
    const a = radians(way + orbitWay * (sides ? Math.floor(i / sides.length) * 0.4 : 0.6 + i * 0.2));
    const d: EveryField<Drone> = {
      id: world.nextId++,
      kind: 'drone',
      type: ab.drone,
      owner: s,
      ab,
      orbitWay,
      ...world.arena.pointFrom(s, a, s.r + 12),
      vx: 0,
      vy: 0,
      angle: way,
      r: ab.droneRadius ?? 7,
      mass: 2,
      crew: ab.droneCrew,
      life: ab.droneLifetime ?? 30,
      fireCd: 0.5 + i * 0.2,
      acc: 0,
      drain: 0,
      attached: null,
      alive: true,
      color: ab.color,
      returning: false,
      launcher: undefined,
      offX: undefined,
      offY: undefined,
      captives: undefined,
    };
    setCourse(d, way, ab.speed); // (from a standstill it would set off to the right of the arena, whichever way that is)
    if (ab.crewFromShip) s.crew -= ab.droneCrew;
    if (ab.drone === 'decoy') {
      // A decoy looks just like the ship and flies off ahead of it.
      Object.assign(d, {
        x: s.x,
        y: s.y,
        angle: s.angle,
        r: s.r,
        mass: s.mass,
        vx: s.vx + cos(s.angle) * ab.speed,
        vy: s.vy + sin(s.angle) * ab.speed,
      });
    }
    world.add(world.drones, d);
  }
  world.emit({ type: 'impact', x: s.x, y: s.y, color: ab.color });
}
