// Where a label about a ship goes, such as its player's keys in the countdown: below the ship, or else above or beside it, where it is in
// the window and covers least of what else is there. Plain geometry, without a page.

import type { Box } from '../../browser/element.ts';
import { clamp } from '../../maths/util.ts';
import type { Spot } from '../../sim/world/framing.ts';
import { EDGE_GAP } from './edge-pointers.ts';

type Size = Pick<Box, 'width' | 'height'>;

/** Between the label and what its ship has around it, in CSS pixels: the sign that marks the ship fits in between. */
const SHIP_GAP = 24;

/** `taken`: what it should not cover, the ship itself among it, most of which stays visible behind it if there is no free place. */
export function placeBesideShip(size: Size, ship: Spot, window: Size, taken: readonly Box[]): Box {
  const places = placesAround(ship, size).map((place) => keepInside(place, window));
  const covered = places.map((place) => taken.reduce((sum, box) => sum + sharedArea(place, box), 0));
  return places[covered.indexOf(Math.min(...covered))];
}

/** Below, above, to the right and to the left, the best first. */
function placesAround({ x, y, r }: Spot, { width, height }: Size): Box[] {
  const centred = { left: x - width / 2, top: y - height / 2, width, height },
    off = r + SHIP_GAP;
  return [
    { ...centred, top: y + off },
    { ...centred, top: y - off - height },
    { ...centred, left: x + off },
    { ...centred, left: x - off - width },
  ];
}

const keepInside = (box: Box, window: Size): Box => ({
  ...box,
  left: clamp(box.left, EDGE_GAP, Math.max(EDGE_GAP, window.width - box.width - EDGE_GAP)),
  top: clamp(box.top, EDGE_GAP, Math.max(EDGE_GAP, window.height - box.height - EDGE_GAP)),
});

function sharedArea(a: Box, b: Box): number {
  const across = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left),
    down = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return Math.max(0, across) * Math.max(0, down);
}
