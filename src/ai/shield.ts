// When the computer pilot raises a shield.

import type { ShieldAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { SHIELD_WARNING, beamOnMe, incoming } from './threats.ts';

export const shield: AbilityRules<ShieldAbility> = {
  want: (pilot, _, sit, { affordable }) => {
    if (affordable && sit.flareArriving) return true;
    if (!affordable || !sit.enemy) return false;
    return incoming(pilot, SHIELD_WARNING) || beamOnMe(pilot);
  },
};
