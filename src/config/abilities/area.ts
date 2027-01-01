// Pulses around the ship: deflectors, EMPs, subverting glyphs.

import { defineAbility, STATUS_FIELD } from './kind.ts';
import type { AbilityBase, Positive, StatusConfig } from '../types.ts';

/** How an area pulse is drawn; by default it follows what the pulse does. */
export type PulseLook = 'deflector' | 'emp' | 'glyphs' | 'plain';

export interface AreaAbility extends AbilityBase {
  type: 'area';
  look?: PulseLook;
  radius: Positive;
  push: number;
  destroysEnergyProjectiles: boolean;
  subvert: boolean;
  throwsKnives: boolean;
  status?: StatusConfig;
}

export const area = defineAbility<AreaAbility>({
  type: 'area',
  doc: 'A pulse around the ship that pushes things away. It can also wipe out enemy energy shots, put a status on enemy ships, or turn enemy shots and drones to its side.',
  defaults: {
    energyCost: 8,
    radius: 160,
    push: 300,
    destroysEnergyProjectiles: false,
    subvert: false,
    throwsKnives: false,
    color: '#9fd0ff',
  },
  fields: {
    radius: { doc: 'How far the pulse reaches.', label: 'Radius' },
    push: { doc: 'How hard it shoves ships, drones, rocks and shots away.', label: 'Push' },
    destroysEnergyProjectiles: {
      doc: 'Wipes out enemy energy shots in range (not mass shots).',
      label: 'Wipes energy shots',
    },
    subvert: {
      doc: "Turns enemy shots and drones in range to this ship's side, but no drone that has latched on to a hull.",
      label: 'Turns enemy shots and drones',
    },
    throwsKnives: {
      doc: 'Every shot that circles the ship (`orbit`) breaks off at the enemy at once, however far away that is.',
      label: 'Sends circling knives off',
    },
    status: STATUS_FIELD,
    look: { doc: 'How it is drawn: deflector, emp, glyphs or plain. Unset follows what it does.' },
  },
});
