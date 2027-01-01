// The shapes of the JSON in config/, after src/config/config.ts has filled in defaults.
// Players' tweaks, an imported file's and an online host's go on top at run time, which means
// these types describe what the game expects, not what it is guaranteed to get.
// `mise run docs` turns them into the JSON schemas in schemas/, which src/config/schema.ts
// checks every loaded file against before the game uses it. So a type here is also a
// rule for players: a field without `?` has to be there (one that a tweak removes is filled in from the
// shipped file, or for a ship from src/config/config-defaults.ts),
// and a number that breaks the game out of some range needs a type below that says so.

import type { Degrees } from '../maths/angles.ts';

/** @pattern ^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$ */
export type Color = string;
/**
 * A central body's colours (what each one is for depends on its kind).
 * @minItems 4
 */
export type BodyPalette = Color[];
/**
 * A KeyboardEvent.code value.
 * @pattern ^[A-Za-z0-9]{1,32}$
 */
export type KeyCode = string;
/** @pattern ^[A-Za-z0-9_-]{1,64}$ */
export type ShipId = string;

/** @exclusiveMinimum 0 */
export type Positive = number;
/** @minimum 0 */
export type NonNegative = number;
/**
 * How many of something. The limit is far above any use, and there so that a slip can't freeze the page.
 * @asType integer
 * @minimum 0
 * @maximum 500
 */
export type Count = number;

/**
 * How many times or points, where a big number costs nothing.
 * @asType integer
 * @minimum 0
 */
export type WholeNumber = number;
/**
 * A whole number, at least 1.
 * @asType integer
 * @minimum 1
 */
export type PositiveWhole = number;

// A type whose name ends in Range is a list of two, and the checker points out one the wrong way round (src/config/schema.ts).
/** [min, max] */
export type Range = [number, number];
/** [min, max] */
export type NonNegativeRange = [NonNegative, NonNegative];
/** [min, max] */
export type PositiveRange = [Positive, Positive];
/** [min, max] */
export type CountRange = [Count, Count];
/** [at the one end, at the other]: either may be the greater. */
export type CountEnds = [Count, Count];
/** [at the one end, at the other]: either may be the greater. */
export type PositiveEnds = [Positive, Positive];

/** The ways a match's asteroids can be laid out (config `asteroids.layouts`). */
export type AsteroidLayout = 'belt' | 'shower';

export interface AsteroidLayouts {
  /** A ring round the central body, all orbiting the same way. */
  belt?: {
    weight: NonNegative;
    /** The ring's middle, in arena units from the central body's centre: rolled per match in this range. */
    radius: NonNegativeRange;
    /** How wide the ring is. */
    width: NonNegative;
    /** Speed as a share of the speed for a circular orbit there. */
    orbitalFraction: NonNegativeRange;
  };
  /** Rocks crossing the arena, all heading roughly the same way until the central body bends their course. Rocks wrap round the edges like everything else; once one has, it shrinks away where no player can see it and a new one grows in at the upwind edge, out of sight where it can; destroyed ones follow asteroids.respawn. */
  shower?: {
    weight: NonNegative;
    /** How fast they fly, at random in this range. */
    speed: NonNegativeRange;
    /** How far each one's course may stray from the shower's heading, either way. */
    spread: Degrees;
  };
}

/** A shower that gets worse, evenly, from the start of a fight until it is at its worst. */
export interface StormConfig {
  /** How long until it is at its worst. It stays so from then on. */
  seconds: Positive;
  /** By then there are this many times as many rocks as an arena usually has, whatever else brings more of them: never fewer than it began with. */
  asteroids: Positive;
  /** New rocks fly this many times as fast by then. */
  speed: Positive;
  /** Some of the rocks that arrive are boulders. */
  boulders: {
    /**
     * The share of them by then, from none at the start.
     * @maximum 1
     */
    share: NonNegative;
    /** How big one is, at random in this range. */
    radius: PositiveRange;
  };
}

// ---------------------------------------------------------------- abilities

export type StatusKind = 'invert' | 'scramble' | 'freeze' | 'shutdown';
export interface StatusConfig {
  kind: StatusKind;
  duration: NonNegative;
}

/** Fields every ability has. */
export interface AbilityBase {
  name?: string;
  energyCost: NonNegative;
  color: Color;
  /** Sound to play (a name from config/sound.json), or false for silence. */
  sound?: string | false;
}

// Each ability type's config shape lives with the rest of what defines it, in src/config/abilities/.
export type { ProjectileAbility, BurstConfig, TetherConfig } from './abilities/projectile.ts';
export type { BeamAbility } from './abilities/beam.ts';
export type { ChannelAbility } from './abilities/channel.ts';
export type { ShieldAbility } from './abilities/shield.ts';
export type { BlinkAbility } from './abilities/blink.ts';
export type { TeleportAbility } from './abilities/teleport.ts';
export type { RewindAbility } from './abilities/rewind.ts';
export type { SummonAbility, DroneType, LimpetConfig } from './abilities/summon.ts';
export type { BuffAbility, StatMultipliers } from './abilities/buff.ts';
export type { AreaAbility, PulseLook } from './abilities/area.ts';
export type { CloakAbility } from './abilities/cloak.ts';
export type { ManeuverAbility } from './abilities/maneuver.ts';
export type { TransformAbility } from './abilities/transform.ts';
export type { ImprobabilityAbility, ImprobableEffect } from './abilities/improbability.ts';
import type { ProjectileAbility } from './abilities/projectile.ts';
import type { BeamAbility } from './abilities/beam.ts';
import type { ChannelAbility } from './abilities/channel.ts';
import type { ShieldAbility } from './abilities/shield.ts';
import type { BlinkAbility } from './abilities/blink.ts';
import type { TeleportAbility } from './abilities/teleport.ts';
import type { RewindAbility } from './abilities/rewind.ts';
import type { SummonAbility } from './abilities/summon.ts';
import type { BuffAbility } from './abilities/buff.ts';
import type { AreaAbility } from './abilities/area.ts';
import type { CloakAbility } from './abilities/cloak.ts';
import type { ManeuverAbility } from './abilities/maneuver.ts';
import type { TransformAbility } from './abilities/transform.ts';
import type { ImprobabilityAbility } from './abilities/improbability.ts';
import type { SoundSettings } from './sound-recipe.ts';

