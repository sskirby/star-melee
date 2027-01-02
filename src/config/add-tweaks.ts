// Adding one set of tweaks to another, as the import of a friend's file does: what only one of them changes is kept, and
// what both changed, each to something else, is a clash, for the player to settle.

import { diffPatch, sameJson } from './merge-patch.ts';
import { isListChange, withListsByName } from './list-tweaks.ts';
import type { Json, TweakFiles } from './types.ts';
import { isObject } from '../maths/util.ts';

export type Side = 'mine' | 'theirs';

/** What each of the two sets makes of the same place. */
interface Versions {
  path: string;
  /** Where it is in the file, such as `physics.gravitationalConstant`, or `upgrades.reactor.limit` in a list by name. Empty: the whole file. */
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
  if (isListChange(versions.mine) && isListChange(versions.theirs)) return addListChanges(versions, shipped, settling);
  return canMix(versions, shipped) ? mix(versions, shipped, settling) : pickAndNoteClash(versions, settling);
}

/** Not something that each of them made anew, such as a ship, nor an ability that they make different types of: its fields are for one type. */
const canMix = ({ mine, theirs }: Versions, shipped: Json): boolean =>
  isObject(shipped) && isObject(mine) && isObject(theirs) && sameJson(mine.type, theirs.type);

function mix({ path, field, mine, theirs }: Versions, shipped: Json, settling: Settling): Json {
  const both = { ...mine };
  for (const [key, value] of Object.entries(theirs)) {
    if (key === '__proto__') continue; // see deepMerge
    const inside = { path, field: field ? `${field}.${key}` : key, mine: mine[key], theirs: value };
    const shippedInside = Object.hasOwn(shipped, key) ? shipped[key] : undefined;
    both[key] = Object.hasOwn(mine, key) ? addChanges(inside, shippedInside, settling) : value;
  }
  return both;
}

/** The winner's version. That is a clash, unless they are the same (but for the order of their fields). */
function pickAndNoteClash(versions: Versions, { winner, clashes }: Settling): Json {
  if (diffPatch(versions.mine, versions.theirs) !== undefined) clashes.push(versions);
  return versions[winner];
}

/** What both did to a list: entry by entry, and the order that either gave it. */
function addListChanges(versions: Versions, shipped: Json, settling: Settling): Json {
  const { mine, theirs } = versions;
  const of = (what: 'entries' | 'order') => ({ ...versions, mine: mine[what], theirs: theirs[what] });
  const entries = mine.entries && theirs.entries && mix(of('entries'), shipped?.entries ?? {}, settling),
    order = mine.order && theirs.order && pickOrderAndNoteClash(of('order'), settling);
  return { ...theirs, ...mine, ...(entries && { entries }), ...(order && { order }) };
}

/** Two orders clash only over the entries that both have: any other comes last. */
function pickOrderAndNoteClash(versions: Versions, settling: Settling): string[] {
  const { field, mine, theirs } = versions;
  if (sameJson(shared(mine, theirs), shared(theirs, mine))) return mine;
  return pickAndNoteClash({ ...versions, field: `${field} (order)` }, settling);
}

/** Those of `names` that are in `others` too. */
function shared(names: string[], others: string[]): string[] {
  const those = new Set(others);
  return names.filter((name) => those.has(name));
}
