// Ships that switch between two modes.

import type { Degrees } from '../../maths/angles.ts';
import { defineAbility, MULTIPLIER_FIELDS } from './kind.ts';
import type { AbilityBase, Count, NonNegative, Positive } from '../types.ts';
import type { StatMultipliers } from './buff.ts';

/** A shield on the left and the right side of the hull in the second mode. `arc` is how far each goes round, half of it to the front of straight sideways. */
export interface SideShieldConfig {
  /** @minimum 1 */
  soaks: Count;
  /** @minimum 1 @maximum 180 */
  arc: Degrees;
}

export interface TransformAbility extends AbilityBase, StatMultipliers {
  type: 'transform';
  modes: [string, string];
  damageMultiplier: NonNegative;
  lifetimeMultiplier: Positive;
  sideShield?: SideShieldConfig;
}

export const transform = defineAbility<TransformAbility>({
  type: 'transform',
  doc: "Flips between two modes on each press. The second mode multiplies thrust, top speed, turning, and the other ability's damage and how long its shots last.",
  defaults: {
    energyCost: 4,
    modes: ['Fighter', 'Guardian'],
    thrustMultiplier: 1,
    maxSpeedMultiplier: 1,
    turnMultiplier: 1,
    damageMultiplier: 1,
    lifetimeMultiplier: 1,
    color: '#ffffff',
  },
  fields: {
    turnMultiplier: MULTIPLIER_FIELDS.turnMultiplier,
    thrustMultiplier: MULTIPLIER_FIELDS.thrustMultiplier,
    maxSpeedMultiplier: MULTIPLIER_FIELDS.maxSpeedMultiplier,
    damageMultiplier: MULTIPLIER_FIELDS.damageMultiplier,
    lifetimeMultiplier: {
      doc: 'Multiplies the `lifetime` of the shots the ship fires in the second mode, and so how far they fly.',
      label: 'Shot range ×',
    },
    modes: { doc: 'The names of the two modes: [first, second].', card: (m) => [['Modes', m.join(' / ')]] },
    sideShield: {
      doc: 'A shield on the left and right sides of the ship in the second mode: { soaks, arc }. The two together soak up that much damage from what hits them, with whatever else a hit it soaks up whole would do, and are whole again each time the ship changes to that mode. `arc` is how far round the ship each goes, in degrees: 120 leaves 60 open at the nose and 60 at the tail. Blasts, lightning that leaps on to the ship, fire and crashes get round them. Leave out for none.',
      card: (p) => (p ? [['Side shields soak', p.soaks]] : []),
    },
  },
});
