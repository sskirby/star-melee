// Bodies that bump into each other: ships, asteroids, platforms, drones and the central body.

import { abilitiesOfType } from '../../config/abilities/index.ts';
import { inverseMass, speedAlong } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import { bounce, isExposed, solidStructures } from '../world/bodies.ts';
import type { Asteroid, Body, Drone, Part, Platform, Ship, SolidBody, Transport } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { damageAsteroid, destroyAsteroid } from '../asteroid/breaking.ts';
import { flagshipRam, isInHull, partsOffSolidBody, pushOut, spendFlagshipRam } from '../ship/flagship-hull.ts';
import { builtInRam, eatAsteroids } from '../ship/gear.ts';
import { damageShip } from '../ship/hull.ts';
import { destroyLimpets } from '../ship/limpets.ts';
import { BLAST } from '../projectile/bomb.ts';
import { destroyDrone } from '../drone/drone.ts';
import { isChanging } from '../hazards/new-body.ts';
import { fliesThrough } from './projectiles.ts';

export function collisionDamage(world: World, speed: number): number {
  const c = world.game.collisions;
  return speed < c.minDamageSpeed ? 0 : Math.max(1, Math.round(speed * c.damagePerSpeed));
}

/**
 * A ship hitting an asteroid: the harder the knock (closing speed times the pair's
 * reduced mass), the more it hurts, so a light ship glancing off a pebble is
 * barely scratched while a dreadnought ploughing into a boulder feels it.
 * Unlike other bumps there is no 1-crew minimum: a knock worth under half a
 * crew does nothing.
 */
export function asteroidDamage(world: World, s: Ship, a: Asteroid, speed: number): number {
  const c = world.game.collisions;
  if (speed < c.minDamageSpeed) return 0;
  const ims = inverseMass(s),
    ima = inverseMass(a);
  const reducedMass = ims + ima > 0 ? 1 / (ims + ima) : 0;
  return Math.round(speed * reducedMass * c.asteroidDamagePerImpulse);
}

/** Ships bounce off the central body or a singularity (and get hurt); asteroids and drones that touch it are destroyed. */
export function thingsHitSolidBody(world: World, body: SolidBody, ships: Ship[]): void {
  const pl = world.game.centralBody;
  partsOffSolidBody(world, body, pl.restitution);
  for (const s of ships) {
    if (!s.alive) continue;
    const sp = bounce(world, s, body, pl.restitution);
    if (sp > 30 && s.centralBodyHitCooldown <= 0) crashOnSolidBody(world, s, body, sp);
  }
  for (const a of world.solidAsteroids()) {
    if (world.arena.touching(a, body)) destroyAsteroid(world, a, false);
  }
  for (const d of world.drones) {
    if (isExposed(d) && world.arena.touching(d, body)) destroyDrone(world, d, true);
  }
}

/** A ship that flies into the central body or a singularity is hurt, and not again for a moment. */
function crashOnSolidBody(world: World, s: Ship, body: SolidBody, speed: number): void {
  const pl = world.game.centralBody;
  s.centralBodyHitCooldown = 0.4;
  if (body.kind === 'centralBody' && isChanging(world)) return; // (the body may have grown into it)
  damageShip(
    world,
    s,
    Math.max(pl.minDamage, Math.round(speed * pl.damagePerSpeed)),
    s.x,
    s.y,
    body.kind === 'well'
      ? { what: 'singularity', speed }
      : { what: 'centralBody', speed, name: world.theme.centralBody.name },
  );
  world.emit({ type: 'impact', x: s.x, y: s.y, color: '#ffffff' });
}

/** The damage `s` does by ramming `other`, on top of the knock itself, which only `other` then feels: with a ramming buff, with a ram built in (gear) if it is what hit, and for a flagship that is desperate. */
function ramDamage(world: World, s: Ship, other: Body): number {
  return (s.buff?.ab.ramDamage ?? 0) + builtInRam(world, s, other) + (other.kind === 'ship' ? flagshipRam(s) : 0);
}
/** A ramming buff is spent on the ship it hits. */
function spendRam(s: Ship): void {
  if (s.buff?.ab.ramDamage) s.buff = null;
  spendFlagshipRam(s);
}

/** A ship's ram hits another ship, unless that has one built in there too, and is spent on it. */
function ramShip(world: World, s: Ship, other: Ship, amount: number): void {
  if (!builtInRam(world, other, s)) knock(world, other, amount, s);
  spendRam(s);
  world.emit({ type: 'ram', id: s.id, x: other.x, y: other.y });
}

