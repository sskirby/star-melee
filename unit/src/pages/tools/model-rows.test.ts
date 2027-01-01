// How the model gallery's stage divides its room (src/pages/tools/model-rows.ts).

import '../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowsFor } from '../../../../src/pages/tools/model-rows.ts';

test('on a wide screen, models stand in few long rows', () => {
  const { spots } = rowsFor(10, 1000, 200, { named: false });
  assert.equal(new Set(spots.map((s) => s.y)).size, 2);
});

test('two models on a wide screen stand side by side', () => {
  const [first, second] = rowsFor(2, 1000, 200, { named: false }).spots;
  assert.deepEqual([first.x, second.x, first.y - second.y], [250, 750, 0]);
});

test('on a narrow screen, models stand in many short rows', () => {
  const { spots } = rowsFor(4, 100, 400, { named: false });
  assert.equal(new Set(spots.map((s) => s.y)).size, 4);
});

test('a last row that is not full stands in the middle', () => {
  const { spots } = rowsFor(3, 200, 200, { named: false });
  assert.deepEqual(
    spots.map((s) => [s.x, s.y]),
    [
      [50, 50],
      [150, 50],
      [100, 150],
    ],
  );
});

test('a model alone without a name has the whole height, in the middle', () => {
  const { size, spots } = rowsFor(1, 900, 400, { named: false });
  assert.equal(size, 400);
  assert.deepEqual(spots, [{ x: 450, y: 200 }]);
});

test('models with names leave room for them', () => {
  const { size, names, font, height } = rowsFor(1, 900, 400, { named: true });
  assert.ok(names > 2 * font && names < 3 * font, 'two lines');
  assert.equal(size + names, height);
});

test('a model with a name stands at the top of its place', () => {
  const { size, spots } = rowsFor(1, 900, 400, { named: true });
  assert.equal(spots[0].y, size / 2);
});

test('the names of the last row end on the screen', () => {
  const { size, names, spots } = rowsFor(37, 667, 250, { named: true });
  assert.ok(spots.at(-1)!.y + size / 2 + names <= 250.001);
});
