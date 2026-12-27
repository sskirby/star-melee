// The sets of keys a player can pick on the Keys page (src/keys-ui.tsx; src/rebind.ts changes one key), and reading saved ones.
// Keys are known by where they are (KeyboardEvent.code), so a layout is the same under the fingers whatever is printed on
// them (src/key-letters.ts). Settings are read with this, so it can't ask for them itself.

import { ARROWS, isKeyName, PLAYER_KEYS } from './key-names.ts';
import type { Settings } from './settings.ts';
import type { ControlsConfig, KeyCode, PlayerKeys } from './types.ts';

/** `any`: config/controls.json as it is. It fits every keyboard. */
export type KeyLayout = 'any' | 'apart' | 'numpad' | 'custom';
export const KEY_LAYOUTS: Readonly<Record<KeyLayout, { name: string; what: string }>> = {
  any: { name: 'Any keyboard', what: 'Fits laptops too. Both players fly with the left hand.' },
  apart: { name: 'Far apart', what: 'Fits laptops too. Player 1 at the back left, player 2 at the front right.' },
  numpad: { name: 'With number pad', what: 'More room between players. Both fly with the left hand.' },
  custom: { name: 'Custom', what: 'Your own: click a key, then press another.' },
};
export const isKeyLayout = (v: unknown): v is KeyLayout => typeof v === 'string' && Object.hasOwn(KEY_LAYOUTS, v);

/** The keys that are nobody's in particular. */
export const GAME_KEYS = ['pause', 'mute', 'mode', 'replay', 'ark', 'retreat', 'settings'] as const;
export type GameKey = (typeof GAME_KEYS)[number];

/** What the other layouts have in place of config/controls.json's keys: those of the first two players, and where the game's own go that make way for them. */
const CHANGES: Readonly<Record<Exclude<KeyLayout, 'any' | 'custom'>, { players: readonly (PlayerKeys | null)[] } & { [use in GameKey]?: KeyCode }>> = {
  apart: {
    players: [
      { thrust: 'Digit2', down: 'KeyW', left: 'KeyQ', right: 'KeyE', primary: 'KeyR', secondary: 'KeyT' },
      { thrust: 'KeyL', down: 'Period', left: 'Comma', right: 'Slash', primary: 'ArrowDown', secondary: 'ArrowRight' },
    ],
    mode: 'KeyY', replay: 'KeyV', ark: 'KeyA', retreat: 'KeyB',
  },
  numpad: { players: [null, { ...ARROWS, primary: 'Numpad1', secondary: 'Numpad2' }] },
};

/** A player's own keys. What it leaves out is as in config/controls.json; null is no key at all. */
export type OwnKeys = { players?: PlayerKeys[] } & { [use in GameKey]?: KeyCode | null };

const isKey = (v: unknown): v is KeyCode => typeof v === 'string' && isKeyName(v);

/** One player's saved keys, or null if one is missing (but for `down`) or has no such name. */
export function checkPlayer(saved: any): PlayerKeys | null {
  const keys = PLAYER_KEYS.flatMap((use) => (isKey(saved?.[use]) ? [[use, saved[use]]] : []));
  return keys.length === PLAYER_KEYS.length || (keys.length === PLAYER_KEYS.length - 1 && !isKey(saved?.down)) ? Object.fromEntries(keys) as PlayerKeys : null;
}

/** Saved keys, without what can't be used. Null if nothing is left. */
export function checkKeys(saved: unknown): OwnKeys | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const from = saved as Record<string, unknown>, out: OwnKeys = {};
  for (const use of GAME_KEYS) { const key = from[use]; if (key === null || isKey(key)) out[use] = key; }
  const players = Array.isArray(from.players) ? from.players.map(checkPlayer) : [];
  if (players.length >= 2 && players.every((p) => p !== null)) out.players = players;
  return Object.keys(out).length ? out : null;
}

/** All of these keys as a player's own, to save. */
export const ownKeys = (controls: ControlsConfig): OwnKeys => ({ players: controls.players, ...Object.fromEntries(GAME_KEYS.map((use) => [use, controls[use] ?? null])) });

/** The keys to play with, by the player's settings. `shipped`: config/controls.json. */
export function controlsFor({ keyLayout, customKeys }: Pick<Settings, 'keyLayout' | 'customKeys'>, shipped: ControlsConfig): ControlsConfig {
  if (keyLayout === 'custom') {
    const { players = shipped.players } = customKeys ?? {}, taken = [...players.flatMap((keys) => Object.values(keys)), ...GAME_KEYS.map((use) => customKeys?.[use])];
    // (One that is newer than the saved keys goes without if they have its key for something else.)
    const usual = (use: GameKey) => (taken.includes(shipped[use]) ? undefined : shipped[use]);
    const game = GAME_KEYS.map((use) => [use, customKeys?.[use] === undefined ? usual(use) : customKeys[use] ?? undefined]);
    return { ...shipped, players, ...Object.fromEntries(game) };
  }
  if (keyLayout === 'any') return shipped;
  const { players: theirs, ...moved } = CHANGES[keyLayout], players = shipped.players.map((keys, i) => theirs[i] ?? keys);
  const flown = players.flatMap((keys) => Object.values(keys)), taken = [...flown, ...GAME_KEYS.map((use) => shipped[use])];
  // (Only a key that a player now flies with moves, and not onto another: a mod may have given these uses keys of its own.)
  const game = GAME_KEYS.flatMap((use) => (flown.includes(shipped[use]!) && moved[use] && !taken.includes(moved[use]) ? [[use, moved[use]]] : []));
  return { ...shipped, players, ...Object.fromEntries(game) };
}

/** What is printed on the keys (src/key-letters.ts). `auto`: as the browser says (Chrome and Edge do), or else QWERTY. */
export type Letters = 'auto' | 'qwerty' | 'azerty' | 'qwertz';
export const LETTER_NAMES: Readonly<Record<Letters, string>> = { auto: 'Auto', qwerty: 'QWERTY', azerty: 'AZERTY', qwertz: 'QWERTZ' };
export const isLetters = (v: unknown): v is Letters => typeof v === 'string' && Object.hasOwn(LETTER_NAMES, v);
