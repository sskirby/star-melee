// Campaigns whose ark has what a test needs (not a test file itself).
import type { Campaign } from '../../../src/campaign/campaign.ts';

/** The ark has these mods, at these levels, and no others. */
export function equip(c: Campaign, mods: Record<string, number>): Campaign {
  c.state.mods = Object.entries(mods).map(([id, level]) => ({ id, level }));
  return c;
}

/** A campaign whose ark has every launch bay and can be called for anything, against enemies who have three ships in battle wherever it is. */
export function wellEquipped(c: Campaign): Campaign {
  equip(c, { bays: 2, crates: 1, guns: 1, scramble: 1 });
  return Object.assign(c, { rules: { ...c.rules, enemyWing: { two: 0, three: 0 } } });
}
