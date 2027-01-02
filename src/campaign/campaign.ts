// The campaign: an ark ship explores a map of hexes turn by turn (config/campaign.json). It takes places from the
// Dominion, turns the metal and crew it finds into ships, and has to beat the flagship, which comes after the ark once the alarm is full.
//
// A turn: move the ark, do one thing at the place it is on, build and crew ships at any time, end the turn.
// `Campaign` has the rules and nothing of how fights are flown: `fight` says what the next one starts with, and
// `settle` takes how it ended. Everything that changes is in `state`, plain JSON that a browser can keep (`parseCampaign`).
//
// What is about one subject has a file of its own, with functions that take the campaign first: fights
// (src/campaign/campaign-fight.ts), the Dominion's ships and where they go (src/campaign/dominion.ts), quests, factions, markets, rivals...
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import {
  improved,
  improvementsOf,
  isGraft,
  perksOf,
  signatureId,
  takes,
  type Improvement,
} from '../fight-setup/improvements.ts';
import { suits, upgraded, withUpgrade } from '../fight-setup/upgrades.ts';
import { hexDistance, hexesOf, hexToward, wayTo, sameHex, type Hex } from '../maths/hex.ts';
import { clamp, makeRng, shuffled, type Rng } from '../maths/util.ts';
import {
  arrive,
  both,
  type Call,
  callFits,
  type Checks,
  rollQuest,
  handsFull,
  hasFoes,
  hasOdd,
  mayFight,
  nextTurn,
  nothing,
  type QuestNews,
  questsFit,
  questsOf,
  type QuestState,
  sendChasers,
  stillCalled,
  takeOn,
  winQuest,
} from './quests.ts';
import {
  factionsFit,
  type FactionState,
  freed,
  localShips,
  patronOf,
  settleFactions,
  sized,
  sizeOf,
  type TrustNews,
} from './factions.ts';
import { planFight, type CampaignFight, foeName, settled, shareGuards } from './campaign-fight.ts';
import type { FightResult } from './fight-result.ts';
import { aim, dominionMoves, type DominionNews, type Hunter } from './dominion.ts';
import { openStalls, stallsFit, type Stalls } from './market.ts';
import { startOf } from './campaign-starts.ts';
import { isSkill } from '../config/skill.ts';
import { bestOf, type LastArk, lastArkFits, leftAt, nothingLeft, putWreck, save } from './last-ark.ts';
import {
  aboardOf,
  type FittedMod,
  type ModAboard,
  modsFit,
  partsFit,
  offerMods,
  withMods,
  workingOf,
} from './ark-mods.ts';
import { placesToTell, type RivalNews } from './rival.ts';
import { rollTerrain, drifted, terrainFits, type Terrain } from './terrain.ts';
import type {
  ArkModLevel,
  CampaignConfig,
  CampaignDifficulty,
  CampaignGift,
  CampaignGoods,
  CampaignGuards,
  CampaignOption,
  CampaignPlace,
  CampaignStart,
  CampaignTerrain,
  ConvoyGift,
} from '../config/campaign-types.ts';
import type { FittedShip, GauntletUpgrade, ShipConfig, Skill } from '../config/types.ts';
import { type CampaignRules, isSolid, isTrial, FIRST_START } from '../config/campaign-rules.ts';
import { fromParts, GIVEN_PARTS } from '../config/old-ark-parts.ts';

/** A ship of the ark's fleet, with the crew it has left. */
export interface FleetShip {
  id: string;
  crew: number;
  /** Fights that it has won and come home from. */
  wins?: number;
  /** How many of those were not in the player's fleet: what an ace of the start or a captain who joins comes with. */
  winsElsewhere?: number;
  /** An ace has a name, and an improvement of its own: `perks` are those it can still choose from. */
  name?: string;
  perk?: string;
  /** The perks it got for more wins, after that first one. */
  more?: string[];
  perks?: string[];
}
/** An ace who has no ship: all that is theirs and not the ship's. */
export type Pilot = Omit<FleetShip, 'id' | 'crew'>;
export const pilotOf = ({ id: _, crew: __, ...pilot }: FleetShip): Pilot => pilot;

/** A place on the map. */
export interface Place extends Hex {
  /** Which of the config's places it is. */
  kind: string;
  name: string;
  /** The ships (ids) that guard each of its options. */
  guards: string[][];
  /** The ark's people hold it. */
  ours: boolean;
  /** The ark has been there, so the player knows what it gives. */
  visited?: boolean;
  /** Where it is headed, if it is ships that go about. */
  goal?: Hex;
  /** They are on their way to take back the place at `goal`. */
  raid?: boolean;
  /** The quest that somebody calls for here, once the ark has come to hear it. */
  quest?: Call;
  /** What it has to trade, if it is a market, since the ark came by. */
  market?: Stalls;
  /** The quest (id) that they are after the ark for. They know where it is, and are gone once the quest is over. */
  after?: string;
  /** How much of their crew its guards start a fight with, if a quest has weakened them: 0.5 is half. */
  weak?: number;
}

/** What the fight that is on is for: an option of the place where the ark is, ships that caught it (and where they are), a quest (id), or the flagship. */
export type Cause = { option: number } | { caughtBy: Hex } | { quest: string } | 'flagship';

export interface CampaignState {
  version: 1;
  seed: number;
  /** How wide the map is: `seen` counts by it. */
  width: number;
  turn: number;
  metal: number;
  crew: number;
  alarm: number;
  ark: Hex;
  /** Where the ark was before its last move: it falls back there from a lost fight. */
  from: Hex;
  /** How many hexes the ark has gone this turn. */
  moved: number;
  /** The ark has done something at a place this turn, which ends its moves. */
  acted: boolean;
  /** How many more hexes it can go this turn, for swinging past a star. */
  swung?: number;
  /** Something else happened to it or was done this turn, that leaves it its moves: it was caught, or a quest went on. */
  busy?: boolean;
  /** The mods in the ark's slots (src/campaign/ark-mods.ts). A campaign from before there were any had parts (`refits`), which `parseCampaign` makes into mods. */
  mods?: FittedMod[];
  /** The mods (ids) that the player may pick from: one of each list. */
  modOffers?: string[][];
  /** How many times there was something drawn for `modOffers`, so that each draw is another. */
  modDraws?: number;
  /** The rare mod that this campaign had for the ark was on offer. */
  rareOffered?: boolean;
  /** It began with one ship in a fight and without the ark's help, which are bought. A campaign from before that has been given them all (`parseCampaign`). */
  grows?: boolean;
  /** The crews of its ships are as large as their size makes them in the campaign (`sizes`). Missing in one from before that. */
  sized?: boolean;
  /** Two players fly the fights (left out for one, or the crew). Kept, so that a fight under way is the same after the page is loaded again. */
  pilots?: 2;
  /** Aces who got home without their ship, and wait for another. */
  waiting?: Pilot[];
  /** The best ace who was lost with a ship: they may turn up in the campaign after this one, if this one is lost. */
  fallen?: Pilot;
  /** What there is to save from the wreck of the ark of the campaign before, if that was lost. */
  lastArk?: LastArk;
  /** It goes no more than this many hexes a turn, up to and with this turn. */
  slowed?: { moves: number; until: number };
  /** It is among dense rocks, and goes no further this turn. */
  stuck?: boolean;
  /** What lies between the places. None in a campaign from before there was any. */
  terrain?: Terrain[];
  /** The hexes (as in `seen`) of black holes that the ark has been through: it is known where they lead. */
  charted?: number[];
  /** The probes there are to send, `extra` of them bought on top of those that the ark carries, and the turn in which the next one is ready. All of its own, if it isn't said. */
  probes?: { left: number; next: number; extra?: number };
  /** The hexes (as in `seen`) that a probe has crossed. */
  probed?: number[];
  fleet: FleetShip[];
  /** The ships (ids) it can build. */
  blueprints: string[];
  /** How many scans it has of ships (ids) that it can't build yet. */
  scans?: Record<string, number>;
  /** The improvements (ids) that blueprints have. */
  improved?: Record<string, string[]>;
  /** The improvements (ids) the player may choose from: one of each list. */
  offers?: string[][];
  /** The quests the player has taken on, and all (ids) that have been so far. */
  quests?: QuestState[];
  called?: string[];
  /** Whose space the galaxy is. None in a campaign from before there were factions. */
  factions?: FactionState[];
  /** Ships (ids) of the fleet that were destroyed, the last one last. */
  wrecked?: string[];
  /** The hexes that are uncovered, as places in a list of all, row by row. */
  seen: number[];
  /** Places it knows are there, seen or not, as places in `places`. */
  noticed: number[];
  places: Place[];
  flagship: Hex;
  /** The flagship has left home, as the alarm was full once, and is headed there. */
  hunt?: { goal: Hex };
  /** Where it was before that. */
  home?: Hex;
  /** Who flies with the flagship (ids). */
  escorts: string[];
  /** The rebels (ids) that are left to join in the fight against it. All that there were at first, if left out. */
  rebels?: string[];
  /** The way it set off (`id` of a start in the rules). The one that is open to all, if left out. */
  start?: string;
  /** How hard it is, if that isn't normal. */
  difficulty?: Exclude<Skill, 'normal'>;
  /** How many quests were finished. */
  questsDone?: number;
  /** How many ships of the fleet were lost (`shipsLost` below), and the names of the aces who were lost with theirs: in a campaign from before those were kept, only since then. */
  shipsLost?: number;
  acesLost?: string[];
  /** Parts (ids, from before there were mods) that it was given for being from before they were bought (see `grows`). */
  given?: string[];
  /** It was played with tweaked rules or ships at some time, so it unlocks no start. */
  tweaked?: boolean;
  fight: Cause | null;
  /** The campaign as it was in the fight that was just lost, until the turn ends: it can be taken back (`takeBack`). */
  before?: CampaignState;
  /** The turns in which the ark last took a fight back, and last jumped. */
  tookBack?: number;
  jumped?: number;
  /** The fight that is on has an odd rule, though the quest that made it so ended as the turn began. */
  odd?: boolean;
  /** Where the Dominion last saw the ark, until its ships have looked there. */
  trail?: Hex | null;
  /** The same, also after they have. */
  spotted?: Hex;
  /** How many fights there have been. */
  fights: number;
  over: 'won' | 'lost' | null;
}

/** A ship (id) that can't be built yet, how many scans of it there are and how many it needs. */
export interface Scanned {
  id: string;
  has: number;
  needs: number;
}

/** What came of the last thing that was done, for the player to read. */
export interface Outcome {
  metal: number;
  crew: number;
  blueprints: string[];
  /** Ships (ids) of the fleet that were lost. */
  lost: string[];
  /** Ships that the ark has more scans of now, but not enough to build them. */
  scanned?: Scanned[];
  /** There is an improvement to choose. */
  offer?: boolean;
  /** Ships (ids) that are in the fleet from now on. */
  joined?: string[];
  /** Factions whose trust has changed, and the names of those who let the player choose a ship. */
  trust?: TrustNews[];
  toPick?: string[];
  /** The transports of a convoy: how many were stopped, of how many. */
  convoy?: { stopped: number; of: number };
  /** Ace pilots who found no ship of the fleet without one. */
  noShipFor?: number;
  /** The name of a place whose guards are weaker now. */
  weakened?: string;
  /** The fight was won, even if nobody of the ark's is left of it: the end of a quest's. */
  won?: boolean;
  /** It was a fight, and not won. */
  lostFight?: boolean;
  /** Crew that the ark's sick bay has saved. */
  saved?: number;
  /** There is a mod to pick for the ark. */
  mods?: boolean;
  /** Crew of beaten ships who joined the ark, and metal of lost ones that came back to it. */
  recruits?: number;
  scrap?: number;
  /** Ships that are aces now, by their names, and aces that were lost. */
  aces?: Ace[];
  gone?: string[];
  /** The names of aces who got out of a ship that was lost, and aces who waited and have a ship now. */
  gotOut?: string[];
  boarded?: Ace[];
  /** The name of an ace who was in the wreck of the last ark. */
  found?: string;
  /** That wreck is somewhere on the new map. */
  wreckAhead?: boolean;
  /** The ark swung past a star: how many more hexes it can go. */
  swung?: number;
  /** The alarm fell by this much. */
  calmed?: number;
  /** What lies around the place is uncovered. */
  uncovered?: boolean;
  /** The ark is slower for some turns. */
  slowed?: { moves: number; turns: number };
  /** More probes that the ark carries. */
  probes?: number;
  /** The blueprint (ship id) that went for another. */
  swapped?: string;
  /** The name of a wreck that the Dominion has towed away. */
  towedOff?: string;
  /** What came of meeting a rival captain. */
  rival?: RivalNews;
  /** How the trial of a vault went. */
  trial?: 'passed' | 'failed';
  /** Who told of places nobody had seen, and of how many. `gone`: they are there no more. */
  told?: { name: string; marked: number; gone: boolean };
  /** It had to stop short of something unexplored: its name. */
  blocked?: string;
  /** Ships of the Dominion are where it went, and there is more to tell than that: a fight is on. With their name, if they aren't the Dominion's. */
  met?: boolean | string;
  /** It has come out of a black hole, or of a gate. */
  through?: 'hole' | 'gate' | 'jump';
  /** What a probe ran into: the name of a place or of terrain. Null if it flew off the map. */
  probe?: string | null;
  /** Quests that were taken on, have ended, or whose ship is back. */
  quests?: QuestNews[];
  /** The names of those who have come up to go after the ark, for a quest that was taken on. */
  chasers?: string[];
}

