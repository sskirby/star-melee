// Giving one use of a key another key, on the Keys page (src/ui/keys-ui.tsx), and what the page calls the uses.

import { isKeyName, PLAYER_KEYS, GAME_KEYS, type GameKey } from '../config/key-names.ts';
import { keyLabel } from './key-letters.ts';
import type { ControlsConfig, KeyCode, PlayerKeys } from '../config/types.ts';
import { playerNumber, type PlayerNumber } from '../config/players.ts';

/** One use of a key: a player's, or the game's (no `player`). */
export type KeySlot = { player: PlayerNumber; use: keyof PlayerKeys } | { player?: undefined; use: GameKey };
export const sameSlot = (a: KeySlot | null, b: KeySlot): boolean => a?.player === b.player && a?.use === b.use;

export const USE_NAMES: Readonly<Record<KeySlot['use'], string>> = {
  left: 'Turn left',
  right: 'Turn right',
  thrust: 'Thrust',
  down: 'Menu down',
  primary: 'Primary',
  secondary: 'Special',
  pause: 'Pause',
  mute: 'Sound',
  mode: 'Change mode',
  replay: 'Watch replay',
  ark: 'Call the ark',
  retreat: 'Retreat',
  settings: 'Settings',
};
export const slotName = ({ player, use }: KeySlot): string =>
  player === undefined ? USE_NAMES[use] : `Player ${player + 1}, ${USE_NAMES[use].toLowerCase()}`;

export const keyAt = (controls: ControlsConfig, slot: KeySlot): KeyCode | undefined =>
  slot.player === undefined ? controls[slot.use] : controls.players[slot.player][slot.use];
/** What this key does. */
export const slotOf = (controls: ControlsConfig, code: KeyCode): KeySlot | undefined =>
  slotsOf(controls).find((s) => keyAt(controls, s) === code);

const slotsOf = ({ players }: ControlsConfig): KeySlot[] => [
  ...players.flatMap((_, player) => PLAYER_KEYS.map((use) => ({ player: playerNumber(player), use }))),
  ...GAME_KEYS.map((use) => ({ use })),
];

/** Give this use another key. One that had a use already swaps with it. No `controls`: it can't be, and `note` says why. */
export function rebind(
  controls: ControlsConfig,
  slot: KeySlot,
  code: KeyCode,
): { controls?: ControlsConfig; note: string } {
  const refused = whyNot(slot, code);
  if (refused) return { note: `${slotName(slot)}: ${refused}. Nothing changed.` };
  const name = keyLabel(code),
    before = keyAt(controls, slot),
    other = slotOf(controls, code);
  if (before === code) return { note: '' };
  if (!other) return { controls: withKey(controls, slot, code), note: `${slotName(slot)}: now ${name}.` };
  if (whyNot(other, before)) return { note: `${name} is taken (${slotName(other)}). Nothing changed.` };
  return {
    controls: withKey(withKey(controls, slot, code), other, before),
    note: `${slotName(slot)}: now ${name}. ${slotName(other)}: now ${before ? keyLabel(before) : 'none'}.`,
  };
}

/** Why this key can't do that, or null. Esc always pauses, Enter and Tab work the screens (where nobody fires), and browsers on a Mac never say which keys come up while Cmd is down. */
function whyNot({ player, use }: KeySlot, code: KeyCode | undefined): string | null {
  if (code === undefined) return player === undefined || use === 'down' ? null : "can't go without a key";
  if (!isKeyName(code)) return "can't have that key";
  if (code === 'Escape' && use !== 'pause') return "can't have Esc, which always pauses";
  if (code === 'Tab' || code.startsWith('Meta'))
    return `can't have ${code === 'Tab' ? 'Tab' : 'that key'}, which the browser needs`;
  if (code.startsWith('Control')) return "can't have Ctrl, which closes the tab together with some keys";
  return code === 'Enter' && use !== 'primary' && use !== 'secondary'
    ? "can't have Enter, which the screens need"
    : null;
}

function withKey(controls: ControlsConfig, slot: KeySlot, code: KeyCode | undefined): ControlsConfig {
  if (slot.player === undefined) return { ...controls, [slot.use]: code };
  return {
    ...controls,
    players: controls.players.map((keys, i) => (i === slot.player ? { ...keys, [slot.use]: code } : keys)),
  };
}
