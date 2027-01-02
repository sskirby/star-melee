// The ids that ships of the game had before they were renamed. What was saved, sent or reported by then still has them, so whoever
// reads that looks here. (Tweaks from then no longer count: FIRST_VERSION, src/config/migrations.ts.)

import { lookUp } from '../maths/util.ts';

/** Each old id, and what the ship is called now. */
export const RENAMED_SHIPS: Readonly<Record<string, string>> = {
  scrap_krusha: 'scrap_crusher',
  golden_improbability: 'golden_longshot',
  grid_lightjet: 'grid_racer',
  psion_arbiter: 'storm_herald',
  formic_breaker: 'chain_breaker',
};

/** The id that this ship has now. Any other id stays as it is. */
export const shipIdOfNow = (id: string): string => lookUp(RENAMED_SHIPS, id) ?? id;

/** An old id as JSON has it: all of a text or key, or what comes after `signature:` or `graft:` (src/fight-setup/improvements.ts). */
const OLD_ID = new RegExp(`"(signature:|graft:|)(${Object.keys(RENAMED_SHIPS).join('|')})"`, 'g');

/** Saved JSON with the ships' ids of now. */
export const withShipIdsOfNow = (json: string): string =>
  json.replace(OLD_ID, (_, kind: string, id: string) => `"${kind}${shipIdOfNow(id)}"`);
