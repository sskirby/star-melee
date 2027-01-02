// Which asteroids will hit something that stands still, when, and along which path.

import { speedOf } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import type { Asteroid, Ward } from '../world/entities.ts';
import { secondsToHold } from '../world/task.ts';
import type { World } from '../world/world.ts';

/** The forecast: how far it looks ahead, in seconds, and how many steps of the simulation it takes at a time. */
export const LOOK_AHEAD = 11;
const STRIDE = 3;

/** What will hit the ward: in how many seconds, and where the asteroid is until then, from now on, every so often. */
export interface Incoming {
  asteroid: Asteroid;
  seconds: number;
  path: Point[];
}

/**
 * Where an asteroid goes until it hits the ward. `miss`: if it doesn't, how far round to turn its way at the start to bring it
 * nearer. Null if it ends before that, on the central body or a singularity. (It knows nothing of what else could knock it about.)
 */
export function forecast(
  world: World,
  asteroid: Moving & { r: number },
  w: Ward,
): { hits: boolean; path: Point[]; seconds: number; miss: number | null } {
  const { arena } = world,
    dt = world.dt * STRIDE,
    solid = world.solidBodies(),
    ghost = { x: asteroid.x, y: asteroid.y, vx: asteroid.vx, vy: asteroid.vy };
  const path: Point[] = [{ x: asteroid.x, y: asteroid.y }];
  let nearest = Infinity,
    miss = 0,
    gone = 0;
  for (let seconds = 0; seconds < LOOK_AHEAD; seconds += dt) {
    world.integrate(ghost, { gravity: true, seconds: dt });
    path.push({ x: ghost.x, y: ghost.y });
    gone += speedOf(ghost) * dt;
    const d = arena.distance(ghost, w);
    if (d < w.r + asteroid.r) return { hits: true, path, seconds: seconds + dt, miss: null };
    if (d < nearest) {
      nearest = d;
      miss =
        (ghost.vx * arena.dy(ghost, w) - ghost.vy * arena.dx(ghost, w)) /
        (Math.max(speedOf(ghost), 1) * Math.max(gone, 1));
    }
    if (solid.some((b) => arena.distance(ghost, b) < b.r + asteroid.r))
      return { hits: false, path, seconds, miss: null };
  }
  return { hits: false, path, seconds: LOOK_AHEAD, miss };
}

/** Will this asteroid hit the ward, as things are, before that can jump away? */
export const willHit = (world: World, asteroid: Asteroid): boolean => !!arrival(world, asteroid);
export function arrival(world: World, asteroid: Asteroid): Incoming | null {
  const [w] = world.wards;
  if (!w || world.decided || world.endTimer !== null || !asteroid.alive || asteroid.leaving || asteroid.carried)
    return null;
  const found = foreseen(world, asteroid, w);
  return found && found.seconds < (secondsToHold(world) ?? Infinity) ? found : null;
}

/** The forecast of each asteroid, for as long as nothing has changed it: every computer pilot asks for the same ones. */
const known = new WeakMap<Asteroid, { of: Moving; w: Ward; found: Incoming | null }>();
function foreseen(world: World, asteroid: Asteroid, w: Ward): Incoming | null {
  const { x, y, vx, vy } = asteroid,
    last = known.get(asteroid);
  if (last?.w === w && sameFlight(last.of, asteroid)) return last.found;
  const { hits, seconds, path } = forecast(world, asteroid, w),
    found = hits ? { asteroid, seconds, path } : null;
  if (!world.wells.length) known.set(asteroid, { of: { x, y, vx, vy }, w, found }); // (singularities move, and so what they do to it changes)
  return found;
}

/** In the same place, going the same way at the same speed. */
const sameFlight = (a: Moving, b: Moving): boolean => a.x === b.x && a.y === b.y && a.vx === b.vx && a.vy === b.vy;

/** What is left of a forecast that was made this many seconds ago: from where the asteroid is by now. */
export function fromNow(world: World, { asteroid, seconds, path }: Incoming, ago: number): Incoming {
  const next = Math.min(path.length - 1, Math.floor(ago / (world.dt * STRIDE)) + 1);
  return {
    asteroid,
    seconds: Math.max(0, seconds - ago),
    path: [{ x: asteroid.x, y: asteroid.y }, ...path.slice(next)],
  };
}
