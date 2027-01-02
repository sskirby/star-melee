// The keys a player holds in one tick, packed into a number, with their request to pause or go on. Online play sends
// them so (src/online/host-ticks.ts), and recordings keep them so (src/replay/replay.ts).

import type { Input } from '../config/types.ts';
import { type PlayerNumber, playerNumber } from '../config/players.ts';

const BITS: Record<keyof Input, number> = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };
const BIT_ENTRIES = Object.entries(BITS) as [keyof Input, number][];
/** Extra input bits, outside the ship's controls: a player asks for the match to pause or resume. */
export const PAUSE_BIT = 32,
  RESUME_BIT = 64;
/** ...and what the host adds as it plays the tick: to a player's input, that they have got ready for the countdown to end, and to its own, that everyone is, so that it ends with this tick. */
export const READY_BIT = 128,
  START_BIT = 256;
/** What a guest's keys may say, and what the host's word on everybody's may. */
export const GUEST_BITS = 127,
  ALL_BITS = 511;
/** The ship's controls alone, without what was asked or said along with them. */
export const CONTROL_BITS = 31;
/** The keys that use an ability: one hand's. */
export const FIRE_BITS = BITS.primary | BITS.secondary;
/** The keys that fly the ship: the other hand's. */
export const FLY_BITS = BITS.thrust | BITS.left | BITS.right;
/** The keys someone goes on holding after a tick with this packed input: what they asked for with it, they asked once. */
export const controlsOf = (packed: number): number => packed & CONTROL_BITS;
/** The requests to pause or resume alone. */
export const requestsOf = (packed: number): number => packed & (PAUSE_BIT | RESUME_BIT);

/**
 * Which player's packed input pauses the match, or goes on with it if it is `paused`: SPECTATOR if neither's does. A request only
 * changes anything if the match isn't already that way, so both players asking at once is fine.
 */
export const pauseFlip = (packed: readonly number[], paused: boolean): PlayerNumber =>
  playerNumber(packed.findIndex((b) => (b & (paused ? RESUME_BIT : PAUSE_BIT)) !== 0));

/** Whether the host, player 1, says with these packed inputs that the countdown ends. */
export const endsCountdown = (packed: readonly number[]): boolean => (packed[0] & START_BIT) !== 0;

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
