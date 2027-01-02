// Temporary boosts: afterburners, ramming prows, mirage fields.

import { defineAbility, MULTIPLIER_FIELDS } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

/** Multipliers a buff or a transformed mode applies to the ship. */
export interface StatMultipliers {
  thrustMultiplier: NonNegative;
  maxSpeedMultiplier: NonNegative;
  turnMultiplier: NonNegative;
  damageMultiplier?: NonNegative;
}

export interface BuffAbility extends AbilityBase, StatMultipliers {
  type: 'buff';
  duration: NonNegative;
  zeroVelocity: boolean;
  ignoreGravity: boolean;
  ramDamage: NonNegative;
  evadeChance: number;
  kamikaze: NonNegative;
}

export const buff = defineAbility<BuffAbility>({
  type: 'buff',
  doc: 'Changes the ship for a while. Pressing again does not renew it early; holding the key starts it again once it runs out.',
  defaults: {
    energyCost: 5,
    duration: 1.5,
    thrustMultiplier: 1,
    maxSpeedMultiplier: 1,
    turnMultiplier: 1,
    zeroVelocity: false,
    ignoreGravity: false,
    ramDamage: 0,
    evadeChance: 0,
    kamikaze: 0,
    color: '#ffffff',
  },
  fields: {
    duration: { doc: 'Seconds it lasts.', label: 'Duration', unit: 's' },
    thrustMultiplier: MULTIPLIER_FIELDS.thrustMultiplier,
    maxSpeedMultiplier: MULTIPLIER_FIELDS.maxSpeedMultiplier,
    ramDamage: {
      doc: 'The next hard collision with a ship deals this much; the rammer takes none, and the buff ends.',
      label: 'Ram damage',
    },
    evadeChance: {
      doc: 'Chance (0 to 1) that each enemy shot or beam hit passes through harmlessly.',
      label: 'Evade chance',
    },
    kamikaze: {
      doc: 'If a collision with an enemy ship destroys this one, that ship takes this much more damage. So too while the buff is off.',
      label: 'Kamikaze damage',
    },
    ignoreGravity: { doc: "The central body's gravity doesn't pull the ship.", label: 'Ignores gravity' },
    zeroVelocity: { doc: 'Stops the ship dead when it starts.', label: 'Stops dead' },
    turnMultiplier: MULTIPLIER_FIELDS.turnMultiplier,
    damageMultiplier: MULTIPLIER_FIELDS.damageMultiplier,
  },
});
