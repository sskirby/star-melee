// Which rocks will hit something that stands still, when, and along which path.

import { speedOf } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import type { Asteroid, Ward } from '../world/entities.ts';
import { secondsToHold } from '../world/task.ts';
import type { World } from '../world/world.ts';

/** The forecast: how far it looks ahead, in seconds, and how many steps of the simulation it takes at a time. */
export const LOOK_AHEAD = 11;
const STRIDE = 3;

/** What will hit the ward: in how many seconds, and where the rock is until then, from now on, every so often. */
export interface Incoming {
  rock: Asteroid;
  seconds: number;
  path: Point[];
}

/**
 * Where a rock goes until it hits the ward. `miss`: if it doesn't, how far round to turn its way at the start to bring it
 * nearer. Null if it ends before that, on the central body or a singularity. (It knows nothing of what else could knock it about.)
 */
export function forecast(
  world: World,
  w: Ward,
  rock: Moving & { r: number },
): { hits: boolean; path: Point[]; seconds: number; miss: number | null } {
  const { arena } = world,
    dt = world.dt * STRIDE,
    solid = world.solidBodies(),
    ghost = { x: rock.x, y: rock.y, vx: rock.vx, vy: rock.vy };
  const path: Point[] = [{ x: rock.x, y: rock.y }];
  let nearest = Infinity,
    miss = 0,
    gone = 0;
  for (let seconds = 0; seconds < LOOK_AHEAD; seconds += dt) {
    world.integrate(ghost, true, dt);
    path.push({ x: ghost.x, y: ghost.y });
    gone += speedOf(ghost) * dt;
    const d = arena.distance(ghost, w);
    if (d < w.r + rock.r) return { hits: true, path, seconds: seconds + dt, miss: null };
    if (d < nearest) {
      nearest = d;
      miss =
        (ghost.vx * arena.dy(ghost, w) - ghost.vy * arena.dx(ghost, w)) /
        (Math.max(speedOf(ghost), 1) * Math.max(gone, 1));
    }
    if (solid.some((b) => arena.distance(ghost, b) < b.r + rock.r)) return { hits: false, path, seconds, miss: null };
  }
  return { hits: false, path, seconds: LOOK_AHEAD, miss };
}

/** In the same place, going the same way at the same speed. */
const sameFlight = (a: Moving, b: Moving): boolean => a.x === b.x && a.y === b.y && a.vx === b.vx && a.vy === b.vy;

/** The forecast of each rock, for as long as nothing has changed it: every computer pilot asks for the same ones. */
const known = new WeakMap<Asteroid, { of: Moving; w: Ward; found: Incoming | null }>();
function foreseen(world: World, rock: Asteroid, w: Ward): Incoming | null {
  const { x, y, vx, vy } = rock,
    last = known.get(rock);
  if (last?.w === w && sameFlight(last.of, rock)) return last.found;
  const { hits, seconds, path } = forecast(world, w, rock),
    found = hits ? { rock, seconds, path } : null;
  if (!world.wells.length) known.set(rock, { of: { x, y, vx, vy }, w, found }); // (singularities move, and so what they do to it changes)
  return found;
}

/** Will this rock hit the ward, as things are, before that can jump away? */
export const willHit = (world: World, rock: Asteroid): boolean => !!arrival(world, rock);
export function arrival(world: World, rock: Asteroid): Incoming | null {
  const [w] = world.wards;
  if (!w || world.held || world.endTimer !== null || !rock.alive || rock.leaving || rock.held) return null;
  const found = foreseen(world, rock, w);
  return found && found.seconds < (secondsToHold(world) ?? Infinity) ? found : null;
}

/** What is left of a forecast that was made this many seconds ago: from where the rock is by now. */
export function fromNow(world: World, { rock, seconds, path }: Incoming, ago: number): Incoming {
  const next = Math.min(path.length - 1, Math.floor(ago / (world.dt * STRIDE)) + 1);
  return { rock, seconds: Math.max(0, seconds - ago), path: [{ x: rock.x, y: rock.y }, ...path.slice(next)] };
}
