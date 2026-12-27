// Where the ship stat card goes, and how far a list scrolls to a card (src/ui-layout.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circleMeetsBox, pickedCardRoom, pickedCardSide, pickedCardTop, placeShipTip, placeTipLeft, ROOM_FOR_CARDS, scrollToShow } from '../src/ui-layout.ts';

const screen = { width: 1400, height: 900 }, card = { width: 300, height: 400 };
const row = (top: number) => ({ left: 0, top, width: 380, height: 80 });

test('the stat card sits on the outer side of the column, level with the row', () => {
  // Player 1's column on the left half: the card goes to its left.
  assert.deepEqual(placeShipTip({ card, row: row(300), column: { left: 330, top: 100, width: 380, height: 700 }, screen }), { left: 18, top: 140 });
  // Player 2's column on the right half: to its right.
  assert.deepEqual(placeShipTip({ card, row: row(300), column: { left: 740, top: 100, width: 380, height: 700 }, screen }), { left: 1088, top: 140 });
});

test('it stays on screen: over its own column when there is no room beside it, and clear of the edges', () => {
  const narrow = { width: 915, height: 411 };
  const p1 = placeShipTip({ card, row: row(380), column: { left: 40, top: 0, width: 380, height: 400 }, screen: narrow });
  assert.deepEqual(p1, { left: 12, top: 411 - 400 - 12 }); // pushed in from the left edge, and up from the bottom
  const p2 = placeShipTip({ card, row: row(-50), column: { left: 495, top: 0, width: 380, height: 400 }, screen: narrow });
  assert.equal(p2.left, 915 - 12 - 300); // pulled in from the right edge
  assert.equal(p2.top, -1); // a card taller than the room keeps its bottom on screen
});

test('on the campaign\'s map the card stands left of the panel, or above one as wide as the screen', () => {
  const column = { left: 1060, top: 50, width: 340, height: 850 }, size = { width: 300, maxHeight: 876 };
  assert.deepEqual(placeTipLeft({ card, row: row(300), column, screen }), { left: 748, top: 140, ...size });
  assert.deepEqual(placeTipLeft({ card, row: row(880), column, screen }), { left: 748, top: 488, ...size }); // up from the bottom
  const upright = { row: row(500), column: { left: 0, top: 400, width: 640, height: 400 }, screen: { width: 640, height: 800 } };
  assert.deepEqual(placeTipLeft({ card: { width: 300, height: 320 }, ...upright }), { left: 170, top: 68, width: 300, maxHeight: 376 });
  // A small phone on its side: narrower.
  assert.deepEqual(placeTipLeft({ card, row: row(100), column: { left: 298, top: 0, width: 270, height: 320 }, screen: { width: 568, height: 320 } }), { left: 12, top: 12, width: 274, maxHeight: 296 });
});

test('a list scrolls just far enough to show a row, and not at all for one it shows already', () => {
  const list = { top: 100, height: 200 };
  assert.equal(scrollToShow({ top: 150, height: 50 }, list), 0);
  assert.equal(scrollToShow({ top: 60, height: 50 }, list), -40); // above: its top comes to the list's top
  assert.equal(scrollToShow({ top: 280, height: 50 }, list), 30); // below: its bottom comes to the list's bottom
  assert.equal(scrollToShow({ top: 280, height: 250 }, list), 180); // taller than the list: from its top
});

test('a picked ship\'s card stays beside its column, in what room there is, and clear of the sound button', () => {
  const box = (left: number) => ({ left, top: 200, width: 380, height: 500 });
  const wide = { width: 1600, height: 900 };
  assert.deepEqual(pickedCardSide({ column: box(406), screen: wide }), { left: 94, width: 300 });
  assert.deepEqual(pickedCardSide({ column: box(814), screen: wide }), { left: 1206, width: 300 });
  // The narrowest window that has them: two columns 12 px apart in the middle.
  const least = { width: ROOM_FOR_CARDS, height: 700 }, column = 305, side = (ROOM_FOR_CARDS - 2 * column - 12) / 2;
  for (const left of [side, side + column + 12]) {
    const card = pickedCardSide({ column: { ...box(left), width: column }, screen: least });
    assert.ok(card.width >= 150, `${card.width} px wide`);
    assert.ok(card.left >= 8 && card.left + card.width <= least.width - 8, 'on screen');
    assert.ok(card.left + card.width < left || card.left > left + column, 'not over its column');
  }
  const top = (height: number, i: number, screen: { width: number; height: number }, under?: number) => pickedCardTop({ height, column: box(i), room: pickedCardRoom({ screen, i, under }) });
  assert.equal(top(400, 0, wide), 200); // level with the column
  assert.equal(top(540, 0, least), 700 - 12 - 540); // too tall for that
  assert.equal(top(540, 1, least), 700 - 56 - 540); // the sound button is under this one
  assert.equal(top(540, 0, least, 640), 640 - 12 - 540); // and the link to the pilot arena under the first, in some windows
  assert.equal(top(400, 0, wide, 2000), 200); // (but not while it is scrolled out of view)
  assert.equal(top(900, 0, least), 56); // the How to play button is over this one
  assert.equal(top(900, 1, least), 12);
});

test('a circle meets a box from inside it, over an edge, and at a corner only once it reaches the corner itself', () => {
  const box = { left: 100, top: 100, width: 50, height: 50 };
  assert.equal(circleMeetsBox({ x: 125, y: 125, r: 5 }, box), true);
  assert.equal(circleMeetsBox({ x: 92, y: 125, r: 10 }, box), true);
  assert.equal(circleMeetsBox({ x: 88, y: 125, r: 10 }, box), false);
  assert.equal(circleMeetsBox({ x: 157, y: 157, r: 11 }, box), true);
  assert.equal(circleMeetsBox({ x: 159, y: 159, r: 11 }, box), false);
});
