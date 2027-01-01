// What the player reads of a fight that was won by lasting (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline, holdText } from '../../../src/campaign/fight-words.ts';
import { run } from '../sim/arena.ts';
import { fight } from '../sim/missions/hold-out.set-up.ts';
import { heldStation } from './hold-out.set-up.ts';
import { WON } from './fight-result.set-up.ts';

test('the result says whether you held out or beat them all', () => {
  const { c } = heldStation();
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'lasted' } }).title, 'You held out');
  assert.equal(fightHeadline(c, WON).title, 'Fight won');
});

test('the result says how many ships are left of those that held out', () => {
  const { c } = heldStation();
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'lasted' } }).sub, `${c.state.fleet.length} ships left.`);
});

test('once the time is up and a way out opens, only the gate is spoken of', () => {
  const w = fight({ exit: true });
  run(w, 10.5);
  assert.equal(holdText(w), 'Gate opens in 3 s');
});
