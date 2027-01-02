// The claw on a chain (a projectile with `tether`): it flies out, turns back as soon as it has caught something (src/sim/claw/catching.ts), at the end of
// its time or against the central body. A ship it catches it holds on to: the chain reels the two together (reelTether, src/sim/ship/tether.ts)
// until the hold ends, and then the claw goes home. Back at the ship it whirls its cargo round it (`tether.spin`).

import { FULL_TURN, degrees, turnIn, turned } from '../../maths/angles.ts';
import { hypot } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import { turnToward } from '../space/motion.ts';
import { paceOf } from '../world/bodies.ts';
import type { Projectile } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { flyProjectile, isTimeUp } from '../projectile/projectile.ts';
import {
  bringIn,
  cargoOf,
  carry,
  dropCargo,
  everyCargo,
  hasReachedShip,
  placeInRow,
  rowsOf,
  swingBehind,
  whirling,
} from './cargo.ts';

/** How fast a claw that has caught a ship from behind slides round its hull to the side the chain pulls from. */
const SLIDE = degrees(360);
/** How fast the cargo swings out behind the claw on the way home, and how fast the chain is let out or in to its length for the spins, in units a second. */
const SETTLE = 200;
/** How fast the claw, with what it holds, turns into line with its chain when the ship has moved aside. */
const SWING = degrees(720);

/** One step of a claw. On its way out it flies like any other projectile, but it doesn't burst or fade at the end of its time: it goes home. */
export function advanceClaw(world: World, p: Projectile): void {
  p.age += world.dt;
  if (!p.owner.alive || isTimeUp(p)) p.returning = true;
  if (p.returning) returnClaw(world, p);
  else flyProjectile(world, p);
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

/** The claw is back for its spins: a power-up is the ship's at once, and asteroids it whirls round it from `radius` away. False if it has no asteroids. */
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
  if (!world.projectiles.some((p) => p.tether) && !everyCargo(world).some((c) => c.carried)) return;
  const claws = placeClaws(world);
  const cargo = everyCargo(world).filter((c) => c.alive && c.carried);
  const rows = rowsOf(cargo);
  for (const c of cargo) {
    const p = claws.get(c.carried!.by);
    if (!p) {
      dropCargo(world, c);
      continue;
    }
    // What it met on the way home swings out behind the claw, clear of the ship, one thing beside the other.
    if (!c.carried!.firm && !p.grip) swingBehind(c, placeInRow(rows, p.id, c.r), SETTLE * world.dt);
    carry(world, p, c);
    if (hasReachedShip(world, p, c)) bringIn(world, p, c);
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
