// When the computer pilot takes its chances with an improbability drive.

import type { ImprobabilityAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { SHIELD_WARNING, incoming } from './threats.ts';

/** Roll the dice of improbability at an enemy within this distance... */
const IMPROBABILITY_DISTANCE = 650;
/** ...only with this share of the battery full, so that there is energy left for whatever comes of it. */
const IMPROBABILITY_ENERGY = 0.85;

export const improbability: AbilityRules<ImprobabilityAbility> = {
  want: (pilot, _, { enemy, distance }, { affordable }) => {
    const s = pilot.ship;
    if (!affordable || !enemy) return false;
    return (
      incoming(pilot, SHIELD_WARNING) ||
      (distance < IMPROBABILITY_DISTANCE && s.energy >= s.cfg.energy.max * IMPROBABILITY_ENERGY)
    );
  },
};
