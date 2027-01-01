// Adding one set of tweaks to another, as the import of a friend's file does: what only one of them changes is kept, and
// what both changed, each to something else, is a clash, for the player to settle.

import { sameJson } from './merge-patch.ts';
import { isShipListChange, SHIP_LIST, type ShipListChange } from './tweaks.ts';
import type { Json, TweakFiles } from './types.ts';
import { isObject } from '../maths/util.ts';

export type Side = 'mine' | 'theirs';

/** Something that both sets of tweaks changed, each to something else. */
export interface Clash {
  path: string;
  /** Where it is in the file, such as `physics.gravity`. Empty: the whole file, which is a ship that the game doesn't have. */
  field: string;
  /** What each makes of it: null if it takes it out. */
  mine: Json;
  theirs: Json;
}

/** What adding tweaks goes by: whose count where both changed the same, and whether the game itself has a file. */
interface Rules {
  winner: Side;
  isShipped: (path: string) => boolean;
}

/** Both sets of tweaks as one. `clashes`: what the `winner` had to settle. */
export function addTweaks(mine: TweakFiles, theirs: TweakFiles, rules: Rules): { files: TweakFiles; clashes: Clash[] } {
  const files = { ...mine },
    clashes: Clash[] = [];
  for (const [path, patch] of Object.entries(theirs)) {
    if (!Object.hasOwn(mine, path)) {
      files[path] = patch;
      continue;
    }
    const file = { path, field: '', mine: mine[path], theirs: patch };
    if (path === SHIP_LIST) files[path] = addShipLists(file, rules.winner, clashes);
    else files[path] = (rules.isShipped(path) ? addPatches : pick)(file, rules.winner, clashes);
  }
  return { files: structuredClone(files), clashes };
}

/** Two patches of the same object as one, field by field. */
function addPatches({ path, field, mine, theirs }: Clash, winner: Side, clashes: Clash[]): Json {
  const both = { ...mine };
  for (const [key, value] of Object.entries(theirs)) {
    if (key === '__proto__') continue; // see deepMerge
    const inside = { path, field: field ? `${field}.${key}` : key, mine: mine[key], theirs: value };
    if (!Object.hasOwn(mine, key)) both[key] = value;
    else if (goTogether(mine[key], value)) both[key] = addPatches(inside, winner, clashes);
    else both[key] = pick(inside, winner, clashes);
  }
  return both;
}

/** Can they be added field by field? Not if they make it another type of ability each, or only one does: its fields are for that type. */
const goTogether = (mine: Json, theirs: Json): boolean =>
  isObject(mine) && isObject(theirs) && sameJson(mine.type, theirs.type);

/** What counts of something that is only taken whole. */
function pick(clash: Clash, winner: Side, clashes: Clash[]): Json {
  if (!sameJson(clash.mine, clash.theirs)) clashes.push(clash);
  return clash[winner];
}

/** The ships that either adds are added, and those that either takes off are off. (The game doesn't have the former, and has the latter, so these never clash.) */
function addShipLists(file: Clash, winner: Side, clashes: Clash[]): Json {
  const mine = file.mine.ships,
    theirs = file.theirs.ships;
  if (!isShipListChange(mine) || !isShipListChange(theirs)) return pick(file, winner, clashes); // (written by hand)
  const added = union(mine.added, theirs.added),
    removed = union(mine.removed, theirs.removed),
    order = { mine, theirs }[winner].order ?? mine.order ?? theirs.order;
  const ships: ShipListChange = {
    ...(added.length && { added }),
    ...(removed.length && { removed }),
    ...(order && { order }),
  };
  return { ...file.theirs, ...file.mine, ships };
}

const union = (a: string[] = [], b: string[] = []): string[] => [...new Set([...a, ...b])];
