// Shields: a bubble that stops all damage for a while.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface ShieldAbility extends AbilityBase {
  type: 'shield';
  duration: NonNegative;
}

export const shield = defineAbility<ShieldAbility>({
  type: 'shield',
  doc: 'A bubble that stops all damage for a while. Holding the key raises it again once it runs out.',
  defaults: { energyCost: 6, duration: 1.5, color: '#88bbff' },
  fields: {
    duration: { doc: 'Seconds it lasts.', label: 'Duration', unit: 's' },
  },
});
