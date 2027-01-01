// What is built into a ship that changes how it plays, by the gauntlet's upgrades (Gear in src/config/types.ts, set in
// config/gauntlet.json) or a ship's signature (SignatureGear, set in the ship's own file): a gun that swings, bank shots, mines, burning exhaust, a ram and a maw.

import {
  angleOf,
  FULL_TURN,
  HALF_TURN,
  normAngle,
  radians,
  times,
  toRadians,
  turned,
  within,
  type Degrees,
  type Radians,
} from '../maths/angles.ts';
import { setCourse, speedOf, timeToMeet } from './motion.ts';
import { cos, sin } from '../maths/trig.ts';
import { drain } from '../maths/curves.ts';
import { clamp } from '../maths/util.ts';
import { isCloaked, type ShotLaunch } from './common.ts';
import { destroyAsteroid } from './damage.ts';
import { lureOf } from './drones.ts';
import { paceOf } from './fields.ts';
import { spawnProjectile } from './projectiles.ts';
import type { World } from './world.ts';
import type { Ability, Gear } from '../config/types.ts';
import type { Asteroid, Body, Point, Projectile, Ship, SolidBody } from './entities.ts';

const MINE_COLOR = '#ffb347';
const MINE_RADIUS = 9;
const FIRE_COLOR = '#ff7a2a';
const MAW_COLOR = '#ff6bd0';
/** How far behind the hull a mine or a bit of fire is left. */
const BEHIND = 10;

/** Each step of a ship with gear, once it has moved: its timers, and the fire behind its engine. */
export function advanceGear(world: World, s: Ship): void {
  const g = s.gear!,
    { hotExhaust: fire } = s.cfg.gear!;
  g.mine = drain(g.mine, world.dt);
  g.fire = drain(g.fire, world.dt);
  if (!fire || !s.thrusting || g.fire > 0) return;
  g.fire = fire.every;
  leaveFire(world, s, fire);
}

/** A patch of burning exhaust is left behind the ship, where it stays until it has burnt out. */
function leaveFire(world: World, s: Ship, fire: NonNullable<Gear['hotExhaust']>): void {
  const at = behind(world, s, fire.radius);
  world.add(world.zones, {
    id: world.nextId++,
    kind: 'zone',
    owner: s,
    ...at,
    vx: 0,
    vy: 0,
    look: 'fire',
    radius: fire.radius,
    dps: 0,
    damage: fire.damage,
    shredsShots: false,
    t: fire.lifetime,
    duration: fire.lifetime,
    acc: {},
    hit: {},
    color: FIRE_COLOR,
    alive: true,
  });
}

/** The point behind the ship where something this big just clears its hull. */
const behind = (world: World, s: Ship, radius: number): Point =>
  world.arena.pointFrom(s, s.angle, -(s.r + radius + BEHIND));

/** The ship used its special: it leaves a mine where it was, unless its last is too recent. The mine hangs there. */
export function layMine(world: World, s: Ship): void {
  const mine = s.cfg.gear?.mineLayer;
  if (!mine || s.gear!.mine > 0) return;
  const at = behind(world, s, MINE_RADIUS);
  if (!world.clearOfBodies(at, MINE_RADIUS)) return; // (no room between the two)
  s.gear!.mine = mine.every;
  const ab: ShotLaunch['ab'] = {
    damage: mine.damage,
    radius: MINE_RADIUS,
    lifetime: mine.lifetime,
    triggerRadius: mine.triggerRadius,
    color: MINE_COLOR,
    look: 'mine',
    gravity: false,
    mass: 0,
    shootable: true,
  };
  spawnProjectile(world, s, { ...at, angle: turned(s.angle, HALF_TURN), speed: 0, ab, noFriendly: true });
}

// ---------------------------------------------------------------- swinging gun

/** Whether a gun has an aim to swing: not knives that circle the ship, shots that appear at the enemy, or a beam held on. */
export const canSwing = (ab: Ability): boolean =>
  ab.type === 'beam' || (ab.type === 'projectile' && !ab.orbit && ab.spawnAt !== 'enemy');

/**
 * How far off its aim a volley or beam goes: none, but for a main gun that swings. That goes from side to side in a sine
 * wave, a step with each volley, so that a player can see where the next will go. Counts the volley.
 */
export function swing(s: Ship, ab: Ability): Radians {
  const by = s.cfg.gear?.swing;
  if (!by || ab !== s.cfg.primary) return radians(0);
  return times(toRadians(by.angle), sin(((s.gear!.shots++ % by.shots) / by.shots) * FULL_TURN));
}

// ---------------------------------------------------------------- bank shots

/** Whether an ability's shots can bank: beams, held ones too, and shots that don't lie in wait, come back on a chain or open something where they stop. */
export const canBank = (ab: Ability): boolean =>
  ab.type === 'beam' ||
  (ab.type === 'channel' && ab.damagePerSecond > 0 && !ab.trail) ||
  (ab.type === 'projectile' && !ab.tether && !ab.triggerRadius && !ab.well && !ab.zone && ab.spawnAt !== 'enemy');

