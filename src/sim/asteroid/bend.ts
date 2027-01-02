// Asteroids that go over from a belt to a shower, or the other way, when the central body changes (src/sim/hazards/new-body.ts): a wave spreads
// from the body, and each asteroid it passes is steered onto its new way, so gently that players can still guess where it
// will be (game.json asteroids.bend). Asteroids that come later are placed the new way at once (src/sim/asteroid/supply.ts).

import { cos, hypot, sin } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import { speedOf } from '../space/motion.ts';
import type { Asteroid } from '../world/entities.ts';
import type { AsteroidField } from '../world/theme.ts';
import type { World } from '../world/world.ts';

/** How much of what is still missing of its new velocity an asteroid makes up in a second, if that isn't too hard a turn. */
const EAGER = 1.5;
/** How fast an asteroid heads for its place in a new belt, for each unit it is off, and at most. */
const HOMING = 0.4,
  HOMING_MOST = 90;
/** An asteroid of a belt that has yet to pass the body first stays in its orbit until it flies this much the new way (the cosine of the angle between the two): turned any sooner, it would lose its speed and fall in. */
const ALONG = 0.5;
/** An asteroid circles the body if its speed round it, and away from it, are this close to those of a circle, as a share of that speed. */
const ORBIT = 0.25;
/** Once an asteroid's velocity is this close to the new one it is let go. */
const THERE = 4;

/** The asteroids start to go over to this field. */
export function bendTo(world: World, field: AsteroidField): void {
  world.theme = { ...world.theme, asteroidField: turnedWithAsteroids(world, field) };
  world.bendingSince = null;
  for (const a of world.asteroids) {
    if (a.sent) continue;
    a.bending = true;
    world.bendingSince = world.time;
    a.lapped = undefined; // (or an asteroid of a shower would leave a belt)
  }
}

/** A belt turns the way most asteroids go round the body already, or those would have to stop and turn back, and fall in. */
function turnedWithAsteroids(world: World, field: AsteroidField): AsteroidField {
  const around = world.asteroids.reduce((sum, a) => sum + Math.sign(wayRound(world, a).along), 0);
  return field.layout === 'belt' && around ? { ...field, turn: around > 0 ? 1 : -1 } : field;
}

/** How fast an asteroid goes round the body (above 0: counter-clockwise) and away from it. */
function wayRound({ arena, centralBody: body }: World, a: Asteroid): { along: number; out: number } {
  const x = arena.dx(body, a),
    y = arena.dy(body, a),
    d = Math.max(hypot(x, y), 1);
  return { along: (x * a.vy - y * a.vx) / d, out: (x * a.vx + y * a.vy) / d };
}

/** Whether an asteroid circles the body, whose pull is `GM`, rather than just passing it. */
export function isCircling(world: World, a: Asteroid, GM: number): boolean {
  const { along, out } = wayRound(world, a),
    circle = Math.sqrt(GM / Math.max(world.arena.distance(world.centralBody, a), 1));
  return Math.abs(Math.abs(along) - circle) < ORBIT * circle && Math.abs(out) < ORBIT * circle;
}

/** How far the wave has come, or null if there is none. */
export const waveReach = ({ bendingSince, time, game }: World): number | null =>
  bendingSince === null ? null : (time - bendingSince) * game.asteroids.bend.waveSpeed;

/** A step of the wave: the asteroids that it has passed are steered toward their new way. */
export function bendAsteroids(world: World): void {
  const reach = waveReach(world);
  if (reach === null) return;
  const { arena, centralBody: body, dt } = world,
    most = world.game.asteroids.bend.acceleration * dt;
  let left = false;
  for (const a of world.asteroids) {
    if (!a.bending) continue;
    // (One that a claw has caught flies where it is thrown.)
    if (a.carried) {
      a.bending = undefined;
      continue;
    }
    left = true;
    if (a.leaving || arena.distance(body, a) > reach || staysInOrbit(world, a)) continue;
    steerAsteroid(world, a, most);
  }
  // (The wave is seen until it has been everywhere.)
  if (!left && reach > arena.farthest) world.bendingSince = null;
}

/** An asteroid turns toward the velocity it should have, by at most `most`, and is let go once it is where it belongs. */
function steerAsteroid(world: World, a: Asteroid, most: number): void {
  const to = velocityIn(world, a),
    x = to.vx - a.vx,
    y = to.vy - a.vy,
    off = hypot(x, y);
  if (off < THERE && to.home) {
    a.bending = undefined;
    return;
  }
  const step = off > 0 ? Math.min(most, off * EAGER * world.dt) / off : 0;
  a.vx += x * step;
  a.vy += y * step;
}

/** Whether an asteroid that is to leave its belt had better go round further first. */
function staysInOrbit(world: World, a: Asteroid): boolean {
  const field = world.theme.asteroidField;
  if (field.layout !== 'shower') return false;
  const { arena, centralBody: body } = world,
    x = cos(field.heading),
    y = sin(field.heading);
  return arena.dx(a, body) * x + arena.dy(a, body) * y > 0 && a.vx * x + a.vy * y < ALONG * speedOf(a);
}

/** The velocity an asteroid should have where it is, and whether that is where it belongs. In a shower that is anywhere; in a belt it goes round while it closes in on its own distance from the body. */
function velocityIn(world: World, a: Asteroid): { vx: number; vy: number; home: boolean } {
  const field = world.theme.asteroidField,
    {
      asteroids: {
        layouts: { belt, shower },
      },
    } = world.game;
  if (field.layout === 'shower') {
    const [least, most] = shower?.speed ?? [0, Infinity],
      speed = clamp(speedOf(a), least, most);
    return { vx: cos(field.heading) * speed, vy: sin(field.heading) * speed, home: true };
  }
  const { arena, centralBody: body } = world,
    dx = arena.dx(body, a),
    dy = arena.dy(body, a),
    d = Math.max(hypot(dx, dy), 1),
    off = field.radius - d,
    out = clamp(off * HOMING, -HOMING_MOST, HOMING_MOST),
    round = Math.sqrt(world.GM / d) * field.turn;
  return {
    vx: (dx * out - dy * round) / d,
    vy: (dy * out + dx * round) / d,
    home: Math.abs(off) < (belt?.width ?? 0) / 4,
  };
}
