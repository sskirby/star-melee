// Where the ship stat card goes, and how far a list scrolls to a card (src/ui-layout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circleMeetsBox, clearSpot, pickedCardRoom, pickedCardSide, pickedCardTop, placeShipTip, placeTipLeft, ROOM_FOR_CARDS, scrollToShow } from '../src/ui-layout.ts';

const screen = { width: 1400, height: 900 }, card = { width: 300, height: 400 };
const row = (top: number) => ({ left: 0, top, width: 380, height: 80 });

/** Where the card of a ship goes, beside a column that starts at `left`. */
const tip = (left: number) => placeShipTip({ card, row: row(300), column: { left, top: 100, width: 380, height: 700 }, screen });

test('for a column on the left half of the screen, the stat card is to its left, level with the row', () => {
  assert.deepEqual(tip(330), { left: 18, top: 140 });
});

test('for a column on the right half of the screen, the stat card is to its right, level with the row', () => {
  assert.deepEqual(tip(740), { left: 1088, top: 140 });
});

const narrow = { width: 915, height: 411 };

test('with no room beside its column, the stat card goes over it, in from the edge and up from the bottom', () => {
  const p1 = placeShipTip({ card, row: row(380), column: { left: 40, top: 0, width: 380, height: 400 }, screen: narrow });
  assert.deepEqual(p1, { left: 12, top: 411 - 400 - 12 });
});

test('a stat card at the right edge is pulled in, and one taller than the room keeps its bottom on screen', () => {
  const p2 = placeShipTip({ card, row: row(-50), column: { left: 495, top: 0, width: 380, height: 400 }, screen: narrow });
  assert.deepEqual(p2, { left: 915 - 12 - 300, top: -1 });
});

/** The panel of the campaign's map on a wide screen, and the size of a card there. */
const MAP = { column: { left: 1060, top: 50, width: 340, height: 850 }, size: { width: 300, maxHeight: 876 } };

test('on the campaign\'s map the card stands left of the panel, level with the row', () => {
  assert.deepEqual(placeTipLeft({ card, row: row(300), column: MAP.column, screen }), { left: 748, top: 140, ...MAP.size });
});

test('on the campaign\'s map a card for a low row is moved up from the bottom', () => {
  assert.deepEqual(placeTipLeft({ card, row: row(880), column: MAP.column, screen }), { left: 748, top: 488, ...MAP.size });
});

test('under a map panel as wide as the screen, the card stands above it', () => {
  const upright = { row: row(500), column: { left: 0, top: 400, width: 640, height: 400 }, screen: { width: 640, height: 800 } };
  assert.deepEqual(placeTipLeft({ card: { width: 300, height: 320 }, ...upright }), { left: 170, top: 68, width: 300, maxHeight: 376 });
});

test('on a small phone on its side the card on the map is narrower', () => {
  assert.deepEqual(placeTipLeft({ card, row: row(100), column: { left: 298, top: 0, width: 270, height: 320 }, screen: { width: 568, height: 320 } }), { left: 12, top: 12, width: 274, maxHeight: 296 });
});

for (const [what, top, height, by] of [
  ['that it shows already', 150, 50, 0],
  ['above it, until its top is at the list\'s top', 60, 50, -40],
  ['below it, until its bottom is at the list\'s bottom', 280, 50, 30],
  ['taller than it, from its top', 280, 250, 180],
] as const) test(`a list scrolls just far enough to show a row ${what}`, () => assert.equal(scrollToShow({ top, height }, { top: 100, height: 200 }), by));

const wide = { width: 1600, height: 900 };
/** The narrowest window that has cards for picked ships. */
const least = { width: ROOM_FOR_CARDS, height: 700 };
/** A column of ships that starts at `left`. */
const picks = (left: number) => ({ left, top: 200, width: 380, height: 500 });

test('a picked ship\'s card stays beside its column, on the outer side', () => {
  assert.deepEqual(pickedCardSide({ column: picks(406), screen: wide }), { left: 94, width: 300 });
  assert.deepEqual(pickedCardSide({ column: picks(814), screen: wide }), { left: 1206, width: 300 });
});

for (const i of [0, 1]) test(`in the narrowest window that has them, the card of player ${i + 1} takes what room there is beside its column`, () => {
  // Two columns 12 px apart in the middle.
  const column = 305, side = (ROOM_FOR_CARDS - 2 * column - 12) / 2, left = [side, side + column + 12][i];
  const card = pickedCardSide({ column: { ...picks(left), width: column }, screen: least });
  assert.ok(card.width >= 150, `${card.width} px wide`);
  assert.ok(card.left >= 8 && card.left + card.width <= least.width - 8, 'on screen');
  assert.ok(card.left + card.width < left || card.left > left + column, 'not over its column');
});

