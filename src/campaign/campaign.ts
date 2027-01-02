// The campaign: an ark ship explores a map of hexes turn by turn (config/campaign.json). It takes places from the
// Dominion, turns the metal and crew it finds into ships, and has to beat the flagship, which comes after the ark once the alarm is full.
//
// A turn: move the ark, do one thing at the place it is on, build and crew ships at any time, end the turn.
// `Campaign` has the rules and nothing of how fights are flown: `fight` says what the next one starts with, and
// `settle` takes how it ended. Everything that changes is in `state`, plain JSON that a browser can keep (`parseCampaign`, src/campaign/parse-campaign.ts).
//
// What is about one subject has a file of its own, with functions that take the campaign first: the map and fleet of a new one (src/campaign/new-campaign.ts), fights
// (src/campaign/campaign-fight.ts), how the ark moves (src/campaign/ark-moves.ts) and sends probes, its ships (src/campaign/fleet.ts), their aces and blueprints,
// the Dominion's ships and where they go (src/campaign/dominion.ts), quests, factions, markets, rivals...
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { missionAtPlace } from '../config/campaign-missions.ts';
import { improvementsOf, perksOf, type Improvement } from '../fight-setup/improvements.ts';
import { upgraded } from '../fight-setup/upgrades.ts';
import { hexDistance, hexesOf, sameHex, type Hex } from '../maths/hex.ts';
import { clamp, makeRng, shuffled, type Rng } from '../maths/util.ts';
import {
  arrive,
  rollQuest,
  handsFull,
  hasFoes,
  hasOdd,
  mayFight,
  nextTurn,
  type QuestNews,
  sendChasers,
  stillCalled,
  takeOn,
  winQuest,
} from './quests.ts';
import { type FactionState, freedHome, patronOf, sized, type TrustNews } from './factions.ts';
import { planFight, type CampaignFight, settled, shareGuards } from './campaign-fight.ts';
import type { FightResult } from './fight-result.ts';
import { aim, dominionMoves, type DominionNews, type Hunter } from './dominion.ts';
import { openStalls, type Stalls } from './market.ts';
import { startOf } from './campaign-starts.ts';
import { type LastArk, leftInLastArk, lastArkRulesOut, save } from './last-ark.ts';
import { type FittedMod, offerMods, powersOf } from './ark-mods.ts';
import type { ArkAdds, ArkPowers } from './ark-powers.ts';
import { placesToTell, type RivalNews } from './rival.ts';
import { drifted, type Terrain } from './terrain.ts';
import type {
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
import { type CampaignRules, isSolid, isTrial, weakensFlagship } from '../config/campaign-rules.ts';
import { blankState, rollMap, outfit } from './new-campaign.ts';
import { fightOf, surelyGuarded, offScore, cheapest, rollGuards } from './guards.ts';
import { boardWaitingAces, honour, honourAll, winsForAce } from './aces.ts';
import { type Scanned, rollBlueprints, offerImprovements, learnFromScansAndTidy } from './blueprints.ts';
import {
  allSettleIn,
  allShips,
  builtAs,
  changeShips,
  MOST_LAUNCHES,
  settleIn,
  shipOf,
  shortOf,
  takeFromArk,
} from './fleet.ts';
import { probesAboard } from './probes.ts';
import { both, nothing } from './outcome.ts';
import type { Call, QuestState } from './quest-state.ts';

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
  /** How many ships of the fleet were lost (`shipsLost` in src/campaign/fleet.ts), and the names of the aces who were lost with theirs: in a campaign from before those were kept, only since then. */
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
/** How far apart the seeds of a campaign's fights are. */
const SEED_STEP = 7919;
/** Sets the draw of where a storm comes in again apart from those of the map and the fights. */
const STORM_SEED = 0x51d;
/** The same for the rebels. */
const REBEL_SEED = 0x7eb;
/** How many rebels there are at first. */
const REBELS = 2;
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
    const full = allShips(this).filter((ship) => !shortOf(this, ship));
    if (n === 2) this.state.pilots = 2;
    else delete this.state.pilots;
    // (Some of the ark's mods make ships larger for one player only. Who has no bunk any more goes to the ark, and who is needed to fill a ship that was full comes from there.)
    for (const ship of full) ship.crew += takeFromArk(this, shortOf(this, ship));
    for (const ship of allShips(this)) settleIn(this, ship);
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
    for (const ship of fleet) ship.crew = builtAs(this, ship).crew; // (which its size may have made more)
    if (ace) {
      fleet[0].wins = fleet[0].winsElsewhere = winsForAce(this);
      honour(this, fleet[0]);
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
  /** What the ark's mods add up to. */
  get powers(): ArkPowers {
    return powersOf(this);
  }
  /** What the ark can do, with all that makes it better. */
  get ark(): ArkAdds {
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
    const { powers } = this;
    for (const k of Object.keys(all) as (keyof ArkAdds)[]) all[k] += powers.added(k);
    return all;
  }
  /** How many ships of the fleet fight at the same time. */
  get launches(): number {
    return clamp(Math.max(this.ark.wing, this.pilots), 1, MOST_LAUNCHES);
  }
  /** How many ships the enemies have in a fight at this hex at a time. */
  enemyLaunches(at: Hex): number {
    const fewer = this.state.probed?.includes(this.indexOf(at)) ? this.powers.fewerProbed : 0;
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
  hear(): void {
    const here = this.placeAt(this.state.ark);
    if (!here || !this.kindOf(here).options.some((o) => o.quest)) return;
    if (here.quest && !stillCalled(this, here.quest)) delete here.quest;
    here.quest ??= rollQuest(this);
  }

  indexOf(at: Hex): number {
    return at.row * this.rules.map.width + at.col;
  }
  /** Uncover one hex, wherever it is. */
  uncover(at: Hex): void {
    if (!this.isSeen(at)) this.state.seen.push(this.indexOf(at));
  }
  /** The same with all that is there. */
  explore(at: Hex): void {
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
  get free(): boolean {
    return !this.state.over && !this.state.fight;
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
  knows(at: Hex): boolean {
    return this.isSeen(at) || sameHex(at, this.state.flagship);
  }
  /** How many turns it takes until the ark can do something again that it can do once in so many turns, and last did in this one: null if it can now, or false if it never can. */
  waitFor(every: number, last = -Infinity): number | false | null {
    const wait = last + every - this.state.turn;
    if (every === Infinity) return false;
    return wait > 0 ? wait : null;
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
    if (lastArkRulesOut(this, this.here!, option)) return null;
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
    this.changeAlarm(this.kindOf(place).alarm);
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
    if (lastArkRulesOut(this, place, option)) return nothing();
    const left = leftInLastArk(this, place, option),
      saved = left && save(this, left);
    const { state } = this,
      kind = this.kindOf(place),
      what = kind.options[option],
      transports = missionAtPlace(this.rules, what.guards)?.tasks.convoy?.transports,
      gotAway = !!transports && stopped === 0;
    const { uncovers = 0, calms = 0, slows, tells = 0 }: Partial<CampaignOption> = gotAway ? {} : what,
      told = placesToTell(this, tells);
    if (uncovers) for (const h of this.hexes) if (hexDistance(h, place) <= uncovers) this.explore(h);
    for (const p of told) this.explore(p);
    if (slows) state.slowed = { moves: slows.moves, until: state.turn + slows.turns };
    const given = this.give({ ...broughtBy(this.rules, what, stopped), alarm: kind.alarm }, beaten),
      calmed = Math.min(calms, state.alarm);
    this.changeAlarm(-calmed);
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
    return both(both(saved, came), freedHome(this, place))!;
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
    this.changeAlarm(alarm);
    const { state } = this,
      blueprints = rollBlueprints(this, count + more, ships);
    state.metal += metal;
    state.crew += crew;
    state.blueprints.push(...blueprints);
    learnFromScansAndTidy(this);
    offerImprovements(this, improvements);
    offerImprovements(this, rareImprovements, { rare: true });
    // (A pilot takes over the first ship that has no ace yet.)
    const aces = state.fleet
      .filter((s) => !s.name)
      .slice(0, pilots)
      .map((s) => honour(this, s));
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
    this.changeAlarm(alarm);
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

  /** The alarm rises by this much, or falls if it is less than 0. */
  private changeAlarm(by: number): void {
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
      of = shipOf(this, ship) ?? cheapest(this.ships);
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
    const came = both(settled(this, result), boardWaitingAces(this))!; // (once all that came of it is in the fleet)
    if (came.lostFight && before) state.before = before;
    allSettleIn(this);
    return came;
  }
  /** Why the ark couldn't take back a fight that is lost now: null if it could, how many turns it takes until it can again, or false if it has nothing for that. */
  get takeBackWait(): number | false | null {
    return this.waitFor(this.powers.takesBackEvery, this.state.tookBack);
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
  /** Change the ark's mods. Its ships, probes, aces and what it sees go by the new ones from then on. */
  changeMods(change: () => void): Outcome | null {
    const { state } = this,
      had = this.ark.probes;
    changeShips(this, allShips(this), change);
    if (state.probes)
      state.probes = {
        ...state.probes,
        left: Math.max(state.probes.extra ?? 0, state.probes.left + this.ark.probes - had),
      };
    const aces = honourAll(this);
    return both(aces.length ? { ...nothing(), aces } : null, this.look());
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
  /** The seed of the fight that is on. */
  get fightSeed(): number {
    return (this.state.seed + this.state.fights * SEED_STEP) >>> 0;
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
    if (calms) this.changeAlarm(-calms);
    const odd = hasOdd(this);
    if (!calms) this.changeAlarm(this.alarmEachTurn);
    const came = nextTurn(this);
    openStalls(this);
    const news = dominionMoves(this),
      all = both(both(came, news.came ?? null), boardWaitingAces(this));
    if (state.fight && odd) state.odd = true; // (as the player was told)
    return { ...news, ...(all ? { came: all } : {}) };
  }

  /** One of the ark's own probes is ready again, if this is the turn for that. */
  private readyProbe(): void {
    const { state } = this,
      { left, next, extra = 0 } = probesAboard(this);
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
    return this.rules.alarm.eachTurn * this.difficulty.alarmMultiplier * this.powers.alarm;
  }
}

/** What an option brings: if it is a convoy, that for each transport that was `stopped` (all, if left out), and more for the whole of it. */
function broughtBy(
  rules: CampaignRules,
  { gives = {}, givesForAll = {}, guards }: CampaignOption,
  stopped?: number,
): ConvoyGift {
  const convoy = missionAtPlace(rules, guards)?.tasks.convoy;
  if (!convoy) return gives;
  const { transports } = convoy,
    times = stopped ?? transports;
  const each = Object.fromEntries(Object.entries(gives).map(([what, n]) => [what, n * times])) as ConvoyGift;
  return times >= transports ? sum(each, givesForAll) : each;
}

/** What two gifts bring together. */
const sum = (a: ConvoyGift, b: ConvoyGift): ConvoyGift =>
  Object.fromEntries(
    [...Object.entries(a), ...Object.entries(b)].map(([what]) => [
      what,
      (a[what as keyof ConvoyGift] ?? 0) + (b[what as keyof ConvoyGift] ?? 0),
    ]),
  );
