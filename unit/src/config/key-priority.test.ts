import test from 'node:test';
import assert from 'node:assert/strict';
import { isFreeFor, keyOf } from '../../../src/config/key-priority.ts';
import type { ControlsConfig } from '../../../src/config/types.ts';
import '../../support/no-network.ts';

const ONE = { thrust: 'KeyW', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' },
  TWO = { thrust: 'KeyI', left: 'KeyJ', right: 'KeyL', primary: 'KeyO', secondary: 'KeyP' };

/** Keys that are all different, but for these. */
const keys = (changes: Partial<ControlsConfig>): ControlsConfig => ({
  players: [ONE, TWO],
  pause: 'F1',
  mute: 'F2',
  mode: 'F3',
  replay: 'F4',
  ark: 'F5',
  retreat: 'F6',
  settings: 'F7',
  ...changes,
});

test('a use has its key when nothing else has', () => {
  assert.equal(keyOf(keys({}), 'retreat'), 'F6');
});

test('a use without a key has none', () => {
  assert.equal(keyOf(keys({ ark: undefined }), 'ark'), undefined);
});

test('what a player flies with comes before anything else', () => {
  assert.equal(keyOf(keys({ replay: 'KeyP' }), 'replay'), undefined);
});

test('but for what does nothing where the other use is', () => {
  assert.equal(keyOf(keys({ mode: 'KeyF' }), 'mode', ['primary']), 'KeyF');
});

// Of two uses with one key, the first has it.
for (const [first, second] of [
  ['mode', 'replay'],
  ['mode', 'ark'],
  ['replay', 'settings'],
  ['ark', 'retreat'],
] as const) {
  test(`${second} gives way to ${first}`, () => {
    const both = keys({ [first]: 'KeyX', [second]: 'KeyX' });
    assert.deepEqual([keyOf(both, first), keyOf(both, second)], ['KeyX', undefined]);
  });
}

for (const first of ['pause', 'mute'] as const) {
  test(`the replay gives way to the key that does this: ${first}`, () => {
    assert.equal(keyOf(keys({ [first]: 'F4' }), 'replay'), undefined);
  });
}

test('the key for the next mode is for that on the menu, also if it mutes', () => {
  assert.equal(keyOf(keys({ mute: 'F3' }), 'mode'), 'F3');
});

// These never meet: one is for a fight of the campaign.
for (const [one, other] of [
  ['replay', 'ark'],
  ['replay', 'retreat'],
  ['settings', 'ark'],
  ['settings', 'retreat'],
] as const) {
  test(`${one} and ${other} may share a key`, () => {
    const both = keys({ [one]: 'KeyX', [other]: 'KeyX' });
    assert.deepEqual([keyOf(both, one), keyOf(both, other)], ['KeyX', 'KeyX']);
  });
}

test('H is for the highlights unless it opens the settings', () => {
  assert.equal(isFreeFor(keys({}), 'highlights', 'KeyH'), true);
  assert.equal(isFreeFor(keys({ settings: 'KeyH' }), 'highlights', 'KeyH'), false);
});

test('a digit is for what the ark does unless it calls the ark', () => {
  assert.equal(isFreeFor(keys({ settings: 'Digit1' }), 'help', 'Digit1'), true);
  assert.equal(isFreeFor(keys({ ark: 'Digit1' }), 'help', 'Digit1'), false);
});