export type Ability =
  | ProjectileAbility
  | BeamAbility
  | ChannelAbility
  | ShieldAbility
  | BlinkAbility
  | TeleportAbility
  | RewindAbility
  | SummonAbility
  | BuffAbility
  | AreaAbility
  | CloakAbility
  | ManeuverAbility
  | TransformAbility
  | ImprobabilityAbility;
export type AbilityType = Ability['type'];
export type Slot = 'primary' | 'secondary';

// ---------------------------------------------------------------- ships

export interface ModelConfig {
  type: string;
  color: Color;
  accent: Color;
  engine: Color;
  windows?: Color;
  scale: Positive;
}

/** What a signature changes about an ability: any of its settings, for an ability of this type only. */
export interface SignatureChange {
  type: AbilityType;
  [setting: string]: Json;
}

/** The improvement that only this ship can get, in the campaign and the gauntlet: something new that it can do. */
export interface ShipSignature {
  name: string;
  description: string;
  change: { primary?: SignatureChange; secondary?: SignatureChange; gear?: SignatureGear };
}

export interface ShipConfig {
  id: ShipId;
  name: string;
  inspiration?: string;
  role?: string;
  description?: string;
  score: NonNegative;
  crew: Positive;
  crewMax?: Positive;
  energy: { max: NonNegative; regenPerSecond: NonNegative };
  mass: Positive;
  radius: Positive;
  thrust: NonNegative;
  maxSpeed: NonNegative;
  turnRate: Degrees;
  model: ModelConfig;
  ai: { preferredRange: NonNegative; savesLongShots?: boolean };
  primary?: Ability;
  secondary?: Ability;
  signature?: ShipSignature;
}

// ---------------------------------------------------------------- game.json

/** What sits in the middle of the arena. */
export type CentralBodyKind = 'planet' | 'star' | 'blackHole';

/** game.json centralBody.solarFlares: what a star throws at ships (src/sim/hazards/flare-and-jets.ts). */
export interface SolarFlareConfig {
  /** Seconds of calm between one flare and the next warning: [min, max]. */
  interval: NonNegativeRange;
  /** Seconds the flare builds up on the star's surface, where everyone can see it, before it erupts. */
  warning: NonNegative;
  /** How wide the flare's wedge is, edge to edge. */
  spreadDegrees: Degrees;
  /** How far from the star's centre the flare's front travels before it fades. */
  reach: NonNegative;
  /** How fast the front travels outward, units per second. */
  speed: Positive;
  /** How deep the front is: a ship inside this band behind the front is caught. */
  thickness: NonNegative;
  /** Seconds a caught ship is disabled (every system off: no steering, thrust or weapons). A shield or invulnerability keeps it out. */
  disableSeconds: NonNegative;
  color: Color;
}

/** game.json centralBody.ionJets: what a black hole throws at ships (src/sim/hazards/flare-and-jets.ts). */
export interface IonJetConfig {
  /** Seconds of calm between one burst and the next warning: [min, max]. */
  interval: NonNegativeRange;
  /** Seconds the jets glow faintly along their axis before they fire. */
  warning: NonNegative;
  /** Seconds the jets fire. */
  duration: NonNegative;
  /** How wide each jet is. */
  width: NonNegative;
  /** How far from the black hole's centre each jet reaches. */
  reach: Positive;
  /** Push at the base of a jet, units per second per second; it falls in a straight line to 0 at the far end. */
  push: number;
  /** How fast the jets' axis turns, degrees per second (they point both ways along it). */
  precessionDegreesPerSecond: Degrees;
  color: Color;
}

/** game.json centralBody.defensePlatforms: the platforms round some planets, which are nobody's and fire at every ship that comes near (src/sim/hazards/platform.ts). */
export interface DefensePlatformConfig extends PlatformConfig {
  /**
   * How many a planet has on average: a match rolls the whole number below or above it.
   * @minimum 0
   * @maximum 20
   */
  perPlanet: number;
}

/** game.json centralBody.minefield: the belt of mines round some planets (src/sim/hazards/mine.ts). */
export interface MinefieldConfig extends MineConfig {
  /**
   * Which part of the planets have one.
   * @minimum 0
   * @maximum 1
   */
  share: number;
  /** How many mines there are in it. */
  count: Count;
}

/** game.json powerUps.kinds[]: one kind of power-up. Each of its effects is left out if it doesn't have it. */
export interface PowerUpKind {
  name: string;
  /** How often it comes up, next to the others. */
  weight: NonNegative;
  color: Color;
  /** Crew it gives, as a share of the ship's full crew. */
  crewShare?: NonNegative;
  /** Energy it gives, as a share of a full battery. */
  energyShare?: NonNegative;
  /** Seconds of shield. */
  shieldSeconds?: NonNegative;
  /** How long the multipliers below last. */
  seconds?: NonNegative;
  /** While it lasts, the battery fills this many times as fast. */
  regenMultiplier?: NonNegative;
  thrustMultiplier?: NonNegative;
  maxSpeedMultiplier?: NonNegative;
  turnMultiplier?: NonNegative;
  damageMultiplier?: NonNegative;
}

