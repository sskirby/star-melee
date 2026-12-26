// The smugglers' market on the campaign's map (places[].options[].market in config/campaign.json): it stays where it is,
// and trading takes none of the ark's time. There are three ways to trade there. Swaps are always the same: metal for
// crew, crew for metal, and a blueprint of the ark's for one on the table. The shop has a few goods, one of each, and
// new ones every few turns. And there is one deal a turn, better or worse. What it has is drawn while the ark is there,
// and is kept in the campaign's state (`Place.market`); the words are in src/campaign-words.ts.

import { both, nothing } from './quests.ts';
import type { Campaign, Outcome, Place } from './campaign.ts';
import type { CampaignGoods, CampaignMarket, MarketLot } from './types.ts';

/** Something to buy: `blueprint` and `refit` are which ship and which part of the ark (ids) come with it. */
export interface Lot {
  takes: CampaignGoods;
  gives: CampaignGoods & { probes?: number; blueprint?: string; refit?: string };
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
const SEEDS = { goods: 0x3a7, ships: 0x3b9, parts: 0x3cd, deals: 0xdea1, dealShips: 0xdeb3, dealParts: 0xdec7 };

/** The market that the ark is at, while it can trade: also after its work for the turn, but not in a battle. */
export function marketOf(c: Campaign): { place: Place; rules: CampaignMarket; stalls: Stalls } | null {
  const place = c.here, rules = place && c.kindOf(place).options.find((o) => o.market)?.market;
  return rules && place.market && c.canDoQuests ? { place, rules, stalls: place.market } : null;
}

/** Fill the market that the ark is at with what it has in this turn. */
export function openStalls(c: Campaign): void {
  const place = c.here, rules = place && c.kindOf(place).options.find((o) => o.market)?.market, { turn } = c.state;
  if (!rules || place.market?.turn === turn) return;
  let stalls = place.market;
  if (!stalls || turn >= stalls.next) {
    const ships = newShips(c, SEEDS.ships), parts = newParts(c, SEEDS.parts), table = ships.splice(0, rules.table).map((ship) => ({ ship }));
    const some = c.shuffle(rules.shop.goods.map((_, i) => i), SEEDS.goods).slice(0, rules.shop.stock);
    stalls = { next: turn + rules.shop.every, table, shop: rules.shop.goods.filter((_, i) => some.includes(i)).flatMap((lot) => lotOf(lot, ships, parts) ?? []), deal: null, turn };
  }
  // (Something else than what the shop and the table have.)
  const has = [...stalls.table.map((t) => t.ship), ...stalls.shop.flatMap(({ gives }) => [gives.blueprint, gives.refit])], other = (ids: string[]) => ids.filter((id) => !has.includes(id));
  const ships = other(newShips(c, SEEDS.dealShips)), parts = other(newParts(c, SEEDS.dealParts));
  const [deal = null] = c.shuffle(rules.deals, SEEDS.deals).flatMap((lot) => lotOf(lot, ships, parts) ?? []);
  place.market = { ...stalls, deal, turn };
}

const newShips = (c: Campaign, draw: number): string[] => c.shuffle(c.newShips().map((s) => s.id), draw);
/** (Not those that it has the plans of: it can build them for less.) */
const newParts = (c: Campaign, draw: number): string[] => c.shuffle(c.rules.refits.filter((r) => r.rare && c.lacksPart(r.id) && !c.state.plans?.includes(r.id)).map((r) => r.id), draw);

/** What the config says of something for sale, with the ship and the part that it is: the next of these. Null if there is none left. */
function lotOf({ takes, gives: { blueprint, refit, ...gives } }: MarketLot, ships: string[], parts: string[]): Lot | null {
  const ship = blueprint ? ships.shift() : undefined, part = refit ? parts.shift() : undefined;
  return (blueprint && !ship) || (refit && !part) ? null : { takes: { ...takes }, gives: { ...gives, ...(ship ? { blueprint: ship } : {}), ...(part ? { refit: part } : {}) } };
}

/** Is there still something in it that the ark hasn't? It may have found the same ship or part elsewhere since. */
export const isOfUse = (c: Campaign, { gives: { metal, crew, probes, blueprint, refit } }: Lot): boolean => !!(metal || crew || probes) || (!!blueprint && !c.state.blueprints.includes(blueprint)) || (!!refit && c.lacksPart(refit));

/** Can the ark pay for this? */
export const canPay = (c: Campaign, { metal = 0, crew = 0 }: CampaignGoods): boolean => c.state.metal >= metal && c.state.crew >= crew;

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
  const { probes = 0, blueprint: ship, refit: part, ...goods } = lot.gives, blueprint = ship && !c.state.blueprints.includes(ship) ? ship : undefined, refit = part && c.lacksPart(part) ? part : undefined;
  pay(c, lot.takes);
  lot.sold = true;
  const came = c.give(goods, []);
  if (blueprint) c.learnFrom(blueprint);
  if (probes) c.state.probes = { ...c.probes, left: c.probes.left + probes, extra: (c.probes.extra ?? 0) + probes };
  return both({ ...came, ...(blueprint ? { blueprints: [blueprint] } : {}), ...(probes ? { probes } : {}) }, refit ? c.fitPart(refit) : null);
}

/** The blueprints on the table that the ark can still have. */
export const onTheTable = (c: Campaign): string[] => (marketOf(c)?.stalls.table ?? []).filter((t) => !t.swapped && !c.state.blueprints.includes(t.ship)).map((t) => t.ship);
/** Can this blueprint of the ark's go for one of those? */
export const canSwapPlans = (c: Campaign, wanted: string, mine: string): boolean => onTheTable(c).includes(wanted) && c.state.blueprints.includes(mine);

/** Give a blueprint away for one on the table. Ships of the fleet that were built from it stay as they are. */
export function swapPlans(c: Campaign, wanted: string, mine: string): Outcome | null {
  if (!canSwapPlans(c, wanted, mine)) return null;
  const { stalls } = marketOf(c)!, { state } = c;
  stalls.table.find((t) => t.ship === wanted)!.swapped = true;
  state.blueprints = state.blueprints.filter((id) => id !== mine);
  c.learnFrom(wanted);
  return { ...nothing(), blueprints: [wanted], swapped: mine };
}

/** Is this what a market could have under these rules? May throw if it is nothing like it. */
export function stallsFit(s: Stalls, { count, amount, shipIds, partIds }: { count(n: unknown): boolean; amount(n: unknown): boolean; shipIds(ids: string[]): boolean; partIds(ids: string[]): boolean }): boolean {
  const goods = ({ metal = 0, crew = 0 }: CampaignGoods) => amount(metal) && amount(crew);
  const lot = ({ takes, gives, sold }: Lot) => goods(takes) && goods(gives) && count(gives.probes ?? 0) && shipIds(gives.blueprint === undefined ? [] : [gives.blueprint]) && partIds(gives.refit === undefined ? [] : [gives.refit]) && [undefined, true].includes(sold);
  return count(s.next) && count(s.turn) && shipIds(s.table.map((t) => t.ship)) && s.table.every((t) => [undefined, true].includes(t.swapped)) && s.shop.every(lot) && (s.deal === null || lot(s.deal));
}
