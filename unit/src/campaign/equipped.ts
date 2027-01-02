// Campaigns whose ark and fleet have what a test needs (not a test file itself).
import type { Campaign } from '../../../src/campaign/campaign.ts';
import { builtAs } from '../../../src/campaign/fleet.ts';

/** The ark has these mods, at these levels, and no others. */
export function equip(c: Campaign, mods: Record<string, number>): Campaign {
  c.state.mods = Object.entries(mods).map(([id, level]) => ({ id, level }));
  return c;
}

/** A campaign whose ark has every launch bay and can be called for anything, against enemies who have three ships in a fight wherever it is. */
export function wellEquipped(c: Campaign): Campaign {
  equip(c, { bays: 2, crates: 1, guns: 1, scramble: 1 });
  return Object.assign(c, { rules: { ...c.rules, enemyWing: { two: 0, three: 0 } } });
}

/** Every ship of the fleet has a full crew, with whatever bunks it has. Nobody leaves the ark for it. */
export function fullCrews(c: Campaign): void {
  for (const s of c.state.fleet) s.crew = builtAs(c, s).crew;
}

/** Everybody there is: the ark's crew and those in the fleet's ships. */
export const peopleOf = (c: Campaign): number => c.state.fleet.reduce((sum, s) => sum + s.crew, c.state.crew);
