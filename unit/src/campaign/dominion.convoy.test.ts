// Where a convoy goes on the campaign's map (src/campaign/dominion.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { wayOf } from '../../../src/campaign/dominion.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { there, beside } from './convoy.set-up.ts';
import { arkAt } from './ark.set-up.ts';

/**
 * A convoy that does not hunt has had 40 turns, with the ark in its way whenever it could be. `each` looks after every
 * turn. `was`: where the convoy started.
 */
function inItsWay(each: (c: Campaign, p: Campaign['state']['places'][number]) => void = () => {}) {
  const c = there(undefined, (rules) => {
      rules.patrols.huntFrom = 0;
    }),
    [p] = c.state.places,
    was = { row: p.row, col: p.col };
  arkAt(c, beside(c, p));
  c.state.alarm = 0;
  for (let k = 0; k < 40; k++) {
    // The ark stands in its way, whenever it can.
    const next: Hex | undefined = wayOf(c, p)[0];
    if (next && !c.placeAt(next)) arkAt(c, next);
    assert.ok(c.endTurn());
    each(c, p);
    c.state.alarm = 0;
  }
  return { c, p, was };
}
/** Then the ark moved well out of its way, and a turn passed. */
function wayCleared() {
  const all = inItsWay(),
    { c, p } = all;
  const farFromItsWay = (h: Hex) => hexDistance(h, p) > 4 && !wayOf(c, p).some((w) => hexDistance(w, h) < 2);
  arkAt(c, hexesOf(c.rules.map).find(farFromItsWay)!);
  c.endTurn();
  return all;
}

test('a convoy never runs into the ark, nor tells where it is', () => {
  inItsWay((c) => assert.deepEqual([c.battle, c.state.trail ?? null], [null, null]));
});

test('a convoy never comes for the ark', () => {
  inItsWay((c, p) =>
    assert.ok(!hexDistance(p, p.goal!) || hexDistance(p.goal!, c.state.ark), 'the ark is never what it is after'),
  );
});

test('a convoy waits while the ark is in its way', () => {
  const { p, was } = inItsWay();
  assert.deepEqual({ row: p.row, col: p.col }, was);
});

test('a convoy goes on once the way is clear', () => {
  const { p, was } = wayCleared();
  assert.equal(hexDistance(p, was), 1);
});

test('where the ark was last seen is nothing to a convoy', () => {
  const { c, p } = wayCleared(),
    { goal } = p;
  c.state.trail = { ...beside(c, p) };
  c.endTurn();
  assert.deepEqual(p.goal, goal);
});

/** A turn has passed in the campaign with this seed, in which the convoy had to take a goal, with the ark far from it. */
function afterATurn(seed: number) {
  const c = there(),
    [p] = c.state.places,
    far = hexesOf(c.rules.map).filter((h) => hexDistance(h, p) > 4);
  c.state.seed = seed;
  arkAt(c, far[seed % far.length]);
  p.goal = seed % 2 ? { ...c.state.ark } : { row: p.row, col: p.col }; // (or it is there, and takes a new one)
  c.endTurn();
  return { goal: p.goal!, ark: c.state.ark };
}

test('a convoy takes another goal than the hex that the ark is on', () => {
  for (let seed = 1; seed <= 600; seed++) {
    const { goal, ark } = afterATurn(seed);
    assert.ok(hexDistance(goal, ark) > 0, `${seed}`);
  }
});
