// The campaign: an ark ship explores a map of hexes turn by turn (config/campaign.json). It takes places from the
// Dominion, turns the metal and crew it finds into ships, and has to beat the flagship, which comes after the ark once the alarm is full.
//
// A turn: move the ark, do one thing at the place it is on, build and crew ships at any time, end the turn.
// `Campaign` has the rules and nothing of how battles are flown: `battle` says what the next one starts with, and
// `settle` takes how it ended. Everything that changes is in `state`, plain JSON that a browser can keep (`parseCampaign`).
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import { improved, improvementsOf, isGraft, perksOf, signatureId, takes, type Improvement } from './improvements.ts';
import { suits, upgraded, withUpgrade } from './upgrades.ts';
import { hexDistance, hexesOf, hexToward, wayTo, sameHex, type Hex } from './hex.ts';
import { teamSeats, type Seat } from './seats.ts';
import { placesInTeam } from './sides.ts';
import { lastFlown, partnersOf } from './sim/gates.ts';
import type { AmbushPlan } from './sim/ambush.ts';
import type { ConvoyPlan } from './sim/convoy.ts';
import type { TugPlan } from './sim/tug.ts';
import { lookOf, type WardPlan } from './sim/ward.ts';
import type { HoldOut } from './sim/hold-out.ts';
import { clamp, makeRng, shuffled, type Rng } from './util.ts';
import { advance, arrive, both, type Call, callFits, cardOf, drawQuest, fail, guardsNow, handsFull, hasFoes, hasOdd, mayFight, nextRound, nextTurn, nothing, oddityOf, type QuestNews, questsFit, questsHere, questsOf, type QuestState, roundsOf, sendChasers, stepOf, stillCalled, takeOn } from './quests.ts';
import { factionsFit, type FactionState, freed, isHome, localShips, lostHome, patronOf, settleFactions, sized, sizeOf, type TrustNews, wonAt } from './factions.ts';
import { openStalls, stallsFit, type Stalls } from './market.ts';
import { isTrial, settleTrial } from './vault.ts';
import { FIRST_START, startOf } from './campaign-starts.ts';
import { betterAce, type LastArk, lastArkFits, leftAt, nothingLeft, putWreck, save, SCAVENGERS } from './last-ark.ts';
import { captainsShip, duelOf, placesToTell, type RivalNews, settleDuel } from './rival.ts';
import type { Minefield } from './sim/mines.ts';
import type { PlatformGuard } from './sim/platforms.ts';
import { drawTerrain, drifted, isSolid, terrainFits, type BattleSetting, type Terrain } from './terrain.ts';
import type { HazardLevel } from './hazard-level.ts';
import type { Ship, World } from './sim.ts';
import type { Skill } from './skill.ts';
import type { ArkHelp } from './ark-help.ts';
import type { CampaignConfig, CampaignGift, CampaignGoods, CampaignGuards, CampaignOption, CampaignPlace, CampaignRefit, CampaignStart, CampaignTerrain, Config, ConvoyGift, FittedShip, GauntletUpgrade, ShipConfig, WayOutConfig } from './types.ts';

/** A ship of the ark's fleet, with the crew it has left. */
export interface FleetShip {
  id: string;
  crew: number;
  /** Battles that it has won and come home from. */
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
const pilotOf = ({ id: _, crew: __, ...pilot }: FleetShip): Pilot => pilot;

/** A place on the map. */
export interface Place extends Hex {
  /** Which of the config's places it is. */
  kind: string;
  name: string;
  /** The ships (ids) that guard each of its options. */
  guards: string[][];
  /** The ark's people hold it. */
  held: boolean;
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
  /** How much of their crew its guards start a battle with, if a quest has weakened them: 0.5 is half. */
  weak?: number;
}

/** The flagship once it has left home, and where it is headed. */
export type Hunter = Hex & { goal: Hex };
/** Whatever of the Dominion's goes about the map. */
export type Mover = Place | Hunter;
const isPatrol = (ships: Hex): ships is Place => 'kind' in ships;

/** What the battle that is on is for: an option of the place where the ark is, ships that caught it (and where they are), a quest (id), or the flagship. */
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
  /** Where the ark was before its last move: it falls back there from a lost battle. */
  from: Hex;
  /** How many hexes the ark has gone this turn. */
  moved: number;
  /** The ark has done something at a place this turn, which ends its moves. */
  acted: boolean;
  /** How many more hexes it can go this turn, for swinging past a star. */
  swung?: number;
  /** Something else happened to it or was done this turn, that leaves it its moves: it was caught, or a quest went on. */
  busy?: boolean;
  /** What makes the ark better (rules.refits, by id). */
  refits?: string[];
  /** It began with one ship in battle and without the ark's help, which are bought. A campaign from before that has been given them all (`parseCampaign`). */
  grows?: boolean;
  /** The crews of its ships are as large as their size makes them in the campaign (`sizes`). Missing in one from before that. */
  sized?: boolean;
  /** Two players fly the battles (left out for one, or the crew). Kept, so that a battle under way is the same after the page is loaded again. */
  pilots?: 2;
  /** Aces who got home without their ship, and wait for another. */
  waiting?: Pilot[];
  /** The best ace who was lost with a ship: they may turn up in the campaign after this one, if this one is lost. */
  fallen?: Pilot;
  /** What there is to save from the wreck of the ark of the campaign before, if that was lost. */
  lastArk?: LastArk;
  /** Rare ones that it has the plans of. */
  plans?: string[];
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
  /** The rebels (ids) that are left to join in the battle against it. All that there were at first, if left out. */
  rebels?: string[];
  /** The way it set off (`id` of a start in the rules). The one that is open to all, if left out. */
  start?: string;
  /** How many quests were finished. */
  questsDone?: number;
  /** Parts that it was given for being from before they were bought (see `grows`). */
  given?: string[];
  /** It was played with tweaked rules or ships at some time, so it unlocks no start. */
  tweaked?: boolean;
  battle: Cause | null;
  /** The battle that is on has an odd rule, though the quest that made it so ended as the turn began. */
  odd?: boolean;
  /** Where the Dominion last saw the ark, until its ships have looked there. */
  trail?: Hex | null;
  /** The same, also after they have. */
  spotted?: Hex;
  /** How many battles there have been. */
  battles: number;
  over: 'won' | 'lost' | null;
}

/** What a battle starts with: the player's side is 0, and player 0 flies the first ship. */
export interface CampaignBattle {
  /** Who sits where: the player's wing, theirs, and then an empty seat for a ship that the ark sends in early, if one is left for it, and the rebels. */
  seats: (Seat & { side: number; skill: Skill })[];
  teamFleets: FittedShip[][];
  hazards: HazardLevel;
  seed: number;
  /** What is special about the arena, if it is in terrain. */
  setting?: BattleSetting;
  platforms?: PlatformGuard;
  /** The belt of mines round the central body. */
  mines?: Minefield;
  /** The transports to stop, whoever else is left. */
  convoy?: ConvoyPlan;
  /** Their ships lie in wait, and come in on both sides of ours. */
  ambush?: AmbushPlan;
  /** The gate that ours may leave through. */
  wayOut?: WayOutConfig;
  /** The wreck to tow away. */
  tug?: TugPlan;
  ward?: WardPlan;
  /** The battle is won by lasting this long. */
  holdOut?: HoldOut;
  /** The ark can help, if it has any of the parts for that. Not in a duel of a quest's. */
  help?: ArkHelp;
}

/** A ship (id) that can't be built yet, how many scans of it there are and how many it needs. */
export interface Scanned { id: string; has: number; needs: number }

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
  /** The battle was won, even if nobody of the ark's is left of it: the end of a quest's. */
  won?: boolean;
  /** Crew that the ark's sick bay has saved. */
  saved?: number;
  /** What was found that makes the ark better: fitted already, or plans of it. */
  fitted?: Found[];
  plans?: Found[];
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
  /** Ships of the Dominion are where it went, and there is more to tell than that: a battle is on. With their name, if they aren't the Dominion's. */
  met?: boolean | string;
  /** It has come out of a black hole, or of a gate. */
  through?: 'hole' | 'gate';
  /** What a probe ran into: the name of a place or of terrain. Null if it flew off the map. */
  probe?: string | null;
  /** Quests that were taken on, have ended, or whose ship is back. */
  quests?: QuestNews[];
  /** The names of those who have come up to go after the ark, for a quest that was taken on. */
  chasers?: string[];
}

/** A part of the ark: what it is called, and what it does. */
type Found = Pick<CampaignRefit, 'name' | 'description'>;
export interface Ace { id: string; name: string; /** It was one already, and has another perk to choose for so many wins. */ wins?: number }

/** What the Dominion did at the end of a turn, as far as the player can know. */
export interface DominionNews {
  /** The names of the places that it took back. */
  taken: string[];
  /** Raiders that came into sight: the name of the place they are headed for, and in how many turns they get there. */
  raids: { place: string; turns: number }[];
  /** Ships of the Dominion have caught the ark: a battle is on. With their name, if they aren't the Dominion's or it is the flagship. */
  caught: boolean | string;
  /** The flagship has left home. */
  hunt?: boolean;
  /** The names of those who have come up to go after the ark, for a quest. */
  chasers?: string[];
  /** What came of quests. */
  came?: Outcome;
}

/** How often a map is drawn again if its places are too close to each other. */
const REDRAWS = { most: 80, least: 5 };
/** A map that has more hexes, or places, is drawn again less often than that: each time takes as long as this many of both, multiplied, do. */
const REDRAW_WORK = 260_000;
export const redrawsOf = (hexes: number, places: number): number => clamp(Math.floor(REDRAW_WORK / (hexes * Math.max(1, places))), REDRAWS.least, REDRAWS.most);
/** How far apart the seeds of a campaign's battles are. */
const SEED_STEP = 7919;
/** Sets the draws of blueprints apart from those of the map and the battles. */
const BLUEPRINT_SEED = 0xb1e;
/** The same for improvements. */
const IMPROVEMENT_SEED = 0x1f3;
/** The same for where patrols go, and for raiders. */
const PATROL_SEED = 0x9a7;
/** The same for where a storm comes in again. */
const STORM_SEED = 0x51d;
/** The same for the names and perks of aces. */
const ACE_SEED = 0x3ace;
const POD_SEED = 0x90d5;
/** The same for rare parts of the ark. */
const REFIT_SEED = 0x4ef1;
/** The same for who has found the wreck of the last ark. */
const WRECK_SEED = 0x1a5a;
/** The same for the rebels. */
const REBEL_SEED = 0x7eb;
/** How many rebels there are at first. */
const REBELS = 2;
/** The most ships of a side that fight at the same time. */
export const MOST_LAUNCHES = 3;
/** The least number of hexes that a patrol goes before it turns. */
const PATROL_LEG = 3;

/** What a campaign goes by: its own config, and what some of its battles are about, which it shares with the melee (config/missions.json). */
export type CampaignRules = CampaignConfig & Pick<Config['missions'], 'convoys' | 'tugs' | 'wards'>;
export const campaignRules = ({ campaign, missions: { convoys, tugs, wards } }: Pick<Config, 'campaign' | 'missions'>): CampaignRules => ({ ...campaign, convoys, tugs, wards });

export class Campaign {
  readonly rules: CampaignRules;
  readonly ships: readonly ShipConfig[];
  readonly state: CampaignState;
  readonly hexes: readonly Hex[];
  /** All that a blueprint can get. */
  readonly improvements: readonly Improvement[];
  /** All that a ship of its own can get, as an ace. */
  readonly perks: readonly GauntletUpgrade[];
  /** How many players fly the battles to come: each has a ship in it from the start, whatever launch bays there are. */
  get pilots(): number { return this.state.pilots ?? 1; }
  set pilots(n: number) { if (n === 2) this.state.pilots = 2; else delete this.state.pilots; }

  /** Go on with a campaign from its state. `upgrades`: the gauntlet's, which blueprints can get. */
  constructor(rules: CampaignRules, ships: readonly ShipConfig[], state: CampaignState, upgrades: readonly GauntletUpgrade[] = []) {
    this.rules = rules;
    this.ships = ships.map((s) => sized(rules, s));
    this.state = state;
    this.hexes = hexesOf(rules.map);
    this.improvements = improvementsOf(rules, upgrades, ships);
    this.perks = perksOf(rules, upgrades);
  }

