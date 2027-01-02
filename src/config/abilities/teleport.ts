// Teleport drives that spool up, then teleport.

import { defineAbility } from './kind.ts';
import type { AbilityBase, NonNegative } from '../types.ts';

export interface TeleportAbility extends AbilityBase {
  type: 'teleport';
  spoolTime: NonNegative;
  minDistanceFromEnemy: NonNegative;
  destination: 'random' | 'behindEnemy';
  behindDistance: NonNegative;
  wayBack: NonNegative;
}

export const teleport = defineAbility<TeleportAbility>({
  type: 'teleport',
  doc: 'Spools up a teleport drive, then teleports.',
  defaults: {
    energyCost: 10,
    spoolTime: 0.5,
    minDistanceFromEnemy: 500,
    destination: 'random',
    behindDistance: 220,
    wayBack: 0,
    color: '#ffffff',
  },
  fields: {
    spoolTime: {
      doc: "Seconds between the key press and the teleport. The ship can't use abilities meanwhile.",
      label: 'Spool-up',
      unit: 's',
    },
    destination: {
      doc: '"random" (somewhere at least minDistanceFromEnemy from the enemy) or "behindEnemy". Either way the ship keeps its own velocity and facing. "behindEnemy" lands as "random" does if the spot is too near the central body. While the enemy is cloaked, both land anywhere.',
      card: (to) => [['Lands', to === 'behindEnemy' ? 'behind the enemy' : 'somewhere far off']],
    },
    minDistanceFromEnemy: { doc: 'How far from the enemy a random landing is at least, unless the enemy is cloaked.' },
    wayBack: {
      doc: "For this long after a teleport, pressing the key again spools the drive up once more and teleports back to where the ship came from, for no energy. 0: it can't.",
      label: 'Way back stays open',
      unit: 's',
    },
    behindDistance: { doc: 'With destination "behindEnemy": how far behind the enemy it lands.' },
  },
});
