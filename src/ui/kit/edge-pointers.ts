// Where the pointers to what is out of view go: a power-up's, and each ship's. One rule for every screen:
// a pointer is at the edge of the window, and further in only where it would lie over something that is there on the
// page (`taken`: whatever is marked `data-keep-clear`), as it measures right now. Plain geometry, without a page.
// HudUpdates.updatePointers (src/ui/hud.ts) does the measuring, and wayOut (src/sim/world/framing.ts) says what is out of view, and which way.

import type { Point } from '../../sim/space/motion.ts';
import type { Box } from '../../browser/element.ts';

/** Kept between a pointer and the edge of the window, in CSS pixels: as much as the players' panels keep. */
export const EDGE_GAP = 10;
/** ...and between a pointer and anything else there. */
const CLEAR = 4;

/** One to place: its size in CSS pixels, and the way it points, down the screen. */
export interface Pointer {
  width: number;
  height: number;
  way: Point;
}
type Size = Pick<Box, 'width' | 'height'>;

/** Which part of the line along `way` from the middle of the window has something this big over the box, or too near it: from and to a share of `way`. Null for none of it, or if the middle itself is there. */
function stretchOver(way: Point, size: Size, window: Size, box: Box): [from: number, to: number] | null {
  let enter = -Infinity,
    leave = Infinity;
  for (const [step, start, low, high] of [
    [way.x, window.width / 2, box.left - size.width / 2 - CLEAR, box.left + box.width + size.width / 2 + CLEAR],
    [way.y, window.height / 2, box.top - size.height / 2 - CLEAR, box.top + box.height + size.height / 2 + CLEAR],
  ]) {
    if (!step) {
      if (start <= low || start >= high) return null;
      continue;
    }
    const a = (low - start) / step,
      b = (high - start) / step;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter >= 0 && enter < leave ? [enter, leave] : null;
}

/** Whether something this big, with its middle at `at`, is nearer than `gap` to the box. */
const near = (at: Point, size: Size, box: Box, gap: number): boolean =>
  Math.abs(at.x - box.left - box.width / 2) < (size.width + box.width) / 2 + gap &&
  Math.abs(at.y - box.top - box.height / 2) < (size.height + box.height) / 2 + gap;

/**
 * Where the middle of each pointer goes: on the straight line from the middle of the window the way it points, as far out as there is room.
 * One that would lie over an earlier one goes down or up, whichever is nearer, until it is clear of everything.
 */
export function placePointers(pointers: readonly Pointer[], window: Size, taken: readonly Box[]): Point[] {
  const earlier: Box[] = [];
  return pointers.map((p) => {
    const { way } = p,
      roomX = Math.max(0, (window.width - p.width) / 2 - EDGE_GAP),
      roomY = Math.max(0, (window.height - p.height) / 2 - EDGE_GAP);
    let share = Math.min(roomX / Math.abs(way.x), roomY / Math.abs(way.y));
    // In from the edge, past one thing after another.
    const stretches = taken
      .flatMap((box) => {
        const s = stretchOver(way, p, window, box);
        return s ? [s] : [];
      })
      .sort((a, b) => b[1] - a[1]);
    for (const [from, to] of stretches) if (share > from && share < to) share = from;
    const spot = { x: window.width / 2 + way.x * share, y: window.height / 2 + way.y * share };
    // (A pixel between two pointers; and a hair less than the full gap to the rest, as the place just found is exactly that far.)
    const clear = (y: number) =>
      !earlier.some((box) => near({ x: spot.x, y }, p, box, 1)) &&
      !taken.some((box) => near({ x: spot.x, y }, p, box, CLEAR - 0.01));
    if (earlier.some((box) => near(spot, p, box, 1))) {
      const low = window.height / 2 + roomY,
        high = window.height / 2 - roomY;
      for (let by = 1; spot.y + by <= low || spot.y - by >= high; by++) {
        const y = [spot.y + by, spot.y - by].find((y) => y <= low && y >= high && clear(y));
        if (y !== undefined) {
          spot.y = y;
          break;
        }
      }
    }
    earlier.push({ left: spot.x - p.width / 2, top: spot.y - p.height / 2, width: p.width, height: p.height });
    return spot;
  });
}
