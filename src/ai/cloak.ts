// When the computer pilot cloaks.

import type { CloakAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { beamOnMe } from './threats.ts';

/** Cloak only beyond this distance: nearer, the guns do more good. */
const CLOAK_DISTANCE = 380;

export const cloak: AbilityRules<CloakAbility> = {
  want: (pilot, ab, { enemy, distance }, { affordable }) =>
    pilot.ship.cloak <= 0 &&
    affordable &&
    ((!!enemy && distance > CLOAK_DISTANCE) || (ab.beamsPass && beamOnMe(pilot))),
};
