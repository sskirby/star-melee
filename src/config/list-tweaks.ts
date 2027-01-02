// Lists that grow as the game does (its ships, quests, ark mods, places, upgrades...), laid out by the names of their entries while
// tweaks are made, applied or compared. So a tweak to one says what the player did to each entry, and what a later release adds to
// the list, or changes in an entry that they left alone, reaches them too. Any other list is kept whole, as in any JSON Merge Patch.

import { sameJson } from './merge-patch.ts';
import type { Json } from './types.ts';
import { isObject, lookUp } from '../maths/util.ts';

/** In each file, where these lists are, and the field that names an entry. Empty: an entry is its own name. The game never names one with a number, as an object puts those first. */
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

/** Such a list as tweaks see it. A tweak has the same of what it changes, and null for an entry that it takes out. */
interface ListByName {
  entries?: Record<string, Json>;
  /** The names of all entries of the list as it was saved, if they were moved about. An entry that isn't in it comes last. */
  order?: string[];
}

/** Whether it is a list by name, and nothing else: a slip in a tweak written by hand must not go unnoticed. */
export const isListByName = (v: Json): v is ListByName =>
  isObject(v) &&
  Object.entries(v).every(([key, value]) =>
    key === 'entries' ? isObject(value) : key === 'order' && Array.isArray(value),
  );

/** The config file at `path` with its lists by name. */
export const withListsByName = (path: string, file: Json): Json =>
  replaceLists(path, file, (list, nameField) =>
    isNamedList(list, nameField) ? { entries: entriesByName(list, nameField) } : list,
  );

/** The same for what a player made of that file, of which the game has `base`: with the order of the lists whose entries they moved about. */
export const withEditedListsByName = (path: string, base: Json, edited: Json): Json =>
  replaceLists(path, edited, (list, nameField, at) => {
    const shipped = valueAt(base, at);
    if (!isNamedList(shipped, nameField) || !isNamedList(list, nameField)) return list;
    const entries = entriesByName(list, nameField),
      order = list.map((entry) => nameOf(entry, nameField));
    return sameJson(unmovedOrder(entriesByName(shipped, nameField), entries), order) ? { entries } : { entries, order };
  });

/** The config file at `path` with its lists as the game reads them. What is no list by name stays, for the checks to refuse if it's no list either. */
export const withPlainLists = (path: string, file: Json): Json =>
  replaceLists(path, file, (list, nameField) => (isListByName(list) ? plainList(list, nameField) : list));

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

/** A list whose entries all have a name of their own? */
function isNamedList(list: Json, nameField: string): list is Json[] {
  if (!Array.isArray(list)) return false;
  const names = list.map((entry) => nameOf(entry, nameField));
  return names.every((name) => typeof name === 'string') && new Set(names).size === names.length;
}

const entriesByName = (list: Json[], nameField: string): Record<string, Json> =>
  Object.fromEntries(list.map((entry) => [nameOf(entry, nameField), entry]));

/** The names of the entries of an edited list in the order that they have if the tweak says nothing of it: the game's first. */
const unmovedOrder = (shipped: Record<string, Json>, edited: Record<string, Json>): string[] =>
  Object.keys({ ...shipped, ...edited }).filter((name) => Object.hasOwn(edited, name));

function plainList({ entries = {}, order = [] }: ListByName, nameField: string): Json[] {
  const place = new Map(order.map((name, i) => [name, i])),
    at = (name: string) => place.get(name) ?? place.size;
  return Object.entries(entries)
    .filter(([, entry]) => !isLeftover(entry, nameField))
    .sort(([a], [b]) => at(a) - at(b))
    .map(([, entry]) => entry);
}

/** What a tweak changed in an entry that the game no longer has: it doesn't say its name, as that wasn't changed. */
const isLeftover = (entry: Json, nameField: string): boolean =>
  nameField !== '' && isObject(entry) && !Object.hasOwn(entry, nameField);
