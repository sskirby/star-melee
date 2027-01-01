// Where the seconds go that a rock still takes to hit the ship that is being protected (src/sim/missions/ward.ts): above the rock (beside it or further off, where there is no room), or
// while that is out of view, where its path comes into the window, with an arrow the way it flies. Plain geometry, without a
// page. The path itself is drawn in the arena (src/render/views/ward.ts).

import type { Arena } from '../sim/space/arena.ts';
import { angleOf, type Radians } from '../maths/angles.ts';
import { clamp01, lerp } from '../maths/curves.ts';
import type { Asteroid } from '../sim/world/entities.ts';
import type { Point } from '../sim/space/motion.ts';
import type { View } from '../sim/world/framing.ts';
import type { Incoming } from '../sim/asteroid/forecast.ts';
import { clamp } from '../maths/util.ts';
import type { Box } from '../browser/element.ts';

/** From this many seconds away until it hits, a mark goes from yellow to red. */
const SOON = 9;
/** The hue of its colour at both ends. */
const FAR_HUE = 42,
  NEAR_HUE = 0;
/** Kept between an arrow and the edge of the window, or anything else on the screen, in CSS pixels, and between the seconds and the rock. */
const EDGE = 26,
  CLEAR = 18,
  ABOVE = 14;
/** Where something is in the way, the seconds go up to this many pixels further from the rock. They stay on the side they are on unless another is nearer by more than STAY. */
const FARTHEST = 150,
  STAY = 24;
/** The arrow points the way that the path goes over this many pixels. */
const AHEAD = 40;

/** How near it is, from 0 to 1. */
export const nearness = (seconds: number): number => clamp01(1 - seconds / SOON);
/** Its colour. */
export const markHue = (seconds: number): number => Math.round(lerp(FAR_HUE, NEAR_HUE, nearness(seconds)));

/** In CSS pixels from the window's top left. `way`: the way the arrow points, down the screen, or null if there is none. */
export interface MarkSpot extends Point {
  way: Radians | null;
}

/** The window, and what else is `taken` by something on the page. */
export interface Screen {
  width: number;
  height: number;
  taken: readonly Box[];
}

/** Where the path's points are in the window, from the rock to where it hits. Each lies the short way from the one after it, so that a path across the arena's edge stays in one piece. */
function onScreen(arena: Arena, view: View, { path }: Incoming, { width, height }: Screen): Point[] {
  const scale = height / view.h,
    end = path[path.length - 1],
    spots: Point[] = [{ x: width / 2 + arena.dx(view, end) * scale, y: height / 2 - arena.dy(view, end) * scale }];
  for (let i = path.length - 2; i >= 0; i--)
    spots.push({
      x: spots[spots.length - 1].x + arena.dx(path[i + 1], path[i]) * scale,
      y: spots[spots.length - 1].y - arena.dy(path[i + 1], path[i]) * scale,
    });
  return spots.reverse();
}

/** Above, below, left and right of a rock, down the screen. */
const SIDES: readonly (readonly [x: number, y: number])[] = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];
/** On which side of each rock its seconds were last, of SIDES. They stay there while there is room, rather than hop about. */
export type Sides = WeakMap<Asteroid, number>;

/** Whether it is in the window, at least `margin` from its edges (or, below 0, no further out than that). */
const inWindow = ({ x, y }: Point, { width, height }: Screen, margin: number): boolean =>
  x > margin && x < width - margin && y > margin && y < height - margin;

/** What this spot is too near to, if anything. */
const inTheWay = ({ x, y }: Point, taken: readonly Box[]): Box | undefined =>
  taken.find(
    (b) => x > b.left - CLEAR && x < b.left + b.width + CLEAR && y > b.top - CLEAR && y < b.top + b.height + CLEAR,
  );

