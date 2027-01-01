// What the player reads of a tug of war, in the fight and after it (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fightHeadline, holdText } from '../../../src/campaign/fight-words.ts';
import { run } from '../sim/arena.ts';
import { beside, fight } from '../sim/missions/tug.set-up.ts';
import { atWreck, theyTowed } from './tug.set-up.ts';
import { LOST, WON } from './fight-result.set-up.ts';

test('the result says that the others got the wreck', () => {
  const { c } = theyTowed();
  assert.equal(fightHeadline(c, { ...LOST, task: { kind: 'wreck', to: 'them' } }).title, 'They got the wreck');
});

test('the ark falls back from a wreck that burned up', () => {
  const { sub } = fightHeadline(atWreck().c, { ...LOST, task: { kind: 'wreck', to: 'nobody' } });
  assert.ok(sub.endsWith('The ark falls back.'), sub);
});

test('the ark stays where its ships have towed the wreck away', () => {
  const { c } = atWreck();
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'wreck', to: 'us' } }).sub, '3 ships left.');
});

test('over a wreck that nobody has, the player reads to fly there', () => {
  assert.equal(holdText(fight()), 'Fly to the wreck to hook it');
});

test('over a wreck that is falling, the player reads to hook it in time', () => {
  assert.equal(holdText(fight({ falls: true })), 'Hook the ship before it falls');
});

test('while a friend tows the wreck, the player reads to cover them', () => {
  const w = fight();
  beside(w, w.ships[1]);
  run(w, 0.1);
  assert.equal(holdText(w, [0]), 'Your side tows it: cover them');
});