/** How far down the card of this height is, for player `i`. `under`: where the link to the pilot arena ends. */
const cardTop = (height: number, i: number, screen: { width: number; height: number }, under?: number) => pickedCardTop({ height, column: picks(i), room: pickedCardRoom({ screen, i, under }) });

test('a picked ship\'s card is level with its column', () => {
  assert.equal(cardTop(400, 0, wide), 200);
  assert.equal(cardTop(400, 0, wide, 2000), 200, 'also while the link to the pilot arena is scrolled out of view');
});

test('a picked ship\'s card that is too tall to be level with its column ends above the bottom of the screen', () => {
  assert.equal(cardTop(540, 0, least), 700 - 12 - 540);
});

test('a picked ship\'s card keeps clear of the sound button, under the second player\'s', () => {
  assert.equal(cardTop(540, 1, least), 700 - 56 - 540);
});

test('a picked ship\'s card keeps clear of the link to the pilot arena, under the first player\'s in some windows', () => {
  assert.equal(cardTop(540, 0, least, 640), 640 - 12 - 540);
});

test('a picked ship\'s card as tall as the screen keeps clear of the How to play button, over the first player\'s', () => {
  assert.equal(cardTop(900, 0, least), 56);
  assert.equal(cardTop(900, 1, least), 12);
});

for (const [where, x, y, r, meets] of [
  ['from inside it', 125, 125, 5, true],
  ['over an edge', 92, 125, 10, true],
  ['short of an edge', 88, 125, 10, false],
  ['once it reaches the corner itself', 157, 157, 11, true],
  ['short of the corner, though past both edges\' lines', 159, 159, 11, false],
] as const) test(`a circle ${meets ? 'meets' : 'does not meet'} a box ${where}`, () => assert.equal(circleMeetsBox({ x, y, r }, { left: 100, top: 100, width: 50, height: 50 }), meets));

// A hint of 100 by 100 in the lower left of a screen of 800 by 320.
const home = { left: 20, top: 200, width: 100, height: 100 }, phone = { width: 800, height: 320 };
const ship = (x: number, y: number) => ({ x, y, r: 10 });
const box = (left: number, top: number) => ({ left, top, width: 100, height: 100 });
/** Where the hint goes with a ship here, and this else on the screen. */
const spot = (at: { x: number; y: number }, { inTheWay = [] as typeof home[], last = null as typeof home | null, on = phone } = {}) => clearSpot(home, [ship(at.x, at.y)], inTheWay, on, last);

test('a hint that no ship is over stays where it belongs', () => assert.deepEqual(spot({ x: 300, y: 100 }), home));
test('a hint with a ship under it goes well above the ship', () => assert.deepEqual(spot({ x: 70, y: 280 }), box(20, 150)));
test('a hint with little room above the ship goes just above it', () => assert.deepEqual(spot({ x: 70, y: 280 }, { inTheWay: [box(20, 60)], on: { width: 260, height: 320 } }), box(20, 166)));
test('a hint with no room above the ship goes to the right of it', () => assert.deepEqual(spot({ x: 70, y: 210 }, { inTheWay: [box(20, 0)] }), box(100, 200)));
test('a hint that has moved stays put while that is clear', () => assert.deepEqual(spot({ x: 70, y: 280 }, { last: box(20, 80) }), box(20, 80)));
test('a hint goes home once that is clear again', () => assert.deepEqual(spot({ x: 300, y: 100 }, { last: box(20, 80) }), home));
test('a hint does not stay where a lower window no longer reaches', () => assert.deepEqual(spot({ x: 70, y: 280 }, { last: box(130, 230) }), box(20, 150)));
test('a hint does not stay where it reaches off the top of the screen', () => assert.deepEqual(spot({ x: 70, y: 280 }, { last: box(20, -10) }), box(20, 150)));
test('a hint keeps off what else is on the screen', () => assert.deepEqual(spot({ x: 70, y: 280 }, { inTheWay: [box(20, 100)] }), box(100, 200)));
test('a hint does not cross into the right half of the screen', () => assert.equal(spot({ x: 70, y: 210 }, { inTheWay: [box(20, 0)], on: { width: 300, height: 320 } }), null));
