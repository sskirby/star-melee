// The factions of the campaign's galaxy: each holds the space around its homeworld (config/campaign.json, factions). What the
// ark does there earns their trust, and at three steps of it they share a ship, a greater one each time. What they are like in
// this campaign is in its state (`factions`); `Campaign` (src/campaign/campaign.ts) and the quests tell of what was done, and where.
//
// A campaign from before there were factions has none, and so has one whose rules name none: its homeworlds are worlds like others.

import { upgraded } from '../fight-setup/upgrades.ts';
import { hexDistance, sameHex, type Hex } from '../maths/hex.ts';
import { both, nothing } from './quests.ts';
import { makeRng, shuffled, type Rng } from '../maths/util.ts';
import type { Campaign, Outcome, Place } from './campaign.ts';
import type { CampaignConfig, CampaignFaction } from '../config/campaign-types.ts';
import type { ShipConfig } from '../config/types.ts';
import { learnBlueprint } from './blueprints.ts';
import { bunksOf } from './fleet.ts';

/** The sizes of ship that a faction shares, one at each step of trust. */
export const SIZES = ['small', 'middle', 'great'] as const;

/** How large a ship is, by the lists of the factions and the Dominion. Any other is small, and one on two lists the larger. */
export function sizeOf({ factions, sizes }: CampaignConfig, id: string): (typeof SIZES)[number] {
  const is = (size: 'middle' | 'great') =>
    sizes[size].dominion.includes(id) || factions.list.some((f) => f.ships[size].includes(id));
  if (is('great')) return 'great';
  return is('middle') ? 'middle' : 'small';
}

/** What the player reads of a ship's size, if it isn't small. */
export const sizeText = (rules: CampaignConfig, id: string): string =>
  ({ small: '', middle: 'Middle ship', great: 'Great ship' })[sizeOf(rules, id)];

/** A ship as it is in the campaign, where the larger ones are stronger than anywhere else. */
export function sized(rules: CampaignConfig, ship: ShipConfig): ShipConfig {
  const size = sizeOf(rules, ship.id);
  return size === 'small' ? ship : upgraded(ship, rules.sizes[size].multiply);
}

/** A faction of this campaign's galaxy. */
export interface FactionState {
  /** Which of the config's factions it is. */
  id: string;
  /** Where its homeworld is. */
  home: Hex;
  trust: number;
  /** The most there has been of it, if some was lost since: a step that was reached stays so. */
  most?: number;
  /** How many of the steps have brought their ship. */
  step: number;
  /** The ark has freed its homeworld, even if it was lost since. */
  freed?: true;
  /** The ark set off with it behind it (`patron` of a start): the others are slower to trust it. */
  patron?: true;
}

/** Trust of a faction (its name) that was won or lost: how much, and how much there is now. */
export interface TrustNews {
  name: string;
  by: number;
  now: number;
}

/** A step that is reached, for which the player has yet to choose the ship. */
export interface ShipPick {
  faction: CampaignFaction;
  ships: ShipConfig[];
  /** The one that is chosen also joins the fleet. */
  joins: boolean;
}

/** Sets the draw of factions apart from the campaign's others. */
const FACTION_SEED = 0xfac;

export const factionsOf = (c: Campaign): readonly FactionState[] => c.state.factions ?? [];
export const factionCard = (c: Campaign, id: string): CampaignFaction =>
  c.rules.factions.list.find((f) => f.id === id)!;

/** The faction that the ark set off with. */
export const patronOf = (c: Campaign): FactionState | undefined => factionsOf(c).find((f) => f.patron);

/** Give the homeworlds of a new map to factions, and their names with them. More worlds than there are factions stay as they are. The patron (id) is always there,
 *  a step up already: the ships that the ark sets off with are in place of the small one of that step. */
export function settleFactions(
  { factions, places: kinds }: CampaignConfig,
  places: readonly Place[],
  seed: number,
  patron?: string,
): FactionState[] {
  const rng = makeRng((seed ^ FACTION_SEED) >>> 0),
    there = rollFactions(factions.list, patron, rng);
  return places
    .filter((p) => kinds.find((k) => k.id === p.kind)!.homeworld)
    .slice(0, there.length)
    .map((p, i) => {
      const { id, homes } = there[i];
      p.name = homes[Math.floor(rng() * homes.length)];
      return {
        id,
        home: { row: p.row, col: p.col },
        ...(id === patron ? { trust: factions.steps.small, step: 1, patron: true } : { trust: 0, step: 0 }),
      };
    });
}
/** The factions in the order that they get a homeworld: the patron first. (Of those with the same id, only the first.) */
function rollFactions(list: readonly CampaignFaction[], patron: string | undefined, rng: Rng): CampaignFaction[] {
  const drawn = shuffled(
    list.filter((f, i) => list.findIndex((one) => one.id === f.id) === i),
    rng,
  );
  return [...drawn.filter((f) => f.id === patron), ...drawn.filter((f) => f.id !== patron)];
}

