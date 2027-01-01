// Where floating pieces of the UI go: plain geometry, kept out of the React
// components so it can be read and tested on its own. No DOM in here, so it
// also runs under Node for the tests.

import type { Box } from '../../browser/element.ts';

/** From this window width the menu has room for each picked ship's stat card beside its player's column: about 150 px wide at first, with its stats in one column. */
export const ROOM_FOR_CARDS = 960;

/** Does a circle (centre and radius in px) reach into the box? */
export function circleMeetsBox(
  { x, y, r }: { x: number; y: number; r: number },
  { left, top, width, height }: Box,
): boolean {
  const dx = Math.max(left - x, 0, x - (left + width)),
    dy = Math.max(top - y, 0, y - (top + height));
  return Math.hypot(dx, dy) < r;
}

/**
 * Where a hint of the left half of the screen goes, which no ship may hide: at `home` if it is clear of them all, else
 * above one that is in the way, else to the right of one. There it keeps off `inTheWay` too (what else is on the screen)
 * and well off the ship, so that a drifting one doesn't push it along: `last`, where it was, is kept while it is clear.
 * Null if there is nowhere.
 */
export function clearSpot(
  home: Box,
  ships: readonly { x: number; y: number; r: number }[],
  inTheWay: readonly Box[],
  screen: { width: number; height: number },
  last: Box | null,
): Box | null {
  const onHome = (b: Box) => ships.some((s) => circleMeetsBox(s, b));
  if (!onHome(home)) return home;
  const overlap = (a: Box, b: Box) =>
    a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  const clear = (b: Box) =>
    b.top >= 0 &&
    b.left + b.width <= screen.width / 2 &&
    b.top + b.height <= screen.height &&
    !onHome(b) &&
    !inTheWay.some((other) => overlap(b, other));
  if (last && clear(last)) return last;
  // (Well off the ship if there is room for that, else only just.)
  const spots = [20, 4].flatMap((gap) => [
    ...ships.map((s) => ({ ...home, top: s.y - s.r - gap - home.height })),
    ...ships.map((s) => ({ ...home, left: s.x + s.r + gap })),
  ]);
  return spots.filter((b) => b.top <= home.top && b.left >= home.left).find(clear) ?? null;
}

/** How far to scroll a list (added to its scrollTop) to just show `row`: 0 if it shows in full already. */
export function scrollToShow(row: Pick<Box, 'top' | 'height'>, list: Pick<Box, 'top' | 'height'>): number {
  const above = row.top - list.top,
    below = row.top + row.height - (list.top + list.height);
  return above < 0 ? above : Math.max(0, Math.min(below, above)); // a row taller than the list shows from its top
}

/**
 * Where a ship's stat card goes: beside the player's column, on its outer
 * side (left of Player 1's, right of Player 2's) so it never covers the other
 * team, level with the hovered row. Kept `gap` px inside the screen, so on a
 * narrow screen it slides over its own column instead.
 */
export function placeShipTip({
  card,
  row,
  column,
  screen,
  gap = 12,
}: {
  card: { width: number; height: number };
  row: Box;
  column: Box;
  screen: { width: number; height: number };
  gap?: number;
}): { left: number; top: number } {
  const outerIsLeft = column.left + column.width / 2 < screen.width / 2;
  const left = outerIsLeft
    ? Math.max(gap, column.left - gap - card.width)
    : Math.min(column.left + column.width + gap, screen.width - gap - card.width);
  const top = Math.min(Math.max(gap, row.top + row.height / 2 - card.height / 2), screen.height - card.height - gap);
  return { left, top };
}

/** The narrowest such a card may be, in px. */
const LEAST_WIDTH = 200;

/**
 * Where the card goes for a ship in a panel at the right edge: to the panel's left, clear of the ships in it. Above the
 * panel where that is as wide as the screen. With too little room it is made narrower (`width`), or no taller than `maxHeight`.
 */
export function placeTipLeft({ card, row, column, screen, gap = 12 }: Parameters<typeof placeShipTip>[0]): {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
} {
  const room = column.left - 2 * gap,
    beside = room >= LEAST_WIDTH,
    width = beside ? Math.min(card.width, room) : card.width;
  const top = beside ? row.top + row.height / 2 - card.height / 2 : column.top - gap - card.height;
  return {
    left: beside ? column.left - gap - width : Math.max(gap, (screen.width - width) / 2),
    top: Math.max(gap, Math.min(top, screen.height - card.height - gap)),
    width,
    maxHeight: (beside ? screen.height : column.top) - 2 * gap,
  };
}

/** The widest a ship's stat card gets, in px: what its stats are laid out for. */
const CARD_WIDTH = 300;
/** Kept clear over and under the picked ships' cards, in px: the How to play button, the link to the pilot arena and the sound button are in the corners. */
const CORNER = { over: 56, under: 52 };
/** Room for the tallest card of our ships, in px: with its stats in two columns, and in a card too narrow for that. (e2e/ui/picker.spec.ts.) */
const TALLEST = { wide: 501, narrow: 910 };
/** From this width a card has its stats in two columns: `@max-[230px]` in src/ui/ship-cards.tsx, which is without the card's edges. */
const TWO_COLUMNS = 252;

/**
 * Where the card of the ship a player has picked stays: on the outer side of their column, as wide as
 * there is room for.
 */
export function pickedCardSide({ column, screen }: { column: Box; screen: { width: number; height: number } }): {
  left: number;
  width: number;
} {
  const right = column.left + column.width,
    outerIsLeft = column.left + column.width / 2 < screen.width / 2;
  const room = outerIsLeft ? column.left : screen.width - right;
  const width = Math.min(CARD_WIDTH, room - 16),
    gap = Math.min(12, (room - width) / 2);
  return { left: outerIsLeft ? column.left - gap - width : right + gap, width };
}

/**
 * ...and between which heights: from the same `top` whichever ship it is, level with the column if any ship's card fits under that,
 * and no lower than `under`.
 */
export function pickedCardHeights({
  column,
  screen,
  width,
}: {
  column: Box;
  screen: { height: number };
  width: number;
}): { top: number; under: number } {
  const under = screen.height - CORNER.under,
    tallest = width < TWO_COLUMNS ? TALLEST.narrow : TALLEST.wide;
  return { top: Math.max(CORNER.over, Math.min(column.top, under - tallest)), under };
}
