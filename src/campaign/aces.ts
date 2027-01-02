// Aces: when a ship becomes one, the name and the perks it gets, choosing among those, and aces who wait for a ship.

import type { Ace, Campaign, FleetShip, Outcome, Pilot } from './campaign.ts';
import { allSettleIn, allShips, builtOf, changeShips, shipOf } from './fleet.ts';
import type { GauntletUpgrade } from '../config/types.ts';
import { suits } from '../fight-setup/upgrades.ts';
import { type Rng, shuffled } from '../maths/util.ts';
import { nothing } from './outcome.ts';
import { questsOf } from './quest-state.ts';

/** Sets the draws of the names and perks of aces apart from those of the map and the fights. */
const ACE_SEED = 0x3ace;

/** The first ace that has a perk to choose, and what there is. */
export function newAce(c: Campaign): { ship: FleetShip; perks: GauntletUpgrade[] } | null {
  const ship = c.free
    ? [...c.state.fleet, ...questsOf(c).flatMap((q) => q.entered ?? [])].find((s) => s.perks)
    : undefined; // (one that is lent can wait)
  return ship ? { ship, perks: ship.perks!.flatMap((id) => c.perks.find((p) => p.id === id) ?? []) } : null;
}

/** Give that ace one of its perks. Crew for new bunks come with it. */
export function choosePerk(c: Campaign, id: string): boolean {
  const { ship } = newAce(c) ?? {};
  if (!ship?.perks!.includes(id)) return false;
  changeShips(c, allShips(c) /* (which may share it) */, () => {
    if (ship.perk) (ship.more ??= []).push(id);
    else ship.perk = id;
    delete ship.perks;
  });
  honourAll(c); // (it may have won enough for two)
  return true;
}

/** Also those that are lent, or have had enough wins since a tweak or a part asks for fewer. */
export function honourAll(c: Campaign): Ace[] {
  return allShips(c).flatMap((s) => {
    if (!s.name) return (s.wins ?? 0) >= winsForAce(c) ? [honour(c, s)] : [];
    return hasRankToFill(c, s) && offerPerks(c, s) ? [{ id: s.id, name: s.name, wins: s.wins }] : [];
  });
}

/** How many fights a ship has to win to be an ace. */
export function winsForAce(c: Campaign): number {
  return Math.max(1, c.rules.aces.wins - c.powers.soonerAces);
}

/** Has an ace wins for more perks than it got, and none to choose from yet? */
function hasRankToFill(c: Campaign, s: FleetShip): boolean {
  const reached = c.rules.aces.ranks.filter((n) => (s.wins ?? 0) >= n).length;
  return !s.perks && perksOfAce(c, s).length <= reached;
}

/** At how many wins this ship gets its next perk, if it does. */
export function nextRank(c: Campaign, { name, wins = 0 }: FleetShip): number | undefined {
  return name ? c.rules.aces.ranks.toSorted((a, b) => a - b).find((n) => n > wins) : winsForAce(c);
}

/** Make a ship an ace: it gets a name, and perks to choose one of. */
export function honour(c: Campaign, ship: FleetShip): Ace {
  const rng = aceRng(c, ship);
  ship.name = rollAceName(c, rng) ?? shipOf(c, ship.id)!.name;
  offerPerks(c, ship, rng);
  return { id: ship.id, name: ship.name };
}

/** A name that no other ace has, nor had, if there is one. */
function rollAceName(c: Campaign, rng: Rng): string | undefined {
  const { waiting, lastArk, acesLost } = c.state,
    taken = [...allShips(c), ...(waiting ?? []), ...(lastArk?.ace ? [lastArk.ace] : [])].map((s) => s.name);
  const good = c.rules.aces.names.filter(Boolean),
    notIn = (those: (string | undefined)[]) => good.filter((n) => !those.includes(n));
  const open = [notIn([...taken, ...(acesLost ?? [])]), notIn(taken), good].find((some) => some.length > 0);
  return shuffled(open ?? [], rng)[0];
}

function aceRng(c: Campaign, ship: FleetShip): Rng {
  return c.rngFor(ACE_SEED + c.state.fights * 7 + allShips(c).indexOf(ship));
}

/** A few perks that this ace hasn't, to choose one of. Returns whether there are any. */
function offerPerks(c: Campaign, ship: FleetShip, rng: Rng = aceRng(c, ship)): boolean {
  const built = builtOf(c, ship.id),
    has = perksOfAce(c, ship);
  // (Whatever its blueprint has of the same: a perk comes on top.)
  const perks = shuffled(
    c.perks.filter((p) => suits(built, p) && !has.includes(p)),
    rng,
  ).slice(0, c.rules.aces.choices);
  if (perks.length) ship.perks = perks.map((p) => p.id);
  else delete ship.perks;
  return !!perks.length;
}

/** The perks of this ace, in the order it got them. */
export function perksOfAce(c: Campaign, { perk, more = [] }: FleetShip): GauntletUpgrade[] {
  return [perk, ...more].flatMap((id) => c.perks.find((p) => p.id === id) ?? []);
}

/** The perk that the ark's mods make count for the whole fleet: the first one of the best ace who has one. */
export function sharedPerk(c: Campaign): GauntletUpgrade | undefined {
  if (!c.powers.sharesPerk) return undefined;
  const best = bestOf(allShips(c).filter((s) => perksOfAce(c, s).length));
  return best && perksOfAce(c, best)[0];
}

/** Aces without a ship each take over one of the fleet that has no ace, those with the fewest wins first. (Crew for their bunks come from the ark, as for any ship that is short, and those without a bunk go there.) */
export function boardWaitingAces(c: Campaign): Outcome | null {
  const { state } = c,
    free = state.over ? [] : shipsToBoard(c);
  for (const ship of free) {
    delete ship.wins;
    Object.assign(ship, state.waiting!.shift());
    // (Those that were still to choose from were for another ship.)
    if (ship.perks) offerPerks(c, ship);
  }
  if (free.length) allSettleIn(c);
  if (!state.waiting?.length) delete state.waiting;
  return free.length ? { ...nothing(), boarded: free.map(({ id, name }) => ({ id, name: name! })) } : null;
}

/** A ship for each ace who waits for one, as far as there are any without an ace. */
function shipsToBoard(c: Campaign): FleetShip[] {
  const { fleet, waiting } = c.state;
  return fleet
    .filter((s) => !s.name)
    .sort((a, b) => (a.wins ?? 0) - (b.wins ?? 0))
    .slice(0, waiting?.length ?? 0);
}

/** The best of these aces: the one with the most wins, and of several the one with the most perks, or whose name comes first. (So it is the same one in whatever order they are.) */
const bestOf = <T extends Pilot>(aces: readonly T[]): T | undefined =>
  aces.toSorted(
    (a, b) =>
      (b.wins ?? 0) - (a.wins ?? 0) || (b.more?.length ?? 0) - (a.more?.length ?? 0) || (a.name! < b.name! ? -1 : 1),
  )[0];

/** What is an ace's own, and not their ship's. */
export const pilotOf = ({ id: _, crew: __, ...pilot }: FleetShip): Pilot => pilot;