  /** A new campaign, on the map that this seed gives. `from`: how it sets off. `last`: what is left of the last ark, for the player to find. */
  static start(rules: CampaignRules, ships: readonly ShipConfig[], seed: number, upgrades: readonly GauntletUpgrade[] = [], from: CampaignStart = startOf(rules, undefined), last?: LastArk): Campaign {
    const rng = makeRng(seed), { width, height } = rules.map;
    // The ark starts at the left, in the middle rows, and the flagship is at the right.
    const ark = { row: Math.floor(rng.range(height * 0.3, height * 0.7)), col: 1 };
    const flagship = { row: Math.floor(rng.range(1, height - 1)), col: width - 2 };
    const refits = rules.refits.filter((r, i) => from.refits?.includes(r.id) && rules.refits.findIndex((o) => o.id === r.id) === i), docks = refits.reduce((n, r) => n + (r.adds?.docks ?? 0), rules.ark.docks);
    const mine = from.ships.flatMap((id) => ships.find((s) => s.id === id) ?? []).slice(0, docks);
    const fleet = mine.length ? mine : [cheapest(ships)];
    const crowded = (all: Place[]) => all.some((p, i) => [ark, flagship, ...all.slice(0, i)].some((o) => hexDistance(p, o) < rules.map.spacing));
    let places = drawPlaces(rules, ships, ark, flagship, rng);
    const redraws = redrawsOf(width * height, places.length);
    for (let again = 0; again < redraws && crowded(places); again++) places = drawPlaces(rules, ships, ark, flagship, rng, again >= redraws / 4);
    const factions = settleFactions(rules, places, seed, from.patron);
    // (Whatever else the map has is as it would be without.)
    const wreck = !!last && putWreck(last, rules, places, ark, flagship, (kind, near) => guardsFor(kind, near, rules, ships, makeRng(seed + WRECK_SEED)));
    const campaign = new Campaign(rules, ships, {
      version: 1, seed: seed >>> 0, width, turn: 1, metal: from.metal, crew: from.crew, alarm: from.alarm ?? 0,
      ark, from: ark, moved: 0, acted: false, grows: true, sized: true,
      fleet: fleet.map(({ id, crew }) => ({ id, crew })), blueprints: [...new Set(fleet.map((s) => s.id))],
      seen: [], noticed: [], places, flagship,
      escorts: drawGuards(rules.flagship.escorts, rng(), rules, ships, rng), battle: null, battles: 0, over: null,
      terrain: drawTerrain(rules, places, ark, flagship, seed),
      ...(wreck ? { lastArk: structuredClone(last) } : {}),
      ...(from.id === FIRST_START ? {} : { start: from.id }),
      ...(refits.length ? { refits: refits.map((r) => r.id) } : {}),
      ...(factions.length ? { factions } : {}),
    }, upgrades);
    for (const ship of campaign.state.fleet) ship.crew = campaign.builtAs(ship).crew; // (which its size may have made more)
    if (from.ace) {
      const [first] = campaign.state.fleet;
      first.wins = first.winsElsewhere = campaign.winsForAce;
      campaign.honour(first);
    }
    const patron = patronOf(campaign);
    if (patron) campaign.state.seen.push(patron.home.row * width + patron.home.col);
    campaign.look();
    campaign.aim();
    return campaign;
  }

  // -------------------------------------------------------------- the map

  /** The place at this hex, if there is one, known or not. */
  placeAt(at: Hex): Place | undefined { return this.state.places.find((p) => sameHex(p, at)); }
  isSeen({ row, col }: Hex): boolean { return col >= 0 && col < this.rules.map.width && this.state.seen.includes(row * this.rules.map.width + col); }
  /** Is it known that something is at this place, even if not what? */
  isNoticed(place: Place): boolean {
    // (What goes about is only known of while it is near, or where the map is uncovered.)
    if (this.kindOf(place).moves) return this.isSeen(place) || hexDistance(place, this.state.ark) <= this.ark.signals || this.hears;
    return this.state.noticed.includes(this.state.places.indexOf(place));
  }
  /** The ark holds a place that hears ships wherever they go. */
  private get hears(): boolean { return this.state.places.some((p) => p.held && this.kindOf(p).hears); }
  /** Does the player know what a place gives? Only once the ark has been there: finding out is what exploring is for. */
  isKnown(place: Place): boolean { return !!place.visited || place.held || sameHex(place, this.state.ark); }
  /** What the ark can do, with all that makes it better. */
  get ark(): Required<NonNullable<CampaignRefit['adds']>> {
    const { ark, probes, wing } = this.rules, all = { moves: ark.moves, sight: ark.sight, signals: ark.signals, docks: ark.docks, probes: probes.carried, metal: ark.eachTurn.metal, wing, calls: 1 };
    for (const { adds = {} } of this.refits) for (const k of Object.keys(all) as (keyof typeof all)[]) all[k] += adds[k] ?? 0;
    return all;
  }
  /** Every part there is. (Of those with the same id, only the first.) */
  private get parts(): CampaignRefit[] { return this.rules.refits.filter(({ id }, i, all) => all.findIndex((r) => r.id === id) === i); }
  /** What the ark has that makes it better. */
  get refits(): CampaignRefit[] { return this.parts.filter((r) => this.state.refits?.includes(r.id)); }
  /** Is there a rare part that the ark doesn't have? */
  get hasPartsToFind(): boolean { return this.parts.some((r) => r.rare && !this.refits.includes(r)); }
  /** What the player can see in the list: all but rare ones that nobody has found, those that need another first, and launch bays that would be one too many. */
  get knownRefits(): CampaignRefit[] { return this.parts.filter((r) => this.refits.includes(r) || (!(r.adds?.wing && this.ark.wing >= MOST_LAUNCHES) && (!r.rare || this.state.plans?.includes(r.id)) && (!r.after || r.after.some((id) => this.refits.some((one) => one.id === id))))); }
  /** How many ships of the fleet fight at the same time. */
  get launches(): number { return clamp(Math.max(this.ark.wing, this.pilots), 1, MOST_LAUNCHES); }
  /** How many ships the enemies have in a battle at this hex at a time. */
  enemyLaunches({ col }: Hex): number {
    const { map: { width }, enemyWing: { two, three } } = this.rules, across = col / (width - 1);
    return across >= three ? MOST_LAUNCHES : across >= two ? 2 : 1;
  }
  /** What the ark can do in a battle, if it has the parts for anything. */
  private get help(): ArkHelp | undefined {
    const kinds = [...new Set(this.refits.flatMap((r) => r.help ?? []))];
    return kinds.length ? { ...this.rules.help, kinds, calls: this.ark.calls } : undefined;
  }
  /** Is this quest (id) under way, or could somebody still call for it? */
  private mayCome(id: string): boolean {
    return questsOf(this).some((q) => q.id === id) || (!this.state.called?.includes(id) && this.state.places.some((p) => (p.quest ? p.quest.id === id : this.kindOf(p).options.some((o) => o.quest))));
  }
  /** Is there a place on the map, or a quest that isn't over, that has rare parts? */
  get hasRareParts(): boolean { return this.parts.some((r) => r.rare && !this.knownRefits.includes(r)) && [...this.state.places.filter((p) => !p.held).flatMap((p) => this.kindOf(p).options), ...this.rules.quests.list.filter(({ id }) => this.mayCome(id)).flatMap((q) => [q, ...q.steps.flatMap((s) => s.choose ?? [])])]
      .some((from) => [from.gives, 'guards' in from ? from.guards?.convoy?.all : undefined].some((g) => g?.refits || g?.plans) || ('market' in from && [...from.market!.shop.goods, ...from.market!.deals].some((lot) => lot.gives.refit)))
      || this.hasPartInWreck;
  }
  private get hasPartInWreck(): boolean { return this.state.places.some((p) => this.kindOf(p).options.some((_, i) => leftAt(this, p, i)?.part)); }
  canRefit(id: string): boolean {
    const one = this.knownRefits.find((r) => r.id === id);
    return this.free && !!one && !this.refits.includes(one) && this.state.metal >= one.metal;
  }
  /** Buy a part that makes the ark better. Returns whether it could, or what came of it: with longer sensors it sees more from where it is. */
  refit(id: string): boolean | Outcome {
    if (!this.canRefit(id)) return false;
    const one = this.parts.find((r) => r.id === id)!;
    this.state.metal -= one.metal;
    return both(this.fit(one), this.look()) ?? true;
  }

  /** Is this part (id) one that the ark hasn't? */
  lacksPart(id: string): boolean { return this.parts.some((r) => r.id === id) && !this.refits.some((r) => r.id === id); }
  /** Fit a part (id) that it got for something else than its price. */
  fitPart(id: string): Outcome {
    const one = this.parts.find((r) => r.id === id)!;
    return both({ ...nothing(), fitted: [one] }, both(this.fit(one), this.look()))!;
  }

  /** It works from now on. */
  private fit({ id, adds }: CampaignRefit): Outcome | null {
    const { state } = this;
    (state.refits ??= []).push(id);
    if (state.probes && adds?.probes) state.probes = { ...state.probes, left: state.probes.left + adds.probes };
    const aces = this.honourAll();
    return aces.length ? { ...nothing(), aces } : null;
  }

  /** Rare parts that the ark hasn't, drawn anew each time: first those that it has no plans of. */
  private rareParts(count: number): CampaignRefit[] {
    const { plans = [] } = this.state, open = shuffled(this.parts.filter((r) => r.rare && !this.refits.includes(r)), this.rngFor(REFIT_SEED));
    return open.sort((a, b) => Number(plans.includes(a.id)) - Number(plans.includes(b.id))).slice(0, count);
  }

  /** What `CampaignGift` has of the ark's own: parts for nothing, and plans. */
  private find(refits: number, plans: number): Outcome | null {
    const fitted = this.rareParts(refits), came = fitted.map((one) => this.fit(one)).reduce(both, null), known = this.state.plans ?? [];
    const found = this.rareParts(plans).filter((r) => !known.includes(r.id));
    if (found.length) this.state.plans = [...known, ...found.map((r) => r.id)];
    if (!fitted.length && !found.length) return null;
    return both({ ...nothing(), ...(fitted.length ? { fitted } : {}), ...(found.length ? { plans: found } : {}) }, fitted.length ? both(came, this.look()) : came);
  }

  /** What the config says of a place. */
  kindOf(place: Place): CampaignPlace { return this.rules.places.find((p) => p.id === place.kind)!; }

  /** The terrain at this hex, known or not. More than one kind where something drifts over another. */
  terrainAt(at: Hex): CampaignTerrain[] { return this.terrain.filter((t) => t.hexes.some((h) => sameHex(h, at))).map((t) => this.terrainOf(t)); }
  get terrain(): readonly Terrain[] { return this.state.terrain ?? []; }
  /** What the config says of it. */
  terrainOf({ kind }: Terrain): CampaignTerrain { return this.rules.terrain.find((t) => t.id === kind)!; }
  /** The Dominion can't see the ark where it is. */
  get hidden(): boolean { return this.terrainAt(this.state.ark).some((t) => t.hides); }
  /** The ark is lying low: if it does nothing else this turn, the alarm falls by this much, and no goods come in. */
  get calms(): number { return this.state.moved || this.state.acted || this.state.busy ? 0 : Math.max(0, ...this.terrainAt(this.state.ark).map((t) => t.calms ?? 0)); }

  /** Uncover what the ark sees from where it is, and notice what is a little further. Returns what came of a quest that ended with coming here. */
  private look(): Outcome | null {
    const { state, ark } = this, here = this.placeAt(state.ark);
    for (const p of state.places) if (p.after) p.goal = { ...state.ark };
    if (here) here.visited = true;
    this.hear();
    openStalls(this);
    const sight = Math.min(ark.sight, ...this.terrainAt(state.ark).map((t) => t.sight ?? ark.sight));
    this.hexes.forEach((h, i) => { if (hexDistance(h, state.ark) <= sight && !state.seen.includes(i)) state.seen.push(i); });
    state.places.forEach((p, i) => { if (hexDistance(p, state.ark) <= Math.max(sight, ark.signals) && !state.noticed.includes(i)) state.noticed.push(i); });
    return arrive(this);
  }

  /** What somebody calls for where the ark is: a quest that can still be done, or another if the player has done without it. */
  private hear(): void {
    const here = this.placeAt(this.state.ark);
    if (!here || !this.kindOf(here).options.some((o) => o.quest)) return;
    if (here.quest && !stillCalled(this, here.quest)) delete here.quest;
    here.quest ??= drawQuest(this);
  }

  private indexOf(at: Hex): number { return at.row * this.rules.map.width + at.col; }
  /** Uncover one hex, wherever it is. */
  uncover(at: Hex): void { if (!this.isSeen(at)) this.state.seen.push(this.indexOf(at)); }
  /** The same with all that is there. */
  private explore(at: Hex): void {
    const { state } = this, place = state.places.findIndex((p) => sameHex(p, at));
    this.uncover(at);
    if (place >= 0 && !state.noticed.includes(place)) state.noticed.push(place);
  }

  /** The alarm is full, or was: the flagship goes after the ark, and doesn't go home again. */
  get hunted(): boolean { return !!this.state.hunt || this.state.alarm >= this.rules.alarm.max; }
  /** May the player do anything on the map now? */
  private get free(): boolean { return !this.state.over && !this.state.battle; }

  /** How many hexes the ark can still go this turn. */
  get movesLeft(): number {
    return !this.free || this.state.acted || this.state.stuck ? 0 : this.movesUnused;
  }
  /** The same, whatever else may keep it where it is. */
  private get movesUnused(): number { return Math.max(0, Math.min(this.ark.moves, this.slowed?.moves ?? Infinity) + (this.state.swung ?? 0) - this.state.moved); }
  /** What slows the ark down now, and for how many turns it still does, this one too. */
  get slowed(): { moves: number; turns: number } | null {
    const { slowed, turn } = this.state;
    return slowed && turn <= slowed.until && slowed.moves < this.ark.moves ? { moves: slowed.moves, turns: slowed.until - turn + 1 } : null;
  }

  /** Ships of the Dominion that are at this hex now: some that go about, or the flagship. The ark doesn't get past them without a battle. */
  foesAt(at: Hex): Place | 'flagship' | undefined { return sameHex(at, this.state.flagship) ? 'flagship' : this.patrols.find((p) => sameHex(p, at)); }
  /** The same, as far as the player knows. */
  knownFoesAt(at: Hex): Place | 'flagship' | undefined { return this.knows(at) ? this.foesAt(at) : undefined; }
  /** Does the player know what is at this hex? Where the flagship is, they always do. */
  private knows(at: Hex): boolean { return this.isSeen(at) || sameHex(at, this.state.flagship); }
  /** The name of what keeps the ark off a hex, known to the player or not: also ships of the Dominion, while it has none to fight them with. */
  private keepsOff(at: Hex): string | undefined {
    const terrain = this.terrainAt(at).find((t) => t.blocks)?.name, foes = this.state.fleet.length ? undefined : this.foesAt(at);
    return terrain ?? (foes === 'flagship' ? 'the flagship' : foes?.name);
  }
  /** Does the ark go no further than this hex, once it is on it? Rocks stop it, a black hole takes it elsewhere, and ships of the Dominion have to be fought. */
  private endsMove(at: Hex): boolean { return this.terrainAt(at).some((t) => t.stops || t.leads) || !!this.foesAt(at); }