export interface CentralBodyType {
  type: string;
  /** planet (default), star or blackHole. Stars fire solar flares, black holes ion jets. */
  kind?: CentralBodyKind;
  /** Mass multiplier on top of the size rule: denser bodies pull harder without being bigger (default 1). */
  densityMultiplier?: NonNegative;
  look?: string;
  weight?: NonNegative;
  names?: string[];
  palettes?: BodyPalette[];
  atmosphereColors?: Color[];
  cloudColor?: Color;
  clouds?: number;
  land?: number;
  iceCaps?: number;
  glow?: number;
  rings?: NonNegative;
  rotationSpeed?: Degrees;
  asteroidColors?: Color[];
}

export interface CameraConfig {
  minViewHeight: Positive;
  maxViewHeight: Positive;
  margin: NonNegative;
  followSpeed: NonNegative;
  swingSpeed: Positive;
  zoomSpeed: Positive;
}

export interface StartPosition {
  x: number;
  y: number;
  angle?: Degrees;
}

/** What a skill level does to the computer pilot (see src/config/skill.ts). */
export interface SkillLevel {
  reactionTimeMultiplier: NonNegative;
  aimErrorMultiplier: NonNegative;
  /**
   * @minimum 0
   * @maximum 1
   */
  energyShare: number;
  leadsExactly: boolean;
}

export interface GameConfig {
  physics: {
    /**
     * Seconds. Much less and the page can't keep up; much more and shots jump over ships.
     * @minimum 0.001
     * @maximum 0.05
     */
    timestep: number;
    gravitationalConstant: NonNegative;
    gravitySoftening: NonNegative;
    absoluteMaxSpeed: Positive;
  };
  /** Smaller than the limit, and more copies of it are in view than can be drawn. */
  arena: {
    /** @minimum 500 */
    width: number;
    /** @minimum 500 */
    height: number;
  };
  /** Where the central body is, how it pulls and hits, and its hazards. How it looks (and its kind) comes from variety.centralBodyTypes. */
  centralBody: {
    radius: NonNegative;
    mass: NonNegative;
    x: number;
    y: number;
    restitution: NonNegative;
    damagePerSpeed: NonNegative;
    minDamage: NonNegative;
    /** Inside `radiusMultiplier` central-body radii, a ship that dives is pulled `fallMultiplier` x as hard, and its engine is stronger and may pass its top speed: `thrustMultiplier` x and up to `maxSpeedMultiplier` x at the surface, falling linearly to 1x at the edge. */
    slingshot?: {
      radiusMultiplier: NonNegative;
      maxSpeedMultiplier: NonNegative;
      thrustMultiplier: NonNegative;
      fallMultiplier: NonNegative;
    };
    /** Stars' flares. */
    solarFlares?: SolarFlareConfig;
    /** Black holes' jets. */
    ionJets?: IonJetConfig;
    /** Some planets' armed platforms. */
    defensePlatforms?: DefensePlatformConfig;
    minefield?: MinefieldConfig;
    /** How it turns into another, in a melee where it does so after every ship lost. */
    change: { delaySeconds: NonNegative; seconds: Positive };
  };
  asteroids: {
    /** How many asteroids a match starts with: a [min, max] range rolled per match ([n, n] for exactly n). */
    count: CountRange;
    minRadius: Positive;
    maxRadius: Positive;
    density: Positive;
    hpPerRadius: NonNegative;
    healthMultiplier: NonNegative;
    /**
     * (Much smaller, and every rock turns into a cloud of crumbs too many to move.)
     * @minimum 5
     */
    splitMinRadius: number;
    /**
     * @asType integer
     * @minimum 0
     * @maximum 20
     */
    fragments: number;
    respawnDelay: NonNegative;
    /** A shower's rocks start the match at least this far from the central body. */
    spawnMinDistanceFromCentralBody: NonNegative;
    respawn: boolean;
    /** How they go over from one layout to another when the central body changes (src/sim/asteroid/bend.ts). */
    bend: { acceleration: Positive; waveSpeed: Positive };
    /** How the asteroids are laid out: one of `layouts`, or "random" to roll one per match by weight. */
    layout: AsteroidLayout | 'random';
    layouts: AsteroidLayouts;
  };
  variety: {
    centralBodyRadiusMultiplier: PositiveRange;
    /**
     * @minimum -10
     * @maximum 10
     */
    massExponent: number;
    nebulaPalettes: Count;
    centralBodyTypes: CentralBodyType[];
  };
  /** Things that drift in near the central body for the ships to fight over (src/sim/hazards/power-up.ts). */
  powerUps: {
    enabled: boolean;
    firstInterval: NonNegativeRange;
    interval: NonNegativeRange;
    arrivalSeconds: NonNegative;
    lifetime: Positive;
    radius: Positive;
    orbitRadii: NonNegativeRange;
    /**
     * Much faster and it couldn't hold its orbit at physics.absoluteMaxSpeed, and would fall in.
     * @minimum 0
     * @maximum 2
     */
    orbitSpeedMultiplier: number;
    pullRange: NonNegative;
    pullSpeed: NonNegative;
    kinds: PowerUpKind[];
  };
  /** The hazard levels picked on the menu (low, normal, high): each one's multiplier on the arena's hazards (see src/sim/world/hazard-level.ts). */
  hazardMultipliers: Record<'low' | 'normal' | 'high', NonNegative>;
  /** What the words for each hazard picked on its own come to (src/sim/world/custom-hazards.ts). */
  customHazards: {
    asteroidMultipliers: Record<'few' | 'many' | 'packed', Positive>;
    flareMultipliers: Record<'rare' | 'often', Positive>;
    powerUpMultiplier: Positive;
  };
  /** The special rules to pick from for a fight (src/melee/arena-choice.ts). */
  arenaRules: ArenaRule[];
  collisions: {
    restitution: NonNegative;
    damagePerSpeed: NonNegative;
    minDamageSpeed: NonNegative;
    asteroidDamagePerImpulse: NonNegative;
  };
  jokes: JokesConfig;
  highlights: HighlightsConfig;
  combat: {
    ownShotsHurt: boolean;
    projectileArmTime: NonNegative;
    repeatsPerSecond: Positive;
    secondaryRepeatsPerSecond: Positive;
    heldRestartSeconds: NonNegative;
  };
  match: {
    /** @minItems 2 */
    startPositions: StartPosition[];
    teamStartPositions: {
      /** @minItems 3 */
      blue: StartPosition[];
      /** @minItems 3 */
      orange: StartPosition[];
    };
    startOrbiting: boolean;
    endDelay: NonNegative;
    replaySeconds: Positive;
    /** How a player's next ship comes into a fight that goes on. */
    gate: {
      waitSeconds: NonNegative;
      openSeconds: NonNegative;
      topSpeedFraction: NonNegative;
      guardSeconds: NonNegative;
    };
  };
  ai: {
    aimErrorDegrees: Degrees;
    reactionTime: NonNegative;
    centralBodySafetyMargin: number;
    lookAheadTime: NonNegative;
    /** How full the battery must be before a battery-draining beam fires. */
    superweaponCharge: number;
    /**
     * How far off the pilot's aim is always allowed to be when it fires, per
     * kind of weapon. A big or close target allows more; this is the floor
     * for a small or distant one.
     */
    minimumAimToleranceDegrees: { shot: Degrees; chargedShot: Degrees; beam: Degrees; burn: Degrees; dive: Degrees };
    /** What the levels on the menu do to the settings above. Normal is those settings as they are. */
    skillLevels: { easy: SkillLevel; hard: SkillLevel };
  };
  render: {
    /**
     * @minimum 1
     * @maximum 150
     */
    cameraFov: number;
    /**
     * @asType integer
     * @minimum 0
     * @maximum 100000
     */
    starCount: number;
    /** @minItems 2 */
    playerColors: Color[];
    teamColors: {
      /** @minItems 3 */
      blue: Color[];
      /** @minItems 3 */
      orange: Color[];
    };
    rebelColor: Color;
    showPlayerRings: boolean;
    /** Seconds the player ring takes to close in onto each ship that a person flies at the start of a duel; 0 turns it off. */
    startHighlightSeconds: number;
    camera: CameraConfig;
    bloom: { strength: number; radius: number; threshold: number };
    /**
     * How to draw on desktops (high) and on phones and tablets (low), or either for both; see Renderer deviceQuality.
     * @minProperties 1
     */
    quality: { high?: QualityConfig; low?: QualityConfig };
    batterySaver: { maxFramesPerSecond: Positive; maxPixelRatio: Positive };
    galaxyCount: Count;
    distantGalaxyCount: Count;
    /** None, or none with a colour in it: a sky without a nebula. */
    nebulaPalettes: Color[][];
    explosion: ExplosionConfig;
  };
}