/** Whose space a hex is in: that of the nearest homeworld, if it is near enough. (Of two as near, the one that was placed first.) */
export function ownerOf(c: Campaign, at: Hex): FactionState | undefined {
  const far = (f: FactionState) => hexDistance(f.home, at);
  return factionsOf(c)
    .filter((f) => far(f) <= c.rules.factions.reach)
    .sort((a, b) => far(a) - far(b))[0];
}

/** Those whose space the ark has seen something of: the player knows of no others. */
export const knownFactions = (c: Campaign): FactionState[] => {
  const seen = new Set(c.hexes.filter((h) => c.isSeen(h)).map((h) => ownerOf(c, h)));
  return factionsOf(c).filter((f) => seen.has(f));
};

/** Is this the homeworld of a faction? */
export const isHome = (c: Campaign, place: Place): boolean =>
  !!c.kindOf(place).homeworld && factionsOf(c).some((f) => sameHex(f.home, place));
export const holdsHome = (c: Campaign, { home }: FactionState): boolean =>
  c.state.places.some((p) => p.ours && sameHex(p, home));

const shipsOf = (c: Campaign, f: FactionState, sizes: readonly (typeof SIZES)[number][]): ShipConfig[] => {
  const { ships } = factionCard(c, f.id);
  return sizes.flatMap((size) => ships[size]).flatMap((id) => c.ships.find((s) => s.id === id) ?? []);
};

/** The ships (ids) that plans found here are of, before any others: small and middle ones of whoever's space it is. The great ones take trust. */
export const localShips = (c: Campaign, at: Hex): string[] => {
  const f = ownerOf(c, at);
  return f ? shipsOf(c, f, ['small', 'middle']).map((s) => s.id) : [];
};

/** A step: which one, its size of ship, those there are, and what it takes: so much trust, and for a great ship a homeworld that is free. */
interface Step {
  nth: number;
  size: (typeof SIZES)[number];
  ships: ShipConfig[];
  trust: number;
  home: boolean;
}

/** The steps of a faction, but for any that a tweak has left without ships. */
function stepsOf(c: Campaign, f: FactionState): Step[] {
  const more = !f.patron && patronOf(c) ? c.rules.factions.wary : 0;
  return SIZES.map(
    (size, nth): Step => ({
      nth,
      size,
      ships: shipsOf(c, f, [size]),
      trust: c.rules.factions.steps[size] + more,
      home: size === 'great',
    }),
  ).filter((step) => step.ships.length > 0);
}
/** The next step of a faction. Null if there is none left. */
export const nextStep = (c: Campaign, f: FactionState): Step | null =>
  stepsOf(c, f).find((step) => step.nth >= f.step) ?? null;
export const hasReached = ({ trust, most = 0 }: FactionState, step: Step): boolean =>
  Math.max(trust, most) >= step.trust;

const isDue = (c: Campaign, f: FactionState, step: Step): boolean =>
  hasReached(f, step) && (!step.home || holdsHome(c, f));
/** How many of a faction's steps the player has come to, also if the ship of one is still to be chosen. */
export function stepsWon(c: Campaign, f: FactionState): number {
  const left = stepsOf(c, f).filter((step) => step.nth >= f.step),
    short = left.findIndex((step) => !isDue(c, f, step)),
    won = short < 0 ? left : left.slice(0, short);
  return won.length ? won[won.length - 1].nth + 1 : f.step;
}

/** The choice that a faction gives now, if a step is reached. The first ship joins the fleet, and so does one of ships that the ark can all build already. */
function pickFrom(c: Campaign, f: FactionState): ShipPick | null {
  const next = nextStep(c, f);
  if (!next || !isDue(c, f, next)) return null;
  const fresh = next.ships.filter((s) => !c.state.blueprints.includes(s.id));
  return { faction: factionCard(c, f.id), ships: fresh.length ? fresh : next.ships, joins: !f.step || !fresh.length };
}

