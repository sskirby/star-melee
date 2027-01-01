// What the player reads of a ship to protect (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline } from '../../../src/campaign/campaign-words.ts';
import { atIt } from './ward.set-up.ts';
import { LOST, WON } from './fight-result.set-up.ts';

test('with every ship lost and none left to build from, the result says so', () => {
  const c = atIt();
  c.state.fleet = [];
  assert.equal(
    fightHeadline(c, { ...LOST, task: { kind: 'ward', safe: false } }, 'failed').sub,
    'The ark falls back, without a ship left. Build more.',
  );
});

test('the result says that the ship got away safely', () => {
  const result = { ...WON, task: { kind: 'ward', safe: true } } as const;
  assert.equal(fightHeadline(atIt(), result, 'won').title, 'It got away safely');
});

test('the result says that the ship was destroyed', () => {
  const result = { ...LOST, task: { kind: 'ward', safe: false } } as const;
  assert.equal(fightHeadline(atIt(), result, 'failed').title, 'The ship was destroyed');
});

test('a retreat is told of first, whatever became of the ship', () => {
  const result = { ...LOST, gotAway: true, task: { kind: 'ward', safe: false } } as const;
  assert.equal(fightHeadline(atIt(), result, 'failed').title, 'You got away');
});
