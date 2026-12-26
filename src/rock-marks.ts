// Where the seconds go that a rock still takes to hit the ship that is being protected (src/sim/ward.ts): above the rock (beside it, where there is no room), or
// while that is out of view, where its path comes into the window, with an arrow the way it flies. Plain geometry, without a
// page. The path itself is drawn in the arena (src/views/ward.ts).

import type { Arena } from './arena.ts';
import { angleOf, type Radians } from './angles.ts';
import { clamp01, lerp } from './curves.ts';
import type { Asteroid, Point } from './entities.ts';
import type { View } from './framing.ts';
import type { Incoming } from './sim/ward.ts';
import type { Box } from './ui-layout.ts';
import { clamp } from './util.ts';

/** From this many seconds away until it hits, a mark goes from yellow to red. */
const SOON = 9;
/** The hue of its colour at both ends. */
const FAR_HUE = 42, NEAR_HUE = 0;
/** Kept between an arrow and the edge of the window, or anything else on the screen, in CSS pixels, and between the seconds and the rock. */
const EDGE = 26, CLEAR = 18, ABOVE = 14;
/** The arrow points the way that the path goes over this many pixels. */
const AHEAD = 40;

/** How near it is, from 0 to 1. */
export const nearness = (seconds: number): number => clamp01(1 - seconds / SOON);
/** Its colour. */
export const markHue = (seconds: number): number => Math.round(lerp(FAR_HUE, NEAR_HUE, nearness(seconds)));

/** In CSS pixels from the window's top left. `way`: the way the arrow points, down the screen, or null if there is none. */
export interface MarkSpot extends Point { way: Radians | null }

/** Where the path's points are in the window, from the rock to where it hits. Each lies the short way from the one after it, so that a path across the arena's edge stays in one piece. */
function onScreen(arena: Arena, view: View, { path }: Incoming, width: number, height: number): Point[] {
  const scale = height / view.h, end = path[path.length - 1], spots: Point[] = [{ x: width / 2 + arena.dx(view, end) * scale, y: height / 2 - arena.dy(view, end) * scale }];
  for (let i = path.length - 2; i >= 0; i--) spots.push({ x: spots[spots.length - 1].x + arena.dx(path[i + 1], path[i]) * scale, y: spots[spots.length - 1].y - arena.dy(path[i + 1], path[i]) * scale });
  return spots.reverse();
}

/** On which side of each rock its seconds were last: above, below, left or right. They stay there while there is room, rather than hop about. */
export type Sides = WeakMap<Asteroid, number>;

/** Where to write the seconds for this rock. Null if neither it nor any of its path is in view. `taken`: what else is on the screen. */
export function markSpot(arena: Arena, view: View, one: Incoming, width: number, height: number, taken: readonly Box[] = [], sides: Sides = new WeakMap()): MarkSpot | null {
  const spots = onScreen(arena, view, one, width, height), [rock] = spots, r = one.rock.r * height / view.h;
  const clear = ({ x, y }: Point) => x > EDGE && x < width - EDGE && y > EDGE && y < height - EDGE
    && !taken.some((b) => x > b.left - CLEAR && x < b.left + b.width + CLEAR && y > b.top - CLEAR && y < b.top + b.height + CLEAR);
  if (rock.x > -r && rock.x < width + r && rock.y > -r && rock.y < height + r) {
    const by = r + ABOVE, beside = [{ x: rock.x, y: rock.y - by }, { x: rock.x, y: rock.y + by }, { x: rock.x - by, y: rock.y }, { x: rock.x + by, y: rock.y }];
    const last = sides.get(one.rock) ?? 0, side = clear(beside[last]) ? last : Math.max(0, beside.findIndex(clear)), { x, y } = beside[side];
    sides.set(one.rock, side);
    return { x: clamp(x, EDGE, width - EDGE), y: clamp(y, EDGE, height - EDGE), way: null };
  }
  // Back from its end, or the last of it that is in view, as far as it is in view all the way.
  let at = spots.findLastIndex(clear);
  if (at < 0) return null;
  while (at > 0 && clear(spots[at - 1])) at--;
  let ahead = at;
  while (ahead < spots.length - 1 && Math.hypot(spots[ahead].x - spots[at].x, spots[ahead].y - spots[at].y) < AHEAD) ahead++;
  return { ...spots[at], way: angleOf(spots[ahead].x - spots[at].x, spots[ahead].y - spots[at].y) };
}
