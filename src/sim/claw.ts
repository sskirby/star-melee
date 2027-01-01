// The claw on a chain (a shot with `tether`): it flies out, turns back as soon as it has caught something, at the end of its
// time or against the central body, and grabs the ships and rocks it touches on either way. A ship it catches it holds on to: the chain
// reels the two together (reelTether, ships.ts) until the hold ends, and then the claw goes home. Rocks hang on to it as cargo.
// Back at the ship the claw whirls them round it (`tether.spin`). Those that last all the turns are crushed at the hull
// for energy, unless the pilot presses the key again first: then they fly off the way they were going.
// A power-up it brings along too, which is the ship's as soon as the claw is back.
// Enemy shots and drones in its way it destroys, and flies on.

import { FULL_TURN, degrees, toRadians, turnIn, turned } from '../maths/angles.ts';
import { pointAheadAndLeft, speedOf, turnToward } from './motion.ts';
import { clamp } from '../maths/util.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import { attachTether } from './ships.ts';
import { afflict, flyShot, isTimeUp, push } from './projectiles.ts';
import { killDrone } from './drones.ts';
import { damageShip, destroyAsteroid, evades, shotBy } from './damage.ts';
import { orbitVelocity, take } from './power-ups.ts';
import { afterTurns, isExposed, isLoose, isOwn, isWhole } from './common.ts';
import { structures } from './platforms.ts';
import { paceOf } from './fields.ts';
import type { World } from './world.ts';
import type { ProjectileAbility } from '../config/types.ts';
import type { Asteroid, Point, PowerUp, Projectile, Ship } from './entities.ts';

/** What a claw can carry home. */
type Cargo = Asteroid | PowerUp;

/** How fast a claw that has caught a ship from behind slides round its hull to the side the chain pulls from. */
const SLIDE = degrees(360);
/** How fast the cargo swings out behind the claw on the way home, and how fast the chain is let out or in to its length for the spins, in units a second. */
const SETTLE = 200;
/** How fast the claw, with what it holds, turns into line with its chain when the ship has moved aside. */
const SWING = degrees(720);

export const everyCargo = (world: World): Cargo[] => [...world.asteroids, ...world.powerUps];
const cargoOf = (world: World, p: Projectile): Cargo[] =>
  everyCargo(world).filter((c) => c.alive && c.held?.by === p.id);

/** One step of a claw. On its way out it flies like any other shot, but it doesn't burst or fade at the end of its time: it goes home. */
export function advanceClaw(world: World, p: Projectile): void {
  p.age += world.dt;
  if (!p.owner.alive || isTimeUp(p)) p.returning = true;
  if (p.returning) returnClaw(world, p);
  else flyShot(world, p);
}

/** One step of a claw that is on its way home, or holds on to a ship. */
function returnClaw(world: World, p: Projectile): void {
  const o = p.owner,
    { arena } = world,
    tether = p.tether!;
  if (!o.alive) {
    p.alive = false;
    world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
    return;
  }
  if (p.grip) {
    if (o.tether?.target === p.grip) return; // it moves with the ship: see moveClaws
    p.grip = null;
  }
  if (p.whirl) {
    whirlOn(world, p);
    return;
  }
  const dx = arena.dx(p, o),
    dy = arena.dy(p, o),
    d = hypot(dx, dy);
  const speed = tether.returnSpeed || p.speed;
  if (tether.spin && !p.spun && d <= Math.max(tether.spin.radius, o.r + p.r + speed * world.dt)) {
    if (startSpins(world, p, d)) return;
  }
  if (d <= o.r + p.r + speed * world.dt) {
    p.alive = false;
    for (const c of cargoOf(world, p)) bringIn(world, p, c);
    return;
  }
  reelIn(world, p, dx / d, dy / d, speed);
}

/** The claw is back for its spins: a power-up is the ship's at once, and rocks it whirls round it from `radius` away. False if it has no rocks. */
function startSpins(world: World, p: Projectile, radius: number): boolean {
  p.spun = true;
  const cargo = cargoOf(world, p);
  for (const c of cargo) if (c.kind === 'powerUp') bringIn(world, p, c);
  if (!cargo.some((c) => c.kind === 'asteroid')) return false;
  p.whirl = { turned: 0, at: world.arena.bearing(p.owner, p), radius };
  return true;
}

