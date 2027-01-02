// How the ark of a campaign moves (src/campaign/ark-moves.ts), and what it sees on the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { moveArk, movesLeft } from '../../../src/campaign/ark-moves.ts';
import { rules, ships } from './campaign.set-up.ts';

/** A new campaign with its one place six hexes to the right of the ark, not yet noticed. `at` is so many hexes to the right of where the ark began. */
function sixOff() {
  const c = Campaign.start(rules(), ships, 1),
    { ark } = c.state,
    at = (cols: number) => ({ row: ark.row, col: ark.col + cols });
  const [spot] = c.state.places;
  Object.assign(spot, at(6));
  c.state.noticed = [];
  return { c, at, spot };
}
/** The ark has moved one hex toward it. */
function oneHexOn() {
  const s = sixOff();
  assert.ok(moveArk(s.c, s.at(1)));
  return s;
}
/** And another. */
function twoHexesOn() {
  const s = oneHexOn();
  assert.ok(moveArk(s.c, s.at(2)));
  return s;
}

test('the ark sees two hexes around it, and no further', () => {
  const { c, at } = sixOff();
  assert.ok(c.isSeen(at(2)) && !c.isSeen(at(3)));
});

for (const [where, cols] of [
  ['to where it is', 0],
  ['three hexes at once', 3],
] as const) {
  test(`the ark can't move ${where}, and loses no move over it`, () => {
    const { c, at } = sixOff();
    assert.deepEqual([moveArk(c, at(cols)), movesLeft(c)], [false, 2]);
  });
}

test("the ark can't move off the map, and loses no move over it", () => {
  const { c } = sixOff();
  assert.deepEqual([moveArk(c, { row: c.state.ark.row, col: -1 }), movesLeft(c)], [false, 2]);
});

test('a move uncovers what is near where it goes', () => {
  const { c, at } = oneHexOn();
  assert.ok(c.isSeen(at(3)));
});

test('a move notices what is further, without showing what it is', () => {
  const { c, spot } = oneHexOn();
  assert.ok(c.isNoticed(spot) && !c.isSeen(spot), 'something is there');
});

test('after one hex the ark can go one more this turn, not two', () => {
  const { c, at } = oneHexOn();
  assert.equal(movesLeft(c), 1);
  assert.equal(moveArk(c, at(3)), false);
  assert.ok(moveArk(c, at(2)));
});

test('after two hexes the ark has no move left', () => {
  const { c } = twoHexesOn();
  assert.equal(movesLeft(c), 0);
});

test('a new turn gives the ark its two moves again', () => {
  const { c } = twoHexesOn();
  assert.ok(c.endTurn());
  assert.equal(movesLeft(c), 2);
});
