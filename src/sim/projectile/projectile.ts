// Shots: how one is launched, its step, and how it ends. Each way for one to behave is in a file of its own here, and a shot can have several.

import type { Ability, ProjectileAbility } from '../../config/types.ts';
import { radians } from '../../maths/angles.ts';
import type { Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { courseOf } from '../space/motion.ts';
import { isOwn, paceOf } from '../world/bodies.ts';
import type { EveryField, Projectile, Ship, ShotSpec } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { canBank } from '../ship/gear.ts';
import { goOff, proximityTripped } from './bomb.ts';
import { goesRound, orbitProjectile } from './circling.ts';
import { shotBy } from './hits.ts';
import { driftToEnemy, homeIn } from './homing.ts';
import { enemyTrips, isArmedMine, setOffMine } from './laid-mine.ts';
import { burst, openWell, openZone } from './payloads.ts';
import { flyBack } from './returning.ts';

/** One step in the life of a shot, but for a claw (advanceClaw, src/sim/claw/claw.ts). */
export function advanceProjectile(world: World, p: Projectile): void {
  p.age += world.dt;
  if (isTimeUp(p)) runOut(world, p);
  else flyShot(world, p);
}

/** A shot whose time isn't up goes on, by whatever steers it, and goes off if it meets what sets it off. */
export function flyShot(world: World, p: Projectile): void {
  if (p.orbit && !p.launched) {
    orbitProjectile(world, p);
    return;
  }

  if (p.returns && p.age >= p.returns.after) p.returning = true;
  if (p.returning) flyBack(world, p);
  if (!p.alive) return;
  if (p.homing) homeIn(world, p);
  if (p.drift) driftToEnemy(world, p);
  moveShot(world, p);

  if (isArmedMine(world, p) && enemyTrips(world, p)) setOffMine(world, p);
  if (p.alive && proximityTripped(world, p)) goOff(world, p);
}

/** Has it flown for as long as it may? A lifetime of 0 lasts until something destroys it. */
export const isTimeUp = (p: Projectile): boolean => p.lifetime > 0 && p.age >= p.lifetime;

/** The ship that a shot goes round, or back to, is gone, and so is the shot. */
export function loseShot(world: World, p: Projectile): void {
  p.alive = false;
  world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color });
}

/** The shot flies on for a step, under gravity if it feels any, with its nose the way it goes. */
function moveShot(world: World, p: Projectile): void {
  if (p.tether) {
    // As fast as its chain is let out, however fast the ship flies after it: not held back by the top speed of all things, nor on its way home (returnClaw).
    const slowed = world.dt * paceOf(world, p);
    if (p.gravity) world.applyGravity(p, slowed);
    world.arena.shift(p, p.vx * slowed, p.vy * slowed);
  } else world.integrate(p, p.gravity);
  if (p.vx || p.vy) p.angle = courseOf(p);
}

/** A shot's flight ends of itself, with its time up or its key let go: it bursts, opens or sets off what it carries. */
export function runOut(world: World, p: Projectile): void {
  p.alive = false;
  if (p.burst) burst(world, p);
  else if (p.well) openWell(world, p);
  else if (p.explode || p.flak) goOff(world, p);
  else if (p.zone) openZone(world, p);
  else world.emit({ type: 'fizzle', spent: true, x: p.x, y: p.y, color: p.color });
}

export function spawnProjectile(world: World, owner: Ship, o: ShotLaunch): Projectile {
  const ab = o.ab,
    lifetime = o.lifetime ?? ab.lifetime;
  const { bankShot } = owner.cfg.gear ?? {};
  const p: EveryField<Projectile> = {
    id: world.nextId++,
    kind: 'projectile',
    owner,
    ability: o.ability ?? null,
    x: world.arena.wrapX(o.x),
    y: world.arena.wrapY(o.y),
    vx: cos(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vx ?? 0),
    vy: sin(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vy ?? 0),
    angle: o.angle,
    r: ab.radius * (o.size ?? 1),
    mass: ab.mass ?? 0,
    damage: (o.damage ?? ab.damage) * (o.mult ?? 1),
    age: 0,
    lifetime,
    gravity: !!ab.gravity,
    homing: ab.homing ?? null,
    drift: ab.drift ?? null,
    shootable: !!ab.shootable,
    stoppedByShots: !!ab.stoppedByShots,
    destroysProjectiles: !!ab.destroysProjectiles,
    triggerRadius: ab.triggerRadius ?? 0,
    burst: ab.burst ?? null,
    tether: ab.tether ?? null,
    well: ab.well ?? null,
    speed: o.speed ?? ab.speed ?? 0,
    mult: o.mult ?? 1,
    explode: ab.explode ?? null,
    fuse: !!ab.fuse,
    zone: ab.zone ?? null,
    flak: ab.flak ?? null,
    corrode: ab.corrode ?? null,
    status: ab.status ?? null,
    pierces: !!ab.pierces,
    piercesRocks: !!ab.piercesRocks,
    hitPoints: ab.hitPoints ?? 1,
    hits: ab.pierces || ab.piercesRocks || ab.tether ? new Set() : null,
    orbit: ab.orbit ?? null,
    launched: false,
    theta: o.theta ?? radians(0),
    returns: ab.returns ?? null,
    returning: false,
    bounces: ab.bounces ?? 0,
    noFriendly: !!(o.noFriendly || ab.orbit || ab.returns || ab.salvo?.turn) || goesRound(world, ab.speed, lifetime),
    color: ab.color,
    look: ab.look ?? 'bolt',
    alive: true,
    banks: bankShot && o.ability && canBank(o.ability) ? bankShot.bounces : undefined,
    launcher: undefined,
    struckBy: undefined,
    missed: undefined,
    hitId: undefined,
    grip: undefined,
    whirl: undefined,
    spun: undefined,
  };
  world.add(world.projectiles, p);
  return p;
}

/** A shot that stops against the central body or a singularity: bombs blow, storms open, flak bursts, the rest just stop. */
export function stopShot(world: World, p: Projectile): void {
  if (p.explode || p.flak) {
    goOff(world, p);
    return;
  }
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  endShot(world, p);
}

/** A shot is spent on whatever it hit, leaving its gravity well or storm there if it carries one. */
export function endShot(world: World, p: Projectile): void {
  p.alive = false;
  if (p.well) openWell(world, p);
  else if (p.zone) openZone(world, p);
}

/** How many of the shots and drones it launched with an ability a ship has out, for maxActive. Stolen ones don't count. */
export function countActive(world: World, s: Ship, ab: Ability): number {
  let n = 0;
  for (const p of world.projectiles) if (p.alive && isOwn(p, s, ab)) n++;
  for (const d of world.drones) if (d.alive && isOwn(d, s, ab)) n++;
  return n;
}

/** How a shot is launched (see spawnProjectile). */
export interface ShotLaunch {
  x: number;
  y: number;
  angle: Radians;
  ab: ShotSpec;
  ability?: ProjectileAbility;
  speed?: number;
  vx?: number;
  vy?: number;
  size?: number;
  damage?: number;
  mult?: number;
  /** How long it lasts, if not as long as `ab` says. */
  lifetime?: number;
  theta?: Radians;
  noFriendly?: boolean;
}