/**
 * Whether a shot banks off this body. What goes through rocks still does, as does breaking them with a bomb made for that:
 * only the central body and a singularity turn those back. A knife on its circle isn't flying anywhere yet.
 */
export const banks = (p: Projectile, body: Body | SolidBody): boolean =>
  !!p.banks &&
  !(p.orbit && !p.launched) &&
  (body.kind === 'centralBody' || body.kind === 'well' || !(p.pierces || p.piercesRocks || p.explode?.chain));

/**
 * The way from `at`, on the surface of `body`, to the enemy (or a decoy). Null if that is cloaked or behind the body.
 * A shot, which has a `speed`, is led: to where the enemy will be as it gets there, unless the body is in between.
 */
export function bankCourse(
  world: World,
  owner: Ship,
  at: Point,
  body: Asteroid | SolidBody,
  speed = Infinity,
): Radians | null {
  const target = lureOf(world, owner, at);
  if (!target || isCloaked(target)) return null;
  const { arena } = world,
    out = arena.bearing(body, at),
    way = arena.bearing(at, target);
  const isClear = (course: Radians) => cos(normAngle(course - out)) > 0;
  if (!isClear(way)) return null;
  if (speed === Infinity) return way;
  const dx = arena.dx(at, target),
    dy = arena.dy(at, target),
    pace = paceOf(world, target),
    vx = target.vx * pace,
    vy = target.vy * pace;
  const time = timeToMeet(dx, dy, vx, vy, speed),
    led = angleOf(dx + vx * time, dy + vy * time);
  return isClear(led) ? led : way;
}

/** How much harder a shot or beam hits once it has bounced. */
export const hardnessOf = (bank: NonNullable<Gear['bankShot']>): number => bank.damageMultiplier ?? 1;

/** A shot has bounced off a body: it turns on the enemy, if that is on this side of it, hits harder from its first bounce on, and has all its time again (but a knife only what is left of its strike). It can't hurt its own ship any more. */
export function bankOff(world: World, p: Projectile, body: Body | SolidBody): void {
  const way = bankCourse(world, p.owner, p, body as Asteroid | SolidBody, speedOf(p)),
    bank = p.owner.cfg.gear?.bankShot;
  if (way !== null) setCourse(p, way, speedOf(p));
  if (bank && p.banks === bank.bounces - 1) {
    // (its first bounce)
    p.damage *= hardnessOf(bank);
    p.mult *= hardnessOf(bank);
  }
  if (!p.fuse && !p.orbit) p.age = 0;
  p.noFriendly = true;
  if (p.explode?.hurtsOwner) p.explode = { ...p.explode, hurtsOwner: false };
}

// ---------------------------------------------------------------- ram

/** What a ship's built-in ram does to something it touches: nothing unless it is in front, within the ram's arc. */
export function builtInRam(world: World, s: Ship, other: Point): number {
  const ram = s.cfg.gear?.ram;
  return ram && isAhead(world, s, other, ram.arc) ? ram.damage : 0;
}

/** Is this in front of the ship, within an arc of so many degrees? */
const isAhead = (world: World, s: Ship, other: Point, arc: Degrees): boolean =>
  within(normAngle(world.arena.bearing(s, other) - s.angle), times(toRadians(arc), 0.5));

// ---------------------------------------------------------------- maw

/** Would the ship eat this rock if it touched it now? */
export const bites = (world: World, s: Ship, rock: Point): boolean =>
  !!s.cfg.gear?.maw && isAhead(world, s, rock, s.cfg.gear.maw.arc);

/** Ships with a maw eat the rocks that touch them in front, whole, and get some of their crew back: the more, the harder the rock is to break. Two that bite one rock at once both do. */
export function eatRocks(world: World, ships: readonly Ship[], rocks: readonly Asteroid[]): void {
  const hungry = ships.filter((s) => s.alive && s.cfg.gear?.maw);
  if (!hungry.length) return;
  for (const rock of rocks) {
    const eaters = hungry.filter((s) => rock.alive && world.arena.touching(s, rock) && bites(world, s, rock));
    for (const s of eaters) swallow(world, s, rock);
    if (eaters.length) destroyAsteroid(world, rock, false);
  }
}

/** The ship gets crew back for a rock that it eats, as many as it has lost at most. */
function swallow(world: World, s: Ship, rock: Asteroid): void {
  const crew = Math.round(clamp(Math.ceil(rock.hp) * s.cfg.gear!.maw!.crew, 0, s.crewMax - s.crew));
  s.crew += crew;
  world.emit({ type: 'dock', id: s.id, x: rock.x, y: rock.y, crew, color: MAW_COLOR });
}
