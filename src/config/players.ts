// Who plays a match, by number: player 1 and player 2 at this keyboard, everyone in an online room by their seat, and in a melee
// the computers too. A `PlayerNumber` is a plain number when the game runs, and so a place in any list of the players, but the type checker refuses any other number for it
// (as with the angles in src/maths/angles.ts). Which ship of a fight is which is another matter: `ShipNumber` (src/sim/world/seats.ts).

declare const kind: unique symbol;

/** One of the players of a match. Compare it with the names below, never with a bare 0 or 1. */
export type PlayerNumber = number & { readonly [kind]: 'player' };

/** Label a number that is known to be a player's: a place in a list of them, or what was sent or saved. */
export const playerNumber = (n: number): PlayerNumber => n as PlayerNumber;

export const PLAYER_1 = playerNumber(0),
  PLAYER_2 = playerNumber(1);

/** The two players of whatever two play together or against each other. */
export const BOTH_PLAYERS = [PLAYER_1, PLAYER_2] as const;

/** Online, whoever opened the room is its first player... */
export const HOST = PLAYER_1;

/** ...and whoever only watches is none. */
export const SPECTATOR = playerNumber(-1);

/** No player: nobody paused, or a connection without a seat. */
export const NO_PLAYER = playerNumber(-1);

/** The other one of two players. */
export const otherPlayer = (player: PlayerNumber): PlayerNumber => playerNumber(1 - player); // lint-ok bare-number: what the others use instead