export interface Ace {
  id: string;
  name: string;
  /** It was one already, and has another perk to choose for so many wins. */
  wins?: number;
}

/** How often a map is rolled again if its places are too close to each other. */
const REROLLS = { most: 80, least: 5 };
/** A map that has more hexes, or places, is rolled again less often than that: each time takes as long as this many of both, multiplied, do. */
const REROLL_WORK = 260_000;
export const rerollsOf = (hexes: number, places: number): number =>
  clamp(Math.floor(REROLL_WORK / (hexes * Math.max(1, places))), REROLLS.least, REROLLS.most);
/** How far apart the seeds of a campaign's fights are. */
export const SEED_STEP = 7919;
/** Sets the draws of blueprints apart from those of the map and the fights. */
const BLUEPRINT_SEED = 0xb1e;
/** The same for improvements. */
const IMPROVEMENT_SEED = 0x1f3;
/** The same for where a storm comes in again. */
const STORM_SEED = 0x51d;
/** The same for the names and perks of aces. */
const ACE_SEED = 0x3ace;
/** The same for who has found the wreck of the last ark. */
const WRECK_SEED = 0x1a5a;
/** The same for the rebels. */
const REBEL_SEED = 0x7eb;
/** How many rebels there are at first. */
const REBELS = 2;
/** The most ships of a side that fight at the same time. */
export const MOST_LAUNCHES = 3;

/** How many ships of the fleet were lost. (In a campaign from before they were counted, the wrecks that it knows of.) */
export const shipsLost = (state: CampaignState): number => state.shipsLost ?? state.wrecked?.length ?? 0;

const NORMAL: CampaignDifficulty = { enemySkill: 0, alarmMultiplier: 1 };
/** What a difficulty changes. Normal is the rules as they are. */
export const difficultyOf = (rules: CampaignConfig, difficulty: Skill = 'normal'): CampaignDifficulty =>
  difficulty === 'normal' ? NORMAL : rules.difficulty[difficulty];

/** What a player sets off with, besides the map. */
interface StartOptions {
  from?: CampaignStart;
  /** What is left of the last ark, for the player to find. */
  last?: LastArk;
  difficulty?: Skill;
}

export class Campaign {
  readonly rules: CampaignRules;
  readonly ships: readonly ShipConfig[];
  readonly state: CampaignState;
  readonly hexes: readonly Hex[];
  /** All that a blueprint can get. */
  readonly improvements: readonly Improvement[];
  /** All that a ship of its own can get, as an ace. */
  readonly perks: readonly GauntletUpgrade[];
  /** What the difficulty changes. */
  get difficulty(): CampaignDifficulty {
    return difficultyOf(this.rules, this.state.difficulty);
  }
  /** How many players fly the fights to come: each has a ship in it from the start, whatever launch bays there are. */
  get pilots(): number {
    return this.state.pilots ?? 1;
  }
  set pilots(n: number) {
    const full = this.allShips.filter((ship) => !this.shortOf(ship));
    if (n === 2) this.state.pilots = 2;
    else delete this.state.pilots;
    // (Some of the ark's mods make ships larger for one player only. Who has no bunk any more goes to the ark, and who is needed to fill a ship that was full comes from there.)
    for (const ship of full) ship.crew += this.fromArk(this.shortOf(ship));
    for (const ship of this.allShips) this.settleIn(ship);
  }

  /** Go on with a campaign from its state. `upgrades`: the gauntlet's, which blueprints can get. */
  constructor(
    rules: CampaignRules,
    ships: readonly ShipConfig[],
    state: CampaignState,
    upgrades: readonly GauntletUpgrade[] = [],
  ) {
    this.rules = rules;
    this.ships = ships.map((s) => sized(rules, s));
    this.state = state;
    this.hexes = hexesOf(rules.map);
    this.improvements = improvementsOf(rules, upgrades, ships);
    this.perks = perksOf(rules, upgrades);
  }

  /** A new campaign, on the map that this seed gives, which is the same on every `difficulty`. */
  static start(
    rules: CampaignRules,
    ships: readonly ShipConfig[],
    seed: number,
    upgrades: readonly GauntletUpgrade[] = [],
    { from = startOf(rules, undefined), last, difficulty = 'normal' }: StartOptions = {},
  ): Campaign {
    const campaign = new Campaign(
      rules,
      ships,
      {
        ...blankState(),
        seed: seed >>> 0,
        ...rollMap(rules, ships, seed, from.patron, last),
        ...outfit(rules, ships, from),
        ...(difficulty === 'normal' ? {} : { difficulty }),
      },
      upgrades,
    );
    campaign.setOff(from);
    return campaign;
  }

  /** What is done once the campaign is put together, before its first turn: the ships are manned, one may get an ace, the patron's homeworld and what is near the ark are seen, there are mods to pick from, and the patrols know where to head. */
  private setOff({ ace }: CampaignStart): void {
    const { fleet, seen } = this.state;
    for (const ship of fleet) ship.crew = this.builtAs(ship).crew; // (which its size may have made more)
    if (ace) {
      fleet[0].wins = fleet[0].winsElsewhere = this.winsForAce;
      this.honour(fleet[0]);
    }
    const patron = patronOf(this);
    if (patron) seen.push(this.indexOf(patron.home));
    this.look();
    offerMods(this);
    aim(this);
  }

  // -------------------------------------------------------------- the map

  /** The place at this hex, if there is one, known or not. */
  placeAt(at: Hex): Place | undefined {
    return this.state.places.find((p) => sameHex(p, at));
  }
  isSeen({ row, col }: Hex): boolean {
    return col >= 0 && col < this.rules.map.width && this.state.seen.includes(row * this.rules.map.width + col);
  }
  /** Is it known that something is at this place, even if not what? */
  isNoticed(place: Place): boolean {
    // (What goes about is only known of while it is near, or where the map is uncovered.)
    if (this.kindOf(place).moves)
      return this.isSeen(place) || hexDistance(place, this.state.ark) <= this.ark.signals || this.hears;
    return this.state.noticed.includes(this.state.places.indexOf(place));
  }
  /** The ark holds a place that hears ships wherever they go. */
  private get hears(): boolean {
    return this.state.places.some((p) => p.ours && this.kindOf(p).hears);
  }
  /** Does the player know what a place gives? Only once the ark has been there: finding out is what exploring is for. */
  isKnown(place: Place): boolean {
    return !!place.visited || place.ours || sameHex(place, this.state.ark);
  }
  /** What the ark can do, with all that makes it better. */
  get ark(): Required<NonNullable<ArkModLevel['adds']>> {
    const {
        ark,
        probes,
        wing,
        blueprints: { room },
      } = this.rules,
      all = {
        moves: ark.moves,
        sight: ark.sight,
        signals: ark.signals,
        docks: ark.docks,
        probes: probes.carried,
        metal: ark.eachTurn.metal,
        wing,
        room,
      };
    for (const { adds = {} } of workingOf(this))
      for (const k of Object.keys(all) as (keyof typeof all)[]) all[k] += adds[k] ?? 0;
    return all;
  }
  /** How many ships of the fleet fight at the same time. */
  get launches(): number {
    return clamp(Math.max(this.ark.wing, this.pilots), 1, MOST_LAUNCHES);
  }
  /** How many ships the enemies have in a fight at this hex at a time. */
  enemyLaunches(at: Hex): number {
    const fewer = this.state.probed?.includes(this.indexOf(at))
      ? workingOf(this).reduce((n, m) => n + (m.fewerProbed ?? 0), 0)
      : 0;
    return Math.max(1, this.enemyWingAt(at) - fewer);
  }
  /** The same without the ark's mods: more of them the nearer it is to the flagship's side of the map. */
  private enemyWingAt({ col }: Hex): number {
    const {
        map: { width },
        enemyWing: { two, three },
      } = this.rules,
      across = col / (width - 1);
    if (across >= three) return MOST_LAUNCHES;
    return across >= two ? 2 : 1;
  }
  /** What the config says of a place. */
  kindOf(place: Place): CampaignPlace {
    return this.rules.places.find((p) => p.id === place.kind)!;
  }

  /** The terrain at this hex, known or not. More than one kind where something drifts over another. */
  terrainAt(at: Hex): CampaignTerrain[] {
    return this.terrain.filter((t) => t.hexes.some((h) => sameHex(h, at))).map((t) => this.terrainOf(t));
  }
  get terrain(): readonly Terrain[] {
    return this.state.terrain ?? [];
  }
  /** What the config says of it. */
  terrainOf({ kind }: Terrain): CampaignTerrain {
    return this.rules.terrain.find((t) => t.id === kind)!;
  }
  /** The Dominion can't see the ark where it is. */
  get hidden(): boolean {
    return this.terrainAt(this.state.ark).some((t) => t.hides);
  }
  /** The ark is lying low: if it does nothing else this turn, the alarm falls by this much, and no goods come in. */
  get calms(): number {
    return this.state.moved || this.state.acted || this.state.busy
      ? 0
      : Math.max(0, ...this.terrainAt(this.state.ark).map((t) => t.calms ?? 0));
  }

  /** Uncover what the ark sees from where it is, and notice what is a little further. Returns what came of a quest that ended with coming here. */
  look(): Outcome | null {
    const { state } = this,
      here = this.placeAt(state.ark);
    for (const p of state.places) if (p.after) p.goal = { ...state.ark };
    if (here) here.visited = true;
    this.hear();
    openStalls(this);
    this.seeAround();
    return arrive(this);
  }

  /** Uncover the hexes that are in sight of the ark, and notice the places that it has signals from. */
  private seeAround(): void {
    const { state, ark } = this,
      sight = Math.min(ark.sight, ...this.terrainAt(state.ark).map((t) => t.sight ?? ark.sight));
    this.hexes.forEach((h, i) => {
      if (hexDistance(h, state.ark) <= sight && !state.seen.includes(i)) state.seen.push(i);
    });
    state.places.forEach((p, i) => {
      if (hexDistance(p, state.ark) <= Math.max(sight, ark.signals) && !state.noticed.includes(i))
        state.noticed.push(i);
    });
  }

  /** What somebody calls for where the ark is: a quest that can still be done, or another if the player has done without it. */
  private hear(): void {
    const here = this.placeAt(this.state.ark);
    if (!here || !this.kindOf(here).options.some((o) => o.quest)) return;
    if (here.quest && !stillCalled(this, here.quest)) delete here.quest;
    here.quest ??= rollQuest(this);
  }

  private indexOf(at: Hex): number {
    return at.row * this.rules.map.width + at.col;
  }
  /** Uncover one hex, wherever it is. */
  uncover(at: Hex): void {
    if (!this.isSeen(at)) this.state.seen.push(this.indexOf(at));
  }
  /** The same with all that is there. */
  private explore(at: Hex): void {
    const { state } = this,
      place = state.places.findIndex((p) => sameHex(p, at));
    this.uncover(at);
    if (place >= 0 && !state.noticed.includes(place)) state.noticed.push(place);
  }

  /** The alarm is full, or was: the flagship goes after the ark, and doesn't go home again. */
  get hunted(): boolean {
    return !!this.state.hunt || this.state.alarm >= this.rules.alarm.max;
  }
  /** May the player do anything on the map now? */
  private get free(): boolean {
    return !this.state.over && !this.state.fight;
  }

  /** The ark can still move once it has done something. */
  private get movesOn(): boolean {
    return workingOf(this).some((m) => m.movesOn);
  }
  /** How many hexes the ark can still go this turn. */
  get movesLeft(): number {
    return !this.free || (this.state.acted && !this.movesOn) || this.state.stuck ? 0 : this.movesUnused;
  }
  /** The same, whatever else may keep it where it is. */
  get movesUnused(): number {
    return Math.max(
      0,
      Math.min(this.ark.moves, this.slowed?.moves ?? Infinity) + (this.state.swung ?? 0) - this.state.moved,
    );
  }
  /** What slows the ark down now, and for how many turns it still does, this one too. */
  get slowed(): { moves: number; turns: number } | null {
    const { slowed, turn } = this.state;
    return slowed && turn <= slowed.until && slowed.moves < this.ark.moves
      ? { moves: slowed.moves, turns: slowed.until - turn + 1 }
      : null;
  }

