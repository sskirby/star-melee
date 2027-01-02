// Projectiles that hit something: ships, drones, asteroids, and each other.

import { hullId, isExposed, isLoose, isSolidAsteroid, paceOf, structures } from '../world/bodies.ts';
import type { solidStructures } from '../world/bodies.ts';
import type { Asteroid, Body, Drone, Projectile, Ship, SolidBody } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid } from '../asteroid/breaking.ts';
import { touchesHull } from '../ship/flagship-hull.ts';
import { damageShip, evades, isSoaked } from '../ship/hull.ts';
import { goOff } from '../projectile/bomb.ts';
import { banks, ricochet } from '../projectile/bouncing.ts';
import { afflict, push, shootDown, hitByProjectile, spendOnProjectile } from '../projectile/hits.ts';
import { isArmedMine, setOffMine } from '../projectile/laid-mine.ts';
import { endProjectile, stopProjectile } from '../projectile/projectile.ts';
import { clampOn, latchTo } from '../drone/boarding.ts';
import { LATCHING, destroyDrone } from '../drone/drone.ts';

/** A flagship's own drones pass its parts, and one that latches on passes any flagship's. */
export const fliesThrough = (d: Drone, a: Asteroid | ReturnType<typeof solidStructures>[number]): boolean =>
  a.kind === 'part' && (a.side === d.owner.side || LATCHING.has(d.type));

/** Leeches and boarders latch on to enemy ships, and limpets too, unless the ship is guarded (as by a shield or invulnerability) or has no room for more; swarmers blow themselves up on them; fighters just fly. */
export function dronesReachHulls(world: World, ships: Ship[]): void {
  for (const d of world.drones) {
    if (!isExposed(d) || !LATCHING.has(d.type) || d.returning) continue;
    for (const s of ships) {
      if (s.side === d.owner.side || !s.alive) continue;
      if (!touchesHull(world, s, d)) continue;
      if (d.type === 'swarmer') goOffOn(world, d, s);
      else if (d.type === 'limpet') clampOn(world, d, s);
      else takeHold(world, d, s);
      break;
    }
  }
}

/** A swarmer blows itself up on a hull. */
function goOffOn(world: World, d: Drone, s: Ship): void {
  destroyDrone(world, d);
  damageShip(world, s, d.ab.damage, { at: d, from: d.owner });
}

/** A leech or a boarder fastens on to a hull, with so much to drain, or so long to board. */
function takeHold(world: World, d: Drone, s: Ship): void {
  d.attached = s;
  latchTo(world, d, s);
  d.drain = d.type === 'boarder' ? d.ab.boardTime : drainOf(d.ab);
  d.acc = 0;
  world.emit({ type: d.type === 'boarder' ? 'board' : 'impact', id: s.id, x: d.x, y: d.y, color: d.color });
}

/** How near two projectiles have to pass to hit each other, on top of their sizes. */
const PROJECTILE_ROOM = 2;

/** Projectiles against projectiles: flak, and those that can be shot down (missiles, mines, the Teardrop's needles), which uses up the projectile that did it. */
export function projectilesHitProjectiles(world: World): void {
  const projectiles = world.projectiles;
  if (!projectiles.some((p) => p.destroysProjectiles || p.shootable || p.stoppedByShots)) return;
  for (let i = 0; i < projectiles.length; i++) {
    const a = projectiles[i];
    if (!isLoose(a) || a.tether) continue; // (a claw destroys them all: clawsCatch)
    for (let j = i + 1; j < projectiles.length; j++) {
      const b = projectiles[j];
      if (!isLoose(b) || b.tether || a.owner.side === b.owner.side) continue;
      if (!destroys(a, b) && !destroys(b, a)) continue;
      if (a.struckBy?.has(b.id) || b.struckBy?.has(a.id)) continue; // (they have hit each other, and are still passing)
      if (metInStep(world, a, b, PROJECTILE_ROOM)) {
        clash(world, a, b);
        if (!a.alive) break;
        if (b.alive) (a.struckBy ??= new Set()).add(b.id);
      }
    }
  }
}

