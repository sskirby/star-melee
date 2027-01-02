// The smugglers' market on the campaign's map (places[].options[].market in config/campaign.json): it stays where it is,
// and trading takes none of the ark's time. There are three ways to trade there. Swaps are always the same: metal for
// crew, crew for metal, and a blueprint of the ark's for one on the table. The shop has a few goods, one of each, and
// new ones every few turns. And there is one deal a turn, better or worse. What it has is rolled while the ark is there,
// and is kept in the campaign's state (`Place.market`); the words are in src/campaign/campaign-words.ts.

import { hasModsToOffer } from './ark-mods.ts';
import type { Campaign, Outcome, Place } from './campaign.ts';
import type { CampaignGoods, CampaignMarket, MarketLot } from '../config/campaign-types.ts';
import { learnBlueprint } from './blueprints.ts';
import { shipsToLearn } from './fleet.ts';
import { probesAboard } from './probes.ts';
import { nothing } from './outcome.ts';

/** Something to buy: `blueprint` is which ship (id) comes with it, and `mods` how often the player may pick a mod for the ark. */
export interface Lot {
  takes: CampaignGoods;
  gives: CampaignGoods & { probes?: number; blueprint?: string; mods?: number };
  /** The ark has bought it. */
  sold?: boolean;
}

/** What a market has now. */
export interface Stalls {
  /** The turn in which new goods come, and other blueprints are on the table. */
  next: number;
  /** Blueprints (ship ids) that it swaps for another. */
  table: { ship: string; swapped?: boolean }[];
  shop: Lot[];
  /** The deal of this turn, if it has one. */
  deal: Lot | null;
  /** Which turn that is. */
  turn: number;
}

/** Set what a market has apart from the campaign's other draws, and each from the others: the same number would put the lists in the same order. */
const SEEDS = { goods: 0x3a7, ships: 0x3b9, deals: 0xdea1, dealShips: 0xdeb3 };

/** What the config says of the market at a place, if it is one. */
const marketAt = (c: Campaign, place: Place): CampaignMarket | undefined =>
  c.kindOf(place).options.find((o) => o.market)?.market;

/** The market that the ark is at, while it can trade: also after its work for the turn, but not in a fight. */
export function marketOf(c: Campaign): { place: Place; rules: CampaignMarket; stalls: Stalls } | null {
  const place = c.here,
    rules = place && marketAt(c, place);
  return rules && place.market && c.canDoQuests ? { place, rules, stalls: place.market } : null;
}

/** Fill the market that the ark is at with what it has in this turn. */
export function openStalls(c: Campaign): void {
  const place = c.here,
    rules = place && marketAt(c, place),
    { turn } = c.state;
  if (!rules || place.market?.turn === turn) return;
  const { market } = place,
    stalls = !market || turn >= market.next ? newStalls(c, rules) : market;
  place.market = { ...stalls, deal: rollDeal(c, rules, stalls), turn };
}

/** New goods, and other blueprints on the table. There is no deal yet. */
function newStalls(c: Campaign, { shop, table }: CampaignMarket): Stalls {
  const { turn } = c.state,
    ships = newShips(c, SEEDS.ships),
    onTable = ships.splice(0, table).map((ship) => ({ ship }));
  const places = shop.goods.map((_, i) => i),
    some = c.shuffle(places, SEEDS.goods).slice(0, shop.stock);
  return {
    next: turn + shop.every,
    table: onTable,
    shop: shop.goods.filter((_, i) => some.includes(i)).flatMap((lot) => lotOf(c, lot, ships) ?? []),
    deal: null,
    turn,
  };
}

/** The deal of this turn: something else than what the shop and the table have. */
function rollDeal(c: Campaign, { deals }: CampaignMarket, { table, shop }: Stalls): Lot | null {
  const has = [...table.map((t) => t.ship), ...shop.map(({ gives }) => gives.blueprint)],
    ships = newShips(c, SEEDS.dealShips).filter((id) => !has.includes(id));
  return c.shuffle(deals, SEEDS.deals).flatMap((lot) => lotOf(c, lot, ships) ?? [])[0] ?? null;
}

const newShips = (c: Campaign, draw: number): string[] =>
  c.shuffle(
    shipsToLearn(c).map((s) => s.id),
    draw,
  );

/** What the config says of something for sale, with the ship that it is: the next of these. Null if there is none left. */
function lotOf(c: Campaign, { takes, gives: { blueprint, ...gives } }: MarketLot, ships: string[]): Lot | null {
  const ship = blueprint ? ships.shift() : undefined;
  return (blueprint && !ship) || (gives.mods && !hasModsToOffer(c))
    ? null
    : { takes: { ...takes }, gives: { ...gives, ...(ship ? { blueprint: ship } : {}) } };
}