  /** Ships of the Dominion that are at this hex now: some that go about, or the flagship. The ark doesn't get past them without a fight. */
  foesAt(at: Hex): Place | 'flagship' | undefined {
    return sameHex(at, this.state.flagship) ? 'flagship' : this.patrols.find((p) => sameHex(p, at));
  }
  /** The same, as far as the player knows. */
  knownFoesAt(at: Hex): Place | 'flagship' | undefined {
    return this.knows(at) ? this.foesAt(at) : undefined;
  }
  /** Does the player know what is at this hex? Where the flagship is, they always do. */
  private knows(at: Hex): boolean {
    return this.isSeen(at) || sameHex(at, this.state.flagship);
  }
  /** The name of what keeps the ark off a hex, known to the player or not: also ships of the Dominion, while it has none to fight them with. */
  private keepsOff(at: Hex): string | undefined {
    const terrain = this.terrainAt(at).find((t) => t.blocks)?.name,
      foes = this.state.fleet.length ? undefined : this.foesAt(at);
    return terrain ?? (foes === 'flagship' ? 'the flagship' : foes?.name);
  }
  /** Does the ark go no further than this hex, once it is on it? Rocks stop it, a black hole takes it elsewhere, and ships of the Dominion have to be fought. */
  private endsMove(at: Hex): boolean {
    return this.terrainAt(at).some((t) => t.stops || t.leads) || !!this.foesAt(at);
  }

  /** The hexes that the ark can go to this turn, by their number on the map, each with the shortest way there around what the player knows to be in the way: of two as short, the one with less unexplored on it, and fewer signals. */
  get reach(): Map<number, Hex[]> {
    const { ark } = this.state,
      ways = new Map<number, Hex[]>([[this.indexOf(ark), []]]);
    for (let n = 1, edge = [ark]; n <= this.movesLeft && edge.length; n++) {
      const from = n === 1 ? edge : edge.filter((h) => !this.knows(h) || !this.endsMove(h));
      const next = new Map<Hex, Hex[]>();
      for (const h of from)
        for (const o of this.near(h)) {
          if (ways.has(this.indexOf(o)) || (this.knows(o) && this.keepsOff(o))) continue;
          const way = [...ways.get(this.indexOf(h))!, o],
            other = next.get(o);
          if (!other || this.darknessOf(way) < this.darknessOf(other)) next.set(o, way);
        }
      for (const [h, way] of next) ways.set(this.indexOf(h), way);
      edge = [...next.keys()];
    }
    ways.delete(this.indexOf(ark));
    return ways;
  }
  /** How much of a way is unexplored: each such hex counts, and one with a signal a little more. */
  private darknessOf(way: readonly Hex[]): number {
    const hasSignal = (h: Hex) => {
      const place = this.placeAt(h);
      return !!place && this.isNoticed(place);
    };
    return way.filter((h) => !this.isSeen(h)).reduce((n, h) => n + (hasSignal(h) ? 1.1 : 1), 0);
  }
  canMove(to: Hex): boolean {
    return this.reach.has(this.indexOf(to));
  }

  /**
   * Move the ark, as far as nothing unexplored is in its way. Returns whether it could, or what came of it: the end of a
   * quest, or what the terrain does with it. Where ships of the Dominion are, a fight begins (`fight`).
   */
  move(to: Hex): boolean | Outcome {
    const way = this.reach.get(this.indexOf(to)),
      { state } = this,
      from = state.ark;
    if (!way) return false;
    const { steps, wall } = this.stopOn(way),
      at = way[steps - 1] ?? from,
      out = steps ? this.otherHole(at) : undefined;
    let blocked: Outcome | null = null;
    if (wall) {
      this.uncover(wall);
      blocked = { ...nothing(), blocked: this.keepsOff(wall)! };
    }
    state.moved += steps;
    if (!steps) return blocked!;
    const known = this.knows(at);
    return this.runInto(known, both(blocked, out ? this.comeOut(out, 'hole', at) : this.come(at, from))) ?? true;
  }

  /** How many hexes of a way the ark gets, and the `wall`: the hex it finds that it can't go on to, if it stops short of one. */
  private stopOn(way: readonly Hex[]): { steps: number; wall?: Hex } {
    const wall = way.findIndex((h) => this.keepsOff(h)),
      end = way.findIndex((h) => this.endsMove(h));
    if (wall >= 0 && (end < 0 || wall <= end)) return { steps: wall, wall: way[wall] };
    return { steps: end < 0 ? way.length : end + 1 };
  }

  /** The fight with whoever is where the ark has just come, if anyone is. `known`: the player knew. Returns what came of the way there, or true if there is only the fight to go on with. */
  private runInto(known: boolean, came: Outcome | null): true | Outcome | null {
    if (!this.meet()) return came;
    // (The fight takes the rest of the turn, so there is no swinging round a star.)
    if (came?.swung) {
      delete this.state.swung;
      delete came.swung;
    }
    // (The player sees first who they have run into, and what came of a quest.)
    return !known || came?.quests ? { ...(came ?? nothing()), met: foeName(this) } : true;
  }

  /** Begin the fight with the ships of the Dominion that are where the ark has come to. Returns whether there are any. */
  private meet(): boolean {
    const { state } = this,
      foes = this.foesAt(state.ark);
    if (!foes || !state.fleet.length) return false;
    state.acted = false; // (an ark that can still move after it has done something fights whoever it runs into)
    return foes === 'flagship' ? this.attackFlagship() : this.act(fightOf(foes)) === 'fight';
  }

  /** The ark comes to a hex. Returns what came of that. */
  private come({ row, col }: Hex, from: Hex): Outcome | null {
    const { state } = this;
    state.from = from;
    state.ark = { row, col };
    if (this.terrainAt(state.ark).some((t) => t.stops)) state.stuck = true;
    const swing = state.swung || state.stuck ? 0 : this.swingHere;
    if (swing) state.swung = swing;
    return both(swing ? { ...nothing(), swung: swing } : null, this.look());
  }
  /** How many more hexes the ark can go for swinging past a star where it is. */
  private get swingHere(): number {
    const { ark } = this.state,
      around = [ark, ...this.near(ark)].flatMap((h) => this.terrainAt(h));
    return Math.max(0, ...around.map((t) => t.swing ?? 0));
  }

  /** The black hole that the one at this hex leads to. */
  private otherHole(at: Hex): Hex | undefined {
    const pair = this.terrain.find((t) => this.terrainOf(t).leads && t.hexes.some((h) => sameHex(h, at)));
    return pair?.hexes.find((h) => !sameHex(h, at));
  }

  /** Why the ark can't jump: null if it can, how many turns it takes until it can again, or false if it has nothing for that. */
  get jumpWait(): number | false | null {
    return this.waitFor('jumps', this.state.jumped);
  }
  /** How many turns it takes until the ark can do something again that it last did in this turn: null if it can now, or false if no mod lets it. */
  private waitFor(what: 'jumps' | 'takesBack', last = -Infinity): number | false | null {
    const every = Math.min(...workingOf(this).flatMap((m) => m[what] ?? [])),
      wait = last + every - this.state.turn;
    if (every === Infinity) return false;
    return wait > 0 ? wait : null;
  }
  /** Can the ark jump to this hex now? Only where the map is uncovered, and not into a star or a black hole. It takes none of its moves, but it can't once its work for the turn is done. */
  canJump(to: Hex): boolean {
    return (
      this.free &&
      this.jumpWait === null &&
      (!this.state.acted || this.movesOn) &&
      this.isSeen(to) &&
      !sameHex(to, this.state.ark) &&
      !this.terrainAt(to).some(isSolid) &&
      !this.keepsOff(to)
    );
  }
  /** Jump there. Where ships of the Dominion are, a fight begins. Returns whether it could, or what came of it, as `move` does. */
  jump(to: Hex): boolean | Outcome {
    const { state } = this,
      known = this.knows(to);
    if (!this.canJump(to)) return false;
    state.jumped = state.turn;
    state.busy = true; // (it isn't lying low)
    delete state.stuck;
    return this.runInto(known, this.comeOut(to, 'jump', state.ark))!;
  }

  private comeOut(out: Hex, through: 'hole' | 'gate' | 'jump', entered: Hex): Outcome {
    const { state } = this;
    this.uncover(entered);
    if (through === 'hole')
      state.charted = [...new Set([...(state.charted ?? []), this.indexOf(entered), this.indexOf(out)])];
    return both({ ...nothing(), through }, this.come(out, state.ark))!;
  }

  /** Where the black hole or the gate that the ark is on leads: null if nowhere. A gate works for the ark once it holds it. */
  get exit(): { to: Hex; through: 'hole' | 'gate' } | null {
    if (!this.movesLeft) return null;
    const { ark, places } = this.state,
      hole = this.otherHole(ark),
      here = this.placeAt(ark);
    if (hole) return { to: hole, through: 'hole' };
    const gate =
      here?.ours && this.kindOf(here).gate ? places.find((p) => p !== here && this.kindOf(p).gate) : undefined;
    return gate ? { to: gate, through: 'gate' } : null;
  }

  /** Go through to where it leads. That takes one hex of the turn's. */
  goThrough(): Outcome | null {
    const { exit, state } = this;
    if (!exit) return null;
    state.moved++;
    const came = this.comeOut(exit.to, exit.through, state.ark);
    // (An ark that has done something can't attack who is there, but can still move, so they fight now.)
    return state.acted && this.meet() ? { ...(came ?? nothing()), met: foeName(this) } : came;
  }

  /** Is it known where the black hole at this hex leads? */
  isCharted(hole: Hex): boolean {
    return !!this.state.charted?.includes(this.indexOf(hole));
  }

  // -------------------------------------------------------------- probes

  get probes(): { left: number; next: number; extra?: number } {
    return this.state.probes ?? { left: this.ark.probes, next: this.state.turn };
  }
  get canProbe(): boolean {
    return this.free && this.probes.left > 0;
  }

  /** The hexes that a probe crosses on one of the six ways, as far as the player can know: up to something that is on the map already, or to the edge of the map. */
  probeWay(way: number): Hex[] {
    return this.flight(
      way,
      (h) =>
        this.isSeen(h) ||
        sameHex(h, this.state.flagship) ||
        this.state.places.some((p) => sameHex(p, h) && this.isNoticed(p)),
    );
  }
  /** Which way goes closest to a hex, of those that a probe can take: at the edge of the map not all do. */
  probeTo(at: Hex): number {
    return wayTo(this.state.ark, at, (way) => this.probeWay(way).length > 0);
  }

  /** The hexes on a way up to the first that is known to stop a probe. */
  private flight(way: number, knows: (h: Hex) => boolean): Hex[] {
    const line: Hex[] = [];
    for (let n = 1; ; n++) {
      const at = this.hexes.find((h) => sameHex(h, hexToward(this.state.ark, way, n)));
      if (at) line.push(at);
      if (!at || (this.inTheWay(at) !== null && knows(at))) return line;
    }
  }

  /** The name of what a probe runs into at this hex. Null if it flies through. */
  private inTheWay(at: Hex): string | null {
    return sameHex(at, this.state.flagship)
      ? 'the flagship'
      : (this.placeAt(at)?.name ?? this.terrainAt(at).find((t) => isSolid(t) || t.stops)?.name ?? null);
  }

  /** Send a probe on one of the six ways. It uncovers every hex it crosses, until it runs into something. That takes none of the ark's time. */
  sendProbe(way: number): Outcome | null {
    if (!this.canProbe) return null;
    const { state } = this,
      line = this.flight(way, () => true);
    if (!line.length) return null;
    this.spendProbe();
    for (const h of line) this.explore(h);
    state.probed = [...new Set([...(state.probed ?? []), ...line.map((h) => this.indexOf(h))])];
    return { ...nothing(), probe: this.inTheWay(line.at(-1)!) };
  }
  /** One probe less. The extra ones go first. */
  private spendProbe(): void {
    const { left, next, extra = 0 } = this.probes,
      { turn } = this.state,
      isUnderWay = left < this.ark.probes; // (the next one, if one was out before)
    this.state.probes = extra
      ? { left: left - 1, next, extra: extra - 1 }
      : { left: left - 1, next: isUnderWay ? next : turn + this.rules.probes.every };
  }

  // -------------------------------------------------------------- what to do there

  /** The place that the ark is on, while there is still something to do there. */
  get here(): Place | undefined {
    const place = this.placeAt(this.state.ark);
    return place?.ours ? undefined : place;
  }

  /** What the ark can do where it is now. */
  get options(): readonly CampaignOption[] {
    return this.here && this.free && !this.state.acted ? this.kindOf(this.here).options : [];
  }

