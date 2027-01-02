// What a claw carries home. Asteroids hang on to it, and those that last all the turns of its whirl are crushed at the hull for energy, unless
// the pilot presses the key again first: then they fly off the way they were going. A power-up is the ship's as soon as the claw is back.

import type { ProjectileAbility } from '../../config/types.ts';
import { toRadians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import { pointAheadAndLeft, speedOf } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import { isExposed, isLoose, isOwn, orbitVelocity } from '../world/bodies.ts';
import type { Asteroid, PowerUp, Projectile, Ship } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { destroyAsteroid } from '../asteroid/breaking.ts';
import { hitByProjectile } from '../projectile/hits.ts';
import { destroyDrone } from '../drone/drone.ts';
import { take } from '../hazards/power-up.ts';

/** What a claw can carry home. */
type Cargo = Asteroid | PowerUp;

export const everyCargo = (world: World): Cargo[] => [...world.asteroids, ...world.powerUps];
export const cargoOf = (world: World, p: Projectile): Cargo[] =>
  everyCargo(world).filter((c) => c.alive && c.carried?.by === p.id);

/** How far the cargo that each claw holds firm reaches to its left and to its right. */
export function rowsOf(cargo: Cargo[]): Map<number, [number, number]> {
  const rows = new Map<number, [number, number]>();
  for (const { carried, r } of cargo)
    if (carried!.firm) {
      const [left, right] = rows.get(carried!.by) ?? [0, 0];
      rows.set(carried!.by, [Math.max(left, r + carried!.y), Math.max(right, r - carried!.y)]);
    }
  return rows;
}

/** Makes room in a claw's row for something of radius `r`, on the side that reaches less far, and returns how far to the left of the claw that is. */
export function placeInRow(rows: Map<number, [number, number]>, claw: number, r: number): number {
  const row = rows.get(claw);
  if (!row) {
    rows.set(claw, [r, r]);
    return 0;
  }
  const toLeft = row[0] <= row[1],
    end = toLeft ? 0 : 1;
  const y = (row[end] + r) * (toLeft ? 1 : -1);
  row[end] += 2 * r;
  return y;
}

/** Cargo moves at most `step` towards its place behind the claw: just clear of it, and `y` to the left. */
export function swingBehind(c: Cargo, y: number, step: number): void {
  c.carried!.x += clamp(c.r - c.carried!.x, 0, step);
  c.carried!.y += clamp(y - c.carried!.y, -step, step);
}

/** Cargo goes where its claw takes it. */
export function carry(world: World, p: Projectile, c: Cargo): void {
  const at = pointAheadAndLeft(p, p.angle, c.carried!.x, c.carried!.y);
  world.arena.place(c, at.x, at.y);
  Object.assign(c, p.whirl ? whirling(world, p, c) : { vx: p.vx, vy: p.vy });
}

/** Has the claw got this to its ship, with no spins still to come? */
export const hasReachedShip = (world: World, p: Projectile, c: Cargo): boolean =>
  !!p.returning && !p.grip && !p.whirl && (p.spun || !p.tether!.spin) && world.arena.touching(c, p.owner);

/** Its claw is gone: an asteroid flies on as it was going, and a power-up circles again. */
export function dropCargo(world: World, c: Cargo): void {
  c.carried = undefined;
  if (c.kind === 'powerUp') Object.assign(c, orbitVelocity(world, c));
}

/** The velocity of something that goes round the claw's ship with it. */
export function whirling(world: World, p: Projectile, at: Point): { vx: number; vy: number } {
  const o = p.owner,
    w = toRadians(p.tether!.spin!.degPerSecond);
  return { vx: o.vx - world.arena.dy(o, at) * w, vy: o.vy + world.arena.dx(o, at) * w };
}

/**
 * A claw destroys the enemy projectiles (but another claw) and drones that it touches, all the time it is out but for when it holds a ship, and flies on.
 * A bomb doesn't go off, or it would take the claw with it. A drone that is latched on to a ship it leaves alone.
 */
export function smash(world: World, p: Projectile): void {
  const { arena } = world,
    { side } = p.owner;
  for (const q of world.projectiles) {
    if (!isLoose(q) || q.tether || q.owner.side === side || !arena.touching(p, q)) continue;
    q.alive = false;
    world.turns?.destroyed.add(q);
    world.emit({ type: 'impact', x: q.x, y: q.y, color: q.color, by: hitByProjectile(p) });
  }
  for (const d of world.drones)
    if (isExposed(d) && d.owner.side !== side && arena.touching(p, d)) destroyDrone(world, d);
}

export function hangOn(world: World, p: Projectile, c: Cargo): void {
  if (c.kind === 'asteroid') world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: hitByProjectile(p) });
  const dx = world.arena.dx(p, c),
    dy = world.arena.dy(p, c),
    ahead = cos(p.angle),
    aside = sin(p.angle);
  c.carried = {
    by: p.id,
    side: p.owner.side,
    x: dx * ahead + dy * aside,
    y: dy * ahead - dx * aside,
    ...(!p.returning && { firm: true }),
  };
  c.vx = p.vx;
  c.vy = p.vy;
}

/** Its cargo is at the ship: that crushes an asteroid for energy, and a power-up is the ship's. */
export function bringIn(world: World, p: Projectile, c: Cargo): void {
  const s = p.owner;
  if (c.kind === 'powerUp') {
    // After whatever else hits the ship in this step, so that nothing hangs on which comes first. A ship that is lost by then gets nothing.
    onceAllHaveActed(
      world,
      () => {
        if (c.alive && s.alive && s.crew > 0) {
          c.carried = undefined;
          take(world, c, s);
        }
      },
      2,
    );
    return;
  }
  c.carried = undefined;
  c.vx = s.vx;
  c.vy = s.vy; // it has stopped at the hull, so its splinters don't fly on through
  s.energy = Math.min(s.cfg.energy.max, s.energy + (p.tether!.crushEnergy ?? 0));
  destroyAsteroid(world, c, { canSplit: false });
}

/** The asteroids that a ship's claw whirls round it, which it can let fly. */
export function whirledAsteroids(world: World, s: Ship, ab: ProjectileAbility): Asteroid[] {
  const claws = world.projectiles.filter((p) => p.alive && p.whirl && isOwn(p, s, ab)).map((p) => p.id);
  return claws.length ? world.asteroids.filter((a) => a.alive && a.carried && claws.includes(a.carried.by)) : [];
}

/** The share of their speed that asteroids keep when they are let go: no loose thing passes the top speed, and all slow down alike, so that none runs into the next. */
export function letGoShare(world: World, asteroids: Asteroid[]): number {
  return Math.min(1, world.game.physics.absoluteMaxSpeed / Math.max(...asteroids.map(speedOf), 1));
}

/** The pilot pressed the claw's key: it lets go of the asteroids it whirls, and they fly off along the circle. False if there are none. */
export function releaseWhirled(world: World, s: Ship, ab: ProjectileAbility): boolean {
  const asteroids = whirledAsteroids(world, s, ab);
  onceAllHaveActed(world, () => {
    const share = letGoShare(world, asteroids);
    for (const a of asteroids) {
      a.carried = undefined;
      a.vx *= share;
      a.vy *= share;
    }
  });
  return asteroids.length > 0;
}