/** If a ship has just died against this other one, it takes that along with what it does then (kamikaze). */
function lastBlow(world: World, s: Ship, other: Ship): void {
  const amount = s.alive ? 0 : Math.max(0, ...abilitiesOfType(s.cfg, 'buff').map((ab) => ab.kamikaze));
  if (!amount || !other.alive) return;
  damageShip(world, other, amount, s.x, s.y, null, BLAST, true, s);
  world.emit({ type: 'ram', id: s.id, x: other.x, y: other.y });
}

/** What a ship loses by running into another (or a platform, which is nobody's). */
const knock = (world: World, s: Ship, amount: number, from: Ship | null): void =>
  damageShip(world, s, amount, s.x, s.y, null, undefined, false, from);

/** Ships bump each other; a ramming buff deals its damage and is spent. */
export function shipsBump(world: World, ships: Ship[]): void {
  for (let i = 0; i < ships.length; i++) {
    for (let j = i + 1; j < ships.length; j++) {
      const a = ships[i],
        b = ships[j];
      if (isInHull(world, b, a) || isInHull(world, a, b)) continue; // (structuresBump sends it out)
      const sp = bounce(world, a, b, world.game.collisions.restitution);
      if (sp <= 0) continue;
      world.emit({ type: 'bump', x: a.x, y: a.y, speed: sp });
      if (a.side === b.side && (a.flagship || b.flagship)) continue; // (its own escorts only bump into it)
      const dmg = collisionDamage(world, sp),
        wrecked = !a.alive || !b.alive;
      // A ship with a ramming buff deals its ram damage, takes none, and the buff is spent. Allies only bump.
      // Behind a built-in ram, not even another ship's ramming hurts.
      const hard = sp >= world.game.collisions.minDamageSpeed && a.side !== b.side;
      const ramA = hard && ramDamage(world, a, b),
        ramB = hard && ramDamage(world, b, a);
      if (ramA) ramShip(world, a, b, ramA + dmg);
      else if (dmg && !ramB) knock(world, b, dmg, a);
      if (ramB) ramShip(world, b, a, ramB + dmg);
      else if (dmg && !ramA) knock(world, a, dmg, b);
      if (a.side !== b.side && !wrecked) {
        lastBlow(world, a, b);
        lastBlow(world, b, a);
      }
    }
  }
}

/**
 * An asteroid touches a hull: `body` is the ship `s` itself, or a part of that flagship. A knock at `minDamageSpeed` or more
 * (however light the asteroid) destroys the drones on the hull that it touches, limpets too, but none elsewhere on it. Says how fast they closed, as
 * `bounce` does, and whether a drone took the blow, which the ship then doesn't feel.
 */
function asteroidHitsHull(world: World, s: Ship, body: Body, a: Asteroid): { speed: number; taken: boolean } {
  const { minDamageSpeed, restitution } = world.game.collisions;
  // (before the bounce moves them apart)
  const taken = closingSpeed(world, body, a) >= minDamageSpeed && crushDrones(world, s, body, a);
  return { speed: bounce(world, body, a, restitution), taken };
}

/** How fast two bodies close on each other along the line between them. */
export function closingSpeed({ arena }: World, a: Moving, b: Moving): number {
  const apart = arena.distance(a, b) || 1;
  return speedAlong(a, b, arena.dx(a, b) / apart, arena.dy(a, b) / apart);
}

/** A hard knock destroys the drones on a hull where the asteroid touches it, limpets too. Says if one was there to take the blow. */
function crushDrones(world: World, s: Ship, body: Body, a: Asteroid): boolean {
  const { arena } = world;
  // What is on a hull sits a little way in, deeper on a big one: the asteroid meets it at the edge.
  const caught = (b: Point & { r: number }) => {
    const edge = arena.distance(body, b) < body.r ? arena.pointFrom(body, arena.bearing(body, b), body.r) : b;
    return arena.touching({ x: edge.x, y: edge.y, r: b.r }, a);
  };
  const hit = world.drones.filter((d) => d.alive && d.attached === s && caught(d));
  for (const d of hit) destroyDrone(world, d, true);
  return destroyLimpets(world, s, caught) || hit.length > 0;
}

/** Ships against asteroids (a ramming prow smashes asteroids unharmed), and asteroids against each other. */
export function asteroidsBump(world: World, ships: Ship[], asteroids: Asteroid[]): void {
  eatAsteroids(world, ships, asteroids);
  for (const s of ships) {
    if (!s.alive) continue;
    for (const a of asteroids) {
      if (!a.alive || !world.arena.touching(s, a)) continue;
      const { speed: sp, taken } = asteroidHitsHull(world, s, s, a);
      if (sp > 0) world.emit({ type: 'bump', x: s.x, y: s.y, speed: sp });
      if (s.flagship) {
        damageAsteroid(world, a, collisionDamage(world, sp));
        continue;
      } // (too big to feel it)
      const dmg = asteroidDamage(world, s, a, sp);
      const ram = ramDamage(world, s, a);
      if (ram && sp >= world.game.collisions.minDamageSpeed)
        damageAsteroid(world, a, ram + dmg); // a ramming prow smashes asteroids unharmed
      else if (dmg) {
        if (!taken) damageShip(world, s, dmg, s.x, s.y, { what: 'asteroid', speed: sp });
        damageAsteroid(world, a, dmg);
      }
    }
  }
  asteroidsBumpAsteroids(world, asteroids);
}

