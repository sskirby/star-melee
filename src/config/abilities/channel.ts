// Held abilities: tractor beams, held burning beams, light walls.

import { degrees, type Degrees } from '../../maths/angles.ts';
import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface ChannelAbility extends AbilityBase {
  type: 'channel';
  drainPerSecond: NonNegative;
  range: NonNegative;
  pullForce: number;
  drag: NonNegative;
  damagePerSecond: NonNegative;
  trackArc: Degrees;
  width: NonNegative;
  trail?: { duration: NonNegative; damage: number; spacing?: NonNegative };
  look?: string;
}

export const channel = defineAbility<ChannelAbility>({
  type: 'channel',
  doc: "Works while the key is held, draining energy every second, and cuts out when the battery is empty until it has charged up a little (`combat.heldRestartSeconds` in `config/game.json`). It locks on to the enemy in range to pull it in (pullForce) and/or slow it (drag); with damagePerSecond it is a beam that burns whatever is in front, and with trackArc too it swings to stay on an enemy there; with trail it lays a light wall behind the ship. A ship with one in each slot works one at a time: the primary's, while both keys are held.",
  defaults: {
    energyCost: 0,
    drainPerSecond: 5,
    range: 350,
    pullForce: 8000,
    drag: 0,
    damagePerSecond: 0,
    trackArc: degrees(0),
    width: 4,
    color: '#9fe0ff',
  },
  fields: {
    drainPerSecond: { doc: 'Energy it uses per second while held.', label: 'Drain', unit: '/s' },
    range: { doc: 'How far it reaches.', label: 'Range' },
    damagePerSecond: {
      doc: 'Makes it a held beam that burns whatever is in front of the ship, this much per second.',
      label: 'Damage',
      unit: '/s',
    },
    trackArc: {
      doc: 'With damagePerSecond: the beam swings to stay on the nearest enemy ship or decoy (or else drone) in range within this many degrees at the front of the ship, half to each side of the nose. Something in between still stops it. 0 = always straight ahead.',
      label: 'Tracks',
      unit: '°',
    },
    pullForce: { doc: 'How hard it pulls the locked-on enemy toward the ship.', label: 'Pull' },
    drag: { doc: "How much of the locked-on enemy's speed it bleeds off.", label: 'Drag' },
    trail: {
      doc: 'Lays a light wall behind the ship instead: { duration (s), damage, spacing }.',
      card: (t) => [['Wall', `${t.damage} dmg, lasts ${t.duration}s`]],
    },
    width: { doc: 'How thick it is drawn.' },
    look: { doc: 'How it is drawn: tractor, web, projector or sheathed.' },
  },
});
