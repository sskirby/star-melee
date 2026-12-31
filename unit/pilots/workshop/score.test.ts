// Scores of pilots (pilots/workshop/score.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOf } from '../../../pilots/workshop/score.ts';
import '../../support/chance.ts';

// ---------------------------------------------------------------- scores and grades

test('a score says how far luck may have moved it', () => {
  const { share, range } = scoreOf([1, 0, 1, 0]);
  assert.equal(share, 0.5);
  assert.ok(Math.abs(range - 3.18 * Math.sqrt(1 / 3 / 4)) < 1e-9, String(range));
});