/** The first free spot on one side of a rock, from `by` pixels off its middle outwards, and how much `more` than that it is. Null if there is none near enough. */
function besideRock(
  rock: Point,
  by: number,
  [dx, dy]: readonly [x: number, y: number],
  screen: Screen,
): (Point & { more: number }) | null {
  const at = { x: rock.x + dx * by, y: rock.y + dy * by };
  // Past the edge of each thing in the way, to the pixel: so the seconds stand still there while the rock moves.
  for (let box = inTheWay(at, screen.taken); box; box = inTheWay(at, screen.taken)) {
    if (dx) at.x = dx > 0 ? box.left + box.width + CLEAR : box.left - CLEAR;
    else at.y = dy > 0 ? box.top + box.height + CLEAR : box.top - CLEAR;
  }
  const more = Math.abs(at.x - rock.x) + Math.abs(at.y - rock.y) - by;
  return more <= FARTHEST && inWindow(at, screen, EDGE) ? { ...at, more } : null;
}

/** Which of these spots, one for each of SIDES, is nearest to the rock, with a head start for the side they were on `last`. */
function nearestSide(found: readonly ({ more: number } | null)[], last: number | undefined): number {
  const cost = found.map((spot, side) => (spot ? Math.max(0, spot.more - (side === last ? STAY : 0)) : Infinity));
  const least = Math.min(...cost);
  return last !== undefined && cost[last] === least ? last : cost.indexOf(least);
}

/** Where a path comes into the window, and the way it goes there. `spots`: its points, from the rock on. Null if its end is not `clear`, nor any of the rest. */
function whereItComesIn(spots: readonly Point[], clear: (spot: Point) => boolean): MarkSpot | null {
  // Back from its end, or the last of it that is in view, as far as it is in view all the way.
  let at = spots.findLastIndex(clear);
  if (at < 0) return null;
  while (at > 0 && clear(spots[at - 1])) at--;
  let ahead = at;
  while (ahead < spots.length - 1 && Math.hypot(spots[ahead].x - spots[at].x, spots[ahead].y - spots[at].y) < AHEAD)
    ahead++;
  return { ...spots[at], way: angleOf(spots[ahead].x - spots[at].x, spots[ahead].y - spots[at].y) };
}

/** Where to write the seconds for each of these rocks (see markSpot). Those by a rock in view keep clear of each other; an arrow stays where its path comes in. */
export function markSpots(
  arena: Arena,
  view: View,
  rocks: readonly Incoming[],
  screen: Screen,
  sides: Sides,
): (MarkSpot & { seconds: number })[] {
  const others: Box[] = [],
    spots: (MarkSpot & { seconds: number })[] = [];
  for (const one of rocks) {
    const spot = markSpot(arena, view, one, screen, sides, others);
    if (!spot) continue;
    spots.push({ ...spot, seconds: one.seconds });
    if (spot.way === null) others.push({ left: spot.x, top: spot.y, width: 0, height: 0 });
  }
  return spots;
}

/** Where to write the seconds for this rock. Null if neither it nor any of its path is in view. `others`: the seconds by other rocks. */
export function markSpot(
  arena: Arena,
  view: View,
  one: Incoming,
  screen: Screen,
  sides: Sides = new WeakMap(),
  others: readonly Box[] = [],
): MarkSpot | null {
  const spots = onScreen(arena, view, one, screen),
    { width, height, taken } = screen,
    [rock] = spots,
    r = (one.asteroid.r * height) / view.h;
  if (!inWindow(rock, screen, -r))
    return whereItComesIn(spots, (spot) => inWindow(spot, screen, EDGE) && !inTheWay(spot, taken));
  const found = SIDES.map((to) => besideRock(rock, r + ABOVE, to, { width, height, taken: [...taken, ...others] })),
    side = nearestSide(found, sides.get(one.asteroid)),
    { x, y } = found[side] ?? { x: rock.x, y: rock.y - r - ABOVE };
  sides.set(one.asteroid, side);
  return { x: clamp(x, EDGE, width - EDGE), y: clamp(y, EDGE, height - EDGE), way: null };
}