/** game.json render.quality.high / .low: how the arena is drawn. */
export interface QualityConfig {
  /** Most screen pixels drawn per page (CSS) pixel. */
  maxPixelRatio: Positive;
  /** The bloom glow (a few full-screen blurs every frame). */
  bloom: boolean;
  /** Draw into a 4x multisampled HDR buffer, for smooth edges. */
  multisample: boolean;
}

/** game.json "jokes": told in the highlights of a fight, about a ship that crashed itself to death (src/replay/joke.ts). */
export interface JokesConfig {
  /** Only a crash at this share of the ship's own top speed (maxSpeed) or faster gets a joke, counting only the speed straight into what it hit: 0.5 = half. */
  topSpeedFraction: number;
  /** Lines for crashing into the central body (or a singularity) / an asteroid. {ship}, {body} and {speed} are filled in. */
  centralBody: string[];
  asteroid: string[];
}

/** game.json "highlights": the moments of a fight played again before its result (src/replay/highlights.ts). */
export interface HighlightsConfig {
  most: Count;
  secondsBefore: Positive;
  secondsAfter: Positive;
  tradeSeconds: NonNegative;
  streak: Count;
  /** @maximum 1 */
  closeCrewShare: NonNegative;
  snipeDistance: Positive;
  mismatch: { takenShare: NonNegative; dealtShare: NonNegative };
  lines: { trade: string[]; streak: string[]; close: string[]; snipe: string[]; mismatch: string[]; final: string[] };
}

/** render.explosion in config/game.json. */
export interface ExplosionConfig {
  maxPieces: Count;
  extraShards: Count;
  debrisSpeed: Range;
  debrisSpin: Range;
  debrisLife: NonNegativeRange;
  fireballPuffs: Count;
  secondaryBlasts: Count;
  /**
   * @asType integer
   * @minimum 0
   * @maximum 10000
   */
  sparks: number;
  smoke: boolean;
}

// ---------------------------------------------------------------- the other files

/** One player's keys (KeyboardEvent.code values). Without `down`, the menu uses `right` to move down. */
export type PlayerKeys = Record<'thrust' | 'left' | 'right' | 'primary' | 'secondary', KeyCode> & { down?: KeyCode };

export interface ControlsConfig {
  /** @minItems 2 */
  players: PlayerKeys[];
  pause?: KeyCode;
  mute?: KeyCode;
  mode?: KeyCode;
  replay?: KeyCode;
  ark?: KeyCode;
  retreat?: KeyCode;
  settings?: KeyCode;
}

/** The net.json settings that decide the input delay: the host's apply to both players (StartInfo.tune). */
export type DelayTuning = Pick<
  NetConfig,
  'adaptiveDelay' | 'minInputDelayMs' | 'maxInputDelayMs' | 'delayMarginMs' | 'delayWindowSeconds'
>;

