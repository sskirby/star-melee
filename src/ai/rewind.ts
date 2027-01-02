// When the computer pilot rewinds.

import type { RewindAbility } from '../config/types.ts';
import type { AbilityRules } from './rule.ts';
import { TELEPORT_WARNING, incoming } from './threats.ts';

/** Rewind out of a fall inside this share of the safe distance. */
const REWIND_FALL_SHARE = 0.8;

export const rewind: AbilityRules<RewindAbility> = {
  want: (pilot, _, sit, { affordable }) =>
    affordable && (incoming(pilot, TELEPORT_WARNING) || sit.fallingIntoBody(REWIND_FALL_SHARE)),
};
