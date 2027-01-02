// An import that waits for the player: what both they and the file changed, the side they have picked in each of these conflicts so far, and
// what to say of each. How that looks is in conflict-dialog.ts.

import type { Conflict, Side } from '../config/add-tweaks.ts';
import { mergePatch, sameJson } from '../config/merge-patch.ts';
import { show } from '../config/schema.ts';
import type { parseTweaks } from '../config/tweaks.ts';
import type { Json } from '../config/types.ts';
import { isObject } from '../maths/util.ts';

/** A file of tweaks that was read. */
export type Imported = ReturnType<typeof parseTweaks>;

/** A conflict with its place in words. */
export interface ConflictAt {
  conflict: Conflict;
  /** What the list of files calls its file. */
  fileName: string;
}

export class ImportConflicts {
  readonly imported: Imported;
  conflicts: readonly ConflictAt[] = [];
  /** Why the import could not be made as picked. Empty if that wasn't tried. */
  problem = '';
  /** By all that a conflict says: one that has changed since (another tab can save tweaks) is another, to pick a side in anew. */
  private readonly picks = new Map<string, Side>();

  constructor(imported: Imported) {
    this.imported = imported;
  }

  sideIn(conflict: Conflict): Side | undefined {
    return this.picks.get(JSON.stringify(conflict));
  }

  pick(conflict: Conflict, side: Side): void {
    this.picks.set(JSON.stringify(conflict), side);
    this.problem = '';
  }

  pickAll(side: Side): void {
    for (const { conflict } of this.conflicts) this.pick(conflict, side);
  }

  /** In how many conflicts a side is picked. */
  get picked(): number {
    return this.conflicts.filter(({ conflict }) => this.sideIn(conflict)).length;
  }

  get allPicked(): boolean {
    return this.picked === this.conflicts.length;
  }
}

/** What a side makes of it, in a few words. */
export function versionText(conflict: Conflict, side: Side): string {
  const version = conflict[side];
  if (version === null) return 'removed';
  return isObject(version) ? 'this version' : show(version);
}

/** What the game has there, in a few words. Null if that takes more. */
export function defaultText({ shipped }: Conflict): string | null {
  if (shipped === null) return 'none';
  return isObject(shipped) ? null : show(shipped);
}

/** Does `versionText` leave out something of either? */
export const isCutShort = ({ mine, theirs }: Conflict): boolean =>
  [mine, theirs].some((version) => version !== null && show(version) !== JSON.stringify(version));

/** A field that the two versions of a conflict have otherwise, and what each has there, in full. */
export interface Difference {
  /** Where it is in them. Empty: they differ as a whole. */
  field: string;
  mine: string;
  theirs: string;
}

/** What differs between the two versions, once each is put into what the game has there. */
export function differencesIn({ shipped, mine, theirs }: Conflict): Difference[] {
  const whole = (version: Json) => (isObject(version) ? mergePatch(shipped, version) : (version ?? undefined));
  return differences('', whole(mine), whole(theirs));
}

function differences(field: string, mine: Json, theirs: Json): Difference[] {
  if (isObject(mine) && isObject(theirs))
    return Object.keys({ ...mine, ...theirs }).flatMap((key) =>
      differences(field ? `${field}.${key}` : key, ownValue(mine, key), ownValue(theirs, key)),
    );
  return sameJson(mine, theirs) ? [] : [{ field, mine: inFull(mine), theirs: inFull(theirs) }];
}

const ownValue = (object: Json, key: string): Json => (Object.hasOwn(object, key) ? object[key] : undefined);

const inFull = (value: Json): string => (value === undefined ? 'none' : JSON.stringify(value));