export interface NetConfig {
  peerjs: Record<string, unknown>;
  roomPrefix: string;
  /**
   * @asType integer
   * @minimum 1
   * @maximum 20
   */
  roomCodeLength: number;
  /**
   * A typed code loses anything but capital letters and digits.
   * @pattern ^[A-Z0-9]+$
   */
  roomCodeAlphabet: string;
  inputDelayMs: NonNegative;
  adaptiveDelay: boolean;
  minInputDelayMs: NonNegative;
  maxInputDelayMs: NonNegative;
  delayMarginMs: NonNegative;
  delayWindowSeconds: NonNegative;
  hashCheckSeconds: Positive;
  waitingNoticeSeconds: NonNegative;
  connectTimeoutSeconds: Positive;
  pingSeconds: Positive;
  awaySeconds: NonNegative;
  rejoinSeconds: NonNegative;
  maxSpectators: Count;
}

export interface TeamsConfig {
  defaultBudget: WholeNumber;
  minBudget: WholeNumber;
  maxBudget: PositiveWhole;
  budgetStep: PositiveWhole;
  allowDuplicates: boolean;
  duplicateGap: WholeNumber;
  /**
   * @asType integer
   * @minimum 0
   * @maximum 10000
   */
  drawAttempts: number;
  drawSlack: NonNegative;
}

/** What an upgrade of the gauntlet multiplies: a ship's stats, and what its abilities cost. */
export interface UpgradeStats {
  crew?: Positive;
  energy?: Positive;
  regen?: Positive;
  thrust?: Positive;
  maxSpeed?: Positive;
  turnRate?: Positive;
  abilityCost?: Positive;
  primaryCost?: Positive;
  primaryRange?: Positive;
}

/** game.json arenaRules[]: a rule for every ship of a fight. (Crew and battery stay as they are.) */
export interface ArenaRule {
  id: string;
  name: string;
  text: string;
  multiply: Omit<UpgradeStats, 'crew' | 'energy'>;
}

/** What an upgrade of the gauntlet builds into a ship that changes how it plays (src/sim/ship/gear.ts). */
export interface Gear {
  swing?: {
    angle: Degrees;
    /** @minimum 3 */
    shots: Count;
  };
  bankShot?: { bounces: Count; damageMultiplier?: Positive };
  mineLayer?: {
    damage: Positive;
    triggerRadius: Positive;
    lifetime: Positive;
    /** @minimum 0.1 */
    every: number;
  };
  hotExhaust?: {
    damage: Positive;
    radius: Positive;
    lifetime: Positive;
    /** @minimum 0.05 */
    every: number;
  };
  ram?: {
    damage: Positive;
    /** @minimum 1 @maximum 360 */
    arc: Degrees;
  };
}

/** What a ship's signature builds into it (src/sim/ship/gear.ts). */
export interface SignatureGear {
  maw?: {
    crew: Positive;
    /** @minimum 1 @maximum 360 */
    arc: Degrees;
  };
}

/** A ship as it flies: with what the gauntlet's upgrades and its signature built into it, if any. */
export type FittedShip = ShipConfig & {
  gear?: Gear & SignatureGear;
  /** It is the Dominion's flagship. */
  flagship?: FlagshipFit;
  /** How many times as far its main gun reaches as the one it came with, if an upgrade has lengthened it. */
  rangeGained?: number;
  /** The crew it still has as it enters the fight, if not all of them. (A campaign's ships are fitted so, as those in reserve have lost some too.) */
  aboard?: number;
};

export interface GauntletUpgrade {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  /** @pattern ^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.\-]*$ */
  icon: string;
  description: string;
  limit: Count;
  multiply?: UpgradeStats;
  fit?: Gear;
}

/** What a stop on the map of a gauntlet can be: a plain fight, one with a stronger ship and pilot, a mission, a boss, or a dock that brings crew back. */
export type StopKind = 'ship' | 'ace' | 'mission' | 'boss' | 'dock';

/** One column of a gauntlet's map: who comes there, and where. */
export interface GauntletFight {
  /** The balance scores its ship may have. */
  score: NonNegativeRange;
  skill: Skill;
  hazards: HazardLevel;
  /**
   * @minItems 1
   * @maxItems 5
   * @uniqueItems true
   */
  stops?: StopKind[];
  boss?: GauntletMission;
}

/** A mission of config/missions.json as a gauntlet has it, or its own raid on a convoy ("convoy") or tug of war ("tug"). */
export interface GauntletMission {
  id: string;
  worth: NonNegative;
  /** In place of what the mission has itself. */
  seconds?: Positive;
  ships?: PerPlayer;
  atOnce?: PerPlayer;
  crew?: PerPlayer;
  power?: PerPlayer;
  rocks?: PerPlayer;
}

export interface GauntletConfig {
  /**
   * @minItems 1
   * @maxItems 100
   */
  fights: GauntletFight[];
  /**
   * @minimum 0
   * @maximum 1
   */
  crewBackPerWin: number;
  /**
   * @minimum 0
   * @maximum 1
   */
  towedCrew: number;
  /**
   * @minimum 0
   * @maximum 1
   */
  repair: number;
  /**
   * @minimum 0
   * @maximum 1
   */
  signature: number;
  /**
   * @minimum 0
   * @maximum 1
   */
  graft: number;
  /**
   * How many choices there are after a win: a repair and upgrades.
   * @asType integer
   * @minimum 1
   * @maximum 6
   */
  choices: number;
  points: {
    win: NonNegative;
    crewLeft: NonNegative;
    skill: Record<Skill, NonNegative>;
  };
  picks: {
    /** @asType integer @minimum 1 @maximum 5 */
    ship: number;
    /** @asType integer @minimum 1 @maximum 5 */
    ace: number;
    /** @asType integer @minimum 1 @maximum 5 */
    mission: number;
    /** @asType integer @minimum 1 @maximum 5 */
    boss: number;
  };
  /**
   * @minimum 0
   * @maximum 1
   */
  dock: number;
  missions: GauntletMission[];
  convoy: {
    /** @asType integer @minimum 1 @maximum 20 */
    transports: number;
    /** @asType integer @minimum 1 @maximum 20 */
    stop: number;
    hp: PerPlayer;
  };
  upgrades: GauntletUpgrade[];
}