  /** Can the ark take on the flagship now? */
  get canAttackFlagship(): boolean {
    return this.free && !this.state.acted && sameHex(this.state.ark, this.state.flagship);
  }

  /**
   * Do one of the options. If someone is there to stop it, a fight begins (`fight`), and `settle` ends it.
   * Otherwise it is done at once. Returns what came of it, 'fight', or null if it can't be done.
   */
  act(option: number): Outcome | 'fight' | null {
    if (!this.options[option] || this.needsShips(option)) return null;
    if (this.options[option].market || this.options[option].trades) return null; // (src/campaign/market.ts, src/campaign/rival.ts)
    if (nothingLeft(this, this.here!, option)) return null;
    if (this.options[option].quest) return this.answer(this.here!);
    if (this.here!.guards[option].length) {
      this.state.acted = true;
      this.begin({ option });
      return 'fight';
    }
    this.state.acted = true;
    return this.applyOption(this.here!, option, []);
  }

  /** Take on the quest that somebody calls for here. That is no work for the ark: it can still go on this turn. */
  private answer(place: Place): Outcome | null {
    if (!place.quest || handsFull(this)) return null;
    this.remove(place);
    this.state.busy = true;
    takeOn(this, place.quest, place);
    this.alert(this.kindOf(place).alarm);
    const chasers = sendChasers(this, place.quest.id);
    return { ...nothing(), quests: [{ id: place.quest.id, how: 'taken' }], ...(chasers.length ? { chasers } : {}) };
  }

  /** Can something be done for a quest now, other than fight? */
  get canDoQuests(): boolean {
    return this.free;
  }

  /** Begin the fight of a quest where the ark is. If nobody is there to beat, that is done at once. Returns whether it could, or what came of it. */
  fightFor(q: QuestState): boolean | Outcome {
    if (!mayFight(this, q)) return false;
    this.state.acted = true;
    // (The ship that is in it flies again: it is the first of the fleet for as long as the fight lasts.)
    if (q.entered) this.state.fleet.unshift(q.entered);
    delete q.entered;
    if (!hasFoes(this, q)) return winQuest(this, q) ?? true;
    this.begin({ quest: q.id });
    return true;
  }

  /** Is this option of the place out of the question without a ship? So too if there might be an ambush, which the player can't know. */
  needsShips(option: number): boolean {
    const { options } = this;
    return (
      !this.state.fleet.length &&
      !!options[option]?.guards &&
      !this.isTrial(this.here!, option) &&
      (!surelyGuarded(options, option) || this.here!.guards[option].length > 0)
    );
  }

  /** Begin the final fight. Returns whether there is a ship to fly it. */
  attackFlagship(): boolean {
    if (!this.canAttackFlagship || !this.state.fleet.length) return false;
    this.state.acted = true;
    this.begin('flagship');
    return true;
  }

  /** A fight is on, until `settle` ends it. (Whether it uses up the ark's turn is `acted`, which is for the caller to set.) */
  begin(cause: Cause): void {
    delete this.state.before;
    this.state.fight = cause;
    this.state.fights++;
    this.state.busy = true;
  }

  /** What an option brings, once nobody is in the way. `beaten`: the ships that were. `stopped`: how many transports were, if it is a convoy, each of which brings that. */
  applyOption(place: Place, option: number, beaten: string[], stopped?: number): Outcome {
    // (Scans of those who were beaten there may have made it the ark's already. The rest of the wreck is still there.)
    if (nothingLeft(this, place, option)) return nothing();
    const left = leftAt(this, place, option),
      saved = left && save(this, left);
    const { state } = this,
      kind = this.kindOf(place),
      what = kind.options[option],
      transports = what.guards?.convoy?.transports,
      gotAway = !!transports && stopped === 0;
    const { uncovers = 0, calms = 0, slows, tells = 0 }: Partial<CampaignOption> = gotAway ? {} : what,
      told = placesToTell(this, tells);
    if (uncovers) for (const h of this.hexes) if (hexDistance(h, place) <= uncovers) this.explore(h);
    for (const p of told) this.explore(p);
    if (slows) state.slowed = { moves: slows.moves, until: state.turn + slows.turns };
    const given = this.give({ ...broughtBy(what, stopped), alarm: kind.alarm }, beaten),
      calmed = Math.min(calms, state.alarm);
    this.alert(-calmed);
    const came = {
      ...given,
      ...(calmed ? { calmed } : {}),
      ...(uncovers ? { uncovered: true } : {}),
      ...(told.length ? { told: { name: place.name, marked: told.length, gone: !what.holds } } : {}),
      ...(slows && slows.moves < this.ark.moves ? { slowed: { ...slows } } : {}),
      ...(transports ? { convoy: { stopped: stopped ?? transports, of: transports } } : {}),
    };
    if (kind.alarm) this.spot();
    if (!what.holds || gotAway) {
      this.remove(place);
      return both(saved, came)!;
    }
    place.ours = true;
    return both(both(saved, came), freed(this, place))!;
  }

  /** Bring this to the ark. Blueprints are of these ships first, and there are `more` than it says. */
  give(
    {
      metal = 0,
      crew = 0,
      blueprints: count = 0,
      improvements = 0,
      rareImprovements = 0,
      mods = 0,
      aces: pilots = 0,
      alarm = 0,
    }: CampaignGift & ConvoyGift,
    ships: string[],
    more = 0,
  ): Outcome {
    this.alert(alarm);
    const { state } = this,
      blueprints = this.learn(count + more, ships);
    state.metal += metal;
    state.crew += crew;
    state.blueprints.push(...blueprints);
    this.tidy();
    this.offer(improvements);
    this.offer(rareImprovements, { rare: true });
    // (A pilot takes over the first ship that has no ace yet.)
    const aces = state.fleet
      .filter((s) => !s.name)
      .slice(0, pilots)
      .map((s) => this.honour(s));
    return {
      metal,
      crew,
      blueprints,
      lost: [],
      ...(aces.length ? { aces } : {}),
      ...(aces.length < pilots ? { noShipFor: pilots - aces.length } : {}),
      ...((improvements || rareImprovements) && state.offers?.length ? { offer: true } : {}),
      ...(offerMods(this, mods) ? { mods: true } : {}),
    };
  }

  /** Whoever was at a place flies on, and the alarm rises by what it does there. */
  leave(place: Place): Outcome {
    const { alarm } = this.kindOf(place);
    this.remove(place);
    if (alarm) this.spot();
    this.alert(alarm);
    return nothing();
  }

  /** Those who were after the ark for a quest are gone. */
  callOff(quest: string): void {
    for (const p of this.state.places.filter((one) => one.after === quest)) this.remove(p);
  }

  remove(place: Place): void {
    const { state } = this,
      gone = state.places.indexOf(place);
    if (gone < 0) return; // (gone already, with the quest they were after the ark for)
    state.places.splice(gone, 1);
    if (this.kindOf(place).insteadOf !== undefined) delete state.lastArk;
    state.noticed = state.noticed.filter((i) => i !== gone).map((i) => (i > gone ? i - 1 : i));
  }

  /** Blueprints that are new to the ark: of these ships first, then of those of whoever's space it is in, then of any. */
  private learn(count: number, beaten: string[]): string[] {
    const { blueprints } = this.state,
      rng = this.rngFor(BLUEPRINT_SEED);
    const fresh = (ids: string[]) =>
      shuffled(
        [...new Set(ids)].filter((id) => !blueprints.includes(id)),
        rng,
      );
    return [
      ...new Set([...fresh(beaten), ...fresh(localShips(this, this.state.ark)), ...fresh(this.ships.map((s) => s.id))]),
    ].slice(0, count);
  }

  /** The ark has the blueprint of this ship (id) from now on. */
  learnFrom(id: string): void {
    this.state.blueprints.push(id);
    this.tidy();
  }

  /** A scan of each of these ships that can't be built yet. Returns the blueprints that come of it. */
  scan(beaten: readonly string[]): string[] {
    const scans = (this.state.scans ??= {});
    for (const id of beaten) if (!this.state.blueprints.includes(id)) scans[id] = (scans[id] ?? 0) + 1;
    return this.tidy();
  }

  /** The scans there are of these ships that still can't be built. */
  scanned(beaten: readonly string[]): { scanned?: Scanned[] } {
    const scanned = [...new Set(beaten)].flatMap((id) => this.scansOf(id) ?? []);
    return scanned.length ? { scanned } : {};
  }

  /** Make blueprints of the scans that are enough for one, and let go of scans and choices that are of no use any more. Returns those blueprints. */
  tidy(): string[] {
    const {
        state,
        rules: {
          blueprints: { scans: enough },
        },
      } = this,
      { scans = {} } = state;
    const learnt = Object.keys(scans).filter((id) => scans[id] >= enough && !state.blueprints.includes(id));
    state.blueprints.push(...learnt);
    for (const id of state.blueprints) delete scans[id];
    this.hear();
    this.dropUselessOffers();
    return learnt;
  }
  /** Let go of choices that no blueprint can take. (A signature that its ship can't take now never can. One that a tweak has taken away stays, as the player may undo that.) */
  private dropUselessOffers(): void {
    const { state } = this,
      may = (id: string) => {
        const one = this.improvement(id);
        return !!one && this.anyTakes(one);
      };
    if (state.offers)
      state.offers = state.offers
        .map((ids) => ids.filter((id) => may(id) || !this.improvement(id)?.signature))
        .filter((ids) => ids.some(may));
  }

  /** How many scans the ark has of a ship, out of how many it needs. Null if it can build it. */
  scansOf(id: string): Scanned | null {
    return this.state.blueprints.includes(id)
      ? null
      : { id, has: this.state.scans?.[id] ?? 0, needs: this.rules.blueprints.scans };
  }

  /** The alarm rises, or falls. */
  private alert(by: number): void {
    this.state.alarm = clamp(Math.round((this.state.alarm + by) * 1000) / 1000, 0, this.rules.alarm.max);
  } // (ten times 0.3 is a little less than 3, which would show as 2)
  /** The Dominion knows where the ark is now. */
  spot(): void {
    this.state.trail = this.state.spotted = this.state.ark;
  }

  // -------------------------------------------------------------- the flagship, and the fight that is on (src/campaign/campaign-fight.ts)

  /** Is this a kind of place that makes a difference to the flagship while the player holds it? */
  weakens(place: Place): boolean {
    return weakensFlagship(this.kindOf(place));
  }
  /** What the places that are ours change in the fight against it. */
  get changes(): NonNullable<CampaignPlace['finalFight']>[] {
    return this.state.places.flatMap((p) => (p.ours ? (this.kindOf(p).finalFight ?? []) : []));
  }

  /** Who flies with the flagship now (ids): without those that the places that are ours keep away. */
  get escorts(): string[] {
    const { escorts } = this.state;
    return escorts.slice(0, Math.max(0, escorts.length - this.changes.reduce((n, c) => n + (c.fewerEscorts ?? 0), 0)));
  }

  /** The rebels who would join in against the flagship now, one at a time (ids): REBELS, but for those that were lost. */
  get rebels(): string[] {
    const { rebels } = this.changes.find((c) => c.rebels) ?? {};
    return rebels ? (this.state.rebels ?? this.rollRebels(rebels.score)) : [];
  }
  /** Different ones, if there are as many: of those whose balance scores fit, or else the nearest to that. */
  private rollRebels(score: readonly [number, number]): string[] {
    const free = this.ships.filter((s) => !this.rules.dominion.includes(s.id)),
      drawn = shuffled(free.length ? free : this.ships, makeRng(this.state.seed + REBEL_SEED)).sort(
        (a, b) => offScore(a, score) - offScore(b, score),
      );
    return Array.from({ length: REBELS }, (_, i) => drawn[i % drawn.length].id);
  }

  /** The flagship as it is now, weaker for every place of ours that kept it strong. */
  get flagship(): FittedShip {
    const { name, ship, fit, multiply } = this.rules.flagship,
      of = this.shipOf(ship) ?? cheapest(this.ships);
    const weaker = this.state.places.flatMap((p) => (p.ours ? (this.kindOf(p).weakens ?? []) : []));
    const huge = {
      ...of,
      name,
      radius: fit.radius,
      mass: fit.mass,
      model: { ...of.model, type: 'flagship', scale: fit.size / fit.radius },
      flagship: this.changes.some((c) => c.noShield) ? { ...fit, rage: { ...fit.rage, shieldSeconds: 0 } } : fit,
    };
    return [multiply, ...weaker].reduce<FittedShip>(upgraded, huge);
  }

  /** Does the first ship of the fleet fight alone for this? Only against one: a party of raiders that has come there gets the whole fleet. */
  isDuel(place: Place, option: number): boolean {
    return !!this.kindOf(place).options[option].guards?.duel && place.guards[option].length === 1;
  }

