// Pulses round the ship: they push, hurt, sweep away projectiles and drones, or subvert them.

import type { AreaAbility } from '../../config/types.ts';
import { HALF_TURN, turned } from '../../maths/angles.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { courseOf, kick } from '../space/motion.ts';
import { isExposed, isLoose } from '../world/bodies.ts';
import type { Body, Drone, Projectile, Ship } from '../world/entities.ts';
import { onceAllHaveActed } from '../world/turns.ts';
import type { World } from '../world/world.ts';
import { applyStatus } from '../ship/status.ts';
import { enemyToSeek } from '../ship/targets.ts';
import { throwKnives } from './projectile.ts';

/** A pulse all round the ship. It catches what was launched or burst as it went off too, and does what it does once every ship has attacked. */
export function pulse(world: World, s: Ship, ab: AreaAbility): void {
  world.emit({ type: 'pulse', x: s.x, y: s.y, radius: ab.radius, color: ab.color, look: pulseLook(ab) });
  // (By the second round, projectiles let go to burst have burst.)
  onceAllHaveActed(world, () => sweepAway(world, s, ab), 2);
  if (ab.throwsKnives) throwKnives(world, s);
}

/** How a pulse is drawn: as it says, or else by what it does. */
function pulseLook(ab: AreaAbility): NonNullable<AreaAbility['look']> {
  if (ab.look) return ab.look;
  if (ab.subvert) return 'glyphs';
  if (ab.status?.kind === 'shutdown') return 'emp';
  return ab.destroysEnergyProjectiles ? 'deflector' : 'plain';
}

/** Does a circle of this radius round the ship touch it? */
export const isWithin = (world: World, s: Ship, e: Body, radius: number): boolean =>
  world.arena.distance(s, e) <= radius + e.r;

/** What a pulse does to everything near it. */
function sweepAway(world: World, s: Ship, ab: AreaAbility): void {
  for (const t of world.ships)
    if (t.alive && t.side !== s.side && shove(world, s, t, ab)) applyStatus(world, t, ab.status, ab.color);
  for (const a of world.solidAsteroids()) shove(world, s, a, ab, 0.5);
  const drones = world.drones.filter((d) => isExposed(d) && d.owner.side !== s.side),
    projectiles = world.projectiles.filter((p) => isLoose(p) && p.owner.side !== s.side);
  if (ab.subvert) {
    subvertCaught(world, s, drones, projectiles, ab);
    return;
  }
  for (const d of drones) shove(world, s, d, ab);
  for (const p of projectiles) {
    if (!isWithin(world, s, p, ab.radius)) continue;
    if (ab.destroysEnergyProjectiles && !p.gravity) {
      p.alive = false;
      world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
    } else shove(world, s, p, ab);
  }
}

/** Push something that a pulse reaches straight away from the ship, `k` times as hard as the pulse does. False if it is out of reach, or dead centre. */
function shove(world: World, s: Ship, e: Body, ab: AreaAbility, k = 1): boolean {
  const dx = world.arena.dx(s, e),
    dy = world.arena.dy(s, e);
  const d = hypot(dx, dy);
  if (d === 0 || d > ab.radius + e.r) return false;
  kick(e, dx / d, dy / d, ab.push * k);
  return true;
}

/** A subverter subverts the drones and projectiles it reaches, which go for a ship as it flies on from this step, pushed and all. (Two subverters subvert each other's.) */
function subvertCaught(world: World, s: Ship, drones: Drone[], projectiles: Projectile[], ab: AreaAbility): void {
  const reaches = (e: Body) => isWithin(world, s, e, ab.radius);
  const caught = { drones: drones.filter(reaches), projectiles: projectiles.filter(reaches) };
  onceAllHaveActed(world, () => {
    for (const d of caught.drones) if (d.alive) subvertDrone(world, s, d, ab);
    for (const p of caught.projectiles) if (isLoose(p) && !p.tether) subvertProjectile(world, s, p, ab);
  });
}

/** Subverter: an enemy projectile (but a claw, which is on its ship's chain) changes sides and turns on its maker, or just turns back if its maker is cloaked. */
export function subvertProjectile(world: World, s: Ship, p: Projectile, ab: AreaAbility): void {
  p.launcher ??= p.owner;
  p.owner = s;
  p.noFriendly = true;
  p.missed = null;
  if (p.orbit && !p.launched) p.launched = true;
  p.returning = false;
  p.returns = null;
  sendBack(world, s, p);
  p.color = ab.color;
  if (p.ability?.type === 'projectile' && !p.ability.lifetime) p.lifetime = 0; // (a knife that lasts for ever is only given a lifetime to strike)
  p.age = Math.min(p.age, p.lifetime * 0.5); // fresh legs for the trip back
  world.emit({ type: 'subvert', x: p.x, y: p.y, color: ab.color });
}

/** A projectile that `s` has subverted flies off from it at the enemy, or back the way it came if there is none to see. */
function sendBack(world: World, s: Ship, p: Projectile): void {
  const t = enemyToSeek(world, s, p);
  const sp = Math.max(hypot(p.vx - s.vx, p.vy - s.vy), p.speed || 0, 200);
  const a = t ? world.arena.bearing(p, t) : turned(courseOf(p), HALF_TURN);
  p.vx = s.vx + cos(a) * sp;
  p.vy = s.vy + sin(a) * sp;
  p.angle = a;
}

/** Subverter: an enemy drone defects. A crewed one docks its crew with its new side. */
export function subvertDrone(world: World, s: Ship, d: Drone, ab: AreaAbility): void {
  d.launcher ??= d.owner;
  d.owner = s;
  d.attached = null;
  d.color = ab.color;
  world.emit({ type: 'subvert', x: d.x, y: d.y, color: d.color });
}