/** What a place of the campaign gives. */
export interface CampaignGoods {
  metal?: Count;
  crew?: Count;
}

/** Who fights for a place of the campaign. */
export interface CampaignGuards {
  /**
   * @minimum 0
   * @maximum 1
   */
  chance?: number;
  /** How many there are: near where the ark starts, and near the flagship. */
  ships: CountEnds;
  /** The balance scores they may have. */
  score: NonNegativeRange;
  /**
   * The ships they are drawn from, in place of the Dominion's.
   * @minItems 1
   */
  from?: ShipId[];
  skill: Skill;
  hazards: HazardLevel;
  /** @maximum 6 */
  platforms?: Count;
  /** @maximum 60 */
  mines?: Count;
  holdOut?: { seconds: Positive; first: NonNegative; every: NonNegative; toTheEnd?: boolean };
  ambush?: boolean;
  tug?: { falls: boolean };
  ward?: boolean;
  setting?: { shower?: boolean; asteroids?: Positive; powerUps?: Positive; storm?: StormConfig };
}

/** What something at a place brings. */
export type PlaceGift = CampaignGoods & {
  blueprints?: Count;
  improvements?: Count;
  rareImprovements?: Count;
  mods?: Count;
};
/** What stopping a whole convoy brings: ace pilots too. */
export type ConvoyGift = PlaceGift & { aces?: Count };

/** Transports that the guards escort: what the option gives is for each one that is stopped, and there is more for all of them. */
export interface ConvoyGuard {
  /**
   * @asType integer
   * @minimum 1
   * @maximum 12
   */
  transports: number;
  all?: ConvoyGift;
}

/** Who guards a place of the campaign's map. */
export type PlaceGuards = CampaignGuards & {
  multiply?: UpgradeStats;
  convoy?: ConvoyGuard;
  duel?: boolean;
  joins?: boolean;
  lends?: boolean;
  /** They are those of the option before. */
  same?: boolean;
};

/** What there is for sale at a market, and what it costs. */
export interface MarketLot {
  takes: CampaignGoods;
  gives: CampaignGoods & { probes?: Count; blueprint?: boolean; mods?: Count };
}

/** The smugglers' market (src/campaign/market.ts). */
export interface CampaignMarket {
  swaps: { takes: CampaignGoods; gives: CampaignGoods }[];
  table: Count;
  shop: {
    stock: Count;
    /** @asType integer @minimum 1 */
    every: number;
    goods: MarketLot[];
  };
  deals: MarketLot[];
}

/** Something to do at a place of the campaign. */
export interface CampaignOption {
  name: string;
  guards?: PlaceGuards;
  gives?: PlaceGift;
  left?: 'ace' | 'blueprint' | 'mod' | 'scrap';
  /** Hexes around the place. */
  uncovers?: Count;
  /** How much the alarm falls. */
  calms?: Positive;
  /** Places. */
  tells?: Count;
  trades?: boolean;
  slows?: {
    moves: Count;
    /** @asType integer @minimum 1 */
    turns: number;
  };
  holds?: boolean;
  quest?: boolean;
  market?: CampaignMarket;
}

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

/** What the ark can do for its ships in a battle, once (src/fight-setup/ark-help.ts). */
export interface CampaignHelp {
  crate: { name: string; crewShare: NonNegative; seconds: Positive; color: Color };
  volley: {
    /** @asType integer @minimum 1 @maximum 6 */
    rows: number;
    /** @asType integer @minimum 1 @maximum 30 */
    shells: number;
    spacing: Positive;
    behind: NonNegative;
    damage: NonNegative;
    speed: Positive;
    seconds: Positive;
    radius: Positive;
    color: Color;
  };
}

/** How a place looks on the map. */
export type PlaceLook =
  | 'planet'
  | 'mine'
  | 'derelict'
  | 'wrecks'
  | 'station'
  | 'call'
  | 'patrol'
  | 'convoy'
  | 'gate'
  | 'shipyard'
  | 'listeningPost'
  | 'relay'
  | 'refugees'
  | 'nest'
  | 'market'
  | 'rival'
  | 'vault'
  | 'lastArk';

/** A kind of place on the campaign's map. */
export interface CampaignPlace {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  look: PlaceLook;
  planet?: string;
  /** @minItems 1 */
  names: string[];
  /** What is read about it until the ark has been there. */
  fromAfar?: string;
  description: string;
  count: Count;
  /** Only some maps have it (map.rare). */
  rare?: boolean;
  /** The id of another place. */
  insteadOf?: string;
  /**
   * How far from the ark's start to the flagship: 0 is the start, 1 the flagship.
   * @minItems 2
   * @maxItems 2
   */
  where: NonNegativeRange;
  /**
   * @minItems 1
   * @maxItems 4
   */
  options: CampaignOption[];
  eachTurn?: CampaignGoods;
  alarm: NonNegative;
  weakens?: UpgradeStats;
  lastBattle?: {
    fewerEscorts?: Count;
    noShield?: boolean;
    rebels?: {
      score: NonNegativeRange;
      skill: Skill;
      /** @minimum 0.01 @maximum 1 */
      crew: number;
    };
  };
  /** Hexes a turn, for ships that go about. */
  moves?: Count;
  /** They look for nobody, and let the ark come to them. */
  peaceful?: boolean;
  gate?: boolean;
  hears?: boolean;
  /** A faction's (factions.list). */
  homeworld?: boolean;
}

/** Those who hold a part of the campaign's galaxy, and what they fly (src/campaign/factions.ts). */
export interface CampaignFaction {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  description: string;
  color: Color;
  /** @minItems 1 */
  homes: string[];
  ships: { small: ShipId[]; middle: ShipId[]; great: ShipId[] };
}

