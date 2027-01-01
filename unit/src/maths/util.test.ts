// Small maths helpers (src/maths/util.ts).

import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counted, rollByWeight, type Rng } from '../../../src/maths/util.ts';

/** A generator that rolls this number every time. */
const rolling = (n: number) => (() => n) as Rng;

const ITEMS = [
  { name: 'rare', weight: 1 },
  { name: 'never', weight: 0 },
  { name: 'common', weight: 3 },
];
const rolled = (n: number) => rollByWeight(rolling(n), ITEMS, (i) => i.weight)!.name;

const ROLLS: [string, number, string][] = [
  ['the lowest roll takes the first item', 0, 'rare'],
  ['a roll just under the share of the first item takes it', 0.249, 'rare'],
  ['a roll past an item of no weight takes the one after it', 0.25, 'common'],
  ['the highest roll takes the last item', 0.999, 'common'],
];
for (const [name, n, expected] of ROLLS) test(name, () => assert.equal(rolled(n), expected));

test('items that all weigh nothing give the last one', () => {
  assert.equal(
    rollByWeight(rolling(0.5), ['a', 'b'], () => 0),
    'b',
  );
});

test('one roll is taken from the generator', () => {
  let rolls = 0;
  rollByWeight((() => ++rolls && 0.5) as Rng, ITEMS, (i) => i.weight);
  assert.equal(rolls, 1);
});

test('no items give nothing', () => {
  assert.equal(
    rollByWeight(rolling(0.5), [], () => 1),
    undefined,
  );
});

test('things are counted in words, with the right plural', () => {
  assert.equal(counted(1, 'ship'), '1 ship');
  assert.equal(counted(2, 'ship'), '2 ships');
  assert.equal(counted(0, 'ship'), '0 ships');
  assert.equal(counted(3, 'hex', 'hexes'), '3 hexes');
});
