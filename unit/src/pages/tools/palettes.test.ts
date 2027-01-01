// The planets that the ship gallery shows with ?planets (src/pages/tools/palettes.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inEachPalette, paletteLabel } from '../../../../src/pages/tools/palettes.ts';

const RED = ['#ff0000'];
const BLUE = ['#0000ff'];

test('a planet type is shown once in each of its palettes', () => {
  const shown = inEachPalette({ type: 'ice', palettes: [RED, BLUE] });
  assert.deepEqual(
    shown.map((t) => t.palettes),
    [[RED], [BLUE]],
  );
});

test('the atmospheres go with the palettes, and start again when there are fewer', () => {
  const shown = inEachPalette({ type: 'ice', palettes: [RED, BLUE, RED], atmosphereColors: ['#aaaaaa', '#bbbbbb'] });
  assert.deepEqual(
    shown.map((t) => t.atmosphereColors),
    [['#aaaaaa'], ['#bbbbbb'], ['#aaaaaa']],
  );
});

test('a planet type without palettes is shown once', () => {
  assert.deepEqual(inEachPalette({ type: 'mine_own' }), [{ type: 'mine_own' }]);
});

test('a planet type with an empty list of palettes is shown once', () => {
  assert.equal(inEachPalette({ type: 'mine_own', palettes: [] }).length, 1);
});

test("a planet type without atmospheres is left with the game's own", () => {
  const [shown] = inEachPalette({ type: 'mine_own', palettes: [RED] });
  assert.equal(shown.atmosphereColors, undefined);
});

test("a planet type with an empty list of atmospheres is left with the game's own", () => {
  const [shown] = inEachPalette({ type: 'mine_own', palettes: [RED], atmosphereColors: [] });
  assert.equal(shown.atmosphereColors, undefined);
});

test('a planet type with several palettes is labelled with the number of the variation', () => {
  assert.equal(paletteLabel({ type: 'ice', palettes: [RED, BLUE] }, 1), 'ice, variation 2');
});

test('a planet type with one palette is labelled with the type alone', () => {
  assert.equal(paletteLabel({ type: 'ice', palettes: [RED] }, 0), 'ice');
});

test('a planet type without palettes is labelled with the type alone', () => {
  assert.equal(paletteLabel({ type: 'mine_own' }, 0), 'mine_own');
});
