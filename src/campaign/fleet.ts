// The ark's ships: what each is like, with what its blueprint, its ace and the ark add, what one costs, building it, and its crew.
// Also how many were lost, and the most of a side that fight at the same time, which goes for the Dominion's too.

import { perksOfAce, sharedPerk } from './aces.ts';
import { improvementsOn } from './blueprints.ts';
import type { Campaign, CampaignState, FleetShip } from './campaign.ts';
import type { CampaignGoods } from '../config/campaign-types.ts';
import type { FittedShip, GauntletUpgrade, ShipConfig } from '../config/types.ts';
import { improved } from '../fight-setup/improvements.ts';
import { suits, upgraded, withUpgrade } from '../fight-setup/upgrades.ts';
import { clamp } from '../maths/util.ts';
import { sizeOf } from '../config/campaign-rules.ts';
import { questsOf } from './quest-state.ts';

/** The most ships of a side that fight at the same time. */
export const MOST_LAUNCHES = 3;

/** Every ship there is of the ark's: the fleet, and those that are away for a quest. */
export function allShips(c: Campaign): FleetShip[] {
  return [...c.state.fleet, ...questsOf(c).flatMap((q) => q.lent ?? q.entered ?? [])];
}

/** How many ships of the fleet were lost. (In a campaign from before they were counted, the wrecks that it knows of.) */
export const shipsLost = (state: CampaignState): number => state.shipsLost ?? state.wrecked?.length ?? 0;

/** The ships that start in the next fight. */
export function shipsOfWing(c: Campaign): ShipConfig[] {
  return c.state.fleet.slice(0, c.launches).map((s) => builtAs(c, s));
}

/** Put a ship first in the fleet: the one the player flies. */
export function putFirst(c: Campaign, ship: FleetShip): void {
  const { state } = c;
  if (c.free && state.fleet.includes(ship)) state.fleet = [ship, ...state.fleet.filter((s) => s !== ship)];
}

/** With two players: who flies this ship from now on. The first of the fleet is player 0's and the second player 1's, and it changes places with that one, so that the other player keeps theirs. */
export function assignTo(c: Campaign, ship: FleetShip, player: 0 | 1): void {
  const fleet = [...c.state.fleet],
    from = fleet.indexOf(ship);
  if (!c.free || from < 0 || player >= fleet.length) return;
  [fleet[player], fleet[from]] = [ship, fleet[player]];
  c.state.fleet = fleet;
}

export function shipOf(c: Campaign, id: string): ShipConfig | undefined {
  return c.ships.find((s) => s.id === id);
}

export function shipsOf(c: Campaign, ids: readonly string[]): ShipConfig[] {
  return ids.flatMap((id) => shipOf(c, id) ?? []);
}

/** The ships that the ark can't build yet, with a balance score in this range. */
export function shipsToLearn(c: Campaign, [min, max]: readonly number[] = [0, Infinity]): ShipConfig[] {
  return c.ships.filter((s) => s.score >= min && s.score <= max && !c.state.blueprints.includes(s.id));
}

/** A ship as the ark builds it, with what its blueprint has. */
export function builtOf(c: Campaign, id: string): FittedShip {
  return improved(shipOf(c, id)!, improvementsOn(c, id));
}

/** A ship of the fleet as it is: an ace has its own name and perk. */
export function builtAs(c: Campaign, ship: FleetShip): FittedShip {
  const built = builtOf(c, ship.id),
    perks = perksOfAce(c, ship).filter((p) => suits(built, p)) /* (one from another ship may be nothing for this) */,
    { loneShips, perksTwice } = c.powers;
  const withPerks = [...perks, ...(perksTwice ? perks : []), ...perkFromFleet(c, ship, built)].reduce(
    withUpgrade,
    built,
  );
  const as = loneShips.reduce(upgraded, withPerks);
  return ship.name ? { ...as, name: ship.name } : as;
}

/** The perk that the whole fleet shares, if this ship hasn't got it anyway. */
function perkFromFleet(c: Campaign, ship: FleetShip, built: FittedShip): GauntletUpgrade[] {
  const shared = sharedPerk(c);
  return shared && !perksOfAce(c, ship).includes(shared) && suits(built, shared) ? [shared] : [];
}

