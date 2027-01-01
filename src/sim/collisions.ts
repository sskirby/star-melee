// Bodies bumping into each other, and shots hitting things.

import { inverseMass, kick, moveApart, speedAlong } from './motion.ts';
import { isExposed, isLoose, isSolidRock, LATCHING } from './common.ts';
import { clawsCatch } from './claw.ts';
import {
  shootDown,
  goOff,
  endShot,
  afflict,
  stopShot,
  ricochet,
  push,
  spendOnShot,
  isArmedMine,
  setOffMine,
} from './projectiles.ts';
import { clampOn, dropLimpets, killDrone, latchTo } from './drones.ts';
import { glowsBurn } from './beams.ts';
import { collideWalls, paceOf } from './fields.ts';
import { evades, isSoaked, damageShip, damageAsteroid, destroyAsteroid, shotBy, BLAST } from './damage.ts';
import { together } from './turns.ts';
import { banks, builtInRam, eatRocks } from './gear.ts';
import { flagshipRam, hullId, isInHull, partsOffBody, pushOut, spendFlagshipRam, touchesHull } from './flagship.ts';
import { solidStructures, structures } from './platforms.ts';
import { abilitiesOfType } from '../config/abilities/index.ts';
import { hypot } from '../maths/trig.ts';
import { isChanging } from './new-body.ts';
import type { World } from './world.ts';
import type { Asteroid, Body, Drone, Point, Projectile, Ship, SolidBody } from './entities.ts';

/** Bounce two bodies apart; returns the closing speed along the normal (0 if not touching). */
export function bounce(world: World, a: Body, b: Body | SolidBody, restitution: number): number {
  const minD = a.r + b.r;
  // Most pairs are far apart on one axis: skip them before the full distance (same result, much faster).
  const dx = world.arena.dx(a, b);
  if (dx >= minD || dx <= -minD) return 0;
  const dy = world.arena.dy(a, b);
  if (dy >= minD || dy <= -minD) return 0;
  const d = hypot(dx, dy);
  if (d >= minD || d === 0) return 0;
  const nx = dx / d,
    ny = dy / d;
  const ima = inverseMass(a),
    imb = b.kind === 'centralBody' || b.kind === 'well' ? 0 : inverseMass(b);
  const total = ima + imb;
  if (total === 0) return 0;
  // Push apart so they no longer overlap, the lighter one further.
  moveApart(world.arena, a, b, nx, ny, minD - d, ima / total, imb / total);
  const closing = speedAlong(a, b, nx, ny);
  if (closing <= 0) return 0;
  // Then each bounces back along the line between them, the lighter one faster.
  const impulse = ((1 + restitution) * closing) / total;
  kick(a, nx, ny, -impulse * ima);
  kick(b, nx, ny, impulse * imb);
  return closing;
}

export function collisionDamage(world: World, speed: number): number {
  const c = world.game.collisions;
  return speed < c.minDamageSpeed ? 0 : Math.max(1, Math.round(speed * c.damagePerSpeed));
}

/**
 * A ship hitting a rock: the harder the knock (closing speed times the pair's
 * reduced mass), the more it hurts, so a light ship glancing off a pebble is
 * barely scratched while a dreadnought ploughing into a boulder feels it.
 * Unlike other bumps there is no 1-crew minimum: a knock worth under half a
 * crew does nothing.
 */
export function rockDamage(world: World, s: Ship, a: Asteroid, speed: number): number {
  const c = world.game.collisions;
  if (speed < c.minDamageSpeed) return 0;
  const ims = inverseMass(s),
    ima = inverseMass(a);
  const reducedMass = ims + ima > 0 ? 1 / (ims + ima) : 0;
  return Math.round(speed * reducedMass * c.asteroidDamagePerImpulse);
}

/** Everything touching everything else, once per step, in this order. */
export function collide(world: World): void {
  const ships = world.ships.filter((s) => s.alive),
    solid = world.solidBodies();
  for (const body of solid) bodyHits(world, body, ships);
  shipsBump(world, ships);
  const rocks = world.solidAsteroids().filter((a) => !a.held); // (what a claw carries bumps into nothing)
  rocksBump(world, ships, rocks);
  dronesBump(world, rocks);
  platformsBump(world, ships, rocks);
  glowsBurn(world); // (before what it stops gets to the hull)
  dronesLatchOn(world, ships);
  if (world.projectiles.length || world.walls.length)
    together(world, () => {
      clawsCatch(world, ships);
      shotsHitShots(world);
      for (const p of world.projectiles) if (isLoose(p) && !p.tether) shotHits(world, p, ships, solid);
      collideWalls(world);
    });
}

