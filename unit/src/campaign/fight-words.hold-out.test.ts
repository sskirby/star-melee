// What the player reads of a fight that was won by lasting (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline } from '../../../src/campaign/fight-words.ts';
import { heldStation } from './hold-out.set-up.ts';
import { WON } from './fight-result.set-up.ts';

test('the result says whether you held out or beat them all', () => {
  const { c } = heldStation();
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'lasted' } }).title, 'You held out');
  assert.equal(fightHeadline(c, WON).title, 'Fight won');
});