  /** The hexes that the ark can go to this turn, by their number on the map, each with the shortest way there around what the player knows to be in the way: of two as short, the one with less unexplored on it, and fewer signals. */
  get reach(): Map<number, Hex[]> {
    const { ark } = this.state, ways = new Map<number, Hex[]>([[this.indexOf(ark), []]]), signal = (h: Hex) => { const place = this.placeAt(h); return !!place && this.isNoticed(place); };
    for (let n = 1, edge = [ark]; n <= this.movesLeft && edge.length; n++) {
      const from = n === 1 ? edge : edge.filter((h) => !this.knows(h) || !this.endsMove(h));
      const next = new Map<Hex, Hex[]>(), dark = (way: Hex[]) => way.reduce((n, h) => n + (this.isSeen(h) ? 0 : signal(h) ? 1.1 : 1), 0);
      for (const h of from) for (const o of this.near(h)) {
        const way = [...ways.get(this.indexOf(h))!, o], other = next.get(o);
        if (!ways.has(this.indexOf(o)) && !(this.knows(o) && this.keepsOff(o)) && (!other || dark(way) < dark(other))) next.set(o, way);
      }
      for (const [h, way] of next) ways.set(this.indexOf(h), way);
      edge = [...next.keys()];
    }
    ways.delete(this.indexOf(ark));
    return ways;
  }
  canMove(to: Hex): boolean { return this.reach.has(this.indexOf(to)); }

  /**
   * Move the ark, as far as nothing unexplored is in its way. Returns whether it could, or what came of it: the end of a
   * quest, or what the terrain does with it. Where ships of the Dominion are, a battle begins (`battle`).
   */
  move(to: Hex): boolean | Outcome {
    const way = this.reach.get(this.indexOf(to)), { state } = this, from = state.ark;
    if (!way) return false;
    const wall = way.findIndex((h) => this.keepsOff(h)), end = way.findIndex((h) => this.endsMove(h));
    const short = wall >= 0 && (end < 0 || wall <= end), steps = short ? wall : end < 0 ? way.length : end + 1, at = way[steps - 1] ?? from, out = steps ? this.otherHole(at) : undefined;
    let blocked: Outcome | null = null;
    if (short) {
      this.uncover(way[wall]);
      blocked = { ...nothing(), blocked: this.keepsOff(way[wall])! };
    }
    state.moved += steps;
    if (!steps) return blocked!;
    const known = this.knows(at), came = both(blocked, out ? this.comeOut(out, 'hole', at) : this.come(at, from));
    if (!this.meet()) return came ?? true;
    // (The battle takes the rest of the turn, so there is no swinging round a star.)
    if (came?.swung) { delete state.swung; delete came.swung; }
    // (The player sees first who they have run into, and what came of a quest.)
    return !known || came?.quests ? { ...(came ?? nothing()), met: this.foeName } : true;
  }

  /** Begin the battle with the ships of the Dominion that are where the ark has come to. Returns whether there are any. */
  private meet(): boolean {
    const foes = this.foesAt(this.state.ark);
    return foes === 'flagship' ? this.attackFlagship() : !!foes && this.act(fightOf(foes)) === 'battle';
  }

  /** Who the battle that is on is with, if they aren't the Dominion's: the name. True if they are. */
  get foeName(): string | true {
    const { battle } = this.state, at = battle && this.foughtAt(battle), quest = battle && this.questOf(battle);
    return quest ? stepOf(this, quest).fight!.foe || true : at && (at.place.after || this.captainFought(at) || this.isTrial(at.place, at.option)) ? at.place.name : at && this.kindOf(at.place).insteadOf !== undefined ? SCAVENGERS : true;
  }

  /** The ark comes to a hex. Returns what came of that. */
  private come({ row, col }: Hex, from: Hex): Outcome | null {
    const { state } = this, around = (h: Hex) => [h, ...this.near(h)].flatMap((o) => this.terrainAt(o));
    state.from = from;
    state.ark = { row, col };
    if (this.terrainAt(state.ark).some((t) => t.stops)) state.stuck = true;
    const swing = state.swung || state.stuck ? 0 : Math.max(0, ...around(state.ark).map((t) => t.swing ?? 0));
    if (swing) state.swung = swing;
    return both(swing ? { ...nothing(), swung: swing } : null, this.look());
  }

  /** The black hole that the one at this hex leads to. */
  private otherHole(at: Hex): Hex | undefined {
    const pair = this.terrain.find((t) => this.terrainOf(t).leads && t.hexes.some((h) => sameHex(h, at)));
    return pair?.hexes.find((h) => !sameHex(h, at));
  }

  private comeOut(out: Hex, through: 'hole' | 'gate', entered: Hex): Outcome {
    const { state } = this;
    this.uncover(entered);
    if (through === 'hole') state.charted = [...new Set([...state.charted ?? [], this.indexOf(entered), this.indexOf(out)])];
    return both({ ...nothing(), through }, this.come(out, state.ark))!;
  }

  /** Where the black hole or the gate that the ark is on leads: null if nowhere. A gate works for the ark once it holds it. */
  get exit(): { to: Hex; through: 'hole' | 'gate' } | null {
    if (!this.movesLeft) return null;
    const { ark, places } = this.state, hole = this.otherHole(ark), here = this.placeAt(ark);
    if (hole) return { to: hole, through: 'hole' };
    const gate = here?.held && this.kindOf(here).gate ? places.find((p) => p !== here && this.kindOf(p).gate) : undefined;
    return gate ? { to: gate, through: 'gate' } : null;
  }

  /** Go through to where it leads. That takes one hex of the turn's. */
  goThrough(): Outcome | null {
    const { exit, state } = this;
    if (!exit) return null;
    state.moved++;
    return this.comeOut(exit.to, exit.through, state.ark);
  }

  /** Is it known where the black hole at this hex leads? */
  isCharted(hole: Hex): boolean { return !!this.state.charted?.includes(this.indexOf(hole)); }

  // -------------------------------------------------------------- probes

  get probes(): { left: number; next: number; extra?: number } { return this.state.probes ?? { left: this.ark.probes, next: this.state.turn }; }
  get canProbe(): boolean { return this.free && this.probes.left > 0; }

