// The improbability drive: something unlikely happens.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export type ImprobableEffect = 'swap' | 'petunias' | 'whale' | 'tea' | 'spin' | 'teleport';

export interface ImprobabilityAbility extends AbilityBase {
  type: 'improbability';
  effects: { kind: ImprobableEffect; weight?: NonNegative }[];
  whaleRadius: NonNegative;
  whaleDistance: NonNegative;
  teleportDistance: NonNegative;
}

const WORDS: Record<string, string> = {
  swap: 'swap places',
  petunias: 'turn shots to petunias',
  whale: 'summon a whale',
  tea: 'refill (tea)',
  spin: 'spin them round',
  teleport: 'jump away',
};

export const improbability = defineAbility<ImprobabilityAbility>({
  type: 'improbability',
  doc: 'One random effect per use, picked by weight.',
  defaults: {
    energyCost: 10,
    effects: [
      { kind: 'swap', weight: 1 },
      { kind: 'tea', weight: 1 },
    ],
    whaleRadius: 40,
    whaleDistance: 260,
    teleportDistance: 600,
    color: '#ffffff',
  },
  fields: {
    effects: {
      doc: 'The effects it picks from, as [{ kind, weight }]: "swap" swaps places with the enemy, "petunias" turns every enemy shot into flowers (gone), "whale" drops a whale (an asteroid) in the enemy\'s path, "tea" refills energy, "spin" turns the enemy round and reverses its course, "teleport" teleports the ship away. The ones that need an enemy become "tea" while it is cloaked.',
      card: (e) => [['Might', e.map((x) => WORDS[x.kind] ?? x.kind).join(', ')]],
    },
    whaleRadius: { doc: '"whale": how big the whale is.' },
    whaleDistance: { doc: '"whale": how far ahead of the enemy it appears.' },
    teleportDistance: { doc: '"teleport": the least distance from the enemy it lands, unless the enemy is cloaked.' },
  },
});