  /** Is this option a trial in a ship that the player is lent (src/campaign/vault.ts)? */
  isTrial(place: Place, option: number): boolean {
    return isTrial(this.kindOf(place), option) && this.isDuel(place, option);
  }

  /** The fight that is on, as it starts: the same however often it is asked for, so a page that is loaded again can't change it. */
  get fight(): CampaignFight | null {
    return planFight(this);
  }

  /** What the terrain around the ark does to a fight there. What it is in counts before what is beside it. */
  get setting(): NonNullable<CampaignTerrain['fight']> {
    const { ark } = this.state,
      beside = this.near(ark)
        .flatMap((h) => this.terrainAt(h))
        .filter((t) => isSolid(t));
    return Object.assign({}, ...[...beside, ...this.terrainAt(ark)].map((t) => t.fight ?? {}));
  }

  /** The fight is over, and ended like this. Returns what came of it. */
  settle(result: FightResult): Outcome {
    const { state } = this,
      before = this.takeBackWait === null ? structuredClone(state) : undefined;
    const came = both(settled(this, result), this.board())!; // (once all that came of it is in the fleet)
    if (came.lostFight && before) state.before = before;
    this.allSettleIn();
    return came;
  }
  /** Why the ark couldn't take back a fight that is lost now: null if it could, how many turns it takes until it can again, or false if it has nothing for that. */
  get takeBackWait(): number | false | null {
    return this.waitFor('takesBack', this.state.tookBack);
  }
  /** Is there a fight to take back? The one that was just lost, also if the campaign was lost with it, while the ark still has what it takes. */
  get canTakeBack(): boolean {
    return !!this.state.before && !this.state.fight && this.takeBackWait === null;
  }
  /** Take it back: everything but who flies is as it was in that fight, which is on again, and goes another way. Returns whether it could. */
  takeBack(): boolean {
    const { state, pilots } = this,
      { before } = state;
    if (!this.canTakeBack) return false;
    for (const k of Object.keys(state)) delete (state as Partial<CampaignState>)[k as keyof CampaignState];
    // (One fight more, or the computers would fly this one just as before.)
    Object.assign(state, before, { fights: before!.fights + 1, tookBack: before!.turn });
    this.pilots = pilots;
    return true;
  }
  /** Aces without a ship each take over one of the fleet that has no ace, those with the fewest wins first. (Crew for their bunks come from the ark, as for any ship that is short, and those without a bunk go there.) */
  board(): Outcome | null {
    const { state } = this,
      free = state.over ? [] : this.shipsToBoard;
    for (const ship of free) {
      delete ship.wins;
      Object.assign(ship, state.waiting!.shift());
      // (Those that were still to choose from were for another ship.)
      if (ship.perks) this.offerPerks(ship);
    }
    if (free.length) this.allSettleIn();
    if (!state.waiting?.length) delete state.waiting;
    return free.length ? { ...nothing(), boarded: free.map(({ id, name }) => ({ id, name: name! })) } : null;
  }

  /** A ship for each ace who waits for one, as far as there are any without an ace. */
  private get shipsToBoard(): FleetShip[] {
    const { fleet, waiting } = this.state;
    return fleet
      .filter((s) => !s.name)
      .sort((a, b) => (a.wins ?? 0) - (b.wins ?? 0))
      .slice(0, waiting?.length ?? 0);
  }

  /** Every ship there is of the ark's: the fleet, and those that are away for a quest. */
  get allShips(): FleetShip[] {
    return [...this.state.fleet, ...questsOf(this).flatMap((q) => q.lent ?? q.entered ?? [])];
  }

  /** How many fights a ship has to win to be an ace. */
  get winsForAce(): number {
    return Math.max(
      1,
      workingOf(this).reduce((n, m) => n - (m.soonerAces ?? 0), this.rules.aces.wins),
    );
  }
  /** Also those that are lent, or have had enough wins since a tweak or a part asks for fewer. */
  honourAll(): Ace[] {
    return this.allShips.flatMap((s) => {
      if (!s.name) return (s.wins ?? 0) >= this.winsForAce ? [this.honour(s)] : [];
      return this.hasRankToFill(s) && this.offerPerks(s) ? [{ id: s.id, name: s.name, wins: s.wins }] : [];
    });
  }
  /** Has an ace wins for more perks than it got, and none to choose from yet? */
  private hasRankToFill(s: FleetShip): boolean {
    const reached = this.rules.aces.ranks.filter((n) => (s.wins ?? 0) >= n).length;
    return !s.perks && this.perksOf(s).length <= reached;
  }
  /** At how many wins this ship gets its next perk, if it does. */
  nextRank({ name, wins = 0 }: FleetShip): number | undefined {
    return name ? this.rules.aces.ranks.toSorted((a, b) => a - b).find((n) => n > wins) : this.winsForAce;
  }

  /** Make a ship an ace: it gets a name, and perks to choose one of. */
  private honour(ship: FleetShip): Ace {
    const rng = this.aceRng(ship);
    ship.name = this.rollAceName(rng) ?? this.shipOf(ship.id)!.name;
    this.offerPerks(ship, rng);
    return { id: ship.id, name: ship.name };
  }
  /** A name that no other ace has, nor had, if there is one. */
  private rollAceName(rng: Rng): string | undefined {
    const { waiting, lastArk, acesLost } = this.state,
      taken = [...this.allShips, ...(waiting ?? []), ...(lastArk?.ace ? [lastArk.ace] : [])].map((s) => s.name);
    const good = this.rules.aces.names.filter(Boolean),
      notIn = (those: (string | undefined)[]) => good.filter((n) => !those.includes(n));
    const open = [notIn([...taken, ...(acesLost ?? [])]), notIn(taken), good].find((some) => some.length > 0);
    return shuffled(open ?? [], rng)[0];
  }
  private aceRng(ship: FleetShip): Rng {
    return this.rngFor(ACE_SEED + this.state.fights * 7 + this.allShips.indexOf(ship));
  }
  /** A few perks that this ace hasn't, to choose one of. Returns whether there are any. */
  private offerPerks(ship: FleetShip, rng: Rng = this.aceRng(ship)): boolean {
    const built = this.builtOf(ship.id),
      has = this.perksOf(ship);
    // (Whatever its blueprint has of the same: a perk comes on top.)
    const perks = shuffled(
      this.perks.filter((p) => suits(built, p) && !has.includes(p)),
      rng,
    ).slice(0, this.rules.aces.choices);
    if (perks.length) ship.perks = perks.map((p) => p.id);
    else delete ship.perks;
    return !!perks.length;
  }

  /** The first ace that has a perk to choose, and what there is. */
  get newAce(): { ship: FleetShip; perks: GauntletUpgrade[] } | null {
    const ship = this.free
      ? [...this.state.fleet, ...questsOf(this).flatMap((q) => q.entered ?? [])].find((s) => s.perks)
      : undefined; // (one that is lent can wait)
    return ship ? { ship, perks: ship.perks!.flatMap((id) => this.perks.find((p) => p.id === id) ?? []) } : null;
  }

  /** Give that ace one of its perks. Crew for new bunks come with it. */
  choosePerk(id: string): boolean {
    const { ship } = this.newAce ?? {};
    if (!ship?.perks!.includes(id)) return false;
    this.rebuild(this.allShips /* (which may share it) */, () => {
      if (ship.perk) (ship.more ??= []).push(id);
      else ship.perk = id;
      delete ship.perks;
    });
    this.honourAll(); // (it may have won enough for two)
    return true;
  }
  /** Change the ark's mods. Its ships, probes, aces and what it sees go by the new ones from then on. */
  remake(change: () => void): Outcome | null {
    const { state } = this,
      had = this.ark.probes;
    this.rebuild(this.allShips, change);
    if (state.probes)
      state.probes = {
        ...state.probes,
        left: Math.max(state.probes.extra ?? 0, state.probes.left + this.ark.probes - had),
      };
    const aces = this.honourAll();
    return both(aces.length ? { ...nothing(), aces } : null, this.look());
  }
  /** Change what these ships are like. Crew for new bunks come with it, but for a ship between two rounds of a quest's, which nobody mends, and those that have no bunk any more go to the ark. */
  private rebuild(ships: readonly FleetShip[], change: () => void): void {
    const had = ships.map((s) => this.builtAs(s).crew);
    change();
    for (const [i, ship] of ships.entries()) {
      const full = this.builtAs(ship).crew,
        entered = questsOf(this).some((q) => q.entered === ship),
        crew = clamp(ship.crew + (entered ? 0 : Math.max(0, full - had[i])), 1, full);
      this.state.crew += Math.max(0, ship.crew - crew);
      ship.crew = crew;
    }
  }
  /** The same for every ship: with another best ace, some may have fewer bunks (`sharedPerk`). */
  allSettleIn(): void {
    for (const ship of this.allShips) this.settleIn(ship);
  }
  /** Those of a ship's crew who have no bunk go to the ark. */
  private settleIn(ship: FleetShip): void {
    const over = Math.max(0, ship.crew - this.builtAs(ship).crew);
    ship.crew -= over;
    this.state.crew += over;
  }
  /** The perks of this ace, in the order it got them. */
  perksOf({ perk, more = [] }: FleetShip): GauntletUpgrade[] {
    return [perk, ...more].flatMap((id) => this.perks.find((p) => p.id === id) ?? []);
  }

  /** The perk that the ark's mods make count for the whole fleet: the first one of the best ace who has one. */
  get sharedPerk(): GauntletUpgrade | undefined {
    if (!workingOf(this).some((m) => m.sharesPerk)) return undefined;
    const best = bestOf(this.allShips.filter((s) => this.perksOf(s).length));
    return best && this.perksOf(best)[0];
  }

  // -------------------------------------------------------------- the fleet

  private shipOf(id: string): ShipConfig | undefined {
    return this.ships.find((s) => s.id === id);
  }
  /** The improvements that the blueprint of this ship has. */
  improvementsOf(id: string): Improvement[] {
    return (this.state.improved?.[id] ?? []).flatMap((has) => this.improvement(has) ?? []);
  }
  private improvement(id: string): Improvement | undefined {
    return this.improvements.find((i) => i.id === id);
  }
  /** A ship as the ark builds it, with what its blueprint has. */
  builtOf(id: string): FittedShip {
    return improved(this.shipOf(id)!, this.improvementsOf(id));
  }
  /** A ship of the fleet as it is: an ace has its own name and perk. */
  builtAs(ship: FleetShip): FittedShip {
    const built = this.builtOf(ship.id),
      perks = this.perksOf(ship).filter((p) => suits(built, p)) /* (one from another ship may be nothing for this) */,
      lone = workingOf(this).flatMap((m) => m.lone ?? []);
    const withPerks = [
      ...perks,
      ...(lone.some((m) => m.perksTwice) ? perks : []),
      ...this.perkFromFleet(ship, built),
    ].reduce(withUpgrade, built);
    const as = lone.reduce((s, m) => upgraded(s, m.multiply), withPerks);
    return ship.name ? { ...as, name: ship.name } : as;
  }
  /** The perk that the whole fleet shares, if this ship hasn't got it anyway. */
  private perkFromFleet(ship: FleetShip, built: FittedShip): GauntletUpgrade[] {
    const { sharedPerk } = this;
    return sharedPerk && !this.perksOf(ship).includes(sharedPerk) && suits(built, sharedPerk) ? [sharedPerk] : [];
  }
  /** The ships that the ark can't build yet, with a balance score in this range. */
  newShips([min, max]: readonly number[] = [0, Infinity]): ShipConfig[] {
    return this.ships.filter((s) => s.score >= min && s.score <= max && !this.state.blueprints.includes(s.id));
  }
  shipsOf(ids: readonly string[]): ShipConfig[] {
    return ids.flatMap((id) => this.shipOf(id) ?? []);
  }

  /** The ships that start in the next fight. */
  get wing(): ShipConfig[] {
    return this.state.fleet.slice(0, this.launches).map((s) => this.builtAs(s));
  }

  /** What building a ship takes: metal for its balance score and its size, and a full crew, or as much of it as there is (`crewFor`). */
  costOf(id: string): Required<CampaignGoods> {
    const { score, crew } = this.builtOf(id),
      size = sizeOf(this.rules, id),
      bare = size === 'small' ? score : score * this.rules.sizes[size].metal,
      takes = this.improvementsOf(id).flatMap(({ build }) => build ?? []);
    const metal = [...takes.map((by) => by.metal), ...workingOf(this).map((m) => m.shipMetal ?? 1)].reduce(
      (n, by) => n * by,
      bare,
    );
    return {
      metal: Math.ceil(+metal.toFixed(6)) /* (50 * 1.1 is a little over 55) */,
      crew: takes.length ? Math.ceil(takes.reduce((n, by) => n * by.crew, crew)) : crew,
    };
  }

