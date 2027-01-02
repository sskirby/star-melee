// The seat of a guest who was lost (not a test file itself).
import { KeptSeat } from '../../../src/online/kept-seat.ts';

/** The seat that a host keeps for a guest who was lost, for the next minute. */
export function seatKept(guest: KeptSeat['guest']): KeptSeat {
  return Object.assign(new KeptSeat({ whyQuit: '', seconds: 60, shutOut: false, mayReturn: true }), { guest });
}