/** What building a ship takes: metal for its balance score and its size, and a full crew, or as much of it as there is (`crewFor`). */
export function costOf(c: Campaign, id: string): Required<CampaignGoods> {
  const { score, crew } = builtOf(c, id),
    size = sizeOf(c.rules, id),
    bare = size === 'small' ? score : score * c.rules.sizes[size].metal,
    takes = improvementsOn(c, id).flatMap(({ build }) => build ?? []);
  const metal = takes.reduce((n, by) => n * by.metal, bare) * c.powers.shipMetal;
  return {
    metal: Math.ceil(+metal.toFixed(6)) /* (50 * 1.1 is a little over 55) */,
    crew: takes.length ? Math.ceil(takes.reduce((n, by) => n * by.crew, crew)) : crew,
  };
}

export function canBuild(c: Campaign, id: string): boolean {
  const { fleet, blueprints, metal } = c.state;
  if (!c.free || fleet.length >= c.ark.docks || !blueprints.includes(id)) return false;
  return metal >= costOf(c, id).metal && crewFor(c, id).aboard > 0;
}

export function buildShip(c: Campaign, id: string): boolean {
  if (!canBuild(c, id)) return false;
  const { state } = c,
    { sent, aboard } = crewFor(c, id);
  state.metal -= costOf(c, id).metal;
  state.crew -= sent;
  state.fleet.push({ id, crew: aboard });
  return true;
}

/**
 * How many people go into building a ship now, and how many it then flies with. Where the ark has too few for a full crew, all
 * of them go. If the blueprint takes fewer than fly with it, they count for as many more, and if it takes more, those come first.
 */
export function crewFor(c: Campaign, id: string): { sent: number; aboard: number } {
  const needs = costOf(c, id).crew,
    all = bunksOf(c, id),
    has = c.state.crew;
  if (has >= needs) return { sent: needs, aboard: all };
  const flying = Math.max(0, has - Math.max(0, needs - all));
  return { sent: has, aboard: Math.max(flying, Math.floor((all * flying) / Math.min(needs, all))) };
}

/** How many people fly in a new ship: there may be more in the ark's fleet than its blueprint says. */
export function bunksOf(c: Campaign, id: string): number {
  return builtAs(c, { id, crew: 0 }).crew;
}

/** How many people a ship of the fleet has lost. */
export function shortOf(c: Campaign, ship: FleetShip): number {
  return Math.max(0, builtAs(c, ship).crew - ship.crew);
}

/** Send people from the ark to a ship that has lost some, as many as it needs or there are. Returns how many went. */
export function fillCrew(c: Campaign, ship: FleetShip): number {
  const { state } = c;
  if (!c.free || !state.fleet.includes(ship)) return 0;
  const sent = takeFromArk(c, shortOf(c, ship));
  ship.crew += sent;
  return sent;
}

/** The same for the whole fleet, in its order: where there are too few people, those that fly first come first. */
export function fillAllCrews(c: Campaign): number {
  return c.state.fleet.reduce((sent, ship) => sent + fillCrew(c, ship), 0);
}

/** Take so many people from the ark's own, or as many as there are. Returns how many. */
export function takeFromArk(c: Campaign, wanted: number): number {
  const sent = clamp(wanted, 0, c.state.crew);
  c.state.crew -= sent;
  return sent;
}

/** Change what these ships are like. Crew for new bunks come with it, but for a ship between two rounds of a quest's, which nobody mends, and those that have no bunk any more go to the ark. */
export function changeShips(c: Campaign, ships: readonly FleetShip[], change: () => void): void {
  const had = ships.map((s) => builtAs(c, s).crew);
  change();
  for (const [i, ship] of ships.entries()) {
    const full = builtAs(c, ship).crew,
      entered = questsOf(c).some((q) => q.entered === ship),
      crew = clamp(ship.crew + (entered ? 0 : Math.max(0, full - had[i])), 1, full);
    c.state.crew += Math.max(0, ship.crew - crew);
    ship.crew = crew;
  }
}

/** The same for every ship: with another best ace, some may have fewer bunks (`sharedPerk`). */
export function allSettleIn(c: Campaign): void {
  for (const ship of allShips(c)) settleIn(c, ship);
}

/** Those of a ship's crew who have no bunk go to the ark. */
export function settleIn(c: Campaign, ship: FleetShip): void {
  const over = Math.max(0, ship.crew - builtAs(c, ship).crew);
  ship.crew -= over;
  c.state.crew += over;
}
