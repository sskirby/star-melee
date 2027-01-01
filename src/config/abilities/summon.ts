// Drones: fighters, leeches, swarmers, boarders, limpets and decoys.

import { degrees, type Degrees } from '../../maths/angles.ts';
import { defineAbility, type CardRow } from './kind.ts';
import type { AbilityBase, Count, NonNegative, Positive, PositiveWhole } from '../types.ts';
import type { StatMultipliers } from './buff.ts';

export type DroneType = 'fighter' | 'leech' | 'swarmer' | 'boarder' | 'limpet' | 'decoy';

/** What each limpet on a hull does to the ship, and how many of them find room on one. */
export interface LimpetConfig
  extends Pick<StatMultipliers, 'turnMultiplier' | 'thrustMultiplier' | 'maxSpeedMultiplier'> {
  most: Count;
}

export interface SummonAbility extends AbilityBase {
  type: 'summon';
  drone: DroneType;
  count: Count;
  maxActive: Count;
  droneCrew: PositiveWhole;
  droneLifetime: NonNegative;
  droneRadius: Positive;
  speed: number;
  turnRate: Degrees;
  /** @minItems 1 */
  sides?: Degrees[];
  damage: number;
  fireCooldown: NonNegative;
  drainPerSecond: NonNegative;
  drainTotal: NonNegative;
  crewPerSecond: NonNegative;
  boardTime: NonNegative;
  captives: boolean;
  crewFromShip: boolean;
  limpet?: LimpetConfig;
  recall: boolean;
}

/** What each launches, as a stat card says it. */
const DRONES: Record<DroneType, string> = {
  fighter: 'fighters',
  leech: 'leeches',
  swarmer: 'swarmers',
  boarder: 'boarders',
  limpet: 'limpets',
  decoy: 'decoys',
};

/** What a multiplier takes away, in words. */
const lost = (multiplier: number): string => `${Math.round((1 - multiplier) * 100)}%`;

export const summon = defineAbility<SummonAbility>({
  type: 'summon',
  doc: 'Launches drones. A "fighter" circles the enemy and shoots, a "leech" latches on and drains energy, a "swarmer" rams and bursts, a "boarder" latches on and kills crew, a "limpet" clamps on to the hull until a flare, an ion jet or an asteroid takes it off, and weighs the ship down, a "decoy" looks like the ship, and homing shots, mines that chase and drones go for it instead of that ship while it lasts. Drones can be shot down, die on the central body and bounce off asteroids. An asteroid that hits one on a hull hard destroys it, and that ship isn\'t hurt.',
  defaults: {
    energyCost: 10,
    drone: 'fighter',
    count: 1,
    maxActive: 4,
    droneCrew: 2,
    droneLifetime: 15,
    droneRadius: 7,
    speed: 260,
    turnRate: degrees(180),
    damage: 1,
    fireCooldown: 0.7,
    drainPerSecond: 4,
    drainTotal: 24,
    crewPerSecond: 1,
    boardTime: 4,
    captives: false,
    crewFromShip: false,
    recall: false,
    color: '#ffd27a',
  },
  fields: {
    drone: {
      doc: 'Which drone: fighter, leech, swarmer, boarder, limpet or decoy.',
      card: (kind) => [['Sends', DRONES[kind]]],
    },
    count: { doc: 'Drones per launch.', label: 'Per launch' },
    maxActive: {
      doc: "Most drones out at once. A launch sends only as many as there is room for, at full price, and none when all are out. 0 for no limit. Drones it stole from an enemy don't count, and stolen ones it turns back can take it past the limit.",
      label: 'Max out',
    },
    droneCrew: {
      doc: 'Crew on each drone: the damage it takes to destroy. (A beam destroys it at a touch, whatever its crew. No ship can hit one that has latched on to a hull.)',
      label: 'Drone health',
    },
    damage: {
      doc: "A fighter's shot damage, or a swarmer's ramming damage.",
      card: (n, ab) => (n > 0 && (ab.drone === 'fighter' || ab.drone === 'swarmer') ? [['Damage', n]] : []),
    },
    droneLifetime: {
      doc: 'Seconds a drone lasts. (A leech or limpet on a hull stays on past it.)',
      label: 'Lifetime',
      unit: 's',
    },
    crewFromShip: {
      doc: "The drones' crew comes off the ship, and comes back if a drone docks again. The ship won't launch its last hands.",
      card: (on, ab) => (on ? [['Crew cost each', ab.droneCrew]] : []),
    },
    crewPerSecond: {
      doc: 'Boarders: crew killed per second while latched on.',
      card: (n, ab) => (ab.drone === 'boarder' ? [['Boarders kill', n, '/s']] : []),
    },
    captives: {
      doc: "Boarders: they carry off the crew they would kill, who join their ship's crew when the drone docks, as far as it has room. Shoot the drone down on its way home, and they are lost.",
      label: 'Takes captives',
    },
    limpet: {
      doc: 'Limpets: what each one on a hull does to the ship, until a flare or an ion jet burns it off or an asteroid hits it: { turnMultiplier, thrustMultiplier, maxSpeedMultiplier, most }. They multiply, up to `most` on one ship; any more fall off. A shield keeps them off.',
      card: (l, ab) =>
        ab.drone === 'limpet'
          ? ([
              [
                'Each takes',
                `${lost(l.turnMultiplier)} turning, ${lost(l.thrustMultiplier)} thrust, ${lost(l.maxSpeedMultiplier)} top speed`,
              ],
              ['Holds on', 'until burnt or knocked off'],
              ['Most on a ship', l.most],
            ] satisfies CardRow[])
          : [],
    },
    recall: {
      doc: 'Fighters: with no more to launch, the key calls those that are out back to circle the ship, where they shoot down missiles and drones that come near, and sends them at the enemy again. That costs no energy.',
      label: 'Can be called back',
    },
    droneRadius: { doc: 'Size of each drone.' },
    speed: { doc: "Drone flying speed (a decoy's launch speed)." },
    turnRate: { doc: 'Drone turn rate, in degrees per second.' },
    sides: {
      doc: 'Where drones leave the ship, and the way they set off, in degrees anticlockwise from the nose: [90, -90] is left and right, [180] the back. They take turns. Without it they leave beside the nose, straight ahead. (A decoy always flies off ahead.)',
    },
    fireCooldown: { doc: 'Fighters: seconds between shots.' },
    drainPerSecond: { doc: 'Leeches: energy drained per second while latched on, even through a shield.' },
    drainTotal: {
      doc: 'Leeches: energy each one drains once it has latched on, before it lets go. It stays on until it has, past its lifetime too, so it waits for an empty battery to fill.',
    },
    boardTime: {
      doc: 'Boarders: most seconds they stay latched on. They leave sooner if the ship blows up or their lifetime ends.',
    },
  },
});
