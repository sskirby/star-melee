// Blinks and dives: an instant teleport straight ahead.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface BlinkAbility extends AbilityBase {
  type: 'blink';
  distance: NonNegative;
  invulnerableTime: NonNegative;
  pathDamage: NonNegative;
}

export const blink = defineAbility<BlinkAbility>({
  type: 'blink',
  doc: 'Teleports the ship straight ahead in an instant.',
  defaults: { energyCost: 6, distance: 300, invulnerableTime: 0, pathDamage: 0, color: '#ffffff' },
  fields: {
    distance: { doc: 'How far it teleports.', label: 'Distance' },
    invulnerableTime: { doc: "Seconds the ship can't be hurt after it lands.", label: 'Invulnerable', unit: 's' },
    pathDamage: {
      doc: 'Makes it a dive: everything the ship passes through on the way takes this much, and enemy shots in the way are destroyed.',
      label: 'Damage on the way',
    },
  },
});
