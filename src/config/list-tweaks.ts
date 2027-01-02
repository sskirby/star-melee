// Lists that grow as the game does (its ships, quests, ark mods, places, upgrades...), laid out by the names of their entries while
// tweaks are made, applied or compared. So a tweak to one says what the player did to each entry, and what a later release adds to
// the list, or changes in an entry that they left alone, reaches them too. Any other list is kept whole, as in any JSON Merge Patch.

import { sameJson } from './merge-patch.ts';
import type { Json } from './types.ts';
import { isObject, lookUp } from '../maths/util.ts';

/**
 * In each file, where these lists are, and the field that names an entry. Empty: an entry is its own name. The game never names
 * one with a number, as an object puts those first. (`arkMods.pairs` grows too, but its entries have no name: it is kept whole.)
 */
export const NAMED_LISTS: Record<string, Record<string, string>> = {
  'config/ships/index.json': { ships: '' },
  'config/game.json': { 'variety.centralBodyTypes': 'type', 'powerUps.kinds': 'name', arenaRules: 'id' },
  'config/gauntlet.json': { missions: 'id', upgrades: 'id' },
  'config/missions.json': { list: 'id' },
  'config/campaign.json': {
    starts: 'id',
    terrain: 'id',
    'blueprints.upgrades': '',
    'blueprints.rare': '',
    improvements: 'id',
    'arkMods.list': 'id',
    'aces.names': '',
    'aces.perks': '',
    'quests.oddities': 'name',
    'quests.list': 'id',
    dominion: '',
    'sizes.middle.dominion': '',
    'sizes.great.dominion': '',
    'factions.list': 'id',
    places: 'id',
  },
};

/** What a tweak has in place of such a list: what was done to it. */
interface ListChange {
  /** By name: a whole entry of the player's own, what changed in one of the game's (a merge patch), or null for one that was taken out. */
  entries?: Record<string, Json>;
  /** The names of all entries of the list as it was saved, if they were moved about. An entry that isn't in it comes last. */
  order?: string[];
}

/** Whether it says what to do to a list, and nothing else: a slip in a tweak written by hand must not go unnoticed. */
export const isListChange = (v: Json): v is ListChange =>
  isObject(v) &&
  Object.keys(v).length > 0 &&
  Object.entries(v).every(([key, value]) =>
    key === 'entries' ? isObject(value) : key === 'order' && Array.isArray(value),
  );

/** The config file at `path`, as the game ships it, with its lists by name. */
export const withListsByName = (path: string, shipped: Json): Json =>
  replaceLists(path, shipped, (list, nameField) =>
    hasUniqueNames(list, nameField) ? { entries: entriesByName(list, nameField) } : list,
  );

/** The same, but only with the lists that the tweak changes by name, and without the entries that it has whole: those are the player's own, though the game now has one of that name too. */
export const withChangedListsByName = (path: string, shipped: Json, tweak: Json): Json =>
  replaceLists(path, shipped, (list, nameField, at) => {
    const change = valueAt(tweak, at);
    if (!isListChange(change) || !hasUniqueNames(list, nameField)) return list;
    const own = (entry: Json) => saysItsName(change.entries?.[nameOf(entry, nameField)], nameField);
    return {
      entries: entriesByName(
        list.filter((entry) => !own(entry)),
        nameField,
      ),
    };
  });

/** The file as the game ships it and as a player made it, to compare: with the lists by name that are named in both, and the order of those whose entries were moved about. */
export function bothWithListsByName(path: string, shipped: Json, edited: Json): { shipped: Json; edited: Json } {
  const layOut = (file: Json, entriesOf: (was: Json[], is: Json[], nameField: string) => ListChange) =>
    replaceLists(path, file, (list, nameField, at) => {
      const was = valueAt(shipped, at),
        is = valueAt(edited, at);
      return hasUniqueNames(was, nameField) && hasUniqueNames(is, nameField) ? entriesOf(was, is, nameField) : list;
    });
  return {
    shipped: layOut(shipped, (was, _is, nameField) => ({ entries: entriesByName(was, nameField) })),
    edited: layOut(edited, entriesInOrder),
  };
}