/** Every asteroid against every other: over a hundred pairs a step, of which hardly any touch. (A small function of its own, which the JavaScript engine makes far faster than a part of a large one.) */
function asteroidsBumpAsteroids(world: World, asteroids: Asteroid[]): void {
  const { arena } = world;
  for (let i = 0; i < asteroids.length; i++) {
    const a = asteroids[i];
    for (let j = i + 1; j < asteroids.length; j++) {
      const b = asteroids[j];
      const reach = a.r + b.r;
      if (
        Math.abs(arena.shortX(b.x - a.x)) >= reach ||
        Math.abs(arena.shortY(b.y - a.y)) >= reach ||
        !a.alive ||
        !b.alive
      )
        continue;
      const sp = bounce(world, a, b, world.game.collisions.restitution);
      if (sp > 0) world.emit({ type: 'bump', x: a.x, y: a.y, speed: sp, asteroids: true });
    }
  }
}

/** Ships and asteroids bounce off a platform, a transport or a part of a flagship, which they don't move. Only an enemy's ram hurts it. A desperate flagship rams with every part it has. */
export function structuresBump(world: World, ships: Ship[], asteroids: Asteroid[]): void {
  for (const p of solidStructures(world)) {
    const by = p.kind === 'part' ? p.owner : null;
    for (const a of asteroids) {
      if (!a.alive) continue;
      if (by) {
        if (world.arena.touching(p, a)) asteroidHitsHull(world, by, p, a);
      } else bounce(world, a, p, world.game.collisions.restitution);
    }
    for (const s of ships) {
      if (!s.alive || !p.alive || s === by) continue;
      if (by && isInHull(world, by, s)) {
        pushOut(world, by, s);
        continue;
      }
      shipHitsStructure(world, s, p, by);
    }
  }
}

/** A ship bounces off a platform, a transport or a part of the flagship `by`, and one of the two may be hurt. */
function shipHitsStructure(world: World, s: Ship, p: Platform | Transport | Part, by: Ship | null): void {
  const sp = bounce(world, s, p, world.game.collisions.restitution);
  if (sp <= 0) return;
  world.emit({ type: 'bump', x: s.x, y: s.y, speed: sp });
  const dmg = collisionDamage(world, sp);
  if (!dmg) return;
  const ram = s.side !== p.side ? ramDamage(world, s, p) : 0;
  if (ram) {
    world.damage(p, ram + dmg, p.x, p.y, s);
    spendRam(s);
    world.emit({ type: 'ram', id: s.id, x: p.x, y: p.y });
  } else if (!by) knock(world, s, dmg, null);
  else if (s.side !== p.side) hitByFlagship(world, s, by, dmg); // (its own escorts only bump into it)
}

/** A ship is hurt by a knock against a flagship, all the more if that is desperate, and may take it along. */
function hitByFlagship(world: World, s: Ship, by: Ship, dmg: number): void {
  const rams = flagshipRam(by);
  knock(world, s, dmg + rams, by);
  if (rams) {
    spendFlagshipRam(by);
    world.emit({ type: 'ram', id: by.id, x: s.x, y: s.y });
  }
  lastBlow(world, s, by);
}

/** Drones bounce off asteroids, platforms, transports and an enemy flagship's parts, but for a swarmer that has found an enemy's transport, and those that latch on to a hull. */
export function dronesBump(world: World, asteroids: Asteroid[]): void {
  if (!world.drones.length) return;
  const inTheWay = [...asteroids, ...solidStructures(world)];
  for (const d of world.drones) {
    if (!isExposed(d)) continue;
    const at = rammedTransport(world, d);
    if (at) {
      destroyDrone(world, d, true);
      world.damage(at, d.ab.damage, d.x, d.y, d.owner);
      continue;
    }
    for (const a of inTheWay)
      if (a.alive && !fliesThrough(d, a)) bounce(world, d, a, world.game.collisions.restitution);
  }
}

/** The enemy transport that a swarmer has flown into: it goes off on one, as on a ship. */
function rammedTransport(world: World, d: Drone) {
  if (d.type !== 'swarmer' || d.returning) return undefined;
  return world.transports.find((t) => t.alive && t.side !== d.owner.side && world.arena.touching(d, t));
}
