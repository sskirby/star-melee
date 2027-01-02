// Adding one set of tweaks to another, as the import of a friend's file does: what only one of them changes is kept, and
// what both changed, each to something else, is a clash, for the player to settle.

import { diffPatch, sameJson } from './merge-patch.ts';
import { isListByName, withListsByName } from './list-tweaks.ts';
import type { Json, TweakFiles } from './types.ts';
import { isObject } from '../maths/util.ts';

export type Side = 'mine' | 'theirs';

/** What each of the two sets makes of the same place. */
interface Versions {
  path: string;
  /** Where it is in the file, such as `physics.gravitationalConstant`. Empty: the whole file. */
  field: string;
  /** What each makes of it: null if it takes it out. */
  mine: Json;
  theirs: Json;
}

/** Something that both sets changed, each to something else. */
export type Clash = Versions;

/** Whose version counts in a clash, and the clashes met so far. */
interface Settling {
  winner: Side;
  clashes: Clash[];
}

/** Both sets of tweaks as one. `shippedFile`: a file as the game has it, null if it has none. `clashes`: what the `winner` had to settle. */
export function addTweaks(
  mine: TweakFiles,
  theirs: TweakFiles,
  { winner, shippedFile }: { winner: Side; shippedFile: (path: string) => Json },
): { files: TweakFiles; clashes: Clash[] } {
  const files = { ...mine },
    settling: Settling = { winner, clashes: [] };
  for (const [path, patch] of Object.entries(theirs)) {
    const file = { path, field: '', mine: mine[path], theirs: patch };
    if (Object.hasOwn(mine, path)) files[path] = addChanges(file, withListsByName(path, shippedFile(path)), settling);
    else files[path] = patch;
  }
  return { files: structuredClone(files), clashes: settling.clashes };
}

/** Two changes of the same thing as one: field by field if they can be, or else one of them whole. `shipped`: that thing as the game has it. */
function addChanges(versions: Versions, shipped: Json, settling: Settling): Json {
  return canMix(versions, shipped) ? mix(versions, shipped, settling) : pickAndNoteClash(versions, settling);
}

/** Not something that each of them made anew, such as a ship, nor an ability that they make different types of: its fields are for one type. */
const canMix = ({ mine, theirs }: Versions, shipped: Json): boolean =>
  isObject(shipped) && isObject(mine) && isObject(theirs) && sameJson(mine.type, theirs.type);

function mix({ path, field, mine, theirs }: Versions, shipped: Json, settling: Settling): Json {
  const both = { ...mine },
    isList = isListByName(mine) && isListByName(theirs);
  for (const [key, value] of Object.entries(theirs)) {
    if (key === '__proto__') continue; // see deepMerge
    const inside = { path, field: field ? `${field}.${key}` : key, mine: mine[key], theirs: value };
    const shippedInside = Object.hasOwn(shipped, key) ? shipped[key] : undefined;
    if (isList && key === 'order' && mine.order && sameOrder(mine.order, value as string[])) continue; // (mine will do)
    both[key] = Object.hasOwn(mine, key) ? addChanges(inside, shippedInside, settling) : value;
  }
  return both;
}

/** The winner's version. That is a clash, unless they are the same (but for the order of their fields). */
function pickAndNoteClash(versions: Versions, { winner, clashes }: Settling): Json {
  if (diffPatch(versions.mine, versions.theirs) !== undefined) clashes.push(versions);
  return versions[winner];
}

/** Do they put the entries of a list in the same order? Those that only one of them has don't count: they would come last in the other's. */
const sameOrder = (mine: string[], theirs: string[]): boolean => sameJson(shared(mine, theirs), shared(theirs, mine));

/** Those of `names` that are in `others` too. */
const shared = (names: string[], others: string[]): string[] => names.filter((name) => others.includes(name));
