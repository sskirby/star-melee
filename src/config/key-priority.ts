// Which use of a key wins when two share one. A player may pick any keys, so the key that fires may also be the one for the replay. What a
// player flies with comes first, and then the uses in the order of PLACES. One that gives way has no key, and its button says so.
// The keys that pause, mute and switch the mode don't ask here, but for what a player flies with: which of them comes first on a screen,
// and what the keys with a fixed place do there, such as Enter, is for src/app/screen-keys.ts.

import { boundKeys, GAME_KEYS, PLAYER_KEYS, type GameKey } from './key-names.ts';
import type { ControlsConfig, KeyCode } from './types.ts';

/** What a key that isn't a player's can be for: those of controls.json, and some that are always the same keys. */
type SharedUse =
  | GameKey
  /** To watch the highlights again. */
  | 'highlights'
  /** To pick what the ark does. */
  | 'help'
  /** For another ship on the practice range. */
  | 'otherShip';

type Place = 'menu' | 'result' | 'campaign fight' | 'practice range';

const ANYWHERE: readonly Place[] = ['menu', 'result', 'campaign fight', 'practice range'];

/** Each use, the first before any other, and where no other may have its key. Two that have no place in common can share one. */
const PLACES: Readonly<Record<SharedUse, readonly Place[]>> = {
  pause: ANYWHERE,
  mute: ANYWHERE,
  mode: ANYWHERE, // (though it does nothing but on the menu)
  replay: ['result'],
  ark: ['campaign fight'],
  settings: ['menu', 'result', 'practice range'], // (and the other screens that are up, a pause too, where none of those below is)
  retreat: ['campaign fight'],
  help: ['campaign fight'],
  highlights: ['result'],
  otherShip: ['practice range'],
};
const IN_ORDER = Object.keys(PLACES) as SharedUse[];

/** The uses of controls.json that aren't a player's, the first before any other. */
export const GAME_KEYS_IN_ORDER: readonly GameKey[] = IN_ORDER.flatMap((use) => GAME_KEYS.find((k) => k === use) ?? []);

/** Can these two uses have the same key, and both work? */
export const canShareKey = (one: SharedUse, other: SharedUse): boolean =>
  !PLACES[one].some((place) => PLACES[other].includes(place));

/** What a player does with a key that doesn't matter, as it does nothing where the other use of that key is. */
type Except = readonly (typeof PLAYER_KEYS)[number][];

/** The key for this use, if it still has it: undefined if a player flies with it, or a use that comes first has it. */
export function keyOf(controls: ControlsConfig, use: Exclude<GameKey, 'pause' | 'mute' | 'mode'>): KeyCode | undefined {
  const key = controls[use];
  return key !== undefined && isFreeFor(controls, use, key) ? key : undefined;
}

/** Can this use have this key? */
export const isFreeFor = (controls: ControlsConfig, use: SharedUse, key: KeyCode): boolean =>
  !isFlownWith(controls, key) && !comingBefore(use).some((first) => controls[first] === key);

/** Does a player fly with this key? (Not if it is only for one of `except`.) */
export const isFlownWith = ({ players }: ControlsConfig, key: KeyCode, except: Except = []): boolean =>
  players.some((keys) => PLAYER_KEYS.some((use) => keys[use] === key && !except.includes(use)));

/** The uses that this one gives way to. */
const comingBefore = (use: SharedUse): GameKey[] =>
  GAME_KEYS_IN_ORDER.filter((first) => IN_ORDER.indexOf(first) < IN_ORDER.indexOf(use) && !canShareKey(first, use));

/** Every key of controls.json that is for something. */
export const keysInUse = (controls: ControlsConfig): KeyCode[] => [
  ...controls.players.flatMap((keys) => boundKeys(keys).map(([, key]) => key)),
  ...GAME_KEYS.flatMap((use) => controls[use] ?? []),
];
