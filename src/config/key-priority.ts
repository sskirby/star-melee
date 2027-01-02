// Which use of a key wins when two share one. A player may pick any keys, so the key that fires may also be the one that mutes. What a
// player flies with always comes first, and then the uses in the order of PRIORITY. A use without its key has none, and its
// button says so. (What the keys with a fixed place do on a screen, such as Enter: src/app/screen-keys.ts.)

import { boundKeys, GAME_KEYS, PLAYER_KEYS, type GameKey } from './key-names.ts';
import type { ControlsConfig, KeyCode } from './types.ts';

/** What a key that isn't a player's can be for: those of controls.json, and some that are always the same keys. */
export type SharedUse =
  | GameKey
  /** To watch the highlights again. */
  | 'highlights'
  /** To pick what the ark does. */
  | 'help'
  /** For another ship on the practice range. */
  | 'otherShip';

type Place = 'menu' | 'result' | 'campaign fight' | 'practice range';

const ANYWHERE: readonly Place[] = ['menu', 'result', 'campaign fight', 'practice range'];

/** Each use, the first before any other, and where its key does something. Two that never meet can share a key. */
const PRIORITY: readonly [use: SharedUse, where: readonly Place[]][] = [
  ['mode', ANYWHERE], // (it does nothing but on the menu, but no use below gets its key)
  ['pause', ANYWHERE],
  ['mute', ANYWHERE],
  ['replay', ['result']],
  ['ark', ['campaign fight']],
  ['settings', ['menu', 'result', 'practice range']],
  ['retreat', ['campaign fight']],
  ['help', ['campaign fight']],
  ['highlights', ['result']],
  ['otherShip', ['practice range']],
];

/** The uses of controls.json that aren't a player's, the first before any other. */
export const GAME_KEYS_IN_ORDER: readonly GameKey[] = PRIORITY.flatMap(
  ([use]) => GAME_KEYS.find((k) => k === use) ?? [],
);

/** What a player does with a key that doesn't matter, as it does nothing where the other use of that key is. */
type Except = readonly (typeof PLAYER_KEYS)[number][];

/** The key for this use, if it still has it: undefined if a player flies with it (but for `except`), or a use that comes first has it. (The keys that pause and mute do so whatever else they are for.) */
export function keyOf(
  controls: ControlsConfig,
  use: Exclude<GameKey, 'pause' | 'mute'>,
  except?: Except,
): KeyCode | undefined {
  const key = controls[use];
  return key !== undefined && isFreeFor(controls, use, key, except) ? key : undefined;
}

/** Can this use have this key? */
export const isFreeFor = (controls: ControlsConfig, use: SharedUse, key: KeyCode, except?: Except): boolean =>
  !isFlownWith(controls, key, except) && !comingBefore(use).some((first) => controls[first] === key);

/** Does a player fly with this key? */
export const isFlownWith = ({ players }: ControlsConfig, key: KeyCode, except: Except = []): boolean =>
  players.some((keys) => PLAYER_KEYS.some((use) => keys[use] === key && !except.includes(use)));

/** The uses that this one gives way to: those before it that it may meet. */
function comingBefore(use: SharedUse): GameKey[] {
  const at = PRIORITY.findIndex(([one]) => one === use),
    [, where] = PRIORITY[at];
  const first = PRIORITY.slice(0, at).filter(([, there]) => there.some((place) => where.includes(place)));
  return GAME_KEYS_IN_ORDER.filter((one) => first.some(([other]) => other === one));
}

/** Every key of controls.json that is for something. */
export const keysInUse = (controls: ControlsConfig): KeyCode[] => [
  ...controls.players.flatMap((keys) => boundKeys(keys).map(([, key]) => key)),
  ...GAME_KEYS.flatMap((use) => controls[use] ?? []),
];
