// A seat in a fight: one place in it, with the ship that starts there and all that is said of that place and of nobody else's.
// A fight is built from a list of them (`new Fight`, FightSetup), and everything that goes by a ship's number, `Ship.player`, goes by the place of its seat in that list.
// Whoever makes a fight says who sits where here, whole, so that nothing about one ship can end up with another.
// No DOM, so the tests and tools run it in Node.

import type { FittedShip, Skill } from '../../config/types.ts';
import { type Side, starters } from './sides.ts';
import type { PlayerNumber } from '../../config/players.ts';

declare const kind: unique symbol;

/**
 * Which ship of a fight: its place, or its seat's, in any list that has one for each (`World.ships`, `World.seats`, the pilots, the names). A plain number when
 * the game runs, but the type checker refuses any other for it, such as a player's: in a campaign a player may take over another ship (`playerAt`).
 */
export type ShipNumber = number & { readonly [kind]: 'ship' };

/** Label a number that is known to be a ship's: a place in a list that has one for each, or what was sent or saved. */
export const shipNumber = (n: number): ShipNumber => n as ShipNumber;

/** No ship of a fight. */
export const NO_SHIP = shipNumber(-1);

/** The ship that a player starts a fight in. */
export const shipOf = (player: PlayerNumber): ShipNumber => shipNumber(player);

export interface Seat {
  /** The ship that starts here: the first of several, with `reserves` or a team's fleet (WorldOptions.teamFleets). */
  ship: FittedShip;
  /** A person flies it (default: the computer does). */
  human?: boolean;
  /** Online everybody's keys come from the host, so every seat there is `human`: this says that the host's computer makes them. */
  computer?: boolean;
  /** How well the computer flies it, when it does (default normal). */
  skill?: Skill;
  /** What its player is called (default: nothing of their own). */
  name?: string;
  /** Which side it fights for (default: one of its own, whose number is its place in the list). Either every seat says so or none. */
  side?: Side;
  /** The crew it starts with (null or missing = full), as a ship that carries damage over from the last fight has. */
  crew?: number | null;
  /** The ships that its player has after the first, which come through a gate one by one as they lose them (default: none). */
  reserves?: readonly FittedShip[];
  /** When the ship comes in, through a gate, in seconds from the start (default: it is there at once). For teams that share their ships. */
  arrives?: number;
  /**
   * Its player brings ships of their own (and `reserves`) to a team that shares its ships. The first comes through a gate beside
   * their side's first ship, which opens as the fight starts, and each other one when the last is lost.
   */
  joins?: boolean;
  /** There is no ship here yet: one comes in when it is called (src/fight-setup/ark-help.ts). For a team that shares its ships. */
  empty?: boolean;
  /** It is kept for a ship of the enemy that comes over in the middle of the fight (src/sim/gates/turncoat.ts). Such a seat is `empty` too. */
  turncoat?: boolean;
  /** The next ship here comes in as soon as one is lost: its gate opens at once (default: after a while, game.json match.gate.waitSeconds). */
  prompt?: boolean;
  /** For how many seconds nothing hurts a ship that comes in here through a gate (default: game.json match.gate.guardSeconds). */
  guardSeconds?: number;
}

/** Does whoever sits here only help its side, with ships that are none of that side's fleet? */
export const isGuest = ({ joins, turncoat }: Seat): boolean => !!(joins || turncoat);

/** Someone's seat, or just a ship: then there is nothing else to say of it. */
export type Seated = Seat | FittedShip;

export const seatOf = (s: Seated): Seat => (isSeat(s) ? s : { ship: s });

/** (By what every ship has: a mod's may have a stray `ship` in it too, as settings the game doesn't know are let through.) */
const isSeat = (s: Seated): s is Seat => !('id' in s);

/** The seats of teams that share their ships: each player starts in the first of their side's fleet, in the order of its players. */
export function teamSeats(
  fleets: readonly (readonly FittedShip[])[],
  sides: readonly Side[],
): (Seat & { side: Side })[] {
  return starters(fleets, sides).map((ship, i) => ({ ship, side: sides[i] }));
}

/** Who has each seat at this keyboard, to tell whether the same ones play again: people by their number, and one computer is like another. */
export const playerIds = (crowd: readonly { human: boolean }[]): string[] =>
  crowd.map((p, i) => (p.human ? `player ${i + 1}` : 'computer'));

/** What to call each player of a melee: '' for a person who has not said. */
export const seatNames = (crowd: readonly { name?: string; human: boolean }[]): string[] =>
  crowd.map((p, i) => (p.human ? (p.name ?? '') : `Computer ${i + 1}`));