  canBuild(id: string): boolean {
    const { fleet, blueprints, metal } = this.state;
    if (!this.free || fleet.length >= this.ark.docks || !blueprints.includes(id)) return false;
    return metal >= this.costOf(id).metal && this.crewFor(id).aboard > 0;
  }

  /**
   * How many people go into building a ship now, and how many it then flies with. Where the ark has too few for a full crew, all
   * of them go. If the blueprint takes fewer than fly with it, they count for as many more, and if it takes more, those come first.
   */
  crewFor(id: string): { sent: number; aboard: number } {
    const needs = this.costOf(id).crew,
      all = this.bunksOf(id),
      has = this.state.crew;
    if (has >= needs) return { sent: needs, aboard: all };
    const flying = Math.max(0, has - Math.max(0, needs - all));
    return { sent: has, aboard: Math.max(flying, Math.floor((all * flying) / Math.min(needs, all))) };
  }

  /** How many people fly in a new ship: there may be more in the ark's fleet than its blueprint says. */
  bunksOf(id: string): number {
    return this.builtAs({ id, crew: 0 }).crew;
  }

  build(id: string): boolean {
    if (!this.canBuild(id)) return false;
    const { state } = this,
      { sent, aboard } = this.crewFor(id);
    state.metal -= this.costOf(id).metal;
    state.crew -= sent;
    state.fleet.push({ id, crew: aboard });
    return true;
  }

  /** How many people a ship of the fleet has lost. */
  shortOf(ship: FleetShip): number {
    return Math.max(0, this.builtAs(ship).crew - ship.crew);
  }

  /** Take so many people from the ark's own, or as many as there are. Returns how many. */
  private fromArk(wanted: number): number {
    const sent = clamp(wanted, 0, this.state.crew);
    this.state.crew -= sent;
    return sent;
  }

  /** Send people from the ark to a ship that has lost some, as many as it needs or there are. Returns how many went. */
  fill(ship: FleetShip): number {
    const { state } = this;
    if (!this.free || !state.fleet.includes(ship)) return 0;
    const sent = this.fromArk(this.shortOf(ship));
    ship.crew += sent;
    return sent;
  }

  /** The same for the whole fleet, in its order: where there are too few people, those that fly first come first. */
  fillAll(): number {
    return this.state.fleet.reduce((sent, ship) => sent + this.fill(ship), 0);
  }

  /**
   * Lists of improvements to choose from, of those that any of the blueprints can take. So many of each list are signatures, as far as there are any that no list has yet, and now and then one is a graft.
   * `rare`: as many signatures as there are, and then the rare ones. The others only if there are none of either.
   */
  private offer(count: number, { rare = false }: { rare?: boolean } = {}): void {
    const { state } = this,
      rng = this.rngFor(IMPROVEMENT_SEED);
    for (let i = 0; i < count; i++) {
      const drawn = this.rollOffer(rng, rare);
      if (drawn.length) (state.offers ??= []).push(drawn.map((one) => one.id));
    }
  }
  /** One of those lists. */
  private rollOffer(rng: Rng, rare: boolean): Improvement[] {
    const { blueprints } = this.rules,
      all = shuffled(
        this.improvements.filter((one) => this.anyTakes(one)),
        rng,
      );
    const isOffered = ({ id }: Improvement) => !!this.state.offers?.some((ids) => ids.includes(id)),
      signatures = all
        .filter((one) => one.signature && !isOffered(one))
        .slice(0, rare ? blueprints.choices : blueprints.signatures),
      others = all.filter((one) => !one.signature && !one.graft);
    const grafts = !rare && rng() < blueprints.grafts.chance ? all.filter((one) => one.graft).slice(0, 1) : [],
      scarce = [...signatures, ...others.filter((one) => blueprints.rare.includes(one.id))];
    return (rare && scarce.length ? scarce : [...signatures, ...grafts, ...others]).slice(0, blueprints.choices);
  }

  /** Has any blueprint room for another improvement? */
  get hasRoomToImprove(): boolean {
    return this.improvements.some((one) => this.anyTakes(one));
  }
  private anyTakes(one: Improvement): boolean {
    return (
      (!one.graft || this.state.blueprints.includes(one.graft.from.id)) &&
      this.state.blueprints.some((id) => this.takes(id, one))
    );
  }
  private takes(id: string, one: Improvement): boolean {
    return (
      !((one.graft || one.signature?.change.secondary) && this.isGrafted(id)) &&
      takes(this.shipOf(id)!, this.improvementsOf(id), one, this.ark.room - this.keptRoom(id))
    );
  }
  /** Has a blueprint a graft? One that a tweak has taken away for now counts too. */
  isGrafted(id: string): boolean {
    return !!this.state.improved?.[id]?.some(isGraft);
  }
  /** The room of a blueprint that is kept for what a tweak has taken away for now. */
  private keptRoom(id: string): number {
    const gone = (this.state.improved?.[id] ?? []).filter((has) => !this.improvement(has));
    return gone.reduce((sum, has) => sum + (isGraft(has) ? this.rules.blueprints.grafts.room : 1), 0);
  }
  /** How much room a blueprint has left for improvements. */
  roomLeft(id: string): number {
    return Math.max(
      0,
      this.ark.room - this.keptRoom(id) - this.improvementsOf(id).reduce((sum, one) => sum + one.room, 0),
    );
  }

  /** The improvements that the player may choose one of now. None if there is no such choice. */
  get choices(): Improvement[] {
    return (this.state.offers?.[0] ?? []).flatMap((id) => this.improvement(id) ?? []);
  }

  canImprove(id: string, improvement: string): boolean {
    const one = this.choices.find((i) => i.id === improvement);
    return this.free && !!one && this.state.blueprints.includes(id) && this.takes(id, one);
  }

  /** Give a blueprint one of the improvements on offer. The ships of that kind in the fleet get it at once, and crew for new bunks with it. */
  improve(id: string, improvement: string): boolean {
    if (!this.canImprove(id, improvement)) return false;
    const { state } = this,
      those = this.allShips.filter((s) => s.id === id);
    this.rebuild(those, () => {
      ((state.improved ??= {})[id] ??= []).push(improvement);
    });
    // On to the next, if a blueprint can still take one of those.
    state.offers = state.offers!.slice(1);
    this.tidy();
    return true;
  }

  /** Put a ship first in the fleet: the one the player flies. */
  lead(ship: FleetShip): void {
    const { state } = this;
    if (this.free && state.fleet.includes(ship)) state.fleet = [ship, ...state.fleet.filter((s) => s !== ship)];
  }

  /** With two players: who flies this ship from now on. The first of the fleet is player 0's and the second player 1's, and it changes places with that one, so that the other player keeps theirs. */
  assign(ship: FleetShip, player: 0 | 1): void {
    const fleet = [...this.state.fleet],
      from = fleet.indexOf(ship);
    if (!this.free || from < 0 || player >= fleet.length) return;
    [fleet[player], fleet[from]] = [ship, fleet[player]];
    this.state.fleet = fleet;
  }

  // -------------------------------------------------------------- what is on the map, also for the Dominion's ships (src/campaign/dominion.ts) and the quests

  /** The hexes beside this one. */
  near(at: Hex): Hex[] {
    return this.hexes.filter((h) => hexDistance(h, at) === 1);
  }
  /** The hexes with nothing on them, wherever the ark is. */
  get freeHexes(): Hex[] {
    return this.hexes.filter((h) => !this.isTaken(h));
  }
  /** A list in an order that goes with this turn and where the ark is. `draw` sets it apart from other draws. */
  shuffle<T>(list: readonly T[], draw: number): T[] {
    return shuffled(list, this.rngFor(draw));
  }
  /** Roll ships to fight, more of them the fuller the alarm is. */
  rollGuards(guards: CampaignGuards, draw: number): string[] {
    return rollGuards(guards, this.state.alarm / this.rules.alarm.max, this.rules, this.ships, this.rngFor(draw));
  }
  rngFor(draw: number): Rng {
    const { row, col } = this.state.ark;
    return this.turnRng(row * 101 + col + draw);
  }
  /** Chance that goes with this turn, wherever the ark is. `draw` sets it apart from other draws. */
  turnRng(draw: number): Rng {
    return makeRng(this.state.seed + this.state.turn * SEED_STEP + draw);
  }
  /** Is a place on this hex, ships that go about, the flagship, or terrain that is a body or leads away (`isSolid`)? The ark doesn't count. */
  isTaken(at: Hex): boolean {
    return sameHex(at, this.state.flagship) || !!this.placeAt(at) || this.terrainAt(at).some(isSolid);
  }

  /** The ships that go about the map: those that somebody still flies. */
  get patrols(): Place[] {
    return this.state.places.filter((p) => this.kindOf(p).moves && fightOf(p) >= 0);
  }

  /** The flagship, once it has left home. */
  get hunter(): Hunter | null {
    const { flagship, hunt } = this.state;
    return hunt ? { ...flagship, ...hunt } : null;
  }

  /** Do patrols stay out of this hex? */
  keepsOut(at: Hex): boolean {
    return this.terrainAt(at).some((t) => t.keepsOut);
  }

  /** Storms go on, after everybody else: the ways that were on the map are the ways that were gone. */
  drift(): Outcome | null {
    const {
      state,
      rules: { map },
    } = this;
    if (state.terrain)
      state.terrain = state.terrain.map((t, i) => drifted(t, this.terrainOf(t), map, this.turnRng(i + STORM_SEED)));
    return this.look();
  }

  /** Raiders take back a place, and stay to guard it. */
  retake(place: Place, raiders: Place): void {
    place.ours = false;
    const option = this.kindOf(place).options.findIndex((o) => o.holds && o.guards);
    if (option >= 0) {
      place.guards[option] = raiders.guards[fightOf(raiders)];
      shareGuards(this, place, option);
    }
    this.remove(raiders);
  }

  // -------------------------------------------------------------- turns

  /** What comes in each turn: from the ark itself, and from the places that are ours. Nothing while it lies low: no word of it gets out, and nobody finds it. */
  get income(): Required<CampaignGoods> {
    if (this.calms) return { metal: 0, crew: 0 };
    const { metal } = this.ark,
      { crew } = this.rules.ark.eachTurn,
      ours = this.state.places.filter((p) => p.ours).map((p) => this.kindOf(p).eachTurn ?? {});
    return {
      metal: ours.reduce((sum, g) => sum + (g.metal ?? 0), metal),
      crew: ours.reduce((sum, g) => sum + (g.crew ?? 0), crew),
    };
  }

  /** End the turn: income comes in and the Dominion moves. False if it can't end: in a fight, or once it is all over. */
  endTurn(): DominionNews | false {
    if (!this.free) return false;
    const { state, calms } = this; // (it lies low for as long as it has done nothing, which the new turn forgets)
    this.takeIncome();
    this.beginTurn();
    this.readyProbe();
    if (calms) this.alert(-calms);
    const odd = hasOdd(this);
    if (!calms) this.alert(this.alarmEachTurn);
    const came = nextTurn(this);
    openStalls(this);
    const news = dominionMoves(this),
      all = both(both(came, news.came ?? null), this.board());
    if (state.fight && odd) state.odd = true; // (as the player was told)
    return { ...news, ...(all ? { came: all } : {}) };
  }

  /** One of the ark's own probes is ready again, if this is the turn for that. */
  private readyProbe(): void {
    const { state } = this,
      { left, next, extra = 0 } = this.probes;
    if (state.probes && left - extra < this.ark.probes && state.turn >= next)
      state.probes = { ...state.probes, left: left + 1, next: state.turn + this.rules.probes.every };
  }

  private takeIncome(): void {
    const { metal, crew } = this.income;
    this.state.metal += metal;
    this.state.crew += crew;
  }
  /** It is the next turn, in which nothing has been done yet. */
  private beginTurn(): void {
    const { state } = this;
    state.turn++;
    delete state.before;
    state.moved = 0;
    state.acted = false;
    delete state.swung;
    delete state.busy;
    delete state.stuck;
  }
  /** How much the alarm rises in a turn. */
  private get alarmEachTurn(): number {
    return workingOf(this).reduce(
      (n, m) => n * (m.alarm ?? 1),
      this.rules.alarm.eachTurn * this.difficulty.alarmMultiplier,
    );
  }
}

/** What an option brings: if it is a convoy, that for each transport that was `stopped` (all, if left out), and more for the whole of it. */
function broughtBy({ gives = {}, guards }: CampaignOption, stopped?: number): ConvoyGift {
  if (!guards?.convoy) return gives;
  const { transports, all = {} } = guards.convoy,
    times = stopped ?? transports;
  const each = Object.fromEntries(Object.entries(gives).map(([what, n]) => [what, n * times])) as ConvoyGift;
  return times >= transports ? sum(each, all) : each;
}

