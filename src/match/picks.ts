// What the duel picker lists: Random and every ship, in the order and with the filter a player chose
// for their list. It has a file of its own because online.ts needs it as well as the menu, and that
// also runs in Node, for its unit tests, where the menu (ui.tsx) can't. No DOM in here.
//
// Only a list on screen is sorted, never `config.ships`: online play, replays and mods go by that order.

import type { ShipConfig } from '../config/types.ts';
import { RANDOM_SHIP } from '../config/reserved-ids.ts';

/** What a ship list can be sorted by. */
export const SHIP_SORTS = ['score', 'name'] as const;
export type ShipSort = (typeof SHIP_SORTS)[number];
export const isShipSort = (v: unknown): v is ShipSort => SHIP_SORTS.includes(v as ShipSort);

const byName = (a: ShipConfig, b: ShipConfig) => a.name.localeCompare(b.name);
const ORDER: Record<ShipSort, (a: ShipConfig, b: ShipConfig) => number> = {
  score: (a, b) => a.score - b.score || byName(a, b),
  name: byName,
};

/** A text's words, without capitals or accents. */
const wordsOf = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Does every word typed begin a word of this text? ("dom" finds a Dominion, but not a kingdom.) */
function matches(text: string, filter: string): boolean {
  const words = wordsOf(text);
  return wordsOf(filter).every((typed) => words.some((w) => w.startsWith(typed)));
}

/** Does this filter leave anything out? Not with spaces or punctuation alone. */
export const isFilter = (filter: string): boolean => wordsOf(filter).length > 0;

/**
 * The ids a duel list shows, top to bottom: Random, then the ships, as sorted. A filter looks at names, roles and
 * abilities, and puts Random last, as Enter picks the first one found: "ra" is for a Ravager.
 */
export function listShips(ships: readonly ShipConfig[], { sort, filter }: { sort: ShipSort; filter: string }): string[] {
  const abilities = (s: ShipConfig) => [s.primary, s.secondary].map((ab) => ab?.name ?? ab?.type);
  const random = matches('Random', filter) ? [RANDOM_SHIP] : [];
  const found = ships.filter((s) => matches([s.name, s.role, ...abilities(s)].join(' '), filter)).sort(ORDER[sort]).map((s) => s.id);
  return isFilter(filter) ? [...found, ...random] : [...random, ...found];
}

/** The pick one step down the list (`dir` 1) or up it (-1), round the ends. From a pick that the filter hides, down goes to the top and up to the bottom. */
export function stepPick(ids: readonly string[], from: string, dir: 1 | -1): string {
  if (!ids.length) return from;
  const at = ids.indexOf(from);
  if (at < 0) return dir > 0 ? ids[0] : ids[ids.length - 1];
  return ids[(at + dir + ids.length) % ids.length];
}
