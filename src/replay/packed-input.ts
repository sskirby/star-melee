// The keys a player holds in one tick, packed into a number, with their request to pause or go on. Online play sends
// them so (src/online/host-ticks.ts), and recordings keep them so (src/replay/replay.ts).

import type { Input } from '../config/types.ts';

const BITS: Record<keyof Input, number> = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };
const BIT_ENTRIES = Object.entries(BITS) as [keyof Input, number][];
/** Extra input bits, outside the ship's controls: a player asks for the match to pause or resume. */
export const PAUSE_BIT = 32,
  RESUME_BIT = 64;
export const ALL_BITS = 127;
/** The ship's controls alone, without a pause or resume request. */
export const CONTROL_BITS = 31;
/** The keys that use an ability. */
export const FIRE_BITS = BITS.primary | BITS.secondary;
/** The keys someone goes on holding after a tick with this packed input: what they asked for with it, they asked once. */
export const controlsOf = (packed: number): number => packed & CONTROL_BITS;
/** The requests to pause or resume alone. */
export const requestsOf = (packed: number): number => packed & (PAUSE_BIT | RESUME_BIT);

/**
 * Which player's packed input pauses the match, or goes on with it if it is `paused`: -1 if neither's does. A request only
 * changes anything if the match isn't already that way, so both players asking at once is fine.
 */
export const pauseFlip = (packed: readonly number[], paused: boolean): number =>
  packed.findIndex((b) => (b & (paused ? RESUME_BIT : PAUSE_BIT)) !== 0);

export function packInput(input: Input): number {
  let b = 0;
  for (const [k, bit] of BIT_ENTRIES) if (input[k]) b |= bit;
  return b;
}

export function unpackInput(b: number): Input {
  const out = {} as Input;
  for (const [k, bit] of BIT_ENTRIES) out[k] = (b & bit) !== 0;
  return out;
}
