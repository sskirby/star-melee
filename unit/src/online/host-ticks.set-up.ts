// What the tests of the host's ticks share, and of what a guest sees ahead of them.
import type { HostTicks } from '../../../src/online/host-ticks.ts';
import type { Input } from '../../../src/config/types.ts';

export const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
/** These keys held, and no others. */
export const keys = (held: Partial<Input> = {}): Input => ({ ...NO_KEYS, ...held });

/** Keys as they travel, packed into bits. */
export const THRUST = 1,
  LEFT = 2,
  FIRE = 8,
  PAUSE = 32,
  RESUME = 64;

/** A message as the other side reads it: only what JSON keeps. */
export const wire = <T>(m: T): T => JSON.parse(JSON.stringify(m)) as T;

/** Plays on, with no keys of its own, until it has to wait for the other side: how many ticks that was. */
export function untilItWaits(hostTicks: HostTicks): number {
  let ticks = 0;
  while (hostTicks.advance(NO_KEYS)) ticks++;
  return ticks;
}