/** What two gifts bring together. */
const sum = (a: ConvoyGift, b: ConvoyGift): ConvoyGift =>
  Object.fromEntries(
    [...Object.entries(a), ...Object.entries(b)].map(([what]) => [
      what,
      (a[what as keyof ConvoyGift] ?? 0) + (b[what as keyof ConvoyGift] ?? 0),
    ]),
  );

/** Which option of a place its ships guard, or -1 if there are none left. */
export const fightOf = (place: Place): number => place.guards.findIndex((g) => g.length > 0);

const weakensFlagship = (kind: CampaignPlace): boolean => !!kind.weakens || !!kind.finalFight;

const cheapest = (ships: readonly ShipConfig[]): ShipConfig => ships.reduce((a, b) => (b.score < a.score ? b : a));

/** How far a ship's balance score is from the ones it may have. */
const offScore = ({ score }: ShipConfig, [min, max]: readonly [number, number]): number =>
  Math.max(0, min - score, score - max);

/** Roll the ships that guard something this far (0 to 1) along the way to the flagship. */
function rollGuards(
  { chance = 1, ships: [few, many], score, from }: CampaignGuards,
  near: number,
  { dominion }: CampaignConfig,
  ships: readonly ShipConfig[],
  rng: Rng,
): string[] {
  const come = rng() < chance,
    count = Math.round(few + (many - few) * near);
  const theirs = ships.filter((s) => (from ?? dominion).includes(s.id)),
    pool = theirs.length ? theirs : ships;
  const least = Math.min(...pool.map((s) => offScore(s, score))),
    fit = pool.filter((s) => offScore(s, score) === least);
  // (Rolled even if they don't come, so that a chance that is changed moves nothing else on the map.)
  const drawn = Array.from({ length: count }, () => fit[Math.floor(rng() * fit.length)].id);
  return come ? drawn : [];
}

/** The option whose guards are in the way of this one too: itself, but for one with the `same` as before. */
export const guardsOwner = (options: readonly CampaignOption[], i: number): number =>
  options[i].guards?.same && options[i - 1]?.guards ? guardsOwner(options, i - 1) : i;
/** Is it certain that an option is guarded, or may the player only be told that it could be? */
export const surelyGuarded = (options: readonly CampaignOption[], i: number): boolean => {
  const { guards } = options[guardsOwner(options, i)];
  return !!guards && (guards.chance ?? 1) >= 1;
};

/** Roll the ships that guard each option of a place. `near`: how near to the flagship it is, or how full the alarm is, from 0 to 1. */
export function guardsFor(
  { options }: CampaignPlace,
  near: number,
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  rng: Rng,
): string[][] {
  const all: string[][] = [];
  for (const [i, { guards }] of options.entries()) {
    const sharesGuards = guardsOwner(options, i) < i;
    if (guards) all.push(sharesGuards ? [...all[i - 1]] : rollGuards(guards, near, rules, ships, rng));
    else all.push([]);
  }
  return all;
}

/** What is the same in the state of every campaign that starts. */
const blankState = () => ({
  version: 1 as const,
  turn: 1,
  moved: 0,
  acted: false,
  grows: true as const,
  sized: true as const,
  seen: [],
  noticed: [],
  fight: null,
  fights: 0,
  over: null,
});

/** The map that this seed gives, with all that is on it: the ark, places, factions, terrain, the flagship with its escorts, and the wreck of the `last` ark if there is one. */
function rollMap(rules: CampaignRules, ships: readonly ShipConfig[], seed: number, patron?: string, last?: LastArk) {
  const rng = makeRng(seed),
    { ark, flagship } = rollArkAndFlagship(rules, rng);
  const places = rollSpacedPlaces(rules, ships, ark, flagship, rng),
    escorts = rollGuards(rules.flagship.escorts, rng(), rules, ships, rng);
  const factions = settleFactions(rules, places, seed, patron);
  // (The wreck's guards are rolled by themselves, so that it changes no other roll.)
  const hasWreck =
    !!last &&
    putWreck(last, rules, places, ark, flagship, (kind, near) =>
      guardsFor(kind, near, rules, ships, makeRng(seed + WRECK_SEED)),
    );
  return {
    width: rules.map.width,
    ark,
    from: ark,
    flagship,
    escorts,
    places,
    terrain: rollTerrain(rules, places, ark, flagship, seed),
    ...(hasWreck ? { lastArk: structuredClone(last) } : {}),
    ...(factions.length ? { factions } : {}),
  };
}

/** What the ark sets off with at this start: its stores, its mods and its fleet, with the blueprints of those ships, and how alarmed the Dominion is. */
function outfit(rules: CampaignRules, ships: readonly ShipConfig[], from: CampaignStart) {
  const mods = aboardOf(
      rules,
      [...new Set(from.mods)].map((id) => ({ id, level: 1 })),
    ),
    fleet = startingFleet(rules, ships, from, mods);
  return {
    metal: from.metal,
    crew: from.crew,
    alarm: from.alarm ?? 0,
    fleet: fleet.map(({ id, crew }) => ({ id, crew })),
    blueprints: [...new Set(fleet.map((s) => s.id))],
    mods: mods.map(({ mod: { id }, level }) => ({ id, level })),
    ...(from.id === FIRST_START ? {} : { start: from.id }),
  };
}

/** Where the ark starts, at the left in the middle rows, and where the flagship is, at the right. */
function rollArkAndFlagship({ map: { width, height } }: CampaignConfig, rng: Rng): { ark: Hex; flagship: Hex } {
  const ark = { row: Math.floor(rng.range(height * 0.3, height * 0.7)), col: 1 };
  const flagship = { row: Math.floor(rng.range(1, height - 1)), col: width - 2 };
  return { ark, flagship };
}

/** The ships that a campaign sets off with, as many as its ark has docks for. The cheapest there is, if there are none of those. */
function startingFleet(
  { ark }: CampaignConfig,
  ships: readonly ShipConfig[],
  from: CampaignStart,
  mods: readonly ModAboard[],
): ShipConfig[] {
  const docks = mods.reduce((n, m) => n + (m.does.adds?.docks ?? 0), ark.docks),
    mine = from.ships.flatMap((id) => ships.find((s) => s.id === id) ?? []).slice(0, docks);
  return mine.length ? mine : [cheapest(ships)];
}

/** Roll the places of a map, again for as long as some are too close to each other, and after a few times packed. */
function rollSpacedPlaces(
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  ark: Hex,
  flagship: Hex,
  rng: Rng,
): Place[] {
  const { width, height, spacing } = rules.map,
    isCrowded = (all: Place[]) =>
      all.some((p, i) => [ark, flagship, ...all.slice(0, i)].some((o) => hexDistance(p, o) < spacing));
  let places = rollPlaces(rules, ships, ark, flagship, rng);
  const rerolls = rerollsOf(width * height, places.length);
  for (let again = 0; again < rerolls && isCrowded(places); again++)
    places = rollPlaces(rules, ships, ark, flagship, rng, again >= rerolls / 4);
  return places;
}

/** A hex of a map that is being rolled: how far `along` the way from the ark (0) to the flagship (1) it is, and how much `room` there is around it: how far the nearest thing on the map is. */
type Spot = Hex & { along: number; room: number };

/** Put the config's places on the map. `packed`: each where it leaves the most room for those to come. */
function rollPlaces(
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  ark: Hex,
  flagship: Hex,
  rng: Rng,
  packed = false,
): Place[] {
  const places: Place[] = [],
    homes: Hex[] = [],
    spots = spotsOf(rules, ark, flagship);
  for (const kind of kindsToPlace(rules, rng)) {
    const names = shuffled(kind.names, rng);
    for (let i = 0; i < kind.count; i++) {
      const open = shuffled(
          spots.filter((h) => h.room > 0),
          rng,
        ),
        at = spotFor(rules, kind, open, homes, packed);
      if (!at) return places; // (the map is full)
      if (isHomeworld(rules, kind)) homes.push(at);
      places.push({
        row: at.row,
        col: at.col,
        kind: kind.id,
        name: names[i % names.length],
        ours: false,
        guards: guardsFor(kind, at.along, rules, ships, rng),
      });
      for (const h of spots) h.room = Math.min(h.room, hexDistance(h, at)); // (kept up to date, as working it out anew for each place is slow)
    }
  }
  return places;
}

function spotsOf({ map }: CampaignConfig, ark: Hex, flagship: Hex): Spot[] {
  return hexesOf(map).map((h) => {
    const start = hexDistance(h, ark),
      end = hexDistance(h, flagship);
    return { ...h, along: start / (start + end), room: Math.min(start, end) };
  });
}

/**
 * The kinds of places that a map has, in the order that they are put on it: homeworlds come first, as they need the most room. The rare ones,
 * of which it has a few, come last: where there is little room left, the others have found theirs. They are only rolled then, so that the draws of the others stay as they are.
 */
function* kindsToPlace(rules: CampaignConfig, rng: Rng): Generator<CampaignPlace> {
  // (Of those that weaken the flagship too, which ones there are differs. The wreck of the last ark comes later: src/campaign/last-ark.ts.)
  const kinds = rules.places.filter((k) => k.insteadOf === undefined),
    worlds = shuffled(
      kinds.filter((k) => weakensFlagship(k) && !k.rare),
      rng,
    ).slice(0, rules.map.worlds);
  const common = kinds.filter((k) => !k.rare && (!weakensFlagship(k) || worlds.includes(k)));
  yield* common.filter((k) => isHomeworld(rules, k));
  yield* common.filter((k) => !isHomeworld(rules, k));
  yield* shuffled(
    kinds.filter((k) => k.rare),
    rng,
  ).slice(0, rules.map.rare);
}
const isHomeworld = ({ factions }: Pick<CampaignConfig, 'factions'>, kind: CampaignPlace): boolean =>
  !!kind.homeworld && factions.list.length > 0;

/** Where a place of this kind goes, of the hexes that are `open`, in the order they were rolled. With no room as far apart as they should be, or at the right distance, anywhere will do. Undefined if there is none. */
function spotFor(
  { map: { spacing }, factions }: CampaignConfig,
  kind: CampaignPlace,
  open: readonly Spot[],
  homes: readonly Hex[],
  packed: boolean,
): Spot | undefined {
  const [from, to] = kind.where,
    hasRoom = (h: Spot) => h.room >= spacing,
    inRange = open.filter((h) => h.along >= from && h.along <= to),
    roomy = inRange.filter(hasRoom);
  // (Each homeworld has space of its own around it.)
  const away = isHomeworld({ factions }, kind)
    ? roomy.find((h) => homes.every((o) => hexDistance(h, o) >= factions.apart))
    : undefined;
  return away ?? (packed ? leastTaken(roomy, open.filter(hasRoom), spacing) : roomy[0]) ?? inRange[0] ?? open[0];
}

/** The hex that leaves the most of those with room free for others. */
function leastTaken<T extends Hex>(from: readonly T[], roomy: readonly Hex[], spacing: number): T | undefined {
  const taken = new Map(from.map((h) => [h, roomy.filter((o) => hexDistance(h, o) < spacing).length]));
  return from.reduce<T | undefined>((best, h) => (best && taken.get(best)! <= taken.get(h)! ? best : h), undefined);
}

// -------------------------------------------------------------- saved campaigns

/** A campaign that was kept as text, to go on with, or null if it makes no sense, or no longer does under these rules. */
export function parseCampaign(
  text: string | null,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[] = [],
): Campaign | null {
  const s = readState(text, rules, ships, upgrades);
  if (!s) return null;
  visitHere(s);
  keepFightToTakeBack(s, rules, ships, upgrades);
  const campaign = new Campaign(rules, ships, s, upgrades);
  if (!s.sized) growCrews(campaign, ships, upgrades);
  turnPartsIntoMods(campaign);
  // (A ship may have room for fewer than it had, after a tweak or in a newer release.)
  for (const ship of campaign.allShips) ship.crew = Math.min(ship.crew, campaign.builtAs(ship).crew);
  campaign.tidy(); // (as a tweak may ask for fewer scans, or leave less room)
  return campaign;
}

/** What was kept, if it makes sense under these rules. */
function readState(
  text: string | null,
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): CampaignState | null {
  try {
    const s = withOurs(withFights(JSON.parse(text ?? 'null')));
    return fits(s, rules, ships, upgrades) ? s : null;
  } catch {
    return null;
  } // (it is no JSON, or something is missing in it)
}

/** A campaign as older releases kept it, with other names for its fight and its count of them. */
// lint-ok retired-word: as it was saved
type WithBattles = Omit<CampaignState, 'fight' | 'fights'> & { battle: CampaignState['fight']; battles: number };

/** A campaign kept by any release, with its fight and its count of them under the names of now. */
function withFights(kept: CampaignState | WithBattles): CampaignState {
  if (!kept || !('battle' in kept)) return kept;
  const { battle, battles, ...others } = kept;
  return { ...others, fight: battle, fights: battles };
}