/** Ships bounce off the central body or a singularity (and get hurt); asteroids and drones that touch it are destroyed. */
function bodyHits(world: World, body: SolidBody, ships: Ship[]): void {
  const pl = world.game.centralBody;
  partsOffBody(world, body, pl.restitution);
  for (const s of ships) {
    if (!s.alive) continue;
    const sp = bounce(world, s, body, pl.restitution);
    if (sp > 30 && s.centralBodyHitCooldown <= 0) crashOnBody(world, s, body, sp);
  }
  for (const a of world.solidAsteroids()) {
    if (world.arena.touching(a, body)) destroyAsteroid(world, a, false);
  }
  for (const d of world.drones) {
    if (isExposed(d) && world.arena.touching(d, body)) killDrone(world, d, true);
  }
}

/** A ship that flies into the central body or a singularity is hurt, and not again for a moment. */
function crashOnBody(world: World, s: Ship, body: SolidBody, speed: number): void {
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

/** If a ship has just died against this other one, it takes that along with what it does then (kamikaze). */
function lastBlow(world: World, s: Ship, other: Ship): void {
  const amount = s.alive ? 0 : Math.max(0, ...abilitiesOfType(s.cfg, 'buff').map((ab) => ab.kamikaze));
  if (!amount || !other.alive) return;
  damageShip(world, other, amount, s.x, s.y, null, BLAST, true, s);
  world.emit({ type: 'ram', id: s.id, x: other.x, y: other.y });
}

/** What a ship loses by running into another (or a platform, which is nobody's). */
const knock = (world: World, from: Ship | null, s: Ship, amount: number): void =>
  damageShip(world, s, amount, s.x, s.y, null, undefined, false, from);

/** Ships bump each other; a ramming buff deals its damage and is spent. */
function shipsBump(world: World, ships: Ship[]): void {
  for (let i = 0; i < ships.length; i++) {
    for (let j = i + 1; j < ships.length; j++) {
      const a = ships[i],
        b = ships[j];
      if (isInHull(world, a, b) || isInHull(world, b, a)) continue; // (platformsBump sends it out)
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
      if (ramA) {
        if (!builtInRam(world, b, a)) knock(world, a, b, ramA + dmg);
        spendRam(a);
        world.emit({ type: 'ram', id: a.id, x: b.x, y: b.y });
      } else if (dmg && !ramB) knock(world, a, b, dmg);
      if (ramB) {
        if (!builtInRam(world, a, b)) knock(world, b, a, ramB + dmg);
        spendRam(b);
        world.emit({ type: 'ram', id: b.id, x: a.x, y: a.y });
      } else if (dmg && !ramA) knock(world, b, a, dmg);
      if (a.side !== b.side && !wrecked) {
        lastBlow(world, a, b);
        lastBlow(world, b, a);
      }
    }
  }
}

/**
 * A rock touches a hull: `body` is the ship `s` itself, or a part of that flagship. A knock at `minDamageSpeed` or more
 * (however light the rock) destroys the drones on the hull that it touches, limpets too, but none elsewhere on it. Says how fast they closed, as
 * `bounce` does, and whether a drone took the blow, which the ship then doesn't feel.
 */
function rockHitsHull(world: World, s: Ship, body: Body, a: Asteroid): { speed: number; taken: boolean } {
  const { minDamageSpeed, restitution } = world.game.collisions;
  // (before the bounce moves them apart)
  const taken = closingSpeed(world, body, a) >= minDamageSpeed && crushDrones(world, s, body, a);
  return { speed: bounce(world, body, a, restitution), taken };
}

/** How fast two bodies close on each other along the line between them. */
function closingSpeed({ arena }: World, a: Body, b: Body): number {
  const apart = arena.distance(a, b) || 1;
  return speedAlong(a, b, arena.dx(a, b) / apart, arena.dy(a, b) / apart);
}

/** A hard knock destroys the drones on a hull where the rock touches it, limpets too. Says if one was there to take the blow. */
function crushDrones(world: World, s: Ship, body: Body, a: Asteroid): boolean {
  const { arena } = world;
  // What is on a hull sits a little way in, deeper on a big one: the rock meets it at the edge.
  const caught = (b: Point & { r: number }) => {
    const edge = arena.distance(body, b) < body.r ? arena.pointFrom(body, arena.bearing(body, b), body.r) : b;
    return arena.touching({ x: edge.x, y: edge.y, r: b.r }, a);
  };
  const hit = world.drones.filter((d) => d.alive && d.attached === s && caught(d));
  for (const d of hit) killDrone(world, d, true);
  return dropLimpets(world, s, caught) || hit.length > 0;
}

/** Ships against asteroids (a ramming prow smashes rocks unharmed), and asteroids against each other. */
function rocksBump(world: World, ships: Ship[], rocks: Asteroid[]): void {
  eatRocks(world, ships, rocks);
  for (const s of ships) {
    if (!s.alive) continue;
    for (const a of rocks) {
      if (!a.alive || !world.arena.touching(s, a)) continue;
      const { speed: sp, taken } = rockHitsHull(world, s, s, a);
      if (sp > 0) world.emit({ type: 'bump', x: s.x, y: s.y, speed: sp });
      if (s.flagship) {
        damageAsteroid(world, a, collisionDamage(world, sp));
        continue;
      } // (too big to feel it)
      const dmg = rockDamage(world, s, a, sp);
      const ram = ramDamage(world, s, a);
      if (ram && sp >= world.game.collisions.minDamageSpeed)
        damageAsteroid(world, a, ram + dmg); // a ramming prow smashes rocks unharmed
      else if (dmg) {
        if (!taken) damageShip(world, s, dmg, s.x, s.y, { what: 'asteroid', speed: sp });
        damageAsteroid(world, a, dmg);
      }
    }
  }
  rocksBumpRocks(world, rocks);
}

/** Every rock against every other: over a hundred pairs a step, of which hardly any touch. (A small function of its own, which the JavaScript engine makes far faster than a part of a large one.) */
function rocksBumpRocks(world: World, rocks: Asteroid[]): void {
  const { arena } = world;
  for (let i = 0; i < rocks.length; i++) {
    const a = rocks[i];
    for (let j = i + 1; j < rocks.length; j++) {
      const b = rocks[j];
      const reach = a.r + b.r;
      if (
        Math.abs(arena.shortX(b.x - a.x)) >= reach ||
        Math.abs(arena.shortY(b.y - a.y)) >= reach ||
        !a.alive ||
        !b.alive
      )
        continue;
      const sp = bounce(world, a, b, world.game.collisions.restitution);
      if (sp > 0) world.emit({ type: 'bump', x: a.x, y: a.y, speed: sp, rocks: true });
    }
  }
}

/** Ships and rocks bounce off a platform, a transport or a part of a flagship, which they don't move. Only an enemy's ram hurts it. A desperate flagship rams with every part it has. */
function platformsBump(world: World, ships: Ship[], rocks: Asteroid[]): void {
  for (const p of solidStructures(world)) {
    const by = p.kind === 'part' ? p.owner : null;
    for (const a of rocks) {
      if (!a.alive) continue;
      if (by) {
        if (world.arena.touching(p, a)) rockHitsHull(world, by, p, a);
      } else bounce(world, a, p, world.game.collisions.restitution);
    }
    for (const s of ships) {
      if (!s.alive || !p.alive || s === by) continue;
      if (by && isInHull(world, s, by)) {
        pushOut(world, s, by);
        continue;
      }
      const sp = bounce(world, s, p, world.game.collisions.restitution);
      if (sp <= 0) continue;
      world.emit({ type: 'bump', x: s.x, y: s.y, speed: sp });
      const dmg = collisionDamage(world, sp),
        ram = s.side !== p.side && dmg ? ramDamage(world, s, p) : 0;
      if (ram) {
        world.damage(p, ram + dmg, p.x, p.y, s);
        spendRam(s);
        world.emit({ type: 'ram', id: s.id, x: p.x, y: p.y });
      } else if (dmg && by && s.side === p.side)
        continue; // (its own escorts only bump into it)
      else if (dmg) {
        const rams = by ? flagshipRam(by) : 0;
        knock(world, by, s, dmg + rams);
        if (rams) {
          spendFlagshipRam(by!);
          world.emit({ type: 'ram', id: by!.id, x: s.x, y: s.y });
        }
        if (by) lastBlow(world, s, by);
      }
    }
  }
}

/** Drones bounce off asteroids, platforms, transports and an enemy flagship's parts, but for a swarmer that has found an enemy's transport, and those that latch on to a hull. */
function dronesBump(world: World, rocks: Asteroid[]): void {
  if (!world.drones.length) return;
  const inTheWay = [...rocks, ...solidStructures(world)];
  for (const d of world.drones) {
    if (!isExposed(d)) continue;
    const at = rammedTransport(world, d);
    if (at) {
      killDrone(world, d, true);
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

/** A flagship's own drones pass its parts, and one that latches on passes any flagship's. */
const fliesThrough = (d: Drone, a: Asteroid | ReturnType<typeof solidStructures>[number]): boolean =>
  a.kind === 'part' && (a.side === d.owner.side || LATCHING.has(d.type));

/** Leeches, boarders and limpets latch on to enemy ships, swarmers blow themselves up on them; fighters just fly. */
function dronesLatchOn(world: World, ships: Ship[]): void {
  for (const d of world.drones) {
    if (!isExposed(d) || !LATCHING.has(d.type) || d.returning) continue;
    for (const s of ships) {
      if (s.side === d.owner.side || !s.alive) continue;
      if (!touchesHull(world, d, s)) continue;
      if (d.type === 'swarmer') goOffOn(world, d, s);
      else if (d.type === 'limpet') clampOn(world, d, s);
      else takeHold(world, d, s);
      break;
    }
  }
}

/** A swarmer blows itself up on a hull. */
function goOffOn(world: World, d: Drone, s: Ship): void {
  killDrone(world, d, true);
  damageShip(world, s, d.ab.damage, d.x, d.y, null, undefined, false, d.owner);
}

/** A leech or a boarder fastens on to a hull, with so much to drain, or so long to board. */
function takeHold(world: World, d: Drone, s: Ship): void {
  d.attached = s;
  latchTo(world, d, s);
  d.drain = d.type === 'boarder' ? d.ab.boardTime : d.ab.drainPerSecond > 0 ? d.ab.drainTotal : 0; // (one that drains nothing lets go at once)
  d.acc = 0;
  world.emit({ type: d.type === 'boarder' ? 'board' : 'impact', id: s.id, x: d.x, y: d.y, color: d.color });
}

/** How near two shots have to pass to hit each other, on top of their sizes. */
const SHOT_ROOM = 2;

/** Whether two shots touched, or came within `slack` of it, at any time in this step: fast ones fly past each other within one. */
function metInStep(world: World, a: Projectile, b: Projectile, slack: number): boolean {
  const t = Math.min(world.dt, a.age, b.age); // (no further back than when the newer was fired)
  const pa = paceOf(world, a),
    pb = paceOf(world, b);
  return (
    world.arena.distanceToSegment(b, a, (b.vx * pb - a.vx * pa) * t, (b.vy * pb - a.vy * pa) * t) < a.r + b.r + slack
  );
}

/** Shots against shots: flak, and those that can be shot down (missiles, mines, the Teardrop's needles), which uses up the shot that did it. */
function shotsHitShots(world: World): void {
  const shots = world.projectiles;
  if (!shots.some((p) => p.destroysProjectiles || p.shootable || p.stoppedByShots)) return;
  for (let i = 0; i < shots.length; i++) {
    const a = shots[i];
    if (!isLoose(a) || a.tether) continue; // (a claw destroys them all: clawsCatch)
    for (let j = i + 1; j < shots.length; j++) {
      const b = shots[j];
      if (!isLoose(b) || b.tether || a.owner.side === b.owner.side) continue;
      if (!destroys(a, b) && !destroys(b, a)) continue;
      if (a.struckBy?.has(b.id) || b.struckBy?.has(a.id)) continue; // (they have hit each other, and are still passing)
      if (metInStep(world, a, b, SHOT_ROOM)) {
        clash(world, a, b);
        if (!a.alive) break;
        if (b.alive) (a.struckBy ??= new Set()).add(b.id);
      }
    }
  }
}

/** Does one shot, meeting another, destroy it (or take one of the hits it can take)? */
const destroys = (a: Projectile, b: Projectile): boolean => a.destroysProjectiles || b.shootable || b.stoppedByShots;

/** Two shots meet: each shoots the other down, if it can, and is used up by doing so. */
function clash(world: World, a: Projectile, b: Projectile): void {
  const killB = destroys(a, b),
    killA = destroys(b, a);
  world.emit({ type: 'impact', x: a.x, y: a.y, color: '#ffffff' });
  if (killB) shootDown(world, b);
  if (killA) shootDown(world, a);
  else spendOnShot(world, a, b);
  if (!killB) spendOnShot(world, b, a);
}

/** One shot against the `solid` bodies, ships, drones, platforms and asteroids. */
function shotHits(world: World, p: Projectile, ships: Ship[], solid: SolidBody[]): void {
  if (hitBody(world, p, solid)) return;
  if (goOffAtRock(world, p)) return;
  if (p.triggerRadius || p.fuse) return; // but for rocks, mines go off by proximity, fused bombs on their timer
  // (A disc that turns back is still there to hit what comes next.)
  hitShips(world, p, ships);
  if (p.alive) hitDrones(world, p);
  if (p.alive) hitStructures(world, p);
  if (p.alive) hitRocks(world, p);
}

/** Whether a shot bounces off what it can't go through (the central body, a singularity or a rock), rather than stopping there. */
const bouncesOff = (p: Projectile, body: Body | SolidBody): boolean => banks(p, body) || p.bounces > 0 || !!p.returns;

/** The central body or a singularity in a shot's way bounces it off or stops it. Says if one was. */
function hitBody(world: World, p: Projectile, solid: SolidBody[]): boolean {
  const body = solid.find((b) => world.arena.touching(p, b));
  if (!body) return false;
  if (bouncesOff(p, body)) ricochet(world, p, body);
  else stopShot(world, p);
  return true;
}

/** An armed mine goes off against a rock that its own side's claw isn't holding. Says if it did. */
function goOffAtRock(world: World, p: Projectile): boolean {
  if (!isArmedMine(world, p) || p.piercesRocks || (p.orbit && !p.launched) || world.endTimer !== null) return false;
  const a = world.solidAsteroids().find((a) => a.held?.side !== p.owner.side && world.arena.touching(p, a));
  if (!a) return false;
  setOffMine(world, p);
  damageAsteroid(world, a, p.damage);
  return true;
}

/** Whether a shot leaves this ship be: its own side's, but for the ship that fired it, once the shot is armed, where own shots hurt. */
function sparesShip(world: World, p: Projectile, s: Ship): boolean {
  const combat = world.game.combat;
  return (
    s.side === p.owner.side &&
    (p.noFriendly || !combat.ownShotsHurt || s !== p.owner || p.age < combat.projectileArmTime)
  );
}

/** A holo-field can let a shot pass straight through. It is rolled for once per shot, and `p` remembers whom it missed. */
function rollToEvade(world: World, p: Projectile, s: Ship): boolean {
  if (p.missed === s.id) return true;
  if (s.side === p.owner.side || !evades(world, s, p.x, p.y)) return false;
  p.missed = s.id;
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
    endShot(world, p);
    break;
  }
}

/** A shot strikes a hull: it shoves the ship and hurts it, and leaves on another's what it carries. */
function strikeShip(world: World, p: Projectile, s: Ship): void {
  push(s, p);
  const soaked = isSoaked(world, s, p.damage, p.x, p.y);
  damageShip(world, s, p.damage, p.x, p.y, null, shotBy(p), false, p.owner);
  if (s !== p.owner && !soaked) afflict(world, s, p);
}

function hitDrones(world: World, p: Projectile): void {
  for (const d of world.drones) {
    if (!isExposed(d) || d.owner.side === p.owner.side || p.hits?.has(d.id)) continue;
    if (world.arena.touching(p, d)) {
      if (p.explode || p.flak) {
        goOff(world, p);
        break;
      }
      world.damage(d, p.damage, p.x, p.y, p.owner, shotBy(p));
      if (p.pierces) {
        p.hits!.add(d.id);
        continue;
      }
      if (p.returns) {
        p.returning = true;
        break;
      }
      endShot(world, p);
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
    world.damage(d, p.damage, p.x, p.y, p.owner, shotBy(p));
    if (d.kind === 'part') afflict(world, d.owner, p);
    if (p.pierces) {
      p.hits!.add(hullId(d)!);
      continue;
    }
    if (p.returns) {
      p.returning = true;
      (p.hits ??= new Set()).add(hullId(d)!);
      break;
    } // (`hitId` is for ships: it may touch both)
    endShot(world, p);
    break;
  }
}

function hitRocks(world: World, p: Projectile): void {
  const rocks = world.asteroids,
    many = rocks.length; // (not the pieces that it breaks off them)
  for (let i = 0; i < many; i++) {
    const a = rocks[i];
    if (!isSolidRock(a) || p.hits?.has(a.id) || a.held?.side === p.owner.side) continue; // (nobody shoots what their own claw holds)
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
      push(a, p);
      world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
      damageAsteroid(world, a, p.damage);
      if (p.pierces || p.piercesRocks) {
        p.hits!.add(a.id);
        continue;
      }
      endShot(world, p);
      break;
    }
  }
}
