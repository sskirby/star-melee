// The shapes of what the config says of missions (config/missions.json) and of what is met in them and elsewhere: convoys, wrecks to tow, ships to protect, flagships, mines and platforms.
// How such types work: src/config/types.ts.

import type { Degrees } from '../maths/angles.ts';
import type {
  Positive,
  NonNegative,
  Color,
  ShipId,
  PositiveEnds,
  NonNegativeRange,
  PositiveRange,
  Skill,
  StormConfig,
} from './types.ts';

/** An orbital defense platform (src/sim/hazards/platform.ts). */
export interface PlatformConfig {
  radius: Positive;
  hp: Positive;
  height: Positive;
  orbitSpeed: Degrees;
  /** @minimum 0 */
  turnRate: Degrees;
  /** @minimum 0 */
  aimTurnRate: Degrees;
  aimSeconds: Positive;
  restSeconds: Positive;
  range: Positive;
  damage: NonNegative;
  width: Positive;
  color: Color;
}

/** The transports of a convoy, and the way they go (src/sim/missions/convoy.ts). */
export interface ConvoyConfig {
  radius: Positive;
  hp: Positive;
  speed: Positive;
  first: NonNegative;
  every: Positive;
  aside: NonNegative;
  color: Color;
}

/** A wreck to tow away, the line and the gates (src/sim/missions/tug.ts). */
export interface TugConfig {
  radius: Positive;
  mass: Positive;
  height: NonNegative;
  reach: NonNegative;
  line: Positive;
  snaps: Positive;
  /**
   * @minimum 0.05
   * @maximum 1
   */
  turnMultiplier: number;
  gate: Positive;
  /** @minimum 50 */
  fallsFrom: number;
  /**
   * @minimum 0
   * @maximum 1
   */
  drag: number;
  color: Color;
}

/** A ship to protect until its jump drive is ready, and the rocks that are on their way to it (src/sim/missions/ward.ts). */
export interface WardConfig {
  ship: ShipId;
  radius: Positive;
  hp: Positive;
  height: NonNegative;
  damagePerRadius: NonNegative;
  rocks: {
    first: NonNegative;
    every: PositiveEnds;
    away: Positive;
    speed: NonNegativeRange;
    radius: NonNegativeRange;
    boulders: {
      /** @maximum 1 */
      share: NonNegative;
      radius: PositiveRange;
    };
  };
  color: Color;
}

/** What makes a ship the Dominion's flagship: a hull several times as big, in parts, and a fight in three phases (src/sim/turn/flagship.ts). */
export interface FlagshipFit {
  size: Positive;
  radius: Positive;
  mass: Positive;
  hp: { nose: Positive; battery: Positive; hangar: Positive; engines: Positive };
  crewPerPart: NonNegative;
  nose: {
    /** @minimum 0 @maximum 360 */
    arc: Degrees;
    /** @minimum 0 */
    turnRate: Degrees;
    /** @minimum 0 */
    aimTurnRate: Degrees;
    aimSeconds: Positive;
    restSeconds: Positive;
    range: Positive;
    damage: NonNegative;
    width: Positive;
    energyCost: NonNegative;
    color: Color;
  };
  battery: {
    every: Positive;
    /** @asType integer @minimum 1 @maximum 20 */
    shots: number;
    /** @minimum 0 @maximum 360 */
    spread: Degrees;
    damage: NonNegative;
    speed: Positive;
    range: Positive;
    energyCost: NonNegative;
    color: Color;
  };
  hangar: {
    every: Positive;
    /** @asType integer @minimum 1 @maximum 12 */
    count: number;
    /** @asType integer @minimum 1 @maximum 24 */
    maxActive: number;
    crew: Positive;
    seconds: Positive;
    speed: Positive;
    /** @minimum 0 */
    turnRate: Degrees;
    damage: NonNegative;
    fireCooldown: Positive;
    color: Color;
  };
  crippled: { thrust: NonNegative; turnRate: NonNegative };
  rage: {
    /** @minimum 0 @maximum 1 */
    crewShare: number;
    shieldSeconds: NonNegative;
    thrust: Positive;
    maxSpeed: Positive;
    ramDamage: NonNegative;
  };
}

/** The mines of a minefield (src/sim/hazards/mine.ts). */
export interface MineConfig {
  radius: Positive;
  hp: Positive;
  height: NonNegative;
  width: NonNegative;
  orbitSpeed: Degrees;
  trigger: Positive;
  fuseSeconds: Positive;
  blast: Positive;
  damage: NonNegative;
  color: Color;
}

/** How ships that lie in wait come in (src/sim/gates/ambush.ts). */
export interface AmbushConfig {
  after: Positive;
  warning: Positive;
  away: Positive;
}

/** The gate that a side leaves a fight through (src/sim/gates/way-out.ts). */
export interface WayOutConfig {
  away: Positive;
  openSeconds: Positive;
  radius: Positive;
}

/** A number of a mission or a goal in the melee: with one player on the team, and how much more for each other one. */
export interface PerPlayer {
  one: NonNegative;
  more: NonNegative;
}

/** How hard a mission in the melee is at one of its three levels. */
export interface MissionLevel {
  skill: Skill;
  /** How many enemies there are, and how many of them fight at the same time. */
  ships: PerPlayer;
  atOnce: PerPlayer;
  /** Missions with a monster or the flagship: what its crew is multiplied by. */
  crew?: PerPlayer;
  /** ...and its battery, with how fast that refills. */
  power?: PerPlayer;
  /** Missions with a storm or a ship to protect: how many times as many rocks. */
  rocks?: PerPlayer;
}

/** What a mission in the melee is about (src/fight-setup/missions.ts). */
export type MissionKind = 'flagship' | 'monster' | 'protect' | 'holdOut' | 'storm';

/** A mission that everyone in a melee takes on together. */
export interface MissionConfig {
  id: string;
  kind: MissionKind;
  name: string;
  text: string;
  foe: string;
  score: NonNegativeRange;
  monster?: { ship: ShipId; size: Positive };
  seconds?: Positive;
  first?: NonNegative;
  every?: NonNegative;
  storm?: StormConfig;
  /**
   * @minItems 3
   * @maxItems 3
   */
  levels: MissionLevel[];
}

/** config/missions.json. */
export interface MissionsConfig {
  /** @minItems 1 */
  list: MissionConfig[];
  goals: {
    tug: {
      /** @asType integer @minimum 1 @maximum 9 */
      wrecks: number;
    };
    tow: {
      /** @asType integer @minimum 1 @maximum 9 */
      wrecks: number;
      /** @asType integer @minimum 1 @maximum 9 */
      burned: number;
    };
    convoy: {
      /** @asType integer @minimum 1 @maximum 20 */
      transports: number;
      /** @asType integer @minimum 1 @maximum 20 */
      stop: number;
      hp: PerPlayer;
    };
  };
  convoys: ConvoyConfig;
  tugs: TugConfig;
  wards: WardConfig;
}
