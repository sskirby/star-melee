// What this browser keeps of each ship in the gauntlet: the best points a run with it came to, and whether one got past
// every stop. The list of best runs (src/gauntlet/gauntlet.ts) holds only ten, over all ships.

import { shipIdOfNow } from '../config/old-ship-ids.ts';
import { isObject } from '../maths/util.ts';

export interface ShipRecord {
  points: number;
  cleared: boolean;
}
export type ShipRecords = Readonly<Record<string, ShipRecord>>;

/** What a run says of its ship. */
export interface Flown {
  ship: string;
  points: number;
  won: number;
  of: number;
}

/** The records with these runs counted in. */
export function withRuns(records: ShipRecords, runs: readonly Flown[]): ShipRecords {
  const all = new Map(Object.entries(records));
  for (const { ship, points, won, of } of runs) {
    const was = all.get(ship);
    all.set(ship, { points: Math.max(points, was?.points ?? 0), cleared: (won > 0 && won >= of) || !!was?.cleared });
  }
  return Object.fromEntries(all);
}

/** Those of two places together, the better of each. */
export function mergedRecords(a: ShipRecords, b: ShipRecords): ShipRecords {
  return withRuns(
    a,
    Object.entries(b).map(([ship, { points, cleared }]) => ({ ship, points, won: cleared ? 1 : 0, of: 1 })),
  );
}

/** The saved records, without whatever makes no sense in them. */
export function parseShipRecords(text: string | null): ShipRecords {
  let saved: unknown;
  try {
    saved = JSON.parse(text ?? 'null');
  } catch {
    saved = null;
  }
  if (!isObject(saved)) return {};
  // (One by one, as a tab still on an older release may have added a ship by its old id beside the new one.)
  return Object.entries(saved as Record<string, Partial<ShipRecord> | null>).reduce<ShipRecords>(
    (records, [ship, r]) =>
      r && Number.isSafeInteger(r.points) && r.points! >= 0
        ? mergedRecords(records, { [shipIdOfNow(ship)]: { points: r.points!, cleared: r.cleared === true } })
        : records,
    {},
  );
}
