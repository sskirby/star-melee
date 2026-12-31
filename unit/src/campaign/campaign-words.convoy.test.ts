// Where the player reads that a convoy is headed (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headingText } from '../../../src/campaign/campaign-words.ts';
import { hexDistance, hexesOf } from '../../../src/maths/hex.ts';
import { there, beside } from './convoy.set-up.ts';

test('a convoy that is headed for the hex where the ark is, or was, isn\'t said to look for it', () => {
  const c = there(), [p] = c.state.places, goal = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 4)!;
  p.goal = { ...goal };
  c.state.ark = { ...goal };
  assert.match(headingText(c, p), /^where the ark is, /);
  c.state.ark = { ...beside(c, goal) };
  c.state.trail = { ...goal };
  assert.match(headingText(c, p), /^(empty|unexplored) space, /);
});