/** How much more than usual the ships of a size are worth in the campaign (src/campaign/factions.ts, `sized`). */
export interface CampaignSize {
  metal: Positive;
  /** (What abilities cost isn't among them: a graft would bring its own.) */
  multiply: Omit<UpgradeStats, 'abilityCost' | 'primaryCost' | 'primaryRange'>;
  dominion: ShipId[];
}

/** What lies between the places of the campaign's map (src/campaign/terrain.ts). */
export interface CampaignTerrain {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  look: 'star' | 'blackHole' | 'nebula' | 'belt' | 'storm';
  name: string;
  description: string;
  count: Count;
  /** @asType integer @minimum 1 @maximum 30 */
  hexes: number;
  /**
   * @minItems 2
   * @maxItems 2
   */
  where: NonNegativeRange;
  blocks?: boolean;
  leads?: boolean;
  swing?: Count;
  stops?: boolean;
  sight?: Count;
  hides?: boolean;
  calms?: NonNegative;
  keepsOut?: boolean;
  drifts?: Count;
  battle?: {
    body?: CentralBodyKind;
    asteroids?: Positive;
    regen?: Positive;
    hazards?: HazardLevel;
    ambush?: boolean;
  };
}

/** What a quest brings at its end. */
export type CampaignGift = PlaceGift & {
  ship?: boolean;
  blueprint?: boolean;
  /** @maximum 1 */
  weakens?: Positive;
  alarm?: NonNegative;
};

/** An odd rule that battles have while a quest is on: what it does to every ship on both sides, and to the arena. */
export interface CampaignOddity {
  name: string;
  text: string;
  multiply?: Omit<UpgradeStats, 'crew'>;
  setting?: { body?: CentralBodyKind; shower?: boolean; asteroids?: Positive };
}

/** One step of a quest: exactly one of `go`, `track`, `give`, `fight`, `lend`, `hold` and `choose` (src/campaign/quests.ts). */
export interface CampaignStep {
  text: string;
  go?: { distance: CountRange; terrain?: string };
  track?: { distance: CountRange };
  give?: { name: string; metal: NonNegative; crew: NonNegative };
  fight?: {
    name: string;
    foe?: string;
    guards: CampaignGuards;
    ship?: boolean;
    fly?: 'first' | 'ship';
    /**
     * What is different about the guards of each battle after the first.
     * @minItems 1
     */
    rounds?: { score: NonNegativeRange; skill: CampaignGuards['skill'] }[];
  };
  /** @asType integer @minimum 1 */
  lend?: number;
  /** @asType integer @minimum 1 */
  hold?: number;
  /**
   * @minItems 2
   * @maxItems 3
   */
  choose?: { name: string; text: string; gives: CampaignGift }[];
}

/** A short job for the ark: a card that a call on the map leads to. */
export interface CampaignQuest {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  text: string;
  ship?: string;
  /**
   * @minItems 2
   * @maxItems 2
   */
  score?: NonNegativeRange;
  /** @asType integer @minimum 1 */
  turns: number;
  hunted?: boolean;
  /** Battles have one of `quests.oddities` while it is on. */
  odd?: boolean;
  /** Which kind of place (id) comes after the ark, and after how many turns another one does. */
  chased?: {
    by: string;
    /** @asType integer @minimum 1 */
    every: number;
  };
  /**
   * @minItems 1
   * @maxItems 3
   */
  steps: CampaignStep[];
  gives?: CampaignGift;
  failed: string;
}

/** An improvement of a blueprint that only the campaign has. */
export interface CampaignImprovement {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  /** @pattern ^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.\-]*$ */
  icon: string;
  description: string;
  build: { metal: Positive; crew: Positive };
  /** @asType integer @minimum 1 */
  room: number;
}

/** What a mod of the ark does at one level: all of it, not only what it does more than the level before. */
export interface ArkModLevel {
  description: string;
  /** What it takes to raise the mod to this level. */
  metal?: NonNegative;
  adds?: {
    moves?: Count;
    sight?: Count;
    signals?: Count;
    docks?: Count;
    probes?: Count;
    metal?: Count;
    wing?: Count;
    room?: Count;
  };
  atOnce?: boolean;
  /** @maximum 60 */
  guardSeconds?: Positive;
  help?: {
    kind: 'crate' | 'volley' | 'reserve' | 'turncoat';
    /** @asType integer @minimum 1 @maximum 20 */
    calls: number;
    damage?: Positive;
    forLosses?: boolean;
    energy?: boolean;
  };
  lone?: { multiply: UpgradeStats; perksTwice?: boolean };
  shipMetal?: Positive;
  movesOn?: boolean;
  fewerProbed?: Count;
  unseen?: Count;
  /** @minimum 0 @maximum 1 */
  alarm?: number;
  /** @exclusiveMinimum 0 @maximum 1 */
  surprise?: number;
  soonerAces?: Count;
  /** @minimum 0 @maximum 1 */
  pods?: number;
  /** @minimum 0 @maximum 1 */
  saves?: number;
  /** @minimum 0 @maximum 1 */
  recruits?: number;
  /** @minimum 0 @maximum 1 */
  scrap?: number;
  /** @minimum 0 @maximum 1 */
  tows?: number;
  /** @exclusiveMinimum 0 @maximum 1 */
  phoenix?: number;
  sharesPerk?: boolean;
  /** @asType integer @minimum 1 */
  takesBack?: number;
  /** @asType integer @minimum 1 */
  jumps?: number;
}

/** Something that is built into a slot of the ark and makes it better. (Not to be confused with a mod of the game: the player's tweaks.) */
export interface ArkMod {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  /** @pattern ^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.\-]*$ */
  icon: string;
  /** @minItems 1 @maxItems 9 */
  levels: ArkModLevel[];
  offWith?: string[];
  rare?: boolean;
}

