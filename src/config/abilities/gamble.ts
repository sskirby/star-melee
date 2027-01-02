// The chance engine: something unlikely happens.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export type GambleEffect = 'swap' | 'vanish' | 'asteroid' | 'refill' | 'spin' | 'teleport';

export interface GambleAbility extends AbilityBase {
  type: 'gamble';
  effects: { kind: GambleEffect; weight?: NonNegative }[];
  asteroidRadius: NonNegative;
  asteroidDistance: NonNegative;
  teleportDistance: NonNegative;
}

const WORDS: Record<GambleEffect, string> = {
  swap: 'swap places',
  vanish: 'make their shots vanish',
  asteroid: 'send an asteroid',
  refill: 'refill energy',
  spin: 'spin them round',
  teleport: 'jump away',
};

export const gamble = defineAbility<GambleAbility>({
  type: 'gamble',
  doc: 'One random effect per use, picked by weight.',
  defaults: {
    energyCost: 10,
    effects: [
      { kind: 'swap', weight: 1 },
      { kind: 'refill', weight: 1 },
    ],
    asteroidRadius: 40,
    asteroidDistance: 260,
    teleportDistance: 600,
    color: '#ffffff',
  },
  fields: {
    effects: {
      doc: 'The effects it picks from, as [{ kind, weight }]: "swap" swaps places with the enemy, "vanish" makes every enemy shot vanish, "asteroid" sends a big asteroid at the enemy, "refill" refills energy, "spin" turns the enemy round and reverses its course, "teleport" teleports the ship away. The ones that need an enemy become "refill" while it is cloaked.',
      card: (e) => [['Might', e.map((x) => WORDS[x.kind]).join(', ')]],
    },
    asteroidRadius: { doc: '"asteroid": its radius.' },
    asteroidDistance: { doc: '"asteroid": how far ahead of the enemy it appears.' },
    teleportDistance: { doc: '"teleport": the least distance from the enemy it lands, unless the enemy is cloaked.' },
  },
});
