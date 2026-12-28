// Asteroids that go over from a belt to a shower, or the other way, when the central body changes (src/sim/new-body.ts): a wave spreads
// from the body, and each rock it passes is steered onto its new way, so gently that players can still guess where it
// will be (game.json asteroids.bend). Rocks that come later are placed the new way at once (src/sim/asteroids.ts).

import { clamp } from '../util.ts';
import { cos, hypot, sin } from '../trig.ts';
import { speedOf } from '../motion.ts';
import type { AsteroidField } from '../theme.ts';
import type { World } from '../sim.ts';
import type { Asteroid } from '../entities.ts';

/** How much of what is still missing of its new velocity a rock makes up in a second, if that isn't too hard a turn. */
const EAGER = 1.5;
/** How fast a rock heads for its place in a new belt, for each unit it is off, and at most. */
const HOMING = 0.4, HOMING_MOST = 90;
/** A rock of a belt that has yet to pass the body first stays in its orbit until it flies this much the new way (the cosine of the angle between the two): turned any sooner, it would lose its speed and fall in. */
const ALONG = 0.5;
/** Once a rock's velocity is this close to the new one it is let go. */
const THERE = 4;

/** The rocks start to go over to this field. */
export function bendTo(world: World, field: AsteroidField): void {
  world.theme = { ...world.theme, asteroidField: field };
  world.bendingSince = world.time;
  for (const a of world.asteroids) {
    if (a.sent) continue;
    a.bending = true;
    a.lapped = undefined; // (or a rock of a shower would leave a belt)
  }
}

/** How far the wave has come, or null if there is none. */
export const waveReach = ({ bendingSince, time, game }: World): number | null => (bendingSince === null ? null : (time - bendingSince) * game.asteroids.bend.waveSpeed);

export function updateBend(world: World): void {
  const reach = waveReach(world);
  if (reach === null) return;
  const { arena, centralBody: body, dt } = world, most = world.game.asteroids.bend.acceleration * dt;
  let left = false;
  for (const a of world.asteroids) {
    if (!a.bending) continue;
    left = true;
    if (a.held || a.leaving || arena.distance(body, a) > reach || staysInOrbit(world, a)) continue;
    const to = velocityIn(world, a), x = to.vx - a.vx, y = to.vy - a.vy, off = hypot(x, y);
    if (off < THERE && to.home) { a.bending = undefined; continue; }
    const step = off > 0 ? Math.min(most, off * EAGER * dt) / off : 0;
    a.vx += x * step;
    a.vy += y * step;
  }
  // (The wave goes on to the corners of the arena, where it is still seen.)
  if (!left && reach > hypot(arena.width, arena.height)) world.bendingSince = null;
}

/** Whether a rock that is to leave its belt had better go round further first. */
function staysInOrbit(world: World, a: Asteroid): boolean {
  const field = world.theme.asteroidField;
  if (field.layout !== 'shower') return false;
  const { arena, centralBody: body } = world, x = cos(field.heading), y = sin(field.heading);
  return arena.dx(a, body) * x + arena.dy(a, body) * y > 0 && a.vx * x + a.vy * y < ALONG * speedOf(a);
}

/** The velocity a rock should have where it is, and whether that is where it belongs. In a shower that is anywhere; in a belt it goes round while it closes in on its own distance from the body. */
function velocityIn(world: World, a: Asteroid): { vx: number; vy: number; home: boolean } {
  const field = world.theme.asteroidField, { asteroids: { layouts: { belt, shower } } } = world.game;
  if (field.layout === 'shower') {
    const [least, most] = shower?.speed ?? [0, Infinity], speed = clamp(speedOf(a), least, most);
    return { vx: cos(field.heading) * speed, vy: sin(field.heading) * speed, home: true };
  }
  const { arena, centralBody: body } = world, dx = arena.dx(body, a), dy = arena.dy(body, a), d = Math.max(hypot(dx, dy), 1), width = belt?.width ?? 0;
  // (Its place in the belt's width goes by its id, so that they don't all end up in one line.)
  const off = field.radius + (((a.id * 37) % 11) / 10 - 0.5) * width * 0.8 - d, out = clamp(off * HOMING, -HOMING_MOST, HOMING_MOST), round = Math.sqrt(world.GM / d) * field.turn;
  return { vx: (dx * out - dy * round) / d, vy: (dy * out + dx * round) / d, home: Math.abs(off) < width / 4 };
}