export interface ArkMods {
  slots: { start: Count; most: Count };
  /** @asType integer @minimum 1 @maximum 6 */
  choices: number;
  instead: Count;
  /** @minimum 0 @maximum 1 */
  refund: number;
  rare: {
    /** @minimum 0 @maximum 1 */
    from: number;
    /** @minimum 0 @maximum 1 */
    chance: number;
  };
  list: ArkMod[];
  pairs: { needs: Record<string, Count>; text: string }[];
}

/** What a player can do in a campaign to unlock a start. */
export type CampaignFeat = 'bays' | 'mods' | 'wins' | 'aces' | 'quests' | 'worlds' | 'trust' | 'starts';

/** A way to set off on a campaign. */
export interface CampaignStart {
  /** @pattern ^[A-Za-z0-9_-]{1,64}$ */
  id: string;
  name: string;
  description: string;
  metal: Count;
  crew: Count;
  ships: ShipId[];
  ace?: boolean;
  mods?: string[];
  alarm?: NonNegative;
  patron?: string;
  unlock?: {
    by: CampaignFeat;
    /** @asType integer @minimum 1 */
    count: number;
    text: string;
  };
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

export interface CampaignDifficulty {
  /** @asType integer @minimum -2 @maximum 2 */
  enemySkill: number;
  alarmMultiplier: NonNegative;
}

/** config/campaign.json. */
export interface CampaignConfig {
  map: {
    /** @asType integer @minimum 7 @maximum 31 */
    width: number;
    /** @asType integer @minimum 5 @maximum 21 */
    height: number;
    spacing: Count;
    rare: Count;
    worlds: Count;
  };
  ark: {
    ship: ShipId;
    moves: Count;
    sight: Count;
    signals: Count;
    docks: Count;
    eachTurn: { metal: Count; crew: Count };
  };
  start: { name: string; description: string; metal: Count; crew: Count; ships: ShipId[] };
  starts: CampaignStart[];
  /** @asType integer @minimum 1 @maximum 3 */
  wing: number;
  enemyWing: {
    /** @minimum 0 @maximum 1 */
    two: number;
    /** @minimum 0 @maximum 1 */
    three: number;
  };
  countdown: NonNegative;
  retreat: WayOutConfig;
  alarm: { max: Positive; eachTurn: NonNegative };
  difficulty: { easy: CampaignDifficulty; hard: CampaignDifficulty };
  patrols: { sight: Count; huntFrom: NonNegative };
  raids: {
    from: NonNegative;
    /** @asType integer @minimum 1 */
    every: number;
    by: string;
  };
  probes: {
    carried: Count;
    /** @asType integer @minimum 1 */
    every: number;
  };
  terrain: CampaignTerrain[];
  blueprints: {
    /** @asType integer @minimum 1 */
    scans: number;
    room: Count;
    /** @asType integer @minimum 1 @maximum 6 */
    choices: number;
    signatures: Count;
    grafts: {
      /** @minimum 0 @maximum 1 */
      chance: number;
      /** @asType integer @minimum 1 */
      room: number;
      does: Record<string, string>;
    };
    /** @uniqueItems true */
    upgrades: string[];
    /** @uniqueItems true */
    rare: string[];
  };
  improvements: CampaignImprovement[];
  arkMods: ArkMods;
  platforms: PlatformConfig;
  mines: MineConfig;
  ambushes: AmbushConfig;
  help: CampaignHelp;
  aces: {
    /** @asType integer @minimum 1 */
    wins: number;
    ranks: Count[];
    /** @asType integer @minimum 1 @maximum 6 */
    choices: number;
    /** @minItems 1 */
    names: string[];
    /** @uniqueItems true */
    perks: string[];
  };
  quests: { carried: Count; oddities: CampaignOddity[]; list: CampaignQuest[] };
  dominion: ShipId[];
  sizes: { middle: CampaignSize; great: CampaignSize };
  factions: {
    reach: Count;
    apart: Count;
    steps: { small: Positive; middle: Positive; great: Positive };
    trust: { battle: Count; quest: Count; home: Count; homeLost: Count };
    wary: Count;
    list: CampaignFaction[];
  };
  flagship: {
    name: string;
    ship: ShipId;
    /** @minimum 1 */
    moves: Count;
    fit: FlagshipFit;
    multiply: UpgradeStats;
    escorts: CampaignGuards;
  };
  /** @minItems 1 */
  places: CampaignPlace[];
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

/** config/sound.json. */
export type SoundConfig = SoundSettings;

/** config/ships/index.json. (300: the most ships the picker has room for.) */
export interface ShipList {
  /**
   * @minItems 1
   * @maxItems 300
   * @uniqueItems true
   */
  ships: ShipId[];
}

/** Everything loadConfig() returns. */
export interface Config {
  game: GameConfig;
  controls: ControlsConfig;
  ships: ShipConfig[];
  sound: SoundConfig;
  net: NetConfig;
  teams: TeamsConfig;
  gauntlet: GauntletConfig;
  campaign: CampaignConfig;
  missions: MissionsConfig;
}

/** Reads a JSON file by its path from the project root (src/config/shipped-config.ts in the game, fs in most tests and tools). Throws if there is none. */
export type ReadJson = (path: string) => any;

/** One player's controls for one step, from a keyboard, the AI or the network. */
export interface Input {
  thrust: boolean;
  left: boolean;
  right: boolean;
  primary: boolean;
  secondary: boolean;
}

/** Any parsed JSON value. Code that edits config generically (tweaks, migrations) works on these. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
/** Saved config tweaks: file path -> JSON merge patch. */
export type TweakFiles = Record<string, Json>;

export type HazardLevel = 'low' | 'normal' | 'high';

export type Skill = 'easy' | 'normal' | 'hard';