/** What older releases kept of a place and of a quest, under another name: whether it is ours, and until which turn to keep hold of what was found. */
type WithHeldPlace = Omit<Place, 'ours'> & { held: boolean };
type WithHeldQuest = Omit<QuestState, 'keepUntil'> & { held: number };

/** A campaign kept by any release, with its places and quests under the names of now. */
function withOurs(kept: CampaignState): CampaignState {
  if (!kept) return kept;
  const placeOfNow = (p: Place | WithHeldPlace): Place => {
    if (!('held' in p)) return p;
    const { held, ...others } = p;
    return { ...others, ours: held };
  };
  const questOfNow = (q: QuestState | WithHeldQuest): QuestState => {
    if (!('held' in q)) return q;
    const { held, ...others } = q;
    return { ...others, keepUntil: held };
  };
  return { ...kept, places: kept.places.map(placeOfNow), ...(kept.quests && { quests: kept.quests.map(questOfNow) }) };
}

/** In a campaign kept by a release that didn't keep track of where the ark has been, it has at least been where it is. */
function visitHere(s: CampaignState): void {
  const here = s.places.find((p) => sameHex(p, s.ark));
  if (here) here.visited = true;
}

/** What there is to go back to is a campaign as well: it is read like one, and let go if it makes no sense. */
function keepFightToTakeBack(
  s: CampaignState,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): void {
  const before =
    s.before && parseCampaign(JSON.stringify({ ...s.before, before: undefined }), rules, ships, upgrades)?.state;
  if (before?.fight) s.before = before;
  else delete s.before;
}

/** In a campaign from before the larger ships were stronger, a full ship stays full, and half a crew half of one. `ships`: as they are outside of the campaign, where a large one is no stronger for its size. */
function growCrews(c: Campaign, ships: readonly ShipConfig[], upgrades: readonly GauntletUpgrade[]): void {
  const { rules, state } = c,
    { middle, great } = rules.sizes,
    sizes = { middle: { ...middle, multiply: {} }, great: { ...great, multiply: {} } },
    as = new Campaign({ ...rules, sizes }, ships, state, upgrades);
  const now = (crew: number, had: number, full: number) =>
    crew >= had ? full : Math.round((crew * full) / had) || crew;
  for (const ship of c.allShips) ship.crew = now(ship.crew, as.builtAs(ship).crew, c.builtAs(ship).crew);
  for (const q of questsOf(c))
    if (q.ship && q.crew !== undefined) q.crew = now(q.crew, as.builtOf(q.ship).crew, c.builtOf(q.ship).crew);
  state.sized = true;
}

/** A campaign from before launch bays and the ark's help were bought has them all, and one from before there were mods has those that its parts come to. */
function turnPartsIntoMods(c: Campaign): void {
  const { state } = c,
    old = state as { refits?: string[]; plans?: string[] },
    { refits, plans } = old;
  if (!state.grows) {
    state.given = GIVEN_PARTS.filter((id) => !refits?.includes(id));
    state.grows = true;
  }
  for (const { market } of state.places)
    for (const lot of market ? [...market.shop, market.deal] : []) turnLotIntoMod(lot);
  turnLastArksParts(state.lastArk);
  if (!state.mods) withMods(c, { refits: [...(refits ?? []), ...(state.given ?? [])], plans });
  delete old.refits;
  delete old.plans;
}
/** What was for sale was a rare part then. */
function turnLotIntoMod(lot: Stalls['deal']): void {
  if (!lot || !('refit' in lot.gives)) return;
  delete lot.gives.refit;
  lot.gives.mods = 1;
}
/** What was left in a wreck was, too. */
function turnLastArksParts(lastArk: LastArk | undefined): void {
  if (!lastArk || !('refits' in lastArk)) return;
  lastArk.mods = fromParts(lastArk.refits as string[]).map((m) => m.id);
  delete lastArk.refits;
}

/** Is this the state of a campaign that these rules could have come to? May throw if it is nothing like one. */
function fits(
  s: CampaignState,
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): boolean {
  const is = checksFor(rules, ships),
    { quests = [] } = s;
  return (
    s.version === 1 &&
    s.width === rules.map.width &&
    countsFit(s, is) &&
    marksFit(s) &&
    namesFit(s) &&
    spotsFit(s, rules.map, is) &&
    fleetFits(s, quests, perksOf(rules, upgrades), is) &&
    shipsKnownFit(s, is) &&
    improvementsFit(s, improvementsOf(rules, upgrades, ships), ships, is) &&
    modsFit(s) &&
    partsFit(s) &&
    partsFit(s.lastArk) &&
    (s.lastArk === undefined || lastArkFits(s.lastArk)) &&
    s.places.every((p) => placeFits(p, quests, rules, is)) &&
    questsFit(quests, rules.quests.list, is) &&
    factionsFit(s.factions ?? [], rules, is) &&
    terrainFits(s.terrain ?? [], rules.terrain) &&
    probesFit(s.probes, is) &&
    (s.fight === null || fightFits(s, s.fight, rules)) // (last, as it takes the places and quests to make sense)
  );
}

/** What the parts of a state are checked by, under these rules. */
function checksFor({ map: { width, height } }: CampaignConfig, ships: readonly ShipConfig[]): Checks {
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  return {
    count,
    amount: (n) => Number.isFinite(n) && (n as number) >= 0, // (a tweaked ship may take half a crew member)
    onMap: (h) => count(h.row) && count(h.col) && h.row < height && h.col < width,
    shipIds: (ids) => ids.every((id) => ships.some((ship) => ship.id === id)),
  };
}

/** What is counted, and what the ark has so much of. */
const countsFit = (s: CampaignState, { count, amount }: Checks): boolean =>
  [s.seed, s.turn, s.moved, s.fights].every(count) &&
  count(s.shipsLost ?? 0) &&
  [s.questsDone, s.swung, s.tookBack, s.jumped].every((n) => n === undefined || count(n)) &&
  [s.metal, s.crew, s.alarm].every(amount) &&
  (!s.slowed || (count(s.slowed.moves) && count(s.slowed.until)));

/** What is so or isn't: most of them are only there if it is. */
const marksFit = (s: CampaignState): boolean =>
  typeof s.acted === 'boolean' &&
  [s.busy, s.grows, s.sized, s.tweaked, s.odd, s.rareOffered].every((is) => is === undefined || is === true) &&
  [undefined, 2].includes(s.pilots) &&
  [null, 'won', 'lost'].includes(s.over);

/** How it set off, and what is kept by name. (Whatever has such a name may be gone since: the card of a quest that was `called`.) */
const namesFit = (s: CampaignState): boolean =>
  ['string', 'undefined'].includes(typeof s.start) &&
  (s.difficulty === undefined || isSkill(s.difficulty)) &&
  [s.acesLost, s.given, s.called].every((names) => (names ?? []).every((name) => typeof name === 'string'));

/** Where things are, and what has been seen of the map. */
const spotsFit = (s: CampaignState, { width, height }: CampaignConfig['map'], { count, onMap }: Checks): boolean =>
  [s.ark, s.from, s.flagship].every(onMap) &&
  [s.trail, s.spotted, s.home, s.hunt?.goal].every((h) => !h || onMap(h)) &&
  (s.hunt === undefined || !!s.hunt.goal) &&
  s.seen.every((i) => count(i) && i < width * height) &&
  s.noticed.every((i) => count(i) && i < s.places.length) &&
  [s.probed, s.charted].every((hexes) => (hexes ?? []).every(count));

/** The ships of the fleet, and the aces, also those who are away for a quest, wait for a ship or are gone. */
function fleetFits(
  s: CampaignState,
  quests: readonly QuestState[],
  perks: readonly GauntletUpgrade[],
  is: Checks,
): boolean {
  const ids = perks.map((p) => p.id);
  return (
    is.shipIds(s.fleet.map((f) => f.id)) &&
    s.fleet.every((f) => Number.isFinite(f.crew) && f.crew > 0) &&
    [...s.fleet, ...quests.flatMap((q) => q.lent ?? q.entered ?? [])].every((f) => aceFits(f, ids, is)) &&
    (s.waiting ?? []).every((f) => !!f.name && aceFits(f, ids, is)) &&
    fallenFits(s.fallen, is)
  );
}

/** The ships that the ark can build, has scans of or has lost, and those of the flagship's side. */
const shipsKnownFit = (s: CampaignState, { count, shipIds }: Checks): boolean =>
  [s.blueprints, s.escorts, s.rebels ?? [], s.wrecked ?? [], Object.keys(s.scans ?? {})].every((ids) => shipIds(ids)) &&
  Object.values(s.scans ?? {}).every(count);

/** What blueprints have been improved with, and what there is to choose. `all`: the improvements of these rules. */
function improvementsFit(
  s: CampaignState,
  all: readonly Improvement[],
  ships: readonly ShipConfig[],
  { shipIds }: Checks,
): boolean {
  const offered = [
    ...all.map((i) => i.id),
    ...ships.map((ship) =>
      signatureId(ship.id),
    ) /* (a tweak may have left a ship without its own: the game does without) */,
  ];
  const known = (ids: string[]) =>
    ids.every((id) => offered.includes(id) || isGraft(id) /* (nor need the ship that it is from be there any more) */);
  return (
    shipIds(Object.keys(s.improved ?? {})) &&
    Object.values(s.improved ?? {}).every(known) &&
    (s.offers ?? []).every((ids) => ids.length > 0 && known(ids))
  );
}

const aceFits = (f: Pilot, perks: readonly string[], { count }: Checks): boolean =>
  [f.wins, f.winsElsewhere].every((n) => n === undefined || count(n)) &&
  (f.name === undefined || typeof f.name === 'string') &&
  (f.perk === undefined || perks.includes(f.perk)) &&
  (f.more === undefined || (!!f.perk && f.more.every((id) => perks.includes(id)))) &&
  (f.perks === undefined || (f.perks.length > 0 && f.perks.every((id) => perks.includes(id))));

const fallenFits = (fallen: Pilot | undefined, { count }: Checks): boolean =>
  fallen === undefined ||
  (typeof fallen.name === 'string' &&
    ['string', 'undefined'].includes(typeof fallen.perk) &&
    (fallen.wins === undefined || count(fallen.wins)));

const probesFit = (probes: CampaignState['probes'], { count }: Checks): boolean =>
  probes === undefined ||
  (count(probes.left) && count(probes.next) && count(probes.extra ?? 0) && (probes.extra ?? 0) <= probes.left);

function placeFits(p: Place, quests: readonly QuestState[], rules: CampaignConfig, is: Checks): boolean {
  const { onMap, shipIds } = is,
    options = rules.places.find((k) => k.id === p.kind)?.options;
  return (
    onMap(p) &&
    typeof p.name === 'string' &&
    typeof p.ours === 'boolean' &&
    [undefined, true, false].includes(p.visited) &&
    options?.length === p.guards.length &&
    p.guards.every(shipIds) &&
    (!p.goal || onMap(p.goal)) &&
    (!p.raid || !!p.goal) &&
    (p.after === undefined || quests.some((q) => q.id === p.after)) &&
    (p.quest === undefined || (callFits(p.quest, rules.quests.list, is) && options.some((o) => o.quest))) &&
    (p.market === undefined || stallsFit(p.market, is)) &&
    (p.weak === undefined || (p.weak > 0 && p.weak <= 1)) &&
    p.guards.every((g, i) => !g.length || !!options[i].guards)
  );
}

/** Is there an enemy in the fight that is on, and a ship to fly it? */
function fightFits(s: CampaignState, cause: Cause, rules: CampaignConfig): boolean {
  const fleet = s.fleet.length > 0;
  if (cause === 'flagship') return fleet;
  if ('quest' in cause) return questFightFits(s, cause.quest, rules);
  const kind = (p: Place) => rules.places.find((k) => k.id === p.kind)!;
  if ('caughtBy' in cause)
    return fleet && s.places.some((p) => p.goal && sameHex(p, cause.caughtBy) && kind(p).moves && fightOf(p) >= 0);
  const here = s.places.find((p) => sameHex(p, s.ark)),
    guards = here?.guards[cause.option] ?? [];
  if (!here || here.ours || !guards.length) return false;
  return fleet || (guards.length === 1 && isTrial(kind(here), cause.option));
}
/** The same for the fight of this quest (id). */
function questFightFits({ quests = [], fleet }: CampaignState, id: string, rules: CampaignConfig): boolean {
  const q = quests.find((one) => one.id === id),
    fight = q && rules.quests.list.find((one) => one.id === id)!.steps[q.step].fight;
  if (!fight) return false;
  const hasFoe = !!fight.ship || !!q.guards?.length || !!fight.guards?.ward;
  return hasFoe && (fleet.length > 0 || fight.fly === 'ship');
}
