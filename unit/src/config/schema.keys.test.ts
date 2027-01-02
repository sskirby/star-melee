// What the game says of the keys in config/controls.json (src/config/schema.ts, config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Json } from '../../../src/config/types.ts';
import { assertRefused, harmless, load } from './schema.set-up.ts';
import { assertSays } from '../../support/says.ts';

/** The game's config as shipped. */
const shipped = load({});

const CONTROLS = 'config/controls.json';
const [one, two] = shipped.controls.players;
/** Player 1 with these keys. */
const withKeys = (keys: Json) => harmless({ [CONTROLS]: { players: [{ ...one, ...(keys as object) }, two] } });

test('a key that does not exist is pointed out, with the one that was meant', () => {
  assert.equal(
    harmless({ [CONTROLS]: { pause: 'Esc' } }),
    `${CONTROLS}: pause is "Esc", which is not the name of a key (did you mean "Escape"?)`,
  );
});

for (const [typed, meant] of [
  ['w', 'KeyW'],
  ['7', 'Digit7'],
  ['up', 'ArrowUp'],
  ['keyw', 'KeyW'],
  ['Shift', 'ShiftLeft'],
  ['Spcae', 'Space'],
]) {
  test(`a key typed as "${typed}" is said to be meant as ${meant}`, () =>
    assertSays(withKeys({ thrust: typed }), `thrust is "${typed}", `, ` mean "${meant}"`));
}

test('no key is suggested for a word that is like none', () => {
  const said = withKeys({ thrust: 'zzzzzz' });
  assert.ok(said.endsWith('not the name of a key'), said);
});

for (const [what, said, lines] of [
  [
    'of both players',
    () => withKeys({ thrust: 'KeyI' }),
    'players[1].thrust is "KeyI", the same key as players[0].thrust',
  ],
  [
    'of one player',
    () => withKeys({ secondary: 'KeyF' }),
    'players[0].secondary is "KeyF", the same key as players[0].primary',
  ],
  [
    'that changes the mode and mutes',
    () => harmless({ [CONTROLS]: { mute: 'KeyT' } }),
    'mode is "KeyT", the same key as mute',
  ],
  [
    'that replays and changes the mode',
    () => harmless({ [CONTROLS]: { mode: 'KeyR' } }),
    'replay is "KeyR", the same key as mode',
  ],
  [
    'that opens the settings and mutes',
    () => harmless({ [CONTROLS]: { mute: 'F10' } }),
    'settings is "F10", the same key as mute',
  ],
  [
    'that always pauses, given to a ship',
    () => harmless({ [CONTROLS]: { pause: 'KeyP', players: [{ ...one, primary: 'Escape' }, two] } }),
    'players[0].primary is "Escape", which always pauses too',
  ],
] as const) {
  test(`a key with two uses is pointed out: one ${what}`, () => assert.equal(said(), `${CONTROLS}: ${lines}`));
}

test('real keys, keys left out and notes are not remarked on', () => {
  assert.equal(
    withKeys({ thrust: 'NumpadAdd', down: 'F13', left: 'IntlBackslash', right: 'ControlRight', _was: 'Esc' }),
    '',
  );
  assert.equal(withKeys({ primary: 'MediaPause' }), '');
  assert.equal(harmless({ [CONTROLS]: { pause: null, mode: null } }), '');
});

test('a use of a key that there is not is said once, and no working key is blamed', () => {
  for (const turbo of [5, true, ['KeyW'], {}, 'KeyF', 'Esc'])
    assert.equal(withKeys({ turbo }), `${CONTROLS}: players[0].turbo is not a setting the game knows`);
});

test('a player without one of the flight keys is refused', () => {
  const { secondary: _, ...noSecondary } = one;
  assertRefused({ 'config/controls.json': { players: [noSecondary, two] } }, 'players[0].secondary is missing');
});

test('a player can do without a key to go down with', () => {
  const { down: _, ...noDown } = one;
  load({ 'config/controls.json': { players: [noDown, two] } });
});

test("the key of the settings can be the ark's too, as the two never meet", () => {
  assert.equal(harmless({ [CONTROLS]: { settings: 'KeyE' } }), '');
});
