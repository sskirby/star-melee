// When the computer pilot takes its chances with a chance engine.

import type { GambleAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { SHIELD_WARNING, incoming } from './threats.ts';

/** Gamble at an enemy within this distance... */
const GAMBLE_DISTANCE = 650;
/** ...only with this share of the battery full, so that there is energy left for whatever comes of it. */
const GAMBLE_ENERGY = 0.85;

export const gamble: AbilityRules<GambleAbility> = {
  want: (pilot, _, { enemy, distance }, { affordable }) => {
    const s = pilot.ship;
    if (!affordable || !enemy) return false;
    return (
      incoming(pilot, SHIELD_WARNING) || (distance < GAMBLE_DISTANCE && s.energy >= s.cfg.energy.max * GAMBLE_ENERGY)
    );
  },
};
