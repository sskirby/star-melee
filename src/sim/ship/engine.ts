// How a ship flies: its engine, and what makes that stronger or weaker.

import type { StatMultipliers } from '../../config/types.ts';
import { cos, hypot, sin } from '../../maths/trig.ts';
import { kick, limitSpeed, pullPerDistance, speedOf, speedToward } from '../space/motion.ts';
import type { Moving } from '../space/motion.ts';
import { paceOf } from '../world/bodies.ts';
import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { flagshipMultiplier } from './flagship-hull.ts';

/** How hard `s`'s engine pushes when the ship is this far from the central body's centre: harder in the slingshot zone. */
export function engineThrust(world: World, s: Ship, distance: number): number {
  return s.cfg.thrust * statMultiplier(s, 'thrustMultiplier') * world.slingshotMultiplier('thrustMultiplier', distance);
}

/**
 * What `s`'s engine, burning along its nose for `dt` seconds, does to `body`:
 * the ship itself, or a copy of it that the computer pilot tries a move out on.
 */
export function burnEngine(world: World, s: Ship, body: Moving, dt: number): void {
  const distance = world.arena.distance(body, world.centralBody);
  const maxSpeed = s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier');
  const before = speedOf(body);
  kick(body, cos(s.angle), sin(s.angle), engineThrust(world, s, distance) * dt);
  // Thrust alone can't push past maxSpeed, but it can still steer, and never slows a
  // ship that gravity or a dive made faster. Inside the central body's slingshot zone
  // it may push further, so even a slow ship can dive, burn and climb out of a heavy body's pull.
  limitSpeed(body, Math.max(before, maxSpeed * world.slingshotMultiplier('maxSpeedMultiplier', distance)));
}

/** How steep a fall (the share of a ship's speed that is straight down) gets no extra pull in the slingshot zone. An orbit this uneven or less stays as it is. */
const ORBITING = 0.3;

/**
 * Moves a ship on by one step (of so many `seconds`), under gravity or not: the ship itself, or a copy of it in a forecast.
 * In the slingshot zone the central body pulls a ship harder while it falls, and as usual while it climbs, so a dive
 * leaves it faster than it came. The steeper the fall, the more of the extra it gets: a ship that circles gets none, or
 * each time round would add speed until it crashed or was flung out.
 */
export function flyOn(
  world: World,
  body: Moving,
  { gravity, seconds = world.dt }: { gravity: boolean; seconds?: number },
): void {
  const extra = (world.game.centralBody.slingshot?.fallMultiplier ?? 1) - 1;
  if (gravity && extra && world.inSlingshotZone(body)) pullIntoDive(world, body, extra, seconds);
  world.integrate(body, { gravity, seconds: seconds });
}

/** The pull on top of gravity's that a dive in the slingshot zone gets: `extra` times as much again for a fall straight down. */
function pullIntoDive(world: World, body: Moving, extra: number, dt: number): void {
  const dx = world.arena.dx(body, world.centralBody),
    dy = world.arena.dy(body, world.centralBody);
  const distance = hypot(dx, dy),
    falling = speedToward(body.vx, body.vy, dx, dy, distance);
  const steepness = falling > 0 ? (falling / speedOf(body) - ORBITING) / (1 - ORBITING) : 0;
  if (steepness > 0)
    kick(
      body,
      dx,
      dy,
      pullPerDistance(world.GM, distance * distance, world.game.physics.gravitySoftening) *
        extra *
        steepness *
        dt *
        paceOf(world, body),
    );
}

/** Buffs, a transformed mode, power-ups, limpets, boarders and the state of a flagship multiply a ship's thrust, top speed, turning and damage. */
export function statMultiplier(s: Ship, key: keyof StatMultipliers): number {
  let m = s.buff?.ab[key] ?? 1;
  if (s.mode) m *= s.modeAb?.[key] ?? 1;
  if (s.boost) m *= s.boost.what[key] ?? 1;
  if (s.limpets && key !== 'damageMultiplier') for (const { does } of s.limpets) m *= does[key];
  if (s.flagship) m *= flagshipMultiplier(s, key);
  if (s.towing !== undefined && key === 'turnMultiplier') m *= s.towing;
  return m;
}