/** Reeled in by the ship, towards (nx, ny), so however fast that flies the claw gets there: not even the top speed of all things (World.integrate) holds it back. */
function reelIn(world: World, p: Projectile, nx: number, ny: number, speed: number): void {
  const o = p.owner;
  p.vx = o.vx + nx * speed;
  p.vy = o.vy + ny * speed;
  const dt = world.dt * paceOf(world, p);
  world.arena.shift(p, p.vx * dt, p.vy * dt);
}

/** The claw goes on round its ship, until its turns are done or it has nothing left to whirl. */
function whirlOn(world: World, p: Projectile): void {
  const spin = p.tether!.spin!,
    w = p.whirl!;
  w.turned += turnIn(spin.degPerSecond, world.dt);
  w.at = turned(w.at, turnIn(spin.degPerSecond, world.dt));
  w.radius += clamp(spin.radius - w.radius, -SETTLE * world.dt, SETTLE * world.dt);
  if (w.turned >= spin.turns * FULL_TURN || !cargoOf(world, p).length) p.whirl = null;
}

/** Once everything has moved: put each claw that holds a ship on its hull, each that whirls on its circle, and the cargo where its claw is. */
export function moveClaws(world: World): void {
  if (!world.projectiles.some((p) => p.tether) && !everyCargo(world).some((c) => c.held)) return;
  const claws = placeClaws(world);
  const cargo = everyCargo(world).filter((c) => c.alive && c.held);
  const rows = rowsOf(cargo);
  for (const c of cargo) {
    const p = claws.get(c.held!.by);
    if (!p) {
      dropCargo(world, c);
      continue;
    }
    // What it met on the way home swings out behind the claw, clear of the ship, one thing beside the other.
    if (!c.held!.firm && !p.grip) swingBehind(c, placeInRow(rows, p.id, c.r), SETTLE * world.dt);
    carry(world, p, c);
    if (isHome(world, p, c)) bringIn(world, p, c);
  }
}

/** Each claw that holds a ship or whirls goes to its place, and one on its way home turns into line with its chain. Returns the claws there are, by id. */
function placeClaws(world: World): Map<number, Projectile> {
  const claws = new Map<number, Projectile>();
  for (const p of world.projectiles) {
    if (!p.alive || !p.tether) continue;
    if (p.grip) slideRoundHull(world, p);
    else if (p.whirl) circleShip(world, p);
    if (p.returning) lineUpWithChain(world, p);
    claws.set(p.id, p);
  }
  return claws;
}

/** On the hull of the ship it holds, round to the side that the chain pulls from. */
function slideRoundHull(world: World, p: Projectile): void {
  const { arena } = world,
    held = p.grip!;
  const at = turnToward(arena.bearing(held, p), arena.bearing(held, p.owner), turnIn(SLIDE, world.dt));
  arena.placeFrom(p, held, at, held.r);
  p.vx = held.vx;
  p.vy = held.vy;
}

/** On the circle that it whirls round its ship. */
function circleShip(world: World, p: Projectile): void {
  world.arena.placeFrom(p, p.owner, p.whirl!.at, p.whirl!.radius);
  Object.assign(p, whirling(world, p, p));
}

/** The chain pulls on its back: it turns to point away from its ship. */
function lineUpWithChain(world: World, p: Projectile): void {
  p.angle = turnToward(
    p.angle,
    world.arena.bearing(p.owner, p),
    turnIn(degrees(SWING + (p.whirl ? p.tether!.spin!.degPerSecond : 0)), world.dt),
  );
}

/** How far the cargo that each claw holds firm reaches to its left and to its right. */
function rowsOf(cargo: Cargo[]): Map<number, [number, number]> {
  const rows = new Map<number, [number, number]>();
  for (const { held, r } of cargo)
    if (held!.firm) {
      const [left, right] = rows.get(held!.by) ?? [0, 0];
      rows.set(held!.by, [Math.max(left, r + held!.y), Math.max(right, r - held!.y)]);
    }
  return rows;
}

