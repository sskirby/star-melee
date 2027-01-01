// When the computer pilot changes its ship's mode.

import type { TransformAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { shotCost, dogfightDistance } from './weapons.ts';

export const transform: AbilityRules<TransformAbility> = {
  want: ({ ship: s }, ab, { enemy, distance, danger }, { slot, affordable, other }) => {
    // Guardian mode to dogfight up close, fighter mode to get there.
    const want = enemy && !danger && distance < dogfightDistance(s) ? 1 : 0;
    // A side shield that is used up is whole again after a change there and back, each of which takes a new press.
    if (ab.sideShield && s.prev[slot]) return false;
    if (want && s.mode && ab.sideShield && !s.sideShield)
      return s.cd[slot] <= 0 && s.energy >= 2 * ab.energyCost + (other ? shotCost(other) : 0);
    return affordable && s.mode !== want;
  },
};
