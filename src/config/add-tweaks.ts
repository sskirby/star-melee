// Adding one set of tweaks to another, as the import of a friend's file does: what only one of them changes is kept, and
// what both changed, each to something else, is a conflict, for the player to pick a side in.

import { diffPatch, mergePatch, sameJson } from './merge-patch.ts';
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
export interface Conflict extends Versions {
  /** What the game has there. Null if nothing. */
  shipped: Json;
}

/** Whose version counts in each conflict, and the conflicts met so far. */
interface Settling {
  sideIn: (conflict: Conflict) => Side;
  conflicts: Conflict[];
}

/** Both sets of tweaks as one. `shippedFile`: a file as the game has it, null if it has none. `conflicts`: all that `sideIn` was asked about. */
export function addTweaks(
  mine: TweakFiles,
  theirs: TweakFiles,
  { sideIn, shippedFile }: { sideIn: Settling['sideIn']; shippedFile: (path: string) => Json },
): { files: TweakFiles; conflicts: Conflict[] } {
  const files = { ...mine },
    settling: Settling = { sideIn, conflicts: [] };
  for (const [path, patch] of Object.entries(theirs)) {
    const file = { path, field: '', mine: mine[path], theirs: patch };
    if (Object.hasOwn(mine, path)) files[path] = addChanges(file, withListsByName(path, shippedFile(path)), settling);
    else files[path] = patch;
  }
  return { files: structuredClone(files), conflicts: settling.conflicts };
}

/** Two changes of the same thing as one: field by field if they can be, or else one of them whole. `shipped`: that thing as the game has it. */
function addChanges(versions: Versions, shipped: Json, settling: Settling): Json {
  if (isListChange(versions.mine) && isListChange(versions.theirs)) return addListChanges(versions, shipped, settling);
  return canMix(versions, shipped)
    ? mix(versions, shipped, settling)
    : pickAndNoteConflict({ ...versions, shipped: shipped ?? null }, settling);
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

/** What a side's version comes to, put into what the game has there. Undefined if it takes that out. */
export const outcome = ({ shipped, ...versions }: Conflict, side: Side): Json =>
  versions[side] === null ? undefined : mergePatch(shipped, versions[side]);

/** The version of the side that counts. That is a conflict, unless they come to the same (but for the order of their fields). */
function pickAndNoteConflict(conflict: Conflict, { sideIn, conflicts }: Settling): Json {
  if (diffPatch(outcome(conflict, 'mine'), outcome(conflict, 'theirs')) === undefined) return conflict.mine;
  conflicts.push(conflict);
  return conflict[sideIn(conflict)];
}

/** What both did to a list: entry by entry, and the order that either gave it. */
function addListChanges(versions: Versions, shipped: Json, settling: Settling): Json {
  const { mine, theirs } = versions;
  const of = (what: 'entries' | 'order') => ({ ...versions, mine: mine[what], theirs: theirs[what] });
  const entries = mine.entries && theirs.entries && mix(of('entries'), shipped?.entries ?? {}, settling),
    order =
      mine.order && theirs.order && pickOrderAndNoteConflict({ ...of('order'), shipped: orderOf(shipped) }, settling);
  return { ...theirs, ...mine, ...(entries && { entries }), ...(order && { order }) };
}

/** Two orders conflict only over the entries that both have: any other comes last. */
function pickOrderAndNoteConflict(conflict: Conflict, settling: Settling): string[] {
  const { field, mine, theirs } = conflict;
  if (sameJson(shared(mine, theirs), shared(theirs, mine))) return mine;
  return pickAndNoteConflict({ ...conflict, field: `${field} (order)` }, settling);
}

/** The names in a list of the game's, by name. */
const orderOf = (shipped: Json): Json => (isListChange(shipped) ? Object.keys(shipped.entries ?? {}) : null);

/** Those of `names` that are in `others` too. */
function shared(names: string[], others: string[]): string[] {
  const those = new Set(others);
  return names.filter((name) => those.has(name));
}
