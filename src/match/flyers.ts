// Who flies the ships of the fight on screen, and what each of them is called there.

import { playerNumber, type PlayerNumber } from '../config/players.ts';
import type { AIPilot } from '../ai/ai.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { NO_NAMES } from '../settings/player-name.ts';
import type { ShipNumber } from '../sim/world/seats.ts';
import type { MatchFlow } from './match-flow.ts';

/** Who flies a ship: the person with the keys of player `human`, or the computer. A target is flown by nobody, and neither is a ship that a player lost and won't get another for. */
export type Controller = { human: PlayerNumber } | { ai: AIPilot } | { target: true };

/** Who flies in a fight, ship by ship. It is replaced as a whole: `{ ...flyers, names }`. */
export interface Flyers {
  readonly controllers: readonly Controller[];
  /** What the players call themselves, '' for one who has no name. Kept with the result, even once someone else has the seat. */
  readonly names: readonly string[];
  /** What each of them picked, if the fight is a melee or between teams: the room may have changed since. Null if it is another kind of fight. */
  readonly crowd: readonly PlayerPick[] | null;
}

export const NOBODY: Flyers = { controllers: [], names: NO_NAMES, crowd: null };

type Flow = Pick<MatchFlow, 'flyers' | 'you' | 'online' | 'practice' | 'playerAt'>;

/** How a number is written: "P2" where there is little room, or "Player 2". */
type Length = 'short' | 'long';

/** What to call whoever flies ship i: "You", or their name, or else their number. */
export const flyerName = (g: Flow, i: ShipNumber, length: Length): string =>
  practiceName(g, i) || (i === g.you ? 'You' : g.flyers.names[i] || flyerNumber(g, i, length));

/** What stands over the panel or the sheet of ship i: this player has a number there, like the others, and everyone else their name, if any. */
export const flyerLabel = (g: Flow, i: ShipNumber, length: Length): string =>
  practiceName(g, i) || othersName(g, i) || flyerNumber(g, i, length);

/** What to call whoever flies ship i in a sentence about how the fight went. Somebody without a name isn't a number there when they are the only other one. */
export function flyerInWords(g: Flow, i: ShipNumber): string {
  const name = i === g.you ? 'You' : g.flyers.names[i];
  if (name) return name;
  if (g.you === null || g.flyers.crowd) return flyerNumber(g, i, 'long');
  return g.online ? 'Your opponent' : 'The computer';
}

/** What the other player of this fight, or either one to a spectator, calls themselves; '' if nothing, or if it is this one. */
export const othersName = (g: Flow, i: ShipNumber): string => (i === g.you ? '' : g.flyers.names[i]);

/** Who flies ship i, by their number. */
const flyerNumber = (g: Flow, i: ShipNumber, length: Length): string => playerByNumber(g.playerAt(i), length);

/** A player, by their number. */
export const playerByNumber = (player: PlayerNumber, length: Length): string =>
  `${length === 'short' ? 'P' : 'Player '}${player + 1}`;

/** What to call whoever flies ship i on the practice range, '' anywhere else. */
const practiceName = (g: Flow, i: ShipNumber): string => (g.practice.on ? ['You', 'Target'][i] : '');

/** The player with the keys and the name of ship i: number i, but for one who has taken over a ship in a campaign. */
export function playerOf({ controllers }: Flyers, i: ShipNumber): PlayerNumber {
  const c = controllers[i];
  return c && 'human' in c ? c.human : playerNumber(i);
}
