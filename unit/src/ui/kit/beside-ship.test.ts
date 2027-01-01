// Where a label about a ship goes (src/ui/kit/beside-ship.ts). The real page: e2e/match/match-flow.spec.ts.
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeBesideShip } from '../../../../src/ui/kit/beside-ship.ts';
import type { Box } from '../../../../src/browser/element.ts';

const WINDOW = { width: 1000, height: 600 },
  LABEL = { width: 200, height: 100 };
/** The corner of a label about a ship of radius 30 that is here. */
function placed(x: number, y: number, ...taken: Box[]): number[] {
  const ship = { left: x - 30, top: y - 30, width: 60, height: 60 };
  const { left, top } = placeBesideShip(LABEL, { x, y, r: 30 }, WINDOW, [ship, ...taken]);
  return [left, top];
}

test('a label goes below its ship', () => {
  assert.deepEqual(placed(500, 300), [400, 354]);
});

test('above a ship near the bottom', () => {
  assert.deepEqual(placed(500, 550), [400, 396]);
});

test('beside a ship that has something below and above it', () => {
  const below = { left: 450, top: 380, width: 100, height: 50 },
    above = { left: 450, top: 200, width: 100, height: 50 };
  assert.deepEqual(placed(500, 300, below, above), [554, 250]);
});

test('to the left where the right is taken too', () => {
  const all = { left: 450, top: 200, width: 400, height: 230 };
  assert.deepEqual(placed(500, 300, all), [246, 250]);
});

test('a label stays inside the window, off its edge', () => {
  assert.deepEqual(placed(40, 300), [10, 354]);
});

test('with no free place it covers as little as it can', () => {
  const everything = { left: 0, top: 0, width: 1000, height: 600 },
    below = { left: 400, top: 354, width: 200, height: 100 };
  assert.deepEqual(placed(500, 300, everything, below), [400, 146]);
});