/** Is there still something in it that the ark hasn't? It may have found the same ship elsewhere since. */
export const isOfUse = (c: Campaign, { gives: { metal, crew, probes, blueprint, mods } }: Lot): boolean =>
  !!(metal || crew || probes) ||
  (!!blueprint && !c.state.blueprints.includes(blueprint)) ||
  (!!mods && hasModsToOffer(c));

/** Can the ark pay for this? */
export const canPay = (c: Campaign, { metal = 0, crew = 0 }: CampaignGoods): boolean =>
  c.state.metal >= metal && c.state.crew >= crew;

function pay(c: Campaign, { metal = 0, crew = 0 }: CampaignGoods): void {
  c.state.metal -= metal;
  c.state.crew -= crew;
}

/** Swap metal for crew, or the other way round: one of `swaps`. */
export function swapGoods(c: Campaign, i: number): Outcome | null {
  const swap = marketOf(c)?.rules.swaps[i];
  if (!swap || !canPay(c, swap.takes)) return null;
  pay(c, swap.takes);
  return c.give(swap.gives, []);
}

export const canBuy = (c: Campaign, lot: Lot): boolean => {
  const { deal, shop } = marketOf(c)?.stalls ?? {};
  return (lot === deal || !!shop?.includes(lot)) && !lot.sold && isOfUse(c, lot) && canPay(c, lot.takes);
};

/** Buy something from the shop, or take the deal. */
export function buy(c: Campaign, lot: Lot): Outcome | null {
  if (!canBuy(c, lot)) return null;
  const { probes = 0, blueprint: ship, ...goods } = lot.gives,
    blueprint = ship && !c.state.blueprints.includes(ship) ? ship : undefined;
  pay(c, lot.takes);
  lot.sold = true;
  const came = c.give(goods, []);
  if (blueprint) learnBlueprint(c, blueprint);
  if (probes)
    c.state.probes = {
      ...probesAboard(c),
      left: probesAboard(c).left + probes,
      extra: (probesAboard(c).extra ?? 0) + probes,
    };
  return { ...came, ...(blueprint ? { blueprints: [blueprint] } : {}), ...(probes ? { probes } : {}) };
}

/** The blueprints on the table that the ark can still have. */
export const onTheTable = (c: Campaign): string[] =>
  (marketOf(c)?.stalls.table ?? [])
    .filter((t) => !t.swapped && !c.state.blueprints.includes(t.ship))
    .map((t) => t.ship);
/** Can this blueprint of the ark's go for one of those? */
export const canSwapPlans = (c: Campaign, wanted: string, mine: string): boolean =>
  onTheTable(c).includes(wanted) && c.state.blueprints.includes(mine);

/** Give a blueprint away for one on the table. Ships of the fleet that were built from it stay as they are. */
export function swapPlans(c: Campaign, wanted: string, mine: string): Outcome | null {
  if (!canSwapPlans(c, wanted, mine)) return null;
  const { stalls } = marketOf(c)!,
    { state } = c;
  stalls.table.find((t) => t.ship === wanted)!.swapped = true;
  state.blueprints = state.blueprints.filter((id) => id !== mine);
  learnBlueprint(c, wanted);
  return { ...nothing(), blueprints: [wanted], swapped: mine };
}

/** Is this what a market could have under these rules? May throw if it is nothing like it. */
export function stallsFit(
  s: Stalls,
  {
    count,
    amount,
    shipIds,
  }: { count(n: unknown): boolean; amount(n: unknown): boolean; shipIds(ids: string[]): boolean },
): boolean {
  const goods = ({ metal = 0, crew = 0 }: CampaignGoods) => amount(metal) && amount(crew);
  const lot = ({ takes, gives, sold }: Lot) =>
    goods(takes) &&
    goods(gives) &&
    count(gives.probes ?? 0) &&
    shipIds(gives.blueprint === undefined ? [] : [gives.blueprint]) &&
    count(gives.mods ?? 0) &&
    [undefined, true].includes(sold);
  return (
    count(s.next) &&
    count(s.turn) &&
    shipIds(s.table.map((t) => t.ship)) &&
    s.table.every((t) => [undefined, true].includes(t.swapped)) &&
    s.shop.every(lot) &&
    (s.deal === null || lot(s.deal))
  );
}
