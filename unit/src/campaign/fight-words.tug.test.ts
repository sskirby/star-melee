// What the player reads of how a tug of war ended (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline } from '../../../src/campaign/fight-words.ts';
import { atWreck, theyTowed } from './tug.set-up.ts';
import { LOST } from './fight-result.set-up.ts';

test('the result says that the others got the wreck', () => {
  const { c } = theyTowed();
  assert.equal(fightHeadline(c, { ...LOST, task: { kind: 'wreck', to: 'them' } }).title, 'They got the wreck');
});

test('the ark falls back from a wreck that burned up', () => {
  const { sub } = fightHeadline(atWreck().c, { ...LOST, task: { kind: 'wreck', to: 'nobody' } });
  assert.ok(sub.endsWith('The ark falls back.'), sub);
});
