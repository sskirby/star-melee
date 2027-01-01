// What the player reads of the fight against a convoy (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { until } from '../sim/arena.ts';
import { fight, stop } from '../sim/missions/convoy.set-up.ts';

test('the text over the fight counts the transports, until it is over', () => {
  const w = fight();
  assert.equal(holdText(w), '3 transports to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), '2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1, 120);
  assert.equal(holdText(w), '1 to stop, 1 stopped, 1 got away');
  until(w, () => w.held, 120);
  assert.equal(holdText(w), '');
});
