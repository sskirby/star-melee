// The sets of keys a player can pick on the Keys page (src/ui/keys-ui.tsx; src/settings/rebind.ts changes one key), and which keys a player flies with.
// Keys are known by where they are (KeyboardEvent.code), so a layout is the same under the fingers whatever is printed on
// them (src/settings/key-letters.ts). Settings are read with this, so it can't ask for them itself.

import { ARROWS, GAME_KEYS, type GameKey, type OwnKeys } from '../config/key-names.ts';
import type { Settings } from './settings.ts';
import type { ControlsConfig, KeyCode, PlayerKeys } from '../config/types.ts';

/** `any`: config/controls.json as it is. It fits every keyboard. */
export type KeyLayout = 'any' | 'apart' | 'numpad' | 'custom';
export const KEY_LAYOUTS: Readonly<Record<KeyLayout, { name: string; what: string }>> = {
  any: { name: 'Any keyboard', what: 'Fits laptops too. Both players fly with the left hand.' },
  apart: { name: 'Far apart', what: 'Fits laptops too. Player 1 at the back left, player 2 at the front right.' },
  numpad: { name: 'With number pad', what: 'More room between players. Both fly with the left hand.' },
  custom: { name: 'Custom', what: 'Your own: click a key, then press another.' },
};
export const isKeyLayout = (v: unknown): v is KeyLayout => typeof v === 'string' && Object.hasOwn(KEY_LAYOUTS, v);

/** What the other layouts have in place of config/controls.json's keys: those of the first two players, and where the game's own go that make way for them. */
const CHANGES: Readonly<
  Record<
    Exclude<KeyLayout, 'any' | 'custom'>,
    { players: readonly (PlayerKeys | null)[] } & { [use in GameKey]?: KeyCode }
  >
> = {
  apart: {
    players: [
      { thrust: 'Digit2', down: 'KeyW', left: 'KeyQ', right: 'KeyE', primary: 'KeyR', secondary: 'KeyT' },
      { thrust: 'KeyL', down: 'Period', left: 'Comma', right: 'Slash', primary: 'ArrowDown', secondary: 'ArrowRight' },
    ],
    mode: 'KeyY',
    replay: 'KeyV',
    ark: 'KeyA',
    retreat: 'KeyB',
  },
  numpad: { players: [null, { ...ARROWS, primary: 'Numpad1', secondary: 'Numpad2' }] },
};

/** All of these keys as a player's own, to save. */
export const ownKeys = (controls: ControlsConfig): OwnKeys => ({
  players: controls.players,
  ...Object.fromEntries(GAME_KEYS.map((use) => [use, controls[use] ?? null])),
});

/** The keys to play with, by the player's settings. `shipped`: config/controls.json. */
export function controlsFor(
  { keyLayout, customKeys }: Pick<Settings, 'keyLayout' | 'customKeys'>,
  shipped: ControlsConfig,
): ControlsConfig {
  if (keyLayout === 'custom') return customControls(customKeys, shipped);
  if (keyLayout === 'any') return shipped;
  return laidOut(CHANGES[keyLayout], shipped);
}

/** The shipped controls with a player's own keys in place of theirs. */
function customControls(customKeys: Settings['customKeys'], shipped: ControlsConfig): ControlsConfig {
  const { players = shipped.players } = customKeys ?? {},
    taken = [...players.flatMap((keys) => Object.values(keys)), ...GAME_KEYS.map((use) => customKeys?.[use])];
  // (One that is newer than the saved keys goes without if they have its key for something else.)
  const usual = (use: GameKey) => (taken.includes(shipped[use]) ? undefined : shipped[use]);
  const game = GAME_KEYS.map((use) => [
    use,
    customKeys?.[use] === undefined ? usual(use) : (customKeys[use] ?? undefined),
  ]);
  return { ...shipped, players, ...Object.fromEntries(game) };
}

/** The shipped controls changed as one of the other layouts has them. */
function laidOut(changes: (typeof CHANGES)[keyof typeof CHANGES], shipped: ControlsConfig): ControlsConfig {
  const { players: theirs, ...moved } = changes,
    players = shipped.players.map((keys, i) => theirs[i] ?? keys);
  const flown = players.flatMap((keys) => Object.values(keys)),
    taken = [...flown, ...GAME_KEYS.map((use) => shipped[use])];
  // (Only a key that a player now flies with moves, and not onto another: a mod may have given these uses keys of its own.)
  const game = GAME_KEYS.flatMap((use) =>
    flown.includes(shipped[use]!) && moved[use] && !taken.includes(moved[use]) ? [[use, moved[use]]] : [],
  );
  return { ...shipped, players, ...Object.fromEntries(game) };
}

/** What is printed on the keys (src/settings/key-letters.ts). `auto`: as the browser says (Chrome and Edge do), or else QWERTY. */
export type Letters = 'auto' | 'qwerty' | 'azerty' | 'qwertz';
export const LETTER_NAMES: Readonly<Record<Letters, string>> = {
  auto: 'Auto',
  qwerty: 'QWERTY',
  azerty: 'AZERTY',
  qwertz: 'QWERTZ',
};
export const isLetters = (v: unknown): v is Letters => typeof v === 'string' && Object.hasOwn(LETTER_NAMES, v);