/** Makes room in a claw's row for something of radius `r`, on the side that reaches less far, and returns how far to the left of the claw that is. */
function placeInRow(rows: Map<number, [number, number]>, claw: number, r: number): number {
  const row = rows.get(claw);
  if (!row) {
    rows.set(claw, [r, r]);
    return 0;
  }
  const side = row[0] <= row[1] ? 0 : 1;
  const y = (row[side] + r) * (side ? -1 : 1);
  row[side] += 2 * r;
  return y;
}

/** Cargo moves at most `step` towards its place behind the claw: just clear of it, and `y` to the left. */
function swingBehind(c: Cargo, y: number, step: number): void {
  c.held!.x += clamp(c.r - c.held!.x, 0, step);
  c.held!.y += clamp(y - c.held!.y, -step, step);
}

/** Cargo goes where its claw takes it. */
function carry(world: World, p: Projectile, c: Cargo): void {
  const at = pointAheadAndLeft(p, p.angle, c.held!.x, c.held!.y);
  world.arena.place(c, at.x, at.y);
  Object.assign(c, p.whirl ? whirling(world, p, c) : { vx: p.vx, vy: p.vy });
}

/** Has the claw got this to its ship, with no spins still to come? */
const isHome = (world: World, p: Projectile, c: Cargo): boolean =>
  !!p.returning && !p.grip && !p.whirl && (p.spun || !p.tether!.spin) && world.arena.touching(c, p.owner);

/** Its claw is gone: a rock flies on as it was going, and a power-up circles again. */
function dropCargo(world: World, c: Cargo): void {
  c.held = undefined;
  if (c.kind === 'powerUp') Object.assign(c, orbitVelocity(world, c));
}

/** The velocity of something that goes round the claw's ship with it. */
function whirling(world: World, p: Projectile, at: Point): { vx: number; vy: number } {
  const o = p.owner,
    w = toRadians(p.tether!.spin!.degPerSecond);
  return { vx: o.vx - world.arena.dy(o, at) * w, vy: o.vy + world.arena.dx(o, at) * w };
}

/** Everything the claws touch, before any shot hits anything: shots and drones they destroy, ships they hold, and all the rocks and power-ups in their way (the nearest claw's, if two touch it). */
export function clawsCatch(world: World, ships: Ship[]): void {
  if (!world.projectiles.some((p) => p.tether)) return;
  for (const p of world.projectiles) if (p.tether && isLoose(p)) smash(world, p);
  const claws = world.projectiles.filter((p) => p.tether && isLoose(p) && !p.whirl && !p.spun);
  if (!claws.length) return;
  turnBackAtBodies(world, claws);
  turnBackAtStructures(world, claws);
  grabCargo(world, claws);
  for (const p of claws) catchShip(world, p, ships);
  for (const p of claws) if (!p.returning && cargoOf(world, p).length) p.returning = true;
}

/** A claw goes no further than the central body or a singularity. */
function turnBackAtBodies(world: World, claws: Projectile[]): void {
  for (const p of claws) {
    if (p.returning || world.clearOfBodies(p, p.r)) continue;
    p.returning = true;
    world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  }
}

/** A claw damages an enemy platform or flagship part that it meets on the way out, and turns back: it has no hold on something so heavy. */
function turnBackAtStructures(world: World, claws: Projectile[]): void {
  for (const p of claws) {
    const at = p.returning
      ? undefined
      : structures(world).find((d) => d.alive && d.side !== p.owner.side && world.arena.touching(p, d));
    if (!at) continue;
    p.returning = true;
    world.damage(at, p.damage, p.x, p.y, p.owner, shotBy(p));
  }
}

/** Each rock and power-up that claws touch hangs on to the nearest of them. */
function grabCargo(world: World, claws: Projectile[]): void {
  const { arena } = world;
  for (const c of everyCargo(world)) {
    if (!c.alive || c.held || !isWhole(c)) continue; // (it is still arriving, or leaving)
    let by: Projectile | null = null;
    for (const p of claws) {
      if (arena.touching(p, c) && (!by || arena.distance(p, c) < arena.distance(by, c))) by = p;
    }
    if (by) hangOn(world, by, c);
  }
}