/** The entries of an edited list, and their order if that isn't the one they have when the tweak says nothing of it: the game's first. */
function entriesInOrder(shipped: Json[], edited: Json[], nameField: string): ListChange {
  const entries = entriesByName(edited, nameField),
    order = edited.map((entry) => nameOf(entry, nameField)),
    unmoved = Object.keys({ ...entriesByName(shipped, nameField), ...entries }).filter((name) =>
      Object.hasOwn(entries, name),
    );
  return sameJson(unmoved, order) ? { entries } : { entries, order };
}

/** The config file at `path` with its lists as the game reads them. What doesn't say what to do to a list stays, for the checks to refuse if it's no list either. */
export const withPlainLists = (path: string, file: Json): Json =>
  replaceLists(path, file, (list, nameField) => (isListChange(list) ? plainList(list, nameField) : list));

/** The entries that a tweak changes or takes out though the game has none of that name, such as `upgrades: reactorr`. They do nothing. */
export const unknownEntries = (path: string, shipped: Json, tweak: Json): string[] =>
  Object.entries(lookUp(NAMED_LISTS, path) ?? {}).flatMap(([at, nameField]) => {
    const list = valueAt(shipped, at),
      change = valueAt(tweak, at);
    if (!hasUniqueNames(list, nameField) || !isListChange(change)) return [];
    const known = entriesByName(list, nameField);
    return Object.entries(change.entries ?? {})
      .filter(([name, entry]) => !Object.hasOwn(known, name) && (entry === null || isLeftover(entry, nameField)))
      .map(([name]) => `${at}: ${name}`);
  });

/** Put something else in place of each of these lists that the file has. */
function replaceLists(path: string, file: Json, replace: (list: Json, nameField: string, at: string) => Json): Json {
  return Object.entries(lookUp(NAMED_LISTS, path) ?? {}).reduce((changed, [at, nameField]) => {
    const list = valueAt(changed, at);
    return list === undefined ? changed : withValueAt(changed, at.split('.'), replace(list, nameField, at));
  }, file);
}

/** The value at a dotted path. Undefined if there is none. */
const valueAt = (file: Json, at: string): Json =>
  at.split('.').reduce((v: Json, key) => (isObject(v) && Object.hasOwn(v, key) ? v[key] : undefined), file);

/** A copy of `file` with this value at a path that it has. */
function withValueAt(file: Json, [key, ...rest]: string[], value: Json): Json {
  return { ...file, [key]: rest.length ? withValueAt(file[key], rest, value) : value };
}

const nameOf = (entry: Json, nameField: string): Json => (nameField ? entry?.[nameField] : entry);

/** A list whose entries all have a name of their own? (Not `__proto__`, which merge patches leave out.) */
function hasUniqueNames(list: Json, nameField: string): list is Json[] {
  if (!Array.isArray(list)) return false;
  const names = list.map((entry) => nameOf(entry, nameField));
  return (
    names.every((name) => typeof name === 'string' && name !== '__proto__') && new Set(names).size === names.length
  );
}

const entriesByName = (list: Json[], nameField: string): Record<string, Json> =>
  Object.fromEntries(list.map((entry) => [nameOf(entry, nameField), entry]));

function plainList({ entries = {}, order = [] }: ListChange, nameField: string): Json[] {
  const place = new Map(order.map((name, i) => [name, i])),
    at = (name: string) => place.get(name) ?? place.size;
  return Object.entries(entries)
    .filter(([, entry]) => !isLeftover(entry, nameField))
    .sort(([a], [b]) => at(a) - at(b))
    .map(([, entry]) => entry);
}

/** What a tweak changed in an entry that the game doesn't have (any more)? */
const isLeftover = (entry: Json, nameField: string): boolean => isObject(entry) && !saysItsName(entry, nameField);

/** Is it an entry of the player's own? What only changes one of the game's doesn't say its name, as that stayed the same. */
const saysItsName = (entry: Json, nameField: string): boolean =>
  nameField ? isObject(entry) && Object.hasOwn(entry, nameField) : typeof entry === 'string';
