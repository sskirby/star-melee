// The rival captain on the campaign's map (a place with an option whose guards have `joins`, in config/campaign.json): an
// ace with a ship of their own, who isn't the Dominion's. There is one of three things to do, once, and then they are gone:
// hear which places they know of, give them a ship of the fleet for theirs, or fight a duel, after which the loser joins
// the winner. Who they are goes with the place, so it is the same however often it is asked for. The words are in
// src/campaign-words.ts.

import { suits, withUpgrade } from './upgrades.ts';
import { hexDistance } from './hex.ts';
import { both, nothing } from './quests.ts';
import { makeRng, shuffled } from './util.ts';
import type { Campaign, FleetShip, Outcome, Place } from './campaign.ts';
import type { CampaignPlace, FittedShip } from './types.ts';

/** Sets the draw of their perk apart from the campaign's other draws. */
const PERK_SEED = 0x71a1;

/** What came of meeting them: `gave` is the ship (id) that they have now. */
export interface RivalNews { name: string; how: 'joined' | 'won' | 'lost' | 'neither'; gave?: string }

/**
 * The option of this kind of place that is the duel with a captain: the first that has `joins` with `duel` and one ship, who is
 * sure to be there, waits for the ark and is met in no other option. -1 if there is none, and then `joins` does nothing.
 */
export const captainsOption = ({ options, moves }: Pick<CampaignPlace, 'options' | 'moves'>): number => (moves ? -1 : options.findIndex(({ guards: g }, i) =>
  g?.joins && g.duel && g.ships.every((n) => n === 1) && (g.chance ?? 1) >= 1 && !g.holdOut && !g.tug && !g.convoy && !g.same && !options[i + 1]?.guards?.same));

/** The option of a place that is a duel with the captain who waits there. -1 if nobody does. */
export function duelOf(c: Campaign, place: Place): number {
  const at = captainsOption(c.kindOf(place));
  return at >= 0 && c.isDuel(place, at) ? at : -1;
}

/** The captain who waits at a place, with their ship as it would be in the ark's fleet. */
export function captainOf(c: Campaign, place: Place): FleetShip | null {
  const [id] = place.guards[duelOf(c, place)] ?? [], ship = c.ships.find((s) => s.id === id);
  if (!ship) return null;
  const { seed, width } = c.state, [perk] = shuffled(c.perks.filter((p) => suits(ship, p)), makeRng(seed + PERK_SEED + place.row * width + place.col));
  const captain: FleetShip = { id, crew: ship.crew, name: place.name, wins: c.winsForAce, winsElsewhere: c.winsForAce, ...(perk ? { perk: perk.id } : {}) };
  return { ...captain, crew: c.builtAs(captain).crew };
}

/** Their ship as they fly it against the ark: without what the ark's own blueprint of it has. (It keeps the name of its kind: the captain's stands beside it.) */
export function captainsShip(c: Campaign, place: Place): FittedShip | null {
  const captain = captainOf(c, place), ship = c.ships.find((s) => s.id === captain?.id);
  if (!captain || !ship) return null;
  const [perk] = c.perksOf(captain);
  return perk ? withUpgrade(ship, perk) : ship;
}

/** The places that they can tell of: the nearest to the ark that the player hasn't seen, and that stay where they are. */
export function placesToTell(c: Campaign, most: number): Place[] {
  const { ark, places } = c.state, far = (p: Place) => hexDistance(p, ark);
  return places.filter((p) => !c.kindOf(p).moves && !c.isSeen(p)).sort((a, b) => far(a) - far(b)).slice(0, most);
}

/** The place where the ark can trade a ship now, and with whom. */
export function shipTrade(c: Campaign): { place: Place; captain: FleetShip } | null {
  const place = c.here, captain = place && c.options.some((o) => o.trades) ? captainOf(c, place) : null;
  return place && captain && c.state.fleet.length ? { place, captain } : null;
}

/** Give them this ship of the fleet for theirs. It goes with its crew, and theirs takes its place. */
export function tradeShip(c: Campaign, ship: FleetShip): Outcome | null {
  const trade = shipTrade(c), { state } = c, at = state.fleet.indexOf(ship);
  if (!trade || at < 0) return null;
  const { place, captain } = trade;
  state.fleet[at] = captain;
  state.acted = true;
  c.allSettleIn(); // (the best ace may be another now)
  return both({ ...nothing(), rival: { name: place.name, how: 'joined', gave: ship.id }, joined: [captain.id] }, c.leave(place));
}

/** The duel with them is over, with this much crew left on each side. Their ship joins if ours came home, and what is left of ours is theirs if it didn't. */
export function settleDuel(c: Campaign, place: Place, ours: number, theirs: number): Outcome {
  const captain = captainOf(c, place)!, beaten = !(theirs > 0), how = beaten ? (ours > 0 ? 'won' : 'neither') : 'lost', came: Outcome = { ...nothing(), rival: { name: place.name, how } };
  if (how === 'won') {
    c.state.fleet.push(captain);
    came.joined = [captain.id];
  }
  return both(came, c.leave(place))!;
}
