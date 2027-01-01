// Small maths helpers (src/maths/util.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rollByWeight, type Rng } from '../../../src/maths/util.ts';

/** A generator that draws this number every time. */
const drawing = (n: number) => (() => n) as Rng;

const ITEMS = [
  { name: 'rare', weight: 1 },
  { name: 'never', weight: 0 },
  { name: 'common', weight: 3 },
];
const drawn = (n: number) => rollByWeight(drawing(n), ITEMS, (i) => i.weight)!.name;

const DRAWS: [string, number, string][] = [
  ['the lowest draw takes the first item', 0, 'rare'],
  ['a draw just under the share of the first item takes it', 0.249, 'rare'],
  ['a draw past an item of no weight takes the one after it', 0.25, 'common'],
  ['the highest draw takes the last item', 0.999, 'common'],
];
for (const [name, n, expected] of DRAWS) test(name, () => assert.equal(drawn(n), expected));

test('items that all weigh nothing give the last one', () => {
  assert.equal(
    rollByWeight(drawing(0.5), ['a', 'b'], () => 0),
    'b',
  );
});

test('one draw is taken from the generator', () => {
  let draws = 0;
  rollByWeight((() => ++draws && 0.5) as Rng, ITEMS, (i) => i.weight);
  assert.equal(draws, 1);
});

test('no items give nothing', () => {
  assert.equal(
    rollByWeight(drawing(0.5), [], () => 1),
    undefined,
  );
});