/** Whether two projectiles touched, or came within `slack` of it, at any time in this step: fast ones fly past each other within one. */
function metInStep(world: World, a: Projectile, b: Projectile, slack: number): boolean {
  const t = Math.min(world.dt, a.age, b.age); // (no further back than when the newer was fired)
  const pa = paceOf(world, a),
    pb = paceOf(world, b);
  return (
    world.arena.distanceToSegment(b, a, (b.vx * pb - a.vx * pa) * t, (b.vy * pb - a.vy * pa) * t) < a.r + b.r + slack
  );
}

/** Does one projectile, meeting another, destroy it (or take one of the hits it can take)? */
const destroys = (a: Projectile, b: Projectile): boolean => a.destroysProjectiles || b.shootable || b.stoppedByShots;

/** Two projectiles meet: each shoots the other down, if it can, and is used up by doing so. */
function clash(world: World, a: Projectile, b: Projectile): void {
  const destroyB = destroys(a, b),
    destroyA = destroys(b, a);
  world.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
  if (destroyB) shootDown(world, b);
  if (destroyA) shootDown(world, a);
  else spendOnProjectile(world, a, b);
  if (!destroyB) spendOnProjectile(world, b, a);
}

/** One projectile against the `solid` bodies, ships, drones, platforms and asteroids. */
export function projectileHits(world: World, p: Projectile, ships: Ship[], solid: SolidBody[]): void {
  if (hitSolidBody(world, p, solid)) return;
  if (goOffAtAsteroid(world, p)) return;
  if (p.triggerRadius || p.fuse) return; // but for asteroids, mines go off by proximity, fused bombs on their timer
  // (A disc that turns back is still there to hit what comes next.)
  hitShips(world, p, ships);
  if (p.alive) hitDrones(world, p);
  if (p.alive) hitStructures(world, p);
  if (p.alive) hitAsteroids(world, p);
}

/** Whether a projectile bounces off what it can't go through (the central body, a singularity or an asteroid), rather than stopping there. */
const bouncesOff = (p: Projectile, body: Body | SolidBody): boolean => banks(p, body) || p.bounces > 0 || !!p.returns;

/** The central body or a singularity in a projectile's way bounces it off or stops it. Says if one was. */
function hitSolidBody(world: World, p: Projectile, solid: SolidBody[]): boolean {
  const body = solid.find((b) => world.arena.touching(p, b));
  if (!body) return false;
  if (bouncesOff(p, body)) ricochet(world, p, body);
  else stopProjectile(world, p);
  return true;
}

/** An armed mine goes off against an asteroid that its own side's claw isn't holding. Says if it did. */
function goOffAtAsteroid(world: World, p: Projectile): boolean {
  if (!isArmedMine(world, p) || p.piercesRocks || (p.orbit && !p.launched) || world.endTimer !== null) return false;
  const a = world.solidAsteroids().find((a) => a.carried?.side !== p.owner.side && world.arena.touching(p, a));
  if (!a) return false;
  setOffMine(world, p);
  damageAsteroid(world, a, p.damage);
  return true;
}

function hitShips(world: World, p: Projectile, ships: Ship[]): void {
  for (const s of ships) {
    if (!s.alive || !p.alive || sparesShip(world, p, s)) continue;
    if (p.hits?.has(s.id) || (p.returning && p.hitId === s.id)) continue;
    if (!world.arena.touching(p, s)) continue;
    if (rollToEvade(world, p, s)) continue;
    if (p.explode || p.flak) {
      goOff(world, p);
      break;
    }
    strikeShip(world, p, s);
    if (p.pierces) {
      p.hits!.add(s.id);
      continue;
    }
    if (p.returns) {
      p.returning = true;
      p.hitId = s.id;
      if (s.flagship) (p.hits ??= new Set()).add(s.id); /* (nor does it hit its parts on the way back) */
      break;
    }
    endProjectile(world, p);
    break;
  }
}

