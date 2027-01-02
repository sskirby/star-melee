// The shapes of config/campaign.json: the campaign's map and places, factions, quests, market, and the ark with its mods. How such types work: src/config/types.ts.

import type {
  Count,
  CountEnds,
  NonNegativeRange,
  ShipId,
  Skill,
  HazardLevel,
  Positive,
  NonNegative,
  StormConfig,
  UpgradeStats,
  Color,
  CentralBodyKind,
  CountRange,
} from './types.ts';
import type { WayOutConfig, PlatformConfig, MineConfig, AmbushConfig, FlagshipFit } from './mission-types.ts';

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

/** What the ark can do for its ships in a fight, once (src/fight-setup/ark-help.ts). */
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
  finalFight?: {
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
  fight?: {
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

/** An odd rule that fights have while a quest is on: what it does to every ship on both sides, and to the arena. */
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
     * What is different about the guards of each round after the first.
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
  /** Fights have one of `quests.oddities` while it is on. */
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
    trust: { fight: Count; quest: Count; home: Count; homeLost: Count };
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
