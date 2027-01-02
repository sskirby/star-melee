// Who flies the next ship of a fleet, and how many are still to come. How it gets in: src/sim/gates/gates.ts.

import type { Ship } from './entities.ts';
import type { ShipNumber } from './seats.ts';
import type { World } from './world.ts';

/** Those who share their ships with the player of this one, and that one: for one who joined in with ships of their own (Seat.joins), only itself. */
export const partnersOf = (world: World, s: Ship): Ship[] =>
  world.ships.filter((p) => world.fleets[p.player] === world.fleets[s.player]);

/**
 * Where in its player's fleet the ship is that comes after this one: past every ship that has flown, and those that partners
 * who have been waiting for longer will fly. A ship that comes at a time of its own (Seat.arrives) is left for it.
 */
export function placeAfter(world: World, s: Ship): number {
  if (!world.teamed) return s.nth + 1;
  if (s.returns) return s.nth;
  const partners = partnersOf(world, s),
    flown = lastFlown(partners);
  const ahead = partners.filter((p) => takesBefore(p, s)),
    due = partners.filter((p) => isDue(world, p)),
    dueAhead = ahead.filter((p) => due.includes(p)).length,
    lostAhead = ahead.length - dueAhead;
  if (!due.length) return flown + 1 + ahead.length;
  // The seats of ships that were lost share what is left over.
  const { length } = world.fleets[s.player],
    leftOver = Math.max(0, length - flown - 1 - due.length);
  if (!s.alive && s.onCall !== 'free' && !due.includes(s) && lostAhead >= leftOver) return length;
  return flown + 1 + dueAhead + Math.min(lostAhead, leftOver);
}

/** Does this partner, waiting for a ship, take one before this one does? */
const takesBefore = (p: Ship, s: Ship): boolean =>
  !p.alive &&
  !p.returns &&
  p.onCall !== 'free' &&
  (s.alive || s.onCall === 'free' || p.lostFor > s.lostFor || (p.lostFor === s.lostFor && p.player < s.player));

/** Is this seat still empty, for a ship that comes at a time of its own? */
export const isDue = (world: World, s: Ship): boolean =>
  s.onCall === 'called' && (world.seats[world.ships.indexOf(s)].arrives ?? 0) > 0;

/** The place in their fleet of the last ship that these have flown: -1 while all of their seats are still empty. */
export const lastFlown = (ships: readonly Pick<Ship, 'nth' | 'onCall'>[]): number =>
  Math.max(-1, ...ships.filter((s) => !s.onCall).map((s) => s.nth));

/** Of each ship that this player has, alone or with partners, whether it is gone: those that have flown, aren't in the fight nor on their way back to it, and didn't fly off at its end. */
export function areLost(world: World, i: ShipNumber): boolean[] {
  const partners = partnersOf(world, world.ships[i]),
    flown = lastFlown(partners);
  return world.fleets[i].map(
    (_, k) => k <= flown && !partners.some((s) => (s.alive || s.flewOff || s.returns) && s.nth === k),
  );
}

/** How many ships its player still has after this one: of a team's, those that no partner is waiting for already. None once they are leaving. */
export function shipsToCome(world: World, s: Ship): number {
  if (s.side === world.leaving || world.seats[s.player].turncoat) return 0;
  // (After one that comes back are those that would have come after it.)
  return world.endless
    ? Infinity
    : (s.returns ? 1 : 0) +
        Math.max(0, world.fleets[s.player].length - placeAfter(world, s.returns ? { ...s, returns: false } : s));
}