/** The first ship there is to choose now. */
export function shipPick(c: Campaign): ShipPick | null {
  if (!c.canDoQuests) return null;
  for (const f of factionsOf(c)) {
    const pick = pickFrom(c, f);
    if (pick) return pick;
  }
  return null;
}

function share(c: Campaign, f: FactionState, ship: ShipConfig, joins: boolean): Outcome {
  const isNew = !c.state.blueprints.includes(ship.id);
  f.step = nextStep(c, f)!.nth + 1;
  if (isNew) learnBlueprint(c, ship.id);
  if (joins) c.state.fleet.push({ id: ship.id, crew: bunksOf(c, ship.id) });
  return { ...nothing(), blueprints: isNew ? [ship.id] : [], ...(joins ? { joined: [ship.id] } : {}) };
}

/** Go on through the steps that are reached: where there is one ship, it is theirs to give at once. */
function takeSteps(c: Campaign, f: FactionState): Outcome | null {
  const pick = pickFrom(c, f);
  if (!pick) return null;
  return pick.ships.length > 1
    ? { ...nothing(), toPick: [pick.faction.name] }
    : both(share(c, f, pick.ships[0], pick.joins), takeSteps(c, f));
}

/** Choose this ship (id). Returns what came of it, or null if it isn't one of those to choose from. */
export function pickShip(c: Campaign, id: string): Outcome | null {
  const { faction, ships, joins } = shipPick(c) ?? {},
    ship = ships?.find((s) => s.id === id);
  if (!ship) return null;
  const f = factionsOf(c).find((one) => one.id === faction!.id)!;
  return both(share(c, f, ship, joins!), takeSteps(c, f));
}

/** Win a faction's trust, or lose some of it. A step that was reached stays so. */
function trust(c: Campaign, f: FactionState | undefined, by: number): Outcome | null {
  if (!f || !by) return null;
  const was = f.trust;
  if (by < 0) f.most = Math.max(was, f.most ?? 0);
  f.trust = Math.max(0, was + by);
  return both(
    f.trust === was
      ? null
      : { ...nothing(), trust: [{ name: factionCard(c, f.id).name, by: f.trust - was, now: f.trust }] },
    by > 0 ? takeSteps(c, f) : null,
  );
}

/** A fight is won in somebody's space. (Freeing a homeworld counts by itself, and so does a quest.) */
export const wonAt = (c: Campaign, at: Hex): Outcome | null => trust(c, ownerOf(c, at), c.rules.factions.trust.fight);

/** A quest is done that this faction (id) called for. */
export const helped = (c: Campaign, id: string | undefined): Outcome | null =>
  trust(
    c,
    factionsOf(c).find((f) => f.id === id),
    c.rules.factions.trust.quest,
  );

/** A place is the ark's now. If that frees a homeworld, that is worth most the first time, and later no more than a fight, so that nobody gains by losing it. */
export function freedHome(c: Campaign, place: Place): Outcome | null {
  const f = isHome(c, place) && factionsOf(c).find((one) => sameHex(one.home, place)),
    { home, fight } = c.rules.factions.trust;
  if (!f) return null;
  const first = !f.freed;
  f.freed = true;
  return trust(c, f, first ? home : fight) ?? takeSteps(c, f);
}

/** The Dominion has taken a place back. */
export const lostHome = (c: Campaign, place: Place): Outcome | null =>
  isHome(c, place)
    ? trust(
        c,
        factionsOf(c).find((f) => sameHex(f.home, place)),
        -c.rules.factions.trust.homeLost,
      )
    : null;

/** Are these factions that a campaign with these rules could have? May throw if they are nothing like factions. */
export const factionsFit = (
  all: readonly FactionState[],
  { factions: { list } }: CampaignConfig,
  { count, onMap }: { count: (n: unknown) => boolean; onMap: (h: Hex) => boolean },
): boolean =>
  new Set(all.map((f) => f.id)).size === all.length &&
  all.every(
    (f) =>
      list.some((one) => one.id === f.id) &&
      onMap(f.home) &&
      Number.isFinite(f.trust) &&
      f.trust >= 0 &&
      (f.most === undefined || (Number.isFinite(f.most) && f.most >= 0)) &&
      count(f.step) &&
      f.step <= SIZES.length &&
      [undefined, true].includes(f.freed) &&
      [undefined, true].includes(f.patron),
  ) &&
  all.filter((f) => f.patron).length < 2;
