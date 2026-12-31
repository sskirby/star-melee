// The seat of a guest who was lost (not a test file itself).
import { HeldSeat } from '../../../src/online/held-seat.ts';

/** The seat that a host keeps for a guest who was lost, for the next minute. */
export function seatHeld(guest: HeldSeat['guest']): HeldSeat {
  return Object.assign(new HeldSeat({ goneFor: '', seconds: 60, shutOut: false, kept: true }), { guest });
}
