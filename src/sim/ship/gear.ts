// What is built into a ship that changes how its guns and its hull work, by the gauntlet's upgrades (Gear in src/config/types.ts, set in
// config/gauntlet.json) or a ship's signature (SignatureGear, set in the ship's own file): a gun that swings, a ram and a maw.
// Bank shots themselves: src/sim/projectile/bouncing.ts. The mines and the fire it leaves behind: src/sim/abilities/gear.ts.

import type { Ability, Gear } from '../../config/types.ts';
import { FULL_TURN, angleOf, normAngle, radians, times, toRadians, within } from '../../maths/angles.ts';
import type { Degrees, Radians } from '../../maths/angles.ts';
import { cos, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import { timeToMeet } from '../space/motion.ts';
import type { Point } from '../space/motion.ts';
import { isCloaked, paceOf } from '../world/bodies.ts';
import type { Asteroid, Ship, SolidBody } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { destroyAsteroid } from '../asteroid/breaking.ts';
import { aimTargetOf } from './targets.ts';

const MAW_COLOR = '#ff6bd0';

// ---------------------------------------------------------------- swinging gun

/** Whether a gun has an aim to swing: not knives that circle the ship, projectiles that appear at the enemy, or a beam held on. */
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

/** Whether an ability's projectiles can bank: beams, held ones too, and projectiles that don't lie in wait, come back on a chain or open something where they stop. */
export const canBank = (ab: Ability): boolean =>
  ab.type === 'beam' ||
  (ab.type === 'channel' && ab.damagePerSecond > 0 && !ab.trail) ||
  (ab.type === 'projectile' && !ab.tether && !ab.triggerRadius && !ab.well && !ab.zone && ab.spawnAt !== 'enemy');

/**
 * The way from `at`, on the surface of `body`, to the enemy (or a decoy). Null if that is cloaked or behind the body.
 * A projectile, which has a `speed`, is led: to where the enemy will be as it gets there, unless the body is in between.
 */
export function bankCourse(
  world: World,
  owner: Ship,
  at: Point,
  body: Asteroid | SolidBody,
  speed = Infinity,
): Radians | null {
  const target = aimTargetOf(world, owner, at);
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

/** How much harder a projectile or beam hits once it has bounced. */
export const hardnessOf = (bank: NonNullable<Gear['bankShot']>): number => bank.damageMultiplier ?? 1;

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

/** Would the ship eat this asteroid if it touched it now? */
export const bites = (world: World, s: Ship, asteroid: Point): boolean =>
  !!s.cfg.gear?.maw && isAhead(world, s, asteroid, s.cfg.gear.maw.arc);

/** Ships with a maw eat the asteroids that touch them in front, whole, and get some of their crew back: the more, the harder the asteroid is to break. Two that bite one asteroid at once both do. */
export function eatAsteroids(world: World, ships: readonly Ship[], asteroids: readonly Asteroid[]): void {
  const hungry = ships.filter((s) => s.alive && s.cfg.gear?.maw);
  if (!hungry.length) return;
  for (const asteroid of asteroids) {
    const eaters = hungry.filter(
      (s) => asteroid.alive && world.arena.touching(s, asteroid) && bites(world, s, asteroid),
    );
    for (const s of eaters) swallow(world, s, asteroid);
    if (eaters.length) destroyAsteroid(world, asteroid, { canSplit: false });
  }
}

/** The ship gets crew back for an asteroid that it eats, as many as it has lost at most. */
function swallow(world: World, s: Ship, asteroid: Asteroid): void {
  const crew = Math.round(clamp(Math.ceil(asteroid.hp) * s.cfg.gear!.maw!.crew, 0, s.crewMax - s.crew));
  s.crew += crew;
  world.emit({ type: 'dock', id: s.id, x: asteroid.x, y: asteroid.y, crew, color: MAW_COLOR });
}