  /** The hexes that a probe crosses on one of the six ways, as far as the player can know: up to something that is on the map already, or to the edge of the map. */
  probeWay(way: number): Hex[] { return this.flight(way, (h) => this.isSeen(h) || sameHex(h, this.state.flagship) || this.state.places.some((p) => sameHex(p, h) && this.isNoticed(p))); }
  /** Which way goes closest to a hex, of those that a probe can take: at the edge of the map not all do. */
  probeTo(at: Hex): number { return wayTo(this.state.ark, at, (way) => this.probeWay(way).length > 0); }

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
    return sameHex(at, this.state.flagship) ? 'the flagship' : this.placeAt(at)?.name ?? this.terrainAt(at).find((t) => isSolid(t) || t.stops)?.name ?? null;
  }

  /** Send a probe on one of the six ways. It uncovers every hex it crosses, until it runs into something. That takes none of the ark's time. */
  sendProbe(way: number): Outcome | null {
    if (!this.canProbe) return null;
    const { state } = this, { left, next, extra = 0 } = this.probes, line = this.flight(way, () => true);
    if (!line.length) return null;
    // (The extra ones go first. The next one is under way already, if one was out before.)
    state.probes = extra ? { left: left - 1, next, extra: extra - 1 } : { left: left - 1, next: left < this.ark.probes ? next : state.turn + this.rules.probes.every };
    for (const h of line) this.explore(h);
    return { ...nothing(), probe: this.inTheWay(line.at(-1)!) };
  }

  // -------------------------------------------------------------- what to do there

  /** The place that the ark is on, while there is still something to do there. */
  get here(): Place | undefined {
    const place = this.placeAt(this.state.ark);
    return place?.held ? undefined : place;
  }

  /** What the ark can do where it is now. */
  get options(): readonly CampaignOption[] {
    return this.here && this.free && !this.state.acted ? this.kindOf(this.here).options : [];
  }

  /** Can the ark take on the flagship now? */
  get canAttackFlagship(): boolean { return this.free && !this.state.acted && sameHex(this.state.ark, this.state.flagship); }

  /**
   * Do one of the options. If someone is there to stop it, a battle begins (`battle`), and `settle` ends it.
   * Otherwise it is done at once. Returns what came of it, 'battle', or null if it can't be done.
   */
  act(option: number): Outcome | 'battle' | null {
    if (!this.options[option] || this.needsShips(option)) return null;
    if (this.options[option].market || this.options[option].trades) return null; // (src/market.ts, src/rival.ts)
    if (nothingLeft(this, this.here!, option)) return null;
    if (this.options[option].quest) return this.answer(this.here!);
    if (this.here!.guards[option].length) {
      this.state.acted = true;
      this.begin({ option });
      return 'battle';
    }
    this.state.acted = true;
    return this.gain(this.here!, option, []);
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
  get canDoQuests(): boolean { return this.free; }

  /** Begin the battle of a quest where the ark is. If nobody is there to beat, that is done at once. Returns whether it could, or what came of it. */
  fightFor(q: QuestState): boolean | Outcome {
    if (!mayFight(this, q)) return false;
    this.state.acted = true;
    // (The ship that is in it flies again: it is the first of the fleet for as long as the battle lasts.)
    if (q.entered) this.state.fleet.unshift(q.entered);
    delete q.entered;
    if (!hasFoes(this, q)) return this.winQuest(q) ?? true;
    this.begin({ quest: q.id });
    return true;
  }

  /** Is this option of the place out of the question without a ship? So too if there might be an ambush, which the player can't know. */
  needsShips(option: number): boolean {
    const { options } = this;
    return !this.state.fleet.length && !!options[option]?.guards && !this.isTrial(this.here!, option) && (!surelyGuarded(options, option) || this.here!.guards[option].length > 0);
  }

  /** Begin the last battle. Returns whether there is a ship to fly it. */
  attackFlagship(): boolean {
    if (!this.canAttackFlagship || !this.state.fleet.length) return false;
    this.state.acted = true;
    this.begin('flagship');
    return true;
  }

  private begin(cause: Cause): void {
    this.state.battle = cause;
    this.state.battles++;
    this.state.busy = true;
  }

  /** What an option brings, once nobody is in the way. `beaten`: the ships that were. `stopped`: how many transports were, if it is a convoy, each of which brings that. */
  private gain(place: Place, option: number, beaten: string[], stopped?: number): Outcome {
    // (Scans of those who were beaten there may have made it the ark's already. The rest of the wreck is still there.)
    if (nothingLeft(this, place, option)) return nothing();
    const left = leftAt(this, place, option), saved = left && save(this, left);
    const { state } = this, kind = this.kindOf(place), { gives = {}, holds, guards, uncovers = 0, calms = 0, slows, tells = 0 } = kind.options[option], { transports, all = {} } = guards?.convoy ?? {};
    const each = Object.fromEntries(Object.entries(gives).map(([what, n]) => [what, n * (transports ? stopped ?? transports : 1)])) as ConvoyGift;
    const got = transports && (stopped ?? transports) >= transports ? sum(each, all) : each;
    const nothingStopped = !!transports && stopped === 0, around = nothingStopped ? 0 : uncovers, slow = nothingStopped ? undefined : slows, told = nothingStopped ? [] : placesToTell(this, tells);
    if (around) for (const h of this.hexes) if (hexDistance(h, place) <= around) this.explore(h);
    for (const p of told) this.explore(p);
    if (slow) state.slowed = { moves: slow.moves, until: state.turn + slow.turns };
    const given = this.give({ ...got, alarm: kind.alarm }, beaten), calmed = nothingStopped ? 0 : Math.min(calms, state.alarm);
    this.alert(-calmed);
    const came = { ...given, ...(calmed ? { calmed } : {}), ...(around ? { uncovered: true } : {}), ...(told.length ? { told: { name: place.name, marked: told.length, gone: !holds } } : {}), ...(slow && slow.moves < this.ark.moves ? { slowed: { ...slow } } : {}), ...(transports ? { convoy: { stopped: stopped ?? transports, of: transports } } : {}) };
    if (kind.alarm) this.spot();
    if (!holds || nothingStopped) { this.remove(place); return both(saved, came)!; }
    place.held = true;
    return both(both(saved, came), freed(this, place))!;
  }

  /** Bring this to the ark. Blueprints are of these ships first, and there are `more` than it says. */
  give({ metal = 0, crew = 0, blueprints: count = 0, improvements = 0, rareImprovements = 0, refits = 0, plans = 0, aces: pilots = 0, alarm = 0 }: CampaignGift & ConvoyGift, ships: string[], more = 0): Outcome {
    this.alert(alarm);
    const { state } = this, blueprints = this.learn(count + more, ships);
    state.metal += metal;
    state.crew += crew;
    state.blueprints.push(...blueprints);
    this.tidy();
    this.offer(improvements);
    this.offer(rareImprovements, true);
    // (A pilot takes over the first ship that has no ace yet.)
    const aces = state.fleet.filter((s) => !s.name).slice(0, pilots).map((s) => this.honour(s));
    return both({ metal, crew, blueprints, lost: [], ...(aces.length ? { aces } : {}), ...(aces.length < pilots ? { noShipFor: pilots - aces.length } : {}), ...((improvements || rareImprovements) && state.offers?.length ? { offer: true } : {}) }, this.find(refits, plans))!;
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
  callOff(quest: string): void { for (const p of this.state.places.filter((one) => one.after === quest)) this.remove(p); }

  private remove(place: Place): void {
    const { state } = this, gone = state.places.indexOf(place);
    if (gone < 0) return; // (gone already, with the quest they were after the ark for)
    state.places.splice(gone, 1);
    if (this.kindOf(place).insteadOf !== undefined) delete state.lastArk;
    state.noticed = state.noticed.filter((i) => i !== gone).map((i) => (i > gone ? i - 1 : i));
  }

  /** Blueprints that are new to the ark: of these ships first, then of those of whoever's space it is in, then of any. */
  private learn(count: number, beaten: string[]): string[] {
    const { blueprints } = this.state, rng = this.rngFor(BLUEPRINT_SEED);
    const fresh = (ids: string[]) => shuffled([...new Set(ids)].filter((id) => !blueprints.includes(id)), rng);
    return [...new Set([...fresh(beaten), ...fresh(localShips(this, this.state.ark)), ...fresh(this.ships.map((s) => s.id))])].slice(0, count);
  }

  /** The ark has the blueprint of this ship (id) from now on. */
  learnFrom(id: string): void {
    this.state.blueprints.push(id);
    this.tidy();
  }

  /** A scan of each of these ships that can't be built yet. Returns the blueprints that come of it. */
  private scan(beaten: readonly string[]): string[] {
    const scans = this.state.scans ??= {};
    for (const id of beaten) if (!this.state.blueprints.includes(id)) scans[id] = (scans[id] ?? 0) + 1;
    return this.tidy();
  }

  /** The scans there are of these ships that still can't be built. */
  private scanned(beaten: readonly string[]): { scanned?: Scanned[] } {
    const scanned = [...new Set(beaten)].flatMap((id) => this.scansOf(id) ?? []);
    return scanned.length ? { scanned } : {};
  }

  /** Make blueprints of the scans that are enough for one, and let go of scans and choices that are of no use any more. Returns those blueprints. */
  tidy(): string[] {
    const { state, rules: { blueprints: { scans: enough } } } = this, { scans = {} } = state;
    const learnt = Object.keys(scans).filter((id) => scans[id] >= enough && !state.blueprints.includes(id));
    state.blueprints.push(...learnt);
    for (const id of state.blueprints) delete scans[id];
    this.hear();
    // (A signature that its ship can't take now never can. One that a tweak has taken away stays, as the player may undo that.)
    const may = (id: string) => { const one = this.improvement(id); return !!one && this.anyTakes(one); };
    if (state.offers) state.offers = state.offers.map((ids) => ids.filter((id) => may(id) || !this.improvement(id)?.signature)).filter((ids) => ids.some(may));
    return learnt;
  }

  /** How many scans the ark has of a ship, out of how many it needs. Null if it can build it. */
  scansOf(id: string): Scanned | null {
    return this.state.blueprints.includes(id) ? null : { id, has: this.state.scans?.[id] ?? 0, needs: this.rules.blueprints.scans };
  }

  /** The alarm rises, or falls. */
  private alert(by: number): void { this.state.alarm = clamp(Math.round((this.state.alarm + by) * 1000) / 1000, 0, this.rules.alarm.max); } // (ten times 0.3 is a little less than 3, which would show as 2)
  /** The Dominion knows where the ark is now. */
  private spot(): void { this.state.trail = this.state.spotted = this.state.ark; }

  // -------------------------------------------------------------- battles

  /** Is this a kind of place that makes a difference to the flagship while the player holds it? */
  weakens(place: Place): boolean { return weakensFlagship(this.kindOf(place)); }
  /** What the places held change in the battle against it. */
  private get changes(): NonNullable<CampaignPlace['lastBattle']>[] { return this.state.places.flatMap((p) => (p.held ? this.kindOf(p).lastBattle ?? [] : [])); }

  /** Who flies with the flagship now (ids): without those that the places held keep away. */
  get escorts(): string[] {
    const { escorts } = this.state;
    return escorts.slice(0, Math.max(0, escorts.length - this.changes.reduce((n, c) => n + (c.fewerEscorts ?? 0), 0)));
  }

  /** The rebels who would join in against the flagship now, one at a time (ids): REBELS, but for those that were lost. */
  get rebels(): string[] {
    const { rebels } = this.changes.find((c) => c.rebels) ?? {}, free = this.ships.filter((s) => !this.rules.dominion.includes(s.id));
    if (!rebels) return [];
    // (Different ones, if there are as many: of those that fit, or else the nearest to that.)
    const [min, max] = rebels.score, off = (s: ShipConfig) => Math.max(0, min - s.score, s.score - max);
    const drawn = shuffled(free.length ? free : this.ships, makeRng(this.state.seed + REBEL_SEED)).sort((a, b) => off(a) - off(b));
    return this.state.rebels ?? Array.from({ length: REBELS }, (_, i) => drawn[i % drawn.length].id);
  }

  /** The flagship as it is now, weaker for every place held that keeps it strong. */
  get flagship(): FittedShip {
    const { name, ship, fit, multiply } = this.rules.flagship, of = this.shipOf(ship) ?? cheapest(this.ships);
    const weaker = this.state.places.flatMap((p) => (p.held ? this.kindOf(p).weakens ?? [] : []));
    const huge = { ...of, name, radius: fit.radius, mass: fit.mass, model: { ...of.model, type: 'flagship', scale: fit.size / fit.radius }, flagship: this.changes.some((c) => c.noShield) ? { ...fit, rage: { ...fit.rage, shieldSeconds: 0 } } : fit };
    return [multiply, ...weaker].reduce<FittedShip>(upgraded, huge);
  }

  /** The place that a battle is about, and which of its options. Null for the flagship and for a quest. */
  private foughtAt(cause: Cause): { place: Place; option: number } | null {
    if (cause === 'flagship' || 'quest' in cause) return null;
    if ('option' in cause) return { place: this.placeAt(this.state.ark)!, option: cause.option };
    const place = this.state.places.find((p) => p.goal && sameHex(p, cause.caughtBy))!;
    return { place, option: fightOf(place) };
  }

  /** Whoever guards an option of a place now guards those with the same guards too. */
  private shareGuards(place: Place, option: number): void {
    const { options } = this.kindOf(place), those = guardsOwner(options, option);
    options.forEach((_, i) => { if (guardsOwner(options, i) === those) place.guards[i] = place.guards[option]; });
  }

  /** Does the first ship of the fleet fight alone for this? Only against one: a party of raiders that has come there gets the whole fleet. */
  isDuel(place: Place, option: number): boolean { return !!this.kindOf(place).options[option].guards?.duel && place.guards[option].length === 1; }

  /** Is this option a trial in a ship that the player is lent (src/vault.ts)? */
  isTrial(place: Place, option: number): boolean { return isTrial(this.kindOf(place), option) && this.isDuel(place, option); }

  /** The ship of the rival captain whom a battle is with, if it is with one. */
  private captainFought({ place, option }: { place: Place; option: number }): FittedShip | null { return duelOf(this, place) === option ? captainsShip(this, place) : null; }

  /** The ships that have caught the ark and have to be fought now. */
  get caughtBy(): Place | null {
    const { battle } = this.state;
    return battle && typeof battle === 'object' && 'caughtBy' in battle ? this.foughtAt(battle)!.place : null;
  }

  /** The battle that is on, as it starts: the same however often it is asked for, so a page that is loaded again can't change it. */
  get battle(): CampaignBattle | null {
    const { battle, fleet, seed, battles } = this.state;
    if (!battle) return null;
    const at = this.foughtAt(battle), quest = this.questOf(battle), fight = quest && stepOf(this, quest).fight!, { convoy, multiply = undefined } = at ? this.kindOf(at.place).options[at.option].guards! : {}, duel = !!at && this.isDuel(at.place, at.option);
    const { skill, hazards, platforms = 0, mines = 0, holdOut, ambush, tug, ward, setting: arena }: Pick<CampaignGuards, 'skill' | 'hazards' | 'platforms' | 'mines' | 'holdOut' | 'ambush' | 'tug' | 'ward' | 'setting'> = fight ? guardsNow(this, quest) : at ? this.kindOf(at.place).options[at.option].guards! : this.rules.flagship.escorts;
    const flown = (ships: readonly FleetShip[]): FittedShip[] => ships.map((s) => ({ ...this.builtAs(s), aboard: s.crew }));
    let mine = flown(fleet), theirs: FittedShip[];
    if (fight) {
      if (fight.fly) mine = fight.fly === 'ship' ? [this.borrowed(quest)] : mine.slice(0, 1);
      theirs = [...(fight.ship ? [this.builtOf(quest.ship!)] : []), ...this.shipsOf(quest.guards!)];
    } else if (at) {
      const trial = this.isTrial(at.place, at.option), weak = trial ? undefined : at.place.weak;
      if (trial) mine = this.shipsOf(at.place.guards[at.option]);
      else if (duel) mine = mine.slice(0, 1);
      const captain = this.captainFought(at);
      theirs = (captain ? [captain] : this.shipsOf(at.place.guards[at.option])).map((s): FittedShip => (multiply ? upgraded(s, multiply) : s)).map((s) => (weak ? { ...s, aboard: Math.ceil(s.crew * weak) } : s));
    } else theirs = [this.flagship, ...this.shipsOf(this.escorts)];
    const odd = oddityOf(this) ?? { multiply: undefined, setting: undefined };
    const lasts = holdOut && !convoy ? holdOut : null, protects = !!ward && !!lasts?.toTheEnd && !!fight;
    // (The battle for a planet is round a planet, not whatever is in the middle elsewhere, unless there is a star beside it. So is one to protect a ship: a star's flares would hide what is marked.)
    const { regen = 1, hazards: level = hazards, ambush: inWait = false, ...setting } = { ...(protects || (at && this.kindOf(at.place).look === 'planet') ? { body: 'planet' as const } : {}), ...arena, ...this.setting, ...odd.setting };
    const changes = [...(regen === 1 ? [] : [{ regen }]), ...(odd.multiply ? [odd.multiply] : [])], changed = (s: FittedShip) => changes.reduce(upgraded, s), teamFleets = [mine, theirs].map((ships) => ships.map(changed));
    const sides = teamFleets.flatMap((ships, side) => ships.slice(0, side ? (battle === 'flagship' ? MOST_LAUNCHES : this.enemyLaunches(this.state.ark)) : this.launches).map(() => side));
    // (One twist at a time: what the place itself has comes before the ambush that the terrain makes of a battle.)
    const waits = ambush ?? (inWait && !!at && !duel && !platforms && !mines), { ambushes } = this.rules;
    // (One kind of late arrival at most: the first ships of whoever comes one by one, or of an ambush.)
    const ambushed = waits && !convoy && !holdOut && !tug;
    const arrival = (place: number) => (lasts ? { arrives: lasts.first + lasts.every * place } : ambushed ? { arrives: ambushes.after } : {});
    const places = placesInTeam(sides), rebels = battle === 'flagship' ? this.shipsOf(this.rebels).map(changed) : [];
    const seats: CampaignBattle['seats'] = teamSeats(teamFleets, sides).map((seat, i) => ({ ...seat, ...(seat.side ? { skill, ...arrival(places[i]) } : { skill: 'normal' }) }));
    const help = fight?.fly || duel ? undefined : this.help;
    if (help?.kinds!.includes('reserve')) for (const ship of teamFleets[0].slice(this.launches, this.launches + help.calls!)) seats.push({ ship, side: 0, skill: 'normal', empty: true });
    const { crew: share = 1, skill: theirSkill = 'normal' } = this.changes.find((c) => c.rebels)?.rebels ?? {};
    const [rebel, ...reserves] = rebels.map((s) => ({ ...s, aboard: Math.ceil(s.crew * share) }));
    if (rebel) seats.push({ ship: rebel, reserves, side: 0, skill: theirSkill, joins: true }); // (one at a time, or they win it by themselves)
    return {
      seats, teamFleets, hazards: level, seed: (seed + battles * SEED_STEP) >>> 0, ...(Object.keys(setting).length ? { setting } : {}),
      ...(platforms ? { platforms: { side: 1, count: platforms, spec: this.rules.platforms } } : {}),
      ...(mines ? { mines: { count: mines, spec: this.rules.mines } } : {}),
      ...(convoy ? { convoy: { side: 1, count: convoy.transports, spec: this.rules.convoys } } : {}),
      ...(lasts ? { holdOut: { side: 0, seconds: lasts.seconds, ...(lasts.toTheEnd ? { toTheEnd: true } : {}) } } : {}),
      ...(tug && !convoy && !holdOut ? { tug: { side: 0, spec: this.rules.tugs, ...(tug.falls && fight ? { falls: true } : {}) } } : {}),
      ...(protects ? { ward: { side: 0, spec: this.rules.wards, look: lookOf(this.ships.find((s) => s.id === this.rules.wards.ship) ?? this.ships[0]) } } : {}),
      ...(ambushed ? { ambush: { side: 1, spec: ambushes } } : {}),
      // (Nobody leaves a duel with a captain, as its loser goes over to the winner, nor a trial, where nothing is at stake.)
      ...(at && (this.captainFought(at) || this.isTrial(at.place, at.option)) ? {} : { wayOut: this.rules.retreat }), ...(help ? { help } : {}),
    };
  }

  /** What the terrain around the ark does to a battle there. What it is in counts before what is beside it. */
  get setting(): NonNullable<CampaignTerrain['battle']> {
    const { ark } = this.state, beside = this.near(ark).flatMap((h) => this.terrainAt(h)).filter((t) => isSolid(t));
    return Object.assign({}, ...[...beside, ...this.terrainAt(ark)].map((t) => t.battle ?? {}));
  }

  /** The ship that a quest is about, with the crew it has left. */
  borrowed({ ship, crew = Infinity }: QuestState): FittedShip {
    const built = this.builtOf(ship!);
    return { ...built, aboard: Math.min(built.crew, crew) };
  }

  /** The quest that a battle is for, if it is for one. */
  private questOf(cause: Cause): QuestState | null {
    return typeof cause === 'object' && 'quest' in cause ? questsOf(this).find((q) => q.id === cause.quest)! : null;
  }

  /** The battle is over, with this much crew left in each ship of both sides (`crewLeft`), after this many of ours came in (`flewIn`). `held`: ours lasted, or the convoy is through, whoever of theirs is left. `stopped`: how many of its transports ours have stopped. `rebels`: those who are left (ids). `taken`: the others have towed the wreck away. Returns what came of it. */
  settle(crew: readonly (readonly number[])[], flew = this.launches, held = false, stopped = 0, rebels = this.rebels, taken = false): Outcome {
    return both(this.settled(crew, flew, held, stopped, rebels, taken), this.board())!; // (once all that came of it is in the fleet)
  }
  private settled([ours, theirs]: readonly (readonly number[])[], flew: number, held: boolean, stopped: number, rebels: string[], taken: boolean): Outcome {
    const { state } = this, cause = state.battle;
    if (!cause) throw new Error('There is no battle to settle.');
    const quest = this.questOf(cause);
    delete state.odd;
    if (quest) return this.settleQuest(quest, ours, theirs, flew, held);
    state.battle = null;
    const at = this.foughtAt(cause);
    if (at && this.isTrial(at.place, at.option)) {
      const beaten = theirs[0] > 0 ? [] : at.place.guards[at.option], learnt = this.scan(beaten);
      return both({ ...nothing(), blueprints: learnt, ...this.scanned(beaten) }, settleTrial(this, at.place, ours[0] > 0, () => this.gain(at.place, at.option, beaten)))!;
    }
    const { fallen } = state, convoy = at && this.kindOf(at.place).options[at.option].guards!.convoy, { lost, rescued, ...home } = this.comeHome(ours, flew, convoy ? held && stopped > 0 : held || theirs.every((n) => !(n > 0)));
    const beaten = (at ? at.place.guards[at.option] : this.escorts).filter((_, i) => !(theirs[at ? i : i + 1] > 0));
    /** Nothing is won, but for scans of the ships that were beaten. */
    const none = (): Outcome => ({ metal: 0, crew: rescued, blueprints: this.scan(beaten), lost, ...home, ...this.scanned(beaten) });
    const left = <T>(ships: T[], crew: readonly number[]) => ships.filter((_, i) => crew[i] > 0);
    if (cause === 'flagship') {
      const [flagship, ...escorts] = theirs;
      // (It wins the campaign even if nobody lives to see it, or an escort does.)
      if (!(flagship > 0)) state.over = 'won';
      else if (this.hunted && !this.allShips.length) state.over = 'lost';
      else { const { length } = this.escorts; state.escorts = state.escorts.filter((_, i) => i >= length || escorts[i] > 0); } // (not those that stayed away)
      if (rebels.length < this.rebels.length) state.rebels = rebels;
      // (Nobody builds anything any more once it is over.)
      return state.over ? { metal: 0, crew: rescued, blueprints: [], lost, ...home } : both(none(), this.shakeOff())!;
    }
    const { place, option } = at!, guards = place.guards[option];
    if (this.captainFought(at!)) {
      const came = settleDuel(this, place, ours[0], theirs[0]);
      if (came.rival!.how === 'lost') { state.wrecked!.pop(); state.fallen = fallen; } // (their ship now, ace and all: nobody else finds the wreck)
      return both(none(), both(came, came.rival!.how === 'lost' || !state.fleet.length ? this.fallBack() : null))!;
    }
    if (taken) {
      this.remove(place);
      return both({ ...none(), towedOff: place.name }, state.fleet.length ? null : this.fallBack())!;
    }
    place.guards[option] = held || (convoy && stopped) ? [] : left(guards, theirs); // (a convoy that lost transports is off, with its escort)
    this.shareGuards(place, option);
    delete place.weak; // (the next battle finds them with a full crew again)
    if (convoy ? !held && !stopped : !state.fleet.length || place.guards[option].length) {
      if (convoy && !place.guards[option].length) this.remove(place); // (nobody is left to stop the transports, or to guard them: they are off)
      // (They have what they were after, or are gone themselves.)
      const taken = place.guards[option].length ? this.loseTo(place) : null, came = 'caughtBy' in cause ? this.getAway(place) : this.fallBack();
      if (place.after && !place.guards[option].length) this.remove(place);
      return both(none(), both(taken, came))!;
    }
    // (The scans first: what the place gives may be for a ship that they make a blueprint of, or another than that.)
    const learnt = this.scan(beaten), gained = this.gain(place, option, guards, stopped);
    const retreat = !convoy || held ? null : 'caughtBy' in cause ? this.getAway(place) : this.fallBack(); // (what they stopped is won, though nobody came home)
    // (Ships that were in the way of a quest's own battle don't keep the ark from it. It goes no further all the same.)
    if (state.acted && this.kindOf(place).moves && questsHere(this).some((q) => stepOf(this, q).fight)) {
      state.moved += this.movesUnused;
      state.acted = false;
    }
    const trust = (place.held && isHome(this, place)) /* (that has counted) */ || (convoy && !stopped) /* (which is nothing won) */ ? null : wonAt(this, place);
    return both({ metal: 0, crew: rescued, blueprints: learnt, lost, ...home, ...this.scanned(beaten) }, both(both(gained, trust), retreat))!;
  }

  /**
   * The fleet after a battle, with this much crew left in its first ships, of which this many came in. Returns those lost (ids),
   * people who came aboard the ark, and what else there is to tell.
   */
  private comeHome(crew: readonly number[], flew: number, won: boolean): Pick<Outcome, 'lost' | 'saved' | 'aces' | 'gone' | 'gotOut'> & { rescued: number } {
    const { state } = this, flown = state.fleet.slice(0, crew.length), sunk = flown.filter((_, i) => !(crew[i] > 0)), lost = sunk.map((s) => s.id);
    // (Crew that a ship took from others and has no place for go to the ark.)
    const full = flown.map((s) => this.builtAs(s).crew), rescued = full.reduce((sum, most, i) => sum + Math.max(0, crew[i] - most), 0);
    const dead = flown.reduce((sum, s, i) => sum + Math.max(0, s.crew - crew[i]), 0), saved = Math.floor(dead * Math.min(1, this.refits.reduce((sum, r) => sum + (r.saves ?? 0), 0)));
    const fought = flown.slice(0, flew).filter((s) => !sunk.includes(s));
    flown.forEach((s, i) => { s.crew = Math.min(full[i], crew[i]); });
    state.fleet = state.fleet.filter((s) => !sunk.includes(s));
    state.crew += rescued + saved;
    if (lost.length) (state.wrecked ??= []).push(...lost);
    if (won) for (const s of fought) s.wins = (s.wins ?? 0) + 1;
    const pods = this.refits.reduce((sum, r) => sum + (r.pods ?? 0), 0), out = sunk.filter((s) => s.name && this.rngFor(POD_SEED + state.battles * 7 + flown.indexOf(s))() < pods);
    if (out.length) (state.waiting ??= []).push(...out.map(pilotOf));
    for (const s of sunk) if (s.name && !out.includes(s)) state.fallen = betterAce(state.fallen, pilotOf(s));
    const aces = this.honourAll(), gone = sunk.flatMap((s) => (out.includes(s) ? [] : s.name ?? [])), gotOut = out.map((s) => s.name!);
    return { lost, rescued, ...(saved ? { saved } : {}), ...(aces.length ? { aces } : {}), ...(gone.length ? { gone } : {}), ...(gotOut.length ? { gotOut } : {}) };
  }

  /** Aces without a ship each take over one of the fleet that has no ace, those with the fewest wins first. (Crew for their bunks come from the ark, as for any ship that is short, and those without a bunk go there.) */
  board(): Outcome | null {
    const { state } = this, free = state.over ? [] : state.fleet.filter((s) => !s.name).sort((a, b) => (a.wins ?? 0) - (b.wins ?? 0)).slice(0, state.waiting?.length ?? 0);
    for (const ship of free) {
      delete ship.wins;
      Object.assign(ship, state.waiting!.shift());
      // (Those that were still to choose from were for another ship.)
      if (ship.perks) this.offerPerks(ship);
      const over = Math.max(0, ship.crew - this.builtAs(ship).crew);
      ship.crew -= over;
      state.crew += over;
    }
    if (!state.waiting?.length) delete state.waiting;
    return free.length ? { ...nothing(), boarded: free.map(({ id, name }) => ({ id, name: name! })) } : null;
  }

  /** Every ship there is of the ark's: the fleet, and those that are away for a quest. */
  get allShips(): FleetShip[] { return [...this.state.fleet, ...questsOf(this).flatMap((q) => q.lent ?? q.entered ?? [])]; }

  /** How many battles a ship has to win to be an ace. */
  get winsForAce(): number { return Math.max(1, this.refits.reduce((n, r) => n - (r.soonerAces ?? 0), this.rules.aces.wins)); }
  /** Also those that are lent, or have had enough wins since a tweak or a part asks for fewer. */
  private honourAll(): Ace[] {
    return this.allShips.flatMap((s) => {
      if (!s.name) return (s.wins ?? 0) >= this.winsForAce ? [this.honour(s)] : [];
      return !s.perks && this.perksOf(s).length <= this.rules.aces.ranks.filter((n) => (s.wins ?? 0) >= n).length && this.offerPerks(s) ? [{ id: s.id, name: s.name, wins: s.wins }] : [];
    });
  }
  /** At how many wins this ship gets its next perk, if it does. */
  nextRank({ name, wins = 0 }: FleetShip): number | undefined { return name ? this.rules.aces.ranks.toSorted((a, b) => a - b).find((n) => n > wins) : this.winsForAce; }

  /** Make a ship an ace: it gets a name that no other has, and perks to choose one of. */
  private honour(ship: FleetShip): Ace {
    const { names } = this.rules.aces, taken = [...this.allShips, ...this.state.waiting ?? [], ...this.state.lastArk?.ace ? [this.state.lastArk.ace] : []].map((s) => s.name), rng = this.aceRng(ship);
    const good = names.filter(Boolean), open = good.filter((n) => !taken.includes(n));
    ship.name = shuffled(open.length ? open : good, rng)[0] ?? this.shipOf(ship.id)!.name;
    this.offerPerks(ship, rng);
    return { id: ship.id, name: ship.name };
  }
  private aceRng(ship: FleetShip): Rng { return this.rngFor(ACE_SEED + this.state.battles * 7 + this.allShips.indexOf(ship)); }
  /** A few perks that this ace hasn't, to choose one of. Returns whether there are any. */
  private offerPerks(ship: FleetShip, rng: Rng = this.aceRng(ship)): boolean {
    const built = this.builtOf(ship.id), has = this.perksOf(ship);
    // (Whatever its blueprint has of the same: a perk comes on top.)
    const perks = shuffled(this.perks.filter((p) => suits(built, p) && !has.includes(p)), rng).slice(0, this.rules.aces.choices);
    if (perks.length) ship.perks = perks.map((p) => p.id); else delete ship.perks;
    return !!perks.length;
  }

  /** The first ace that has a perk to choose, and what there is. */
  get newAce(): { ship: FleetShip; perks: GauntletUpgrade[] } | null {
    const ship = this.free ? [...this.state.fleet, ...questsOf(this).flatMap((q) => q.entered ?? [])].find((s) => s.perks) : undefined; // (one that is lent can wait)
    return ship ? { ship, perks: ship.perks!.flatMap((id) => this.perks.find((p) => p.id === id) ?? []) } : null;
  }

  /** Give that ace one of its perks. Crew for new bunks come with it. */
  choosePerk(id: string): boolean {
    const { ship } = this.newAce ?? {};
    if (!ship?.perks!.includes(id)) return false;
    this.rebuild([ship], () => { if (ship.perk) (ship.more ??= []).push(id); else ship.perk = id; delete ship.perks; });
    this.honourAll(); // (it may have won enough for two)
    return true;
  }
  /** Change what these ships are like. Crew for new bunks come with it, but for a ship between two rounds of a quest's, which nobody mends, and those that have no bunk any more go to the ark. */
  private rebuild(ships: readonly FleetShip[], change: () => void): void {
    const had = ships.map((s) => this.builtAs(s).crew);
    change();
    for (const [i, ship] of ships.entries()) {
      const full = this.builtAs(ship).crew, entered = questsOf(this).some((q) => q.entered === ship), crew = clamp(ship.crew + (entered ? 0 : Math.max(0, full - had[i])), 1, full);
      this.state.crew += Math.max(0, ship.crew - crew);
      ship.crew = crew;
    }
  }
  /** The perks of this ace, in the order it got them. */
  perksOf({ perk, more = [] }: FleetShip): GauntletUpgrade[] { return [perk, ...more].flatMap((id) => this.perks.find((p) => p.id === id) ?? []); }

  /** The battle of a quest is over. It is won once all others are gone, if a ship that is borrowed for it, or that has more rounds to fly, is still there. Otherwise that was the quest. */
  private settleQuest(q: QuestState, ours: readonly number[], theirs: readonly number[], flew: number, held: boolean): Outcome {
    const { state } = this, { fly, ship, rounds } = stepOf(this, q).fight!, { holdOut, tug } = guardsNow(this, q), borrowed = fly === 'ship';
    const beaten = [...(ship ? [q.ship!] : []), ...q.guards!].filter((_, i) => !(theirs[i] > 0));
    state.battle = null;
    if (borrowed && ours[0] > 0) q.crew = Math.min(this.builtOf(q.ship!).crew, ours[0]);
    const learnt = this.scan(beaten), won = (held || (!(holdOut ? holdOut.toTheEnd : tug?.falls) && beaten.length === theirs.length)) && (!(borrowed || rounds) || ours[0] > 0);
    const { lost, rescued, ...home } = borrowed ? { lost: [], rescued: 0 } : this.comeHome(ours, flew, won);
    const came = won ? this.winQuest(q) : both({ ...nothing(), quests: [fail(this, q)] }, this.fallBack());
    return both({ metal: 0, crew: rescued, blueprints: learnt, lost, ...home, ...(won ? { won } : {}), ...this.scanned(beaten) }, came)!;
  }

  /** A battle of a quest is won: on to its next round, or that step is done. */
  private winQuest(q: QuestState): Outcome | null { return (q.won ?? 0) + 1 < roundsOf(this, q) ? nextRound(this, q) : advance(this, q); }

  /** Whoever was after the ark for a quest has caught it: that was the quest. */
  private loseTo({ after }: Place): Outcome | null {
    const quest = questsOf(this).find((q) => q.id === after);
    return quest ? { ...nothing(), quests: [fail(this, quest)] } : null;
  }

  /** The ark leaves for the free hex beside it that is furthest from these ships. */
  private getAway(from: Hex): Outcome | null {
    const { state } = this, next = this.near(state.ark).filter((h) => !this.isTaken(h)).sort((a, b) => hexDistance(b, from) - hexDistance(a, from))[0];
    if (next) state.from = state.ark = next;
    return this.look();
  }

  /** The ark leaves the flagship behind after a battle: out of its reach for a turn, if it hunts. */
  private shakeOff(): Outcome | null {
    const { state } = this, back = sameHex(state.ark, state.flagship) ? this.fallBack() : null;
    return this.hunted && hexDistance(state.ark, state.flagship) < 2 ? both(back, this.getAway(state.flagship)) : back;
  }

  private fallBack(): Outcome | null {
    const { state } = this, { from, ark } = state;
    // (If others have come there since, to the nearest free hex, away from those it lost to.)
    const back = !this.foesAt(from) ? from : this.freeHexes.sort((a, b) => hexDistance(a, from) - hexDistance(b, from) || hexDistance(b, ark) - hexDistance(a, ark))[0];
    state.ark = back ?? ark;
    state.from = state.ark;
    return this.look();
  }

  // -------------------------------------------------------------- the fleet

  private shipOf(id: string): ShipConfig | undefined { return this.ships.find((s) => s.id === id); }
  /** The improvements that the blueprint of this ship has. */
  improvementsOf(id: string): Improvement[] { return (this.state.improved?.[id] ?? []).flatMap((has) => this.improvement(has) ?? []); }
  private improvement(id: string): Improvement | undefined { return this.improvements.find((i) => i.id === id); }
  /** A ship as the ark builds it, with what its blueprint has. */
  builtOf(id: string): FittedShip { return improved(this.shipOf(id)!, this.improvementsOf(id)); }
  /** A ship of the fleet as it is: an ace has its own name and perk. */
  builtAs(ship: FleetShip): FittedShip {
    const built = this.builtOf(ship.id), as = this.perksOf(ship).filter((p) => suits(built, p)).reduce(withUpgrade, built); // (one from another ship may be nothing for this)
    return ship.name ? { ...as, name: ship.name } : as;
  }
  /** The ships that the ark can't build yet, with a balance score in this range. */
  newShips([min, max]: readonly number[] = [0, Infinity]): ShipConfig[] { return this.ships.filter((s) => s.score >= min && s.score <= max && !this.state.blueprints.includes(s.id)); }
  private shipsOf(ids: readonly string[]): ShipConfig[] { return ids.flatMap((id) => this.shipOf(id) ?? []); }

  /** The ships that start in the next battle. */
  get wing(): ShipConfig[] { return this.state.fleet.slice(0, this.launches).map((s) => this.builtAs(s)); }

  /** What building a ship takes: metal for its balance score and its size, and a full crew, or as much of it as there is (`crewFor`). */
  costOf(id: string): Required<CampaignGoods> {
    const { score, crew } = this.builtOf(id), takes = this.improvementsOf(id).flatMap(({ build }) => build ?? []), size = sizeOf(this.rules, id);
    const metal = takes.reduce((n, by) => n * by.metal, size === 'small' ? score : score * this.rules.sizes[size].metal);
    return { metal: Math.ceil(+metal.toFixed(6)) /* (50 * 1.1 is a little over 55) */, crew: takes.length ? Math.ceil(takes.reduce((n, by) => n * by.crew, crew)) : crew };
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
    const needs = this.costOf(id).crew, all = this.builtOf(id).crew, has = this.state.crew;
    if (has >= needs) return { sent: needs, aboard: all };
    const flying = Math.max(0, has - Math.max(0, needs - all));
    return { sent: has, aboard: Math.max(flying, Math.floor((all * flying) / Math.min(needs, all))) };
  }

  build(id: string): boolean {
    if (!this.canBuild(id)) return false;
    const { state } = this, { sent, aboard } = this.crewFor(id);
    state.metal -= this.costOf(id).metal;
    state.crew -= sent;
    state.fleet.push({ id, crew: aboard });
    return true;
  }

  /** How many people a ship of the fleet has lost. */
  shortOf(ship: FleetShip): number { return Math.max(0, this.builtAs(ship).crew - ship.crew); }

  /** Send people from the ark to a ship that has lost some, as many as it needs or there are. Returns how many went. */
  fill(ship: FleetShip): number {
    const { state } = this;
    if (!this.free || !state.fleet.includes(ship)) return 0;
    const sent = clamp(this.shortOf(ship), 0, state.crew);
    ship.crew += sent;
    state.crew -= sent;
    return sent;
  }

  /** The same for the whole fleet, in its order: where there are too few people, those that fly first come first. */
  fillAll(): number { return this.state.fleet.reduce((sent, ship) => sent + this.fill(ship), 0); }

  /**
   * Lists of improvements to choose from, of those that any of the blueprints can take. So many of each list are signatures, as far as there are any that no list has yet, and now and then one is a graft.
   * `rare`: as many signatures as there are, and then the rare ones. The others only if there are none of either.
   */
  private offer(count: number, rare = false): void {
    const { state, rules: { blueprints } } = this, { choices } = blueprints, own = rare ? choices : blueprints.signatures, rng = this.rngFor(IMPROVEMENT_SEED);
    for (let i = 0; i < count; i++) {
      const all = shuffled(this.improvements.filter((one) => this.anyTakes(one)), rng), signatures = all.filter((one) => one.signature && !state.offers?.some((ids) => ids.includes(one.id))).slice(0, own);
      const others = all.filter((one) => !one.signature && !one.graft), grafts = !rare && rng() < blueprints.grafts.chance ? all.filter((one) => one.graft).slice(0, 1) : [], scarce = [...signatures, ...others.filter((one) => blueprints.rare.includes(one.id))];
      const drawn = (rare && scarce.length ? scarce : [...signatures, ...grafts, ...others]).slice(0, choices);
      if (drawn.length) (state.offers ??= []).push(drawn.map((one) => one.id));
    }
  }

  /** Has any blueprint room for another improvement? */
  get hasRoomToImprove(): boolean { return this.improvements.some((one) => this.anyTakes(one)); }
  private anyTakes(one: Improvement): boolean { return (!one.graft || this.state.blueprints.includes(one.graft.from.id)) && this.state.blueprints.some((id) => this.takes(id, one)); }
  private takes(id: string, one: Improvement): boolean { return !((one.graft || one.signature?.change.secondary) && this.isGrafted(id)) && takes(this.shipOf(id)!, this.improvementsOf(id), one, this.rules.blueprints.room - this.keptRoom(id)); }
  /** Has a blueprint a graft? One that a tweak has taken away for now counts too. */
  isGrafted(id: string): boolean { return !!this.state.improved?.[id]?.some(isGraft); }
  /** The room of a blueprint that is kept for what a tweak has taken away for now. */
  private keptRoom(id: string): number { return (this.state.improved?.[id] ?? []).reduce((sum, has) => sum + (this.improvement(has) ? 0 : isGraft(has) ? this.rules.blueprints.grafts.room : 1), 0); }
  /** How much room a blueprint has left for improvements. */
  roomLeft(id: string): number { return this.rules.blueprints.room - this.keptRoom(id) - this.improvementsOf(id).reduce((sum, one) => sum + one.room, 0); }

  /** The improvements that the player may choose one of now. None if there is no such choice. */
  get choices(): Improvement[] { return (this.state.offers?.[0] ?? []).flatMap((id) => this.improvement(id) ?? []); }

  canImprove(id: string, improvement: string): boolean {
    const one = this.choices.find((i) => i.id === improvement);
    return this.free && !!one && this.state.blueprints.includes(id) && this.takes(id, one);
  }

  /** Give a blueprint one of the improvements on offer. The ships of that kind in the fleet get it at once, and crew for new bunks with it. */
  improve(id: string, improvement: string): boolean {
    if (!this.canImprove(id, improvement)) return false;
    const { state } = this, those = this.allShips.filter((s) => s.id === id);
    this.rebuild(those, () => { ((state.improved ??= {})[id] ??= []).push(improvement); });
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
    const fleet = [...this.state.fleet], from = fleet.indexOf(ship);
    if (!this.free || from < 0 || player >= fleet.length) return;
    [fleet[player], fleet[from]] = [ship, fleet[player]];
    this.state.fleet = fleet;
  }

  // -------------------------------------------------------------- the Dominion's ships

  private near(at: Hex): Hex[] { return this.hexes.filter((h) => hexDistance(h, at) === 1); }
  /** The hexes with nothing on them, wherever the ark is. */
  get freeHexes(): Hex[] { return this.hexes.filter((h) => !this.isTaken(h)); }
  /** A list in an order that goes with this turn and where the ark is. `draw` sets it apart from other draws. */
  shuffle<T>(list: readonly T[], draw: number): T[] { return shuffled(list, this.rngFor(draw)); }
  /** Draw ships to fight, more of them the fuller the alarm is. */
  drawGuards(guards: CampaignGuards, draw: number): string[] { return drawGuards(guards, this.state.alarm / this.rules.alarm.max, this.rules, this.ships, this.rngFor(draw)); }
  private rngFor(draw: number): Rng {
    const { seed, turn, ark } = this.state;
    return makeRng(seed + turn * SEED_STEP + ark.row * 101 + ark.col + draw);
  }
  private isTaken(at: Hex): boolean { return sameHex(at, this.state.flagship) || !!this.placeAt(at) || this.terrainAt(at).some(isSolid); }

  /** The hexes beside this one, and those beside the far end of a gate that the Dominion still holds. A gate takes nobody anywhere once the ark's people hold one of a pair. */
  private stepsFrom(at: Hex): Hex[] {
    const gates = this.state.places.filter((p) => this.kindOf(p).gate), beside = gates.filter((g) => hexDistance(g, at) === 1);
    return !beside.length || gates.some((g) => g.held) ? this.near(at) : [...this.near(at), ...gates.filter((g) => !beside.includes(g)).flatMap((g) => this.near(g))];
  }

  /** The ships that go about the map: those that somebody still flies. */
  get patrols(): Place[] { return this.state.places.filter((p) => this.kindOf(p).moves && fightOf(p) >= 0); }

  /** The flagship, once it has left home. */
  get hunter(): Hunter | null { const { flagship, hunt } = this.state; return hunt ? { ...flagship, ...hunt } : null; }
  /** How many hexes a turn they go. */
  speedOf(ships: Hex): number { return (isPatrol(ships) ? this.kindOf(ships).moves : this.rules.flagship.moves) ?? 1; }

  /** The hexes these ships still have to go to where they are headed, around everything that is in the way, and through gates. The last is where they are headed. */
  wayOf(patrol: Mover): Hex[] {
    const { goal } = patrol, bold = !isPatrol(patrol) || patrol.raid;
    if (!goal || sameHex(goal, patrol)) return [];
    // How far each hex is from the goal, from there outwards. (Raiders and the flagship let no storm stop them. Others go up to one that is over their goal.)
    const near = this.keepsOut(goal), open = (h: Hex) => bold || near || !this.keepsOut(h), steps = new Map<Hex, number>(), start = this.hexes.find((h) => sameHex(h, goal));
    let edge = start ? [start] : [];
    for (let n = 0; edge.length; n++) {
      for (const h of edge) steps.set(h, n);
      if (edge.some((h) => this.stepsFrom(h).some((o) => sameHex(o, patrol)))) break;
      edge = [...new Set(edge.flatMap((h) => this.stepsFrom(h)))].filter((h) => !steps.has(h) && !this.isTaken(h) && open(h));
    }
    const way: Hex[] = [];
    for (let at: Hex = patrol; ;) {
      const next = this.stepsFrom(at).filter((h) => steps.has(h)).sort((a, b) => steps.get(a)! - steps.get(b)!)[0];
      if (!next || (way.length && steps.get(next)! >= steps.get(way.at(-1)!)!) || (near && !bold && this.keepsOut(next))) return way;
      way.push(at = next);
    }
  }

  /** Do patrols stay out of this hex? */
  keepsOut(at: Hex): boolean { return this.terrainAt(at).some((t) => t.keepsOut); }

  /** As much of that way as the map may show: not where it goes through a gate, if one of the two ends is still to be found. */
  wayShown(patrol: Mover): Hex[] {
    const way = this.wayOf(patrol), jump = way.findIndex((h, i) => hexDistance(h, way[i - 1] ?? patrol) > 1);
    return jump < 0 || this.state.places.every((p) => !this.kindOf(p).gate || this.isNoticed(p)) ? way : way.slice(0, jump);
  }

  /** In how many turns these ships get to where they are headed. 0 if there is no way now. */
  turnsOf(patrol: Mover): number { return Math.ceil(this.wayOf(patrol).length / this.speedOf(patrol)); }

  /** The raiders on their way to this place that the player can see, the first to come first. */
  raidersOf(place: Place): Place[] {
    return this.patrols.filter((p) => p.raid && this.isSeen(p) && sameHex(p.goal!, place) && this.turnsOf(p) > 0).sort((a, b) => this.turnsOf(a) - this.turnsOf(b));
  }

  /** The Dominion's part of a turn: its ships go where they were headed, raiders set out, and all of them get their next goal. */
  private dominionMoves(): DominionNews {
    const { state } = this, news: DominionNews = { taken: [], raids: [], caught: false }, known = this.patrols.filter((p) => this.isSeen(p));
    let came: Outcome | null = null;
    for (const p of this.patrols) {
      if (!state.places.includes(p)) continue; // (called off by what another did)
      const hidden = this.hidden && !p.after;
      for (let left = this.kindOf(p).moves!; left > 0; left--) {
        const next = this.wayOf(p)[0], peaceful = this.kindOf(p).peaceful, hunts = !p.raid && !hidden && !next && sameHex(p, state.ark) && sameHex(p.goal ?? p, state.ark);
        // (They pass an ark by that they don't see, but not if it is where they are to raid.)
        const meets = !!next && sameHex(next, state.ark) && (!hidden || (!!p.raid && sameHex(next, p.goal!)));
        // (An ark without ships gets out of their way.)
        if (peaceful && next && sameHex(next, state.ark)) break; // (they wait for it to go away)
        if ((meets || hunts) && !peaceful && state.fleet.length) {
          if (!state.battle) this.begin({ caughtBy: { row: p.row, col: p.col } });
          break;
        }
        if ((meets || hunts) && p.after) { came = both(came, this.loseTo(p)); break; } // (nobody is there to stop them)
        if (!next) break;
        const there = this.placeAt(next);
        if (p.raid && there?.held && sameHex(next, p.goal!)) { this.retake(there, p); came = both(came, lostHome(this, there)); news.taken.push(there.name); break; }
        if (this.isTaken(next)) break; // (the ark was there when it was seen)
        Object.assign(p, { row: next.row, col: next.col });
        if (p.after) this.uncover(p);
      }
    }
    came = both(came, this.flagshipMoves());
    if (!state.battle) came = both(came, this.drift()); // (a battle is fought where it began)
    this.sendRaiders();
    const chasers = state.battle ? [] : sendChasers(this);
    if (chasers.length) news.chasers = chasers;
    if (came) news.came = came;
    if (this.hunted && !state.hunt) news.hunt = true;
    this.aim();
    news.caught = state.battle === 'flagship' ? 'flagship' : !!state.battle && this.foeName;
    for (const p of this.patrols) if (p.raid && this.isSeen(p) && !known.includes(p) && this.turnsOf(p)) news.raids.push({ place: this.placeAt(p.goal!)!.name, turns: this.turnsOf(p) });
    return news;
  }

  /** The flagship goes after the ark. If it catches it, that is the last battle, or the end if there is no ship left to fly it. Returns what came of quests: ships that are away for them come back if there is no other. */
  private flagshipMoves(): Outcome | null {
    const { state, hidden } = this;
    for (let left = this.rules.flagship.moves; left > 0 && this.hunter; left--) {
      const next = this.wayOf(this.hunter)[0], meets = [state.flagship, next].some((h) => h && sameHex(h, state.ark));
      if (meets && !hidden) {
        if (state.battle) return null; // (it waits its turn)
        const quests = state.fleet.length ? [] : questsOf(this).filter((q) => q.entered || q.lent).map((q) => fail(this, q, 'off'));
        if (state.fleet.length) this.begin('flagship'); else state.over = 'lost';
        return quests.length ? { ...nothing(), quests } : null;
      }
      if (!next || this.isTaken(next)) return null;
      Object.assign(state.flagship, { row: next.row, col: next.col });
    }
    return null;
  }

  /** Storms go on, after everybody else: the ways that were on the map are the ways that were gone. */
  private drift(): Outcome | null {
    const { state, rules: { map } } = this;
    if (state.terrain) state.terrain = state.terrain.map((t, i) => drifted(t, this.terrainOf(t), map, makeRng(state.seed + state.turn * SEED_STEP + i + STORM_SEED)));
    return this.look();
  }

  /** Raiders take back a place, and stay to guard it. */
  private retake(place: Place, raiders: Place): void {
    place.held = false;
    const option = this.kindOf(place).options.findIndex((o) => o.holds && o.guards);
    if (option >= 0) {
      place.guards[option] = raiders.guards[fightOf(raiders)];
      this.shareGuards(place, option);
    }
    this.remove(raiders);
  }

  /** The places held that nobody is on the way to, the nearest to the flagship first. */
  private get targets(): Place[] {
    const { places, flagship } = this.state;
    return places.filter((p) => p.held && !this.patrols.some((q) => q.raid && q.goal && sameHex(q.goal, p))).sort((a, b) => hexDistance(a, flagship) - hexDistance(b, flagship));
  }

  /** Raiders set out from the flagship now and then, once the Dominion is alarmed enough. */
  private sendRaiders(): void {
    const { state, rules: { raids, alarm, places } } = this, kind = places.find((p) => p.id === raids.by), target = this.targets[0];
    if (state.alarm < raids.from || state.turn % raids.every || !target || !kind?.moves) return;
    const from = this.near(state.flagship).find((h) => !this.isTaken(h) && !sameHex(h, state.ark)), rng = makeRng(state.seed + state.turn * SEED_STEP + PATROL_SEED);
    const guards = guardsFor(kind, state.alarm / alarm.max, this.rules, this.ships, rng);
    if (!from || !guards.some((g) => g.length)) return;
    state.places.push({ ...from, kind: kind.id, name: kind.names[0], held: false, guards, goal: { row: target.row, col: target.col }, raid: true });
  }

  /** Say where each patrol goes next: on to its goal, where the ark was seen if they hunt it, or somewhere else once it is there. */
  private aim(): void {
    const { state, rules: { patrols } } = this, { huntFrom } = patrols, { ark } = state, wanted = questsOf(this).some((q) => cardOf(this, q.id).hunted);
    const sight = Math.max(Math.min(1, patrols.sight), this.refits.reduce((n, r) => n - (r.unseen ?? 0), patrols.sight));
    // (Seen by those who look for it now, or gone from where they looked.)
    const hunters = this.patrols.filter((p) => !this.kindOf(p).peaceful && !p.after), eyes: Hex[] = [...hunters, ...(state.hunt ? [state.flagship] : [])];
    if (!this.hidden && (wanted || eyes.some((h) => hexDistance(h, ark) <= sight))) this.spot();
    else if (state.trail && eyes.some((h) => hexDistance(h, state.trail!) <= 1)) state.trail = null;
    if (this.hunted) this.aimFlagship();
    for (const p of this.patrols) {
      if (p.after) continue; // (they know, see `look`)
      if (p.raid && this.placeAt(p.goal!)?.held) continue;
      if (p.raid) { p.raid = false; p.goal = undefined; }
      if (hunters.includes(p) && (wanted || this.hunted || state.alarm >= huntFrom) && state.trail && this.canReach(p, state.trail)) { p.goal = { ...state.trail }; continue; }
      const inTheWay = (h: Hex) => !hunters.includes(p) && sameHex(h, ark); // (for one that waits until the ark is gone)
      if (p.goal && !inTheWay(p.goal) && !this.isTaken(p.goal) && !this.keepsOut(p.goal) && this.wayOf(p).length) continue;
      p.goal = this.somewhere(p, inTheWay);
    }
  }

  /** The flagship goes where the ark was last seen. If nobody finds it there, it looks elsewhere. */
  private aimFlagship(): void {
    const { state } = this;
    // (As it sets out, all go to where the ark was seen last, however long ago that was.)
    if (!state.hunt) {
      state.trail ??= state.spotted;
      state.home = { ...state.flagship };
    }
    if (state.trail && this.canReach({ ...state.flagship, goal: state.trail }, state.trail)) { state.hunt = { goal: { ...state.trail } }; return; }
    if (!state.hunt || this.isTaken(state.hunt.goal) || !this.wayOf(this.hunter!).length) state.hunt = { goal: this.somewhere(state.flagship) };
  }

  /** Is there a way for these ships to this hex? (Places and stars can shut one in, where only the ark gets to. At a storm they wait.) */
  private canReach(ships: Mover, goal: Hex): boolean { return sameHex(ships, goal) || this.wayOf({ ...ships, goal, raid: true }).length > 0; }

  /** A free hex, not too near, for ships that have nowhere to go. */
  private somewhere(from: Hex, not: (h: Hex) => boolean = () => false): Hex {
    const { seed, turn } = this.state, rng = makeRng(seed + turn * SEED_STEP + from.row * 101 + from.col + PATROL_SEED);
    return shuffled(this.hexes.filter((h) => hexDistance(h, from) >= PATROL_LEG && !not(h) && !this.isTaken(h) && !this.keepsOut(h)), rng)[0] ?? { row: from.row, col: from.col };
  }

  // -------------------------------------------------------------- turns

  /** What comes in each turn: from the ark itself, and from the places that are held. Nothing while it lies low: no word of it gets out, and nobody finds it. */
  get income(): Required<CampaignGoods> {
    if (this.calms) return { metal: 0, crew: 0 };
    const { metal } = this.ark, { crew } = this.rules.ark.eachTurn, held = this.state.places.filter((p) => p.held).map((p) => this.kindOf(p).eachTurn ?? {});
    return { metal: held.reduce((sum, g) => sum + (g.metal ?? 0), metal), crew: held.reduce((sum, g) => sum + (g.crew ?? 0), crew) };
  }

  /** End the turn: income comes in and the Dominion moves. False if it can't end: in a battle, or once it is all over. */
  endTurn(): DominionNews | false {
    if (!this.free) return false;
    const { state, calms, rules: { probes } } = this, { metal, crew } = this.income;
    state.metal += metal;
    state.crew += crew;
    state.turn++;
    state.moved = 0;
    state.acted = false;
    delete state.swung;
    delete state.busy;
    delete state.stuck;
    const { left, next, extra = 0 } = this.probes;
    if (state.probes && left - extra < this.ark.probes && state.turn >= next) state.probes = { ...state.probes, left: left + 1, next: state.turn + probes.every };
    if (calms) this.alert(-calms);
    const odd = hasOdd(this);
    if (!calms) this.alert(this.refits.reduce((n, r) => n * (r.alarm ?? 1), this.rules.alarm.eachTurn));
    const came = nextTurn(this);
    openStalls(this);
    const news = this.dominionMoves(), all = both(both(came, news.came ?? null), this.board());
    if (state.battle && odd) state.odd = true; // (as the player was told)
    return { ...news, ...(all ? { came: all } : {}) };
  }
}

/** What two gifts bring together. */
const sum = (a: ConvoyGift, b: ConvoyGift): ConvoyGift => Object.fromEntries([...Object.entries(a), ...Object.entries(b)].map(([what]) => [what, (a[what as keyof ConvoyGift] ?? 0) + (b[what as keyof ConvoyGift] ?? 0)]));

/** Which option of a place its ships guard, or -1 if there are none left. */
const fightOf = (place: Place): number => place.guards.findIndex((g) => g.length > 0);

const weakensFlagship = (kind: CampaignPlace): boolean => !!kind.weakens || !!kind.lastBattle;

const cheapest = (ships: readonly ShipConfig[]): ShipConfig => ships.reduce((a, b) => (b.score < a.score ? b : a));

/** Draw the ships that guard something this far (0 to 1) along the way to the flagship. */
function drawGuards({ chance = 1, ships: [few, many], score: [min, max], from }: CampaignGuards, near: number, { dominion }: CampaignConfig, ships: readonly ShipConfig[], rng: Rng): string[] {
  const come = rng() < chance, count = Math.round(few + (many - few) * near);
  const theirs = ships.filter((s) => (from ?? dominion).includes(s.id)), pool = theirs.length ? theirs : ships;
  const off = (s: ShipConfig) => Math.max(0, min - s.score, s.score - max), least = Math.min(...pool.map(off));
  const fit = pool.filter((s) => off(s) === least);
  // (Drawn even if they don't come, so that a chance that is changed moves nothing else on the map.)
  const drawn = Array.from({ length: count }, () => fit[Math.floor(rng() * fit.length)].id);
  return come ? drawn : [];
}

/** The option whose guards are in the way of this one too: itself, but for one with the `same` as before. */
export const guardsOwner = (options: readonly CampaignOption[], i: number): number => (options[i].guards?.same && options[i - 1]?.guards ? guardsOwner(options, i - 1) : i);
/** Is it certain that an option is guarded, or may the player only be told that it could be? */
export const surelyGuarded = (options: readonly CampaignOption[], i: number): boolean => { const { guards } = options[guardsOwner(options, i)]; return !!guards && (guards.chance ?? 1) >= 1; };

/** The ships that guard each option of a place. */
function guardsFor({ options }: CampaignPlace, near: number, rules: CampaignConfig, ships: readonly ShipConfig[], rng: Rng): string[][] {
  const all: string[][] = [];
  for (const [i, { guards }] of options.entries()) all.push(!guards ? [] : guardsOwner(options, i) < i ? [...all[i - 1]] : drawGuards(guards, near, rules, ships, rng));
  return all;
}

/** Put the config's places on the map. `packed`: each where it leaves the most room for those to come. */
function drawPlaces(rules: CampaignConfig, ships: readonly ShipConfig[], ark: Hex, flagship: Hex, rng: Rng, packed = false): Place[] {
  const { spacing } = rules.map, places: Place[] = [];
  /** Every hex, with how far along the way it is and how far from the nearest thing on the map: kept up to date, as working it out anew for each place is slow. */
  const hexes = hexesOf(rules.map).map((h) => {
    const start = hexDistance(h, ark), end = hexDistance(h, flagship);
    return { ...h, along: start / (start + end), room: Math.min(start, end) };
  });
  // (Of those that weaken the flagship too, which ones there are differs. The wreck of the last ark comes later: src/last-ark.ts.)
  const kindsOf = rules.places.filter((k) => k.insteadOf === undefined), worlds = shuffled(kindsOf.filter((k) => weakensFlagship(k) && !k.rare), rng).slice(0, rules.map.worlds);
  const common = kindsOf.filter((k) => !k.rare && (!weakensFlagship(k) || worlds.includes(k))), some = () => shuffled(kindsOf.filter((k) => k.rare), rng).slice(0, rules.map.rare);
  // (Homeworlds come first, as they need the most room: each has space of its own around it. The rare ones come last: where there is little room left, the others have found theirs.)
  const isHomeworld = (k: CampaignPlace) => !!k.homeworld && rules.factions.list.length > 0, homes: Hex[] = [];
  for (const kinds of [() => common.filter(isHomeworld), () => common.filter((k) => !isHomeworld(k)), some]) for (const kind of kinds()) {
    const names = shuffled(kind.names, rng);
    for (let i = 0; i < kind.count; i++) {
      const open = shuffled(hexes.filter((h) => h.room > 0), rng);
      const inRange = open.filter((h) => h.along >= kind.where[0] && h.along <= kind.where[1]);
      // With no room as far apart as they should be, or at the right distance, anywhere will do. A full map gets no more.
      const roomy = inRange.filter((h) => h.room >= spacing), away = isHomeworld(kind) ? roomy.filter((h) => homes.every((o) => hexDistance(h, o) >= rules.factions.apart)) : [];
      const at = away[0] ?? (packed ? leastTaken(roomy, open.filter((h) => h.room >= spacing), spacing) : roomy[0]) ?? inRange[0] ?? open[0];
      if (!at) return places;
      if (isHomeworld(kind)) homes.push(at);
      places.push({
        row: at.row, col: at.col, kind: kind.id, name: names[i % names.length], held: false,
        guards: guardsFor(kind, at.along, rules, ships, rng),
      });
      for (const h of hexes) h.room = Math.min(h.room, hexDistance(h, at));
    }
  }
  return places;
}

/** The hex that leaves the most of those with room free for others. */
function leastTaken<T extends Hex>(from: readonly T[], roomy: readonly Hex[], spacing: number): T | undefined {
  const taken = new Map(from.map((h) => [h, roomy.filter((o) => hexDistance(h, o) < spacing).length]));
  return from.reduce<T | undefined>((best, h) => (best && taken.get(best)! <= taken.get(h)! ? best : h), undefined);
}

/** How many ships of a side came into a battle: one that is lost only brings in the next after a while. */
export const flewIn = (world: World, side: number): number => 1 + lastFlown(fleetOf(world, side));
/** The ships of a side in this battle, but for those of rebels who joined in. */
const fleetOf = (world: World, side: number): Ship[] => partnersOf(world, world.ships.find((s) => s.side === side)!);
/** The rebels (ids) that weren't destroyed in this battle. */
export const rebelsLeft = (world: World): string[] => world.ships.flatMap((s, i) => (world.seats[i].joins ? world.fleets[i].filter((_, k) => k > s.nth || (k === s.nth && (s.alive || s.left || s.onCall))) : [])).map((s) => s.id);

/** How a battle went, as `Campaign.settle` takes it. */
export const howItWent = (world: World): Parameters<Campaign['settle']> =>
  [[crewLeft(world, 0), crewLeft(world, 1)], flewIn(world, 0), world.held && (world.towedBy ?? 0) === 0, world.convoys[0]?.caught, rebelsLeft(world), world.towedBy === 1];

/**
 * How much crew each ship of a side has left after a battle, in the order of its fleet: 0 for those that were lost, and
 * all they came with for those that never flew. Crew still out in drones fly home.
 */
export function crewLeft(world: World, side: number): number[] {
  if (!world.sides.includes(side)) return []; // (nobody was there)
  const flown = fleetOf(world, side), flew = flewIn(world, side);
  const fleet: readonly FittedShip[] = world.fleets[world.ships.indexOf(flown[0])];
  return fleet.map((cfg, nth) => {
    if (nth >= flew) return cfg.aboard ?? cfg.crew;
    const ship = flown.find((s) => s.nth === nth && (s.alive || s.left));
    if (!ship) return 0;
    const out = world.drones.filter((d) => d.alive && d.owner === ship && d.ab.crewFromShip).reduce((sum, d) => sum + Math.max(0, Math.round(d.crew)), 0);
    return Math.min(ship.crewMax, Math.max(1, ship.crew + out));
  });
}

// -------------------------------------------------------------- saved campaigns

/** A campaign that was kept as text, to go on with, or null if it makes no sense, or no longer does under these rules. */
export function parseCampaign(text: string | null, rules: CampaignRules, ships: readonly ShipConfig[], upgrades: readonly GauntletUpgrade[] = []): Campaign | null {
  let s: CampaignState;
  try { s = JSON.parse(text ?? 'null'); } catch { return null; }
  try { if (!fits(s, rules, ships, upgrades)) return null; } catch { return null; } // (something is missing in it)
  // (A campaign kept by a release that didn't keep track of where the ark has been.)
  const here = s.places.find((p) => sameHex(p, s.ark));
  if (here) here.visited = true;
  const campaign = new Campaign(rules, ships, s, upgrades);
  // (In a campaign from before the larger ships were stronger, a full ship stays full, and half a crew half of one.)
  if (!s.sized) {
    const { middle, great } = rules.sizes, as = new Campaign({ ...rules, sizes: { middle: { ...middle, multiply: {} }, great: { ...great, multiply: {} } } }, ships, s, upgrades);
    const now = (crew: number, had: number, full: number) => (crew >= had ? full : Math.round((crew * full) / had) || crew);
    for (const ship of campaign.allShips) ship.crew = now(ship.crew, as.builtAs(ship).crew, campaign.builtAs(ship).crew);
    for (const q of questsOf(campaign)) if (q.ship && q.crew !== undefined) q.crew = now(q.crew, as.builtOf(q.ship).crew, campaign.builtOf(q.ship).crew);
    s.sized = true;
  }
  // (A ship may have room for fewer than it had, after a tweak or in a newer release.)
  for (const ship of campaign.allShips) ship.crew = Math.min(ship.crew, campaign.builtAs(ship).crew);
  // (A campaign from before launch bays and the ark's help were bought has them all.)
  if (!s.grows) {
    s.given = rules.refits.filter((r) => (r.help || r.adds?.wing) && !s.refits?.includes(r.id)).map((r) => r.id);
    s.refits = [...s.refits ?? [], ...s.given];
    s.grows = true;
  }
  campaign.tidy(); // (as a tweak may ask for fewer scans, or leave less room)
  return campaign;
}

/** Is this the state of a campaign that these rules could have come to? May throw if it is nothing like one. */
function fits(s: CampaignState, rules: CampaignConfig, ships: readonly ShipConfig[], upgrades: readonly GauntletUpgrade[]): boolean {
  const { width, height } = rules.map;
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const amount = (n: unknown) => Number.isFinite(n) && (n as number) >= 0; // (a tweaked ship may take half a crew member)
  const onMap = (h: Hex) => count(h.row) && count(h.col) && h.row < height && h.col < width;
  const shipIds = (ids: string[]) => ids.every((id) => ships.some((ship) => ship.id === id));
  const partIds = (ids: string[]) => ids.every((id) => rules.refits.some((r) => r.id === id));
  const kind = (p: Place) => rules.places.find((k) => k.id === p.kind);
  const here = s.places.find((p) => sameHex(p, s.ark)), offered = [...improvementsOf(rules, upgrades, ships).map((i) => i.id), ...ships.map((ship) => signatureId(ship.id)) /* (a tweak may have left a ship without its own: the game does without) */], known = (ids: string[]) => ids.every((id) => offered.includes(id) || isGraft(id) /* (nor need the ship that it is from be there any more) */);
  const perks = perksOf(rules, upgrades).map((p) => p.id);
  const aceFits = (f: Pilot) => [f.wins, f.winsElsewhere].every((n) => n === undefined || count(n)) && (f.name === undefined || typeof f.name === 'string') && (f.perk === undefined || perks.includes(f.perk)) && (f.more === undefined || (!!f.perk && f.more.every((id) => perks.includes(id)))) && (f.perks === undefined || (f.perks.length > 0 && f.perks.every((id) => perks.includes(id))));
  const { quests = [] } = s, fleet = s.fleet.length > 0;
  const foughtFor = (id: string): boolean => {
    const q = quests.find((one) => one.id === id), fight = q && rules.quests.list.find((one) => one.id === id)!.steps[q.step].fight;
    return !!fight && (fleet || fight.fly === 'ship') && (!!fight.ship || !!q.guards?.length || !!fight.guards?.ward);
  };
  const fought = (cause: Cause): boolean => cause === 'flagship' ? fleet : 'quest' in cause ? foughtFor(cause.quest) : ('caughtBy' in cause
    ? fleet && s.places.some((p) => p.goal && sameHex(p, cause.caughtBy) && kind(p)?.moves && fightOf(p) >= 0)
    : !!here && !here.held && here.guards[cause.option]?.length > 0 && (fleet || (here.guards[cause.option].length === 1 && isTrial(kind(here)!, cause.option))));
  return s.version === 1 && s.width === width && [s.seed, s.turn, s.moved, s.battles].every(count) && [s.metal, s.crew, s.alarm].every(amount)
    && typeof s.acted === 'boolean' && [undefined, true].includes(s.busy) && [undefined, true].includes(s.grows) && [undefined, true].includes(s.sized) && [undefined, 2].includes(s.pilots) && ['string', 'undefined'].includes(typeof s.start) && (s.questsDone === undefined || count(s.questsDone)) && partIds(s.given ?? []) && [undefined, true].includes(s.tweaked) && (s.waiting ?? []).every((f) => !!f.name && aceFits(f)) && [undefined, true].includes(s.odd) && [s.ark, s.from, s.flagship].every(onMap)
    && shipIds(s.fleet.map((f) => f.id)) && s.fleet.every((f) => Number.isFinite(f.crew) && f.crew > 0)
    && [...s.fleet, ...quests.flatMap((q) => q.lent ?? q.entered ?? [])].every(aceFits) && partIds([...s.refits ?? [], ...s.plans ?? []])
    && (s.fallen === undefined || (typeof s.fallen.name === 'string' && ['string', 'undefined'].includes(typeof s.fallen.perk) && (s.fallen.wins === undefined || count(s.fallen.wins)))) && (s.lastArk === undefined || lastArkFits(s.lastArk))
    && shipIds(s.blueprints) && shipIds(s.escorts) && shipIds(s.rebels ?? [])
    && shipIds(Object.keys(s.scans ?? {})) && Object.values(s.scans ?? {}).every(count)
    && shipIds(Object.keys(s.improved ?? {})) && Object.values(s.improved ?? {}).every(known) && (s.offers ?? []).every((ids) => ids.length > 0 && known(ids))
    && s.seen.every((i) => count(i) && i < width * height) && s.noticed.every((i) => count(i) && i < s.places.length)
    && s.places.every((p) => onMap(p) && typeof p.name === 'string' && typeof p.held === 'boolean' && [undefined, true, false].includes(p.visited) && kind(p)?.options.length === p.guards.length && p.guards.every(shipIds)
      && (!p.goal || onMap(p.goal)) && (!p.raid || !!p.goal) && (p.after === undefined || quests.some((q) => q.id === p.after))
      && (p.quest === undefined || (callFits(p.quest, rules.quests.list, { count, amount, onMap, shipIds }) && kind(p)!.options.some((o) => o.quest))) && (p.market === undefined || stallsFit(p.market, { count, amount, shipIds, partIds })) && (p.weak === undefined || (p.weak > 0 && p.weak <= 1))
      && p.guards.every((g, i) => !g.length || !!kind(p)!.options[i].guards))
    && [s.trail, s.spotted, s.home, s.hunt?.goal].every((h) => !h || onMap(h)) && (s.hunt === undefined || !!s.hunt.goal) && [null, 'won', 'lost'].includes(s.over)
    && questsFit(quests, rules.quests.list, { count, amount, onMap, shipIds }) && (s.called ?? []).every((id) => typeof id === 'string') /* (the card of one may be gone since) */ && shipIds(s.wrecked ?? []) && factionsFit(s.factions ?? [], rules, { count, onMap })
    && terrainFits(s.terrain ?? [], rules.terrain) && (s.charted ?? []).every(count) && (s.swung === undefined || count(s.swung)) && (!s.slowed || (count(s.slowed.moves) && count(s.slowed.until))) && (s.probes === undefined || (count(s.probes.left) && count(s.probes.next) && count(s.probes.extra ?? 0) && (s.probes.extra ?? 0) <= s.probes.left))
    && (s.battle === null || fought(s.battle));
}
