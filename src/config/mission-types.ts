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
  CentralBodyKind,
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

/** The transports of a convoy, and the way they go (src/sim/tasks/convoy.ts). */
export interface ConvoyConfig {
  radius: Positive;
  hp: Positive;
  speed: Positive;
  first: NonNegative;
  every: Positive;
  aside: NonNegative;
  color: Color;
}

/** A wreck to tow away, the line and the gates (src/sim/tasks/wreck.ts). */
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

/** A ship to protect until its jump drive is ready, and the rocks that are on their way to it (src/sim/tasks/ward.ts). */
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

/** A number of a mission: with one player on the team, and how much more for each other one. */
export interface PerPlayer {
  one: NonNegative;
  more: NonNegative;
}

/** How hard a mission is at one of its three levels. */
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

/**
 * What there is to do in a mission besides beating the others: its tasks, each by its kind (src/sim/tasks/), with their numbers. A
 * fight has one of them, but for a ship to protect, which also needs a time to hold out.
 */
export interface MissionTasks {
  tugOfWar?: TugOfWarNumbers;
  towJob?: TowJobNumbers;
  convoy?: ConvoyNumbers;
  /** Whatever this one has in place of `wards`. */
  ward?: Partial<WardConfig>;
  holdOut?: HoldOutNumbers;
}

export interface TugOfWarNumbers {
  /** @asType integer @minimum 1 @maximum 9 */
  wrecks: number;
  /** In place of `tugs`. */
  wreck?: Partial<TugConfig>;
}

export interface TowJobNumbers {
  /** @asType integer @minimum 1 @maximum 9 */
  wrecks: number;
  /** @asType integer @minimum 1 @maximum 9 */
  burned: number;
  /** In place of `tugs`. */
  wreck?: Partial<TugConfig>;
}

export interface ConvoyNumbers {
  /** @asType integer @minimum 1 @maximum 20 */
  transports: number;
  /** @asType integer @minimum 1 @maximum 20 */
  stop: number;
  /** In place of `convoys.hp`. */
  hp?: PerPlayer;
  /** In place of `convoys`, but for `hp`, which is above. */
  transport?: Partial<Omit<ConvoyConfig, 'hp'>>;
}

export interface HoldOutNumbers {
  seconds: Positive;
  toTheEnd?: boolean;
  exit?: boolean;
}

/** What a mode has in place of a mission's own numbers: as many of them as it likes. */
export type TaskChanges = { [K in keyof MissionTasks]?: Partial<MissionTasks[K]> };

/** What a mission makes of the arena. */
export interface MissionArena {
  body?: CentralBodyKind;
  shower?: boolean;
  storm?: StormConfig;
}

/** A mission: what there is to do in a fight, where, and against whom. Every mode has the same ones, and says itself what it has differently. */
export interface MissionConfig {
  id: string;
  name: string;
  text: string;
  /** Who can pick it for a melee: two teams against each other, or everyone together against the computer. */
  playedBy: 'teams' | 'pve' | 'both';
  tasks: MissionTasks;
  arena?: MissionArena;
  /** The enemies that it brings: those of `levels`, by this name, with such a score. Without `levels` they are whoever the mode has for it. */
  foe?: string;
  score?: NonNegativeRange;
  flagship?: boolean;
  monster?: { ship: ShipId; size: Positive };
  first?: NonNegative;
  every?: NonNegative;
  /**
   * @minItems 3
   * @maxItems 3
   */
  levels?: MissionLevel[];
}

/** config/missions.json. */
export interface MissionsConfig {
  /** @minItems 1 */
  list: MissionConfig[];
  convoys: ConvoyConfig;
  tugs: TugConfig;
  wards: WardConfig;
}
