// The marks beside the text of the config editor (src/editor/config-text.ts). The box itself: e2e/editor/editor.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marksOf } from '../../../src/editor/config-text.ts';
import { readJson } from '../../support/helpers.ts';

const SHIP = '{\n  "crew": 12,\n  "mass": 6,\n  "thrust": 260\n}\n';
const kinds = (marks: ReturnType<typeof marksOf>) =>
  Object.fromEntries([...marks].map(([line, m]) => [line, m.kinds.join(' ')]));

test('a line can differ from the default, from what is saved, or both', () => {
  const saved = SHIP.replace('12', '30'),
    text = saved.replace('6', '7').replace('260', '99');
  const marks = marksOf(text, { shipped: SHIP, saved });
  assert.deepEqual(kinds(marks), { 1: 'tweak', 2: 'tweak unsaved', 3: 'tweak unsaved' });
  assert.match(marks.get(1)!.tip, /^Default:\n {2}"crew": 12,\n/);
  assert.deepEqual(
    kinds(marksOf(SHIP, { shipped: SHIP, saved })),
    { 1: 'unsaved' },
    'back at the default, but not saved',
  );
  assert.deepEqual(kinds(marksOf(SHIP, { shipped: SHIP, saved: SHIP })), {});
});

/** The marks beside this text, where the default and what is saved are `SHIP`. */
const against = (text: string) => marksOf(text, { shipped: SHIP, saved: SHIP });

test('lines that are gone are marked where they were', () => {
  const marks = against(SHIP.replace('  "mass": 6,\n', ''));
  assert.deepEqual(kinds(marks), { 2: 'gone unsaved' });
  assert.match(marks.get(2)!.tip, /^Removed from the default above this line:\n {2}"mass": 6,\n/);
});

test('lines that are gone from the end are marked after the last line', () => {
  const cut = against('{\n  "crew": 12,');
  assert.deepEqual(kinds(cut), { 1: 'gone unsaved' });
  assert.match(cut.get(1)!.tip, /after this line/);
});

test('a line that was added says so', () => {
  assert.match(against(SHIP.replace('{', '{\n  "score": 1,')).get(1)!.tip, /^Added/);
});

test("a ship of the player's own is new all through, with nothing to put back", () => {
  const marks = marksOf(SHIP, { shipped: '', saved: SHIP });
  assert.equal(marks.size, 5);
  for (const { kinds, tip, hunk } of marks.values())
    assert.deepEqual([kinds, tip, hunk], [['tweak'], "Not in the game's files (new)", undefined]);
});

test('a long file that is different throughout is compared without holding up the typing', () => {
  const sound = readJson('config/sound.json');
  // Each key typed waits for this, so where every line differs it is one change: looking for some that are the same would take about 0.6 s.
  const text = JSON.stringify(sound, null, 2),
    wider = JSON.stringify(sound, null, 4);
  const marks = marksOf(wider, { shipped: text, saved: text });
  assert.ok(marks.size > 3000);
  assert.equal(new Set([...marks.values()].map((m) => m.hunk)).size, 1);
  // Still line by line where hundreds changed.
  const numbers = marksOf(text.replace(/\d+/g, '7'), { shipped: text, saved: text });
  assert.ok(new Set([...numbers.values()].map((m) => m.hunk)).size > 300);
});
