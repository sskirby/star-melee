// What the player reads of a ship to protect (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { battleResult } from '../../../src/campaign/campaign-words.ts';
import { atIt } from './ward.set-up.ts';

test('with every ship lost and none left to build from, the result says so', () => {
  const c = atIt();
  c.state.fleet = [];
  assert.equal(
    battleResult(c, 'lost', false, false, true, false, null, false).sub,
    'The ark falls back, without a ship left. Build more.',
  );
});
