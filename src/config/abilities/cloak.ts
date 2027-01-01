// Cloaking devices.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface CloakAbility extends AbilityBase {
  type: 'cloak';
  duration: NonNegative;
  firstShotMultiplier: NonNegative;
  beamsPass: boolean;
}

export const cloak = defineAbility<CloakAbility>({
  type: 'cloak',
  doc: 'Invisible until it attacks, gets hit, or runs out.',
  defaults: { energyCost: 6, duration: 6, firstShotMultiplier: 1, beamsPass: false, color: '#88ffcc' },
  fields: {
    duration: { doc: 'Seconds it lasts at most.', label: 'Duration', unit: 's' },
    firstShotMultiplier: { doc: 'Damage multiplier for the attack that ends the cloak.', label: 'First shot ×' },
    beamsPass: { doc: 'Beams, held ones too, go through the ship while it is cloaked.', label: 'Beams pass through' },
  },
});