function catchShip(world: World, p: Projectile, ships: Ship[]): void {
  const { arena } = world;
  const touched = ships.filter((s) => s.alive && s.side !== p.owner.side && !p.hits!.has(s.id) && arena.touching(p, s));
  for (const s of touched.sort((a, b) => arena.distance(p, a) - arena.distance(p, b))) {
    p.hits!.add(s.id); // once it has let go of a ship (or missed it), it doesn't catch that one again
    if (evades(world, s, p.x, p.y)) continue;
    push(s, p);
    damageShip(world, s, p.damage, p.x, p.y, null, shotBy(p), false, p.owner);
    afflict(world, s, p);
    p.returning = true;
    if (s.crew > 0 && p.owner.alive && !p.owner.tether) {
      attachTether(world, p.owner, s, p.tether!);
      p.grip = s;
    }
    return;
  }
}

/**
 * A claw destroys the enemy shots (but another claw) and drones that it touches, all the time it is out but for when it holds a ship, and flies on.
 * A bomb doesn't go off, or it would take the claw with it. A drone that is latched on to a ship it leaves alone.
 */
function smash(world: World, p: Projectile): void {
  const { arena } = world,
    { side } = p.owner;
  for (const q of world.projectiles) {
    if (!isLoose(q) || q.tether || q.owner.side === side || !arena.touching(p, q)) continue;
    q.alive = false;
    world.turns?.wrecks.add(q);
    world.emit({ type: 'impact', x: q.x, y: q.y, color: q.color, by: shotBy(p) });
  }
  for (const d of world.drones)
    if (isExposed(d) && d.owner.side !== side && arena.touching(p, d)) killDrone(world, d, true);
}

function hangOn(world: World, p: Projectile, c: Cargo): void {
  if (c.kind === 'asteroid') world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  const dx = world.arena.dx(p, c),
    dy = world.arena.dy(p, c),
    ahead = cos(p.angle),
    aside = sin(p.angle);
  c.held = {
    by: p.id,
    side: p.owner.side,
    x: dx * ahead + dy * aside,
    y: dy * ahead - dx * aside,
    ...(!p.returning && { firm: true }),
  };
  c.vx = p.vx;
  c.vy = p.vy;
}

/** Its cargo is at the ship: that crushes a rock for energy, and a power-up is the ship's. */
function bringIn(world: World, p: Projectile, c: Cargo): void {
  const s = p.owner;
  if (c.kind === 'powerUp') {
    // After whatever else hits the ship in this step, so that nothing hangs on which comes first. A ship that is lost by then gets nothing.
    afterTurns(
      world,
      () => {
        if (c.alive && s.alive && s.crew > 0) {
          c.held = undefined;
          take(world, c, s);
        }
      },
      2,
    );
    return;
  }
  c.held = undefined;
  c.vx = s.vx;
  c.vy = s.vy; // it has stopped at the hull, so its splinters don't fly on through
  s.energy = Math.min(s.cfg.energy.max, s.energy + (p.tether!.crushEnergy ?? 0));
  destroyAsteroid(world, c, false);
}

/** The rocks that a ship's claw whirls round it, which it can let fly. */
export function whirledRocks(world: World, s: Ship, ab: ProjectileAbility): Asteroid[] {
  const claws = world.projectiles.filter((p) => p.alive && p.whirl && isOwn(p, s, ab)).map((p) => p.id);
  return claws.length ? world.asteroids.filter((a) => a.alive && a.held && claws.includes(a.held.by)) : [];
}

/** The share of their speed that rocks keep when they are let go: no loose thing passes the top speed, and all slow down alike, so that none runs into the next. */
export function letGoShare(world: World, rocks: Asteroid[]): number {
  return Math.min(1, world.game.physics.absoluteMaxSpeed / Math.max(...rocks.map(speedOf), 1));
}

/** The pilot pressed the claw's key: it lets go of the rocks it whirls, and they fly off along the circle. False if there are none. */
export function letFly(world: World, s: Ship, ab: ProjectileAbility): boolean {
  const rocks = whirledRocks(world, s, ab);
  afterTurns(world, () => {
    const share = letGoShare(world, rocks);
    for (const a of rocks) {
      a.held = undefined;
      a.vx *= share;
      a.vy *= share;
    }
  });
  return rocks.length > 0;
}