/** Whether a projectile leaves this ship be: its own side's, but for the ship that fired it, once the projectile is armed, where own projectiles hurt. */
function sparesShip(world: World, p: Projectile, s: Ship): boolean {
  const combat = world.game.combat;
  return (
    s.side === p.owner.side &&
    (p.noFriendly || !combat.ownShotsHurt || s !== p.owner || p.age < combat.projectileArmTime)
  );
}

/** A mirage field can let a projectile pass straight through. It is rolled for once per projectile, and `p` remembers whom it missed. */
function rollToEvade(world: World, p: Projectile, s: Ship): boolean {
  if (p.missed === s.id) return true;
  if (s.side === p.owner.side || !evades(world, s, p.x, p.y)) return false;
  p.missed = s.id;
  return true;
}

/** A projectile strikes a hull: it shoves the ship and hurts it, and leaves on another's what it carries. */
function strikeShip(world: World, p: Projectile, s: Ship): void {
  push(p, s);
  const soaked = isSoaked(world, s, p.damage, p.x, p.y);
  damageShip(world, s, p.damage, { at: p, by: hitByProjectile(p), from: p.owner });
  if (s !== p.owner && !soaked) afflict(world, p, s);
}

function hitDrones(world: World, p: Projectile): void {
  for (const d of world.drones) {
    if (!isExposed(d) || d.owner.side === p.owner.side || p.hits?.has(d.id)) continue;
    if (world.arena.touching(p, d)) {
      if (p.explode || p.flak) {
        goOff(world, p);
        break;
      }
      world.damage(d, p.damage, { at: p, by: hitByProjectile(p), from: p.owner });
      if (p.pierces) {
        p.hits!.add(d.id);
        continue;
      }
      if (p.returns) {
        p.returning = true;
        break;
      }
      endProjectile(world, p);
      break;
    }
  }
}

/** Platforms, transports and the parts of a flagship. */
function hitStructures(world: World, p: Projectile): void {
  for (const d of structures(world)) {
    if (!d.alive || d.side === p.owner.side || p.hits?.has(hullId(d)!) || !world.arena.touching(p, d)) continue;
    if (p.explode || p.flak) {
      goOff(world, p);
      break;
    }
    world.damage(d, p.damage, { at: p, by: hitByProjectile(p), from: p.owner });
    if (d.kind === 'part') afflict(world, p, d.owner);
    if (p.pierces) {
      p.hits!.add(hullId(d)!);
      continue;
    }
    if (p.returns) {
      p.returning = true;
      (p.hits ??= new Set()).add(hullId(d)!);
      break;
    } // (`hitId` is for ships: it may touch both)
    endProjectile(world, p);
    break;
  }
}

function hitAsteroids(world: World, p: Projectile): void {
  const asteroids = world.asteroids,
    many = asteroids.length; // (not the pieces that it breaks off them)
  for (let i = 0; i < many; i++) {
    const a = asteroids[i];
    if (!isSolidAsteroid(a) || p.hits?.has(a.id) || a.carried?.side === p.owner.side) continue; // (nobody shoots what their own claw holds)
    if (world.arena.touching(p, a)) {
      if ((p.explode || p.flak) && !banks(p, a) && !p.piercesRocks) {
        goOff(world, p);
        break;
      }
      if (!p.piercesRocks && bouncesOff(p, a)) {
        damageAsteroid(world, a, p.damage);
        ricochet(world, p, a);
        break;
      }
      push(p, a);
      world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: hitByProjectile(p) });
      damageAsteroid(world, a, p.damage);
      if (p.pierces || p.piercesRocks) {
        p.hits!.add(a.id);
        continue;
      }
      endProjectile(world, p);
      break;
    }
  }
}

/** How much a leech takes before it lets go. One that drains nothing lets go at once. */
const drainOf = ({ drainPerSecond, drainTotal }: Drone['ab']): number => (drainPerSecond > 0 ? drainTotal : 0);
