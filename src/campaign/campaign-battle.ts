// The battles of a campaign: what the one that is on starts with, by what it is for and where the ark is (`battleOf`), and what
// comes of it for the ark, its fleet and the place, once it is flown (`settled`). How a battle that was flown went is read off its world
// by `howItWent`. `Campaign` (src/campaign/campaign.ts) has the state, and says when a battle begins. The rounds of a quest's: src/campaign/quests.ts.

import { upgraded } from '../fight-setup/upgrades.ts';
import { hexDistance, sameHex, type Hex } from '../maths/hex.ts';
import { teamSeats, type Seat } from '../sim/world/seats.ts';
import { placesInTeam } from '../sim/world/sides.ts';
import { lastFlown, partnersOf } from '../sim/world/fleets.ts';
import { returningCrew } from '../sim/gates/phoenix.ts';
import type { AmbushPlan } from '../sim/world/plans.ts';
import type { ConvoyPlan } from '../sim/world/plans.ts';
import type { TugPlan } from '../sim/world/plans.ts';
import { lookOf } from '../sim/missions/ward.ts';
import { type WardPlan } from '../sim/world/plans.ts';
import type { HoldOut } from '../sim/world/plans.ts';
import type { PhoenixPlan } from '../sim/world/plans.ts';
import {
  borrowed,
  both,
  fail,
  guardsNow,
  loseTo,
  nothing,
  oddityOf,
  questsHere,
  questsOf,
  type QuestState,
  stepOf,
  winQuest,
} from './quests.ts';
import { isHome, wonAt } from './factions.ts';
import { settleTrial } from './vault.ts';
import { betterAce, SCAVENGERS } from './last-ark.ts';
import { captainsShip, duelOf, settleDuel } from './rival.ts';
import {
  fightOf,
  shipsLost,
  guardsOwner,
  MOST_LAUNCHES,
  pilotOf,
  SEED_STEP,
  type Campaign,
  type Cause,
  type FleetShip,
  type Outcome,
  type Pilot,
  type Place,
} from './campaign.ts';
import type { Minefield } from '../sim/world/plans.ts';
import type { PlatformGuard } from '../sim/world/plans.ts';
import type { Ship, World } from '../sim/world/world.ts';
import { skillAbove } from '../config/skill.ts';
import type { ArkHelp } from '../fight-setup/ark-help.ts';
import { chanceOf, workingOf } from './ark-mods.ts';
import type {
  ArkModLevel,
  CampaignGuards,
  FittedShip,
  WayOutConfig,
  HazardLevel,
  PlaceGuards,
  ShipConfig,
  Skill,
} from '../config/types.ts';
import type { BattleSetting } from '../fight-setup/battle-setting.ts';

/** Sets the draw of who gets out of a ship that was lost apart from the campaign's others. */
const POD_SEED = 0x90d5;
/** The same for which beaten ship is towed home. */
const TOW_SEED = 0x70ed;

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
  /** The first of ours that is lost comes back. Not in a duel, either. */
  phoenix?: PhoenixPlan;
  /** The ark can help, if it has any of the parts for that. Not in a duel of a quest's. */
  help?: ArkHelp;
}

/** The option of a place that a battle is about. `caught`: they came upon the ark, and not the ark upon them. */
interface FoughtAt {
  place: Place;
  option: number;
  caught: boolean;
}

/** The place that a battle is about, and which of its options. Null for the flagship and for a quest. */
function foughtAt(c: Campaign, cause: Cause): FoughtAt | null {
  if (cause === 'flagship' || 'quest' in cause) return null;
  if ('option' in cause) return { place: c.placeAt(c.state.ark)!, option: cause.option, caught: false };
  const place = c.state.places.find((p) => p.goal && sameHex(p, cause.caughtBy))!;
  return { place, option: fightOf(place), caught: true };
}

/** The quest that a battle is for, if it is for one. */
function questOf(c: Campaign, cause: Cause): QuestState | null {
  return typeof cause === 'object' && 'quest' in cause ? questsOf(c).find((q) => q.id === cause.quest)! : null;
}

/** What the config says of those who guard this option. */
const guardsAt = (c: Campaign, { place, option }: Pick<FoughtAt, 'place' | 'option'>): PlaceGuards =>
  c.kindOf(place).options[option].guards!;

/** Whoever guards an option of a place now guards those with the same guards too. */
export function shareGuards(c: Campaign, place: Place, option: number): void {
  const { options } = c.kindOf(place),
    those = guardsOwner(options, option);
  options.forEach((_, i) => {
    if (guardsOwner(options, i) === those) place.guards[i] = place.guards[option];
  });
}

/** The ship of the rival captain whom a battle is with, if it is with one. */
const captainFought = (c: Campaign, { place, option }: FoughtAt): FittedShip | null =>
  duelOf(c, place) === option ? captainsShip(c, place) : null;

/** The ships that have caught the ark and have to be fought now. */
export function caughtBy(c: Campaign): Place | null {
  const { battle } = c.state;
  return battle && typeof battle === 'object' && 'caughtBy' in battle ? foughtAt(c, battle)!.place : null;
}

/** Who the battle that is on is with, if they aren't the Dominion's: the name. True if they are. */
export function foeName(c: Campaign): string | true {
  const { battle } = c.state,
    at = battle && foughtAt(c, battle),
    quest = battle && questOf(c, battle);
  if (quest) return stepOf(c, quest).fight!.foe || true;
  if (!at) return true;
  if (at.place.after || captainFought(c, at) || c.isTrial(at.place, at.option)) return at.place.name;
  return c.kindOf(at.place).insteadOf === undefined ? true : SCAVENGERS;
}

/** What the ark can do in a battle, if it has the mods for anything. */
function helpOf(c: Campaign, theirs: readonly FittedShip[]): ArkHelp | undefined {
  // (Codes are for nobody where there is no enemy but the flagship.)
  const all = workingOf(c)
      .flatMap((m) => m.help ?? [])
      .filter((h) => h.kind !== 'turncoat' || theirs.some((s) => !s.flagship)),
    { volley } = c.rules.help,
    calls: ArkHelp['calls'] = {};
  for (const { kind, calls: n } of all) calls[kind] = (calls[kind] ?? 0) + n;
  const damage = all.reduce((n, h) => n * (h.kind === 'volley' ? (h.damage ?? 1) : 1), volley.damage);
  return all.length
    ? {
        ...c.rules.help,
        volley: { ...volley, damage },
        calls,
        ...(all.some((h) => h.forLosses) ? { avenges: true } : {}),
        ...(all.some((h) => h.energy) ? { energy: true } : {}),
      }
    : undefined;
}

/** The part of their crew that the first ships of a place start with, as the ark comes upon them. Undefined if they know that it is about, or it has nothing for that. */
export function surprise(c: Campaign, place: Place, option: number): number | undefined {
  const share = Math.min(1, ...workingOf(c).map((m) => m.surprise ?? 1));
  return share < 1 &&
    !c.state.trail &&
    !c.hunted &&
    !c.kindOf(place).moves &&
    duelOf(c, place) !== option &&
    !c.isTrial(place, option)
    ? share
    : undefined;
}

/** How the ark's next ships come in: sooner, or safer. */
const gatesOf = (mods: readonly ArkModLevel[]): Pick<Seat, 'prompt' | 'guardSeconds'> => {
  const guards = mods.flatMap((m) => m.guardSeconds ?? []);
  return {
    ...(mods.some((m) => m.atOnce) ? { prompt: true } : {}),
    ...(guards.length ? { guardSeconds: Math.max(...guards) } : {}),
  };
};

/** What a battle is about: an option of a place or a quest, or neither if it is against the flagship. */
interface Subject {
  at: FoughtAt | null;
  quest: QuestState | null;
  /** What the config says of those to beat. */
  guards: CampaignGuards & Pick<PlaceGuards, 'convoy' | 'multiply'>;
  /** One ship of ours flies it by itself: nobody helps it. */
  alone: boolean;
  /** It is won by lasting so long. */
  lasts: CampaignGuards['holdOut'] | null;
  /** Ours have a ship to protect until then. */
  protects: boolean;
}

function subjectOf(c: Campaign, cause: Cause): Subject {
  const at = foughtAt(c, cause),
    quest = questOf(c, cause),
    guards: Subject['guards'] = at
      ? guardsAt(c, at)
      : { ...(quest ? guardsNow(c, quest) : c.rules.flagship.escorts), convoy: undefined, multiply: undefined };
  const lasts = guards.holdOut && !guards.convoy ? guards.holdOut : null;
  return {
    at,
    quest,
    guards,
    alone: quest ? !!stepOf(c, quest).fight!.fly : !!at && c.isDuel(at.place, at.option),
    lasts,
    protects: !!guards.ward && !!lasts?.toTheEnd && !!quest,
  };
}

/** The battle that is on, as it starts: the same however often it is asked for, so a page that is loaded again can't change it. */
export function battleOf(c: Campaign): CampaignBattle | null {
  const { battle, seed, battles } = c.state;
  if (!battle) return null;
  const subject = subjectOf(c, battle),
    { regen = 1, hazards = subject.guards.hazards, ambush: inWait = false, ...setting } = settingOf(c, subject);
  const changed = changedBy(c, regen),
    teamFleets = [ourShips(c, subject), theirShips(c, subject)].map((ships) => ships.map(changed)),
    rebels = battle === 'flagship' ? c.shipsOf(c.rebels).map(changed) : [];
  const ambushed = liesInWait(subject, inWait),
    help = subject.alone ? undefined : helpOf(c, teamFleets[1]);
  return {
    seats: [
      ...startingSeats(c, subject, teamFleets, ambushed),
      ...calledSeats(c, subject, teamFleets, help),
      ...rebelSeats(c, rebels),
    ],
    teamFleets,
    hazards,
    seed: (seed + battles * SEED_STEP) >>> 0,
    ...(Object.keys(setting).length ? { setting } : {}),
    ...specialRules(c, subject, ambushed),
    ...(help ? { help } : {}),
  };
}

/** What the terrain and an odd rule make of the arena, on top of what the battle itself asks for. */
function settingOf(c: Campaign, { at, guards, protects }: Subject): Campaign['setting'] & BattleSetting {
  // (The battle for a planet is round a planet, not whatever is in the middle elsewhere, unless there is a star beside it. So is one to protect a ship: a star's flares would hide what is marked.)
  const roundPlanet = protects || (at && c.kindOf(at.place).look === 'planet');
  return {
    ...(roundPlanet ? { body: 'planet' as const } : {}),
    ...guards.setting,
    ...c.setting,
    ...oddityOf(c)?.setting,
  };
}

/** What the terrain, by how fast energy comes back in it, and an odd rule make of every ship on both sides. */
function changedBy(c: Campaign, regen: number): (ship: FittedShip) => FittedShip {
  const odd = oddityOf(c)?.multiply,
    changes = [...(regen === 1 ? [] : [{ regen }]), ...(odd ? [odd] : [])];
  return (ship) => changes.reduce(upgraded, ship);
}

/** The ships that ours have in a battle: the fleet, its first ship alone, or one that is borrowed. */
function ourShips(c: Campaign, { at, quest, alone }: Subject): FittedShip[] {
  if (at && c.isTrial(at.place, at.option)) return c.shipsOf(at.place.guards[at.option]);
  if (quest && stepOf(c, quest).fight!.fly === 'ship') return [borrowed(c, quest)];
  const fleet = c.state.fleet.map((s) => ({ ...c.builtAs(s), aboard: s.crew }));
  return alone ? fleet.slice(0, 1) : fleet;
}

/** The ships that ours are up against. */
function theirShips(c: Campaign, { at, quest, guards: { multiply } }: Subject): FittedShip[] {
  if (quest) {
    const own = stepOf(c, quest).fight!.ship ? [c.builtOf(quest.ship!)] : [];
    return [...own, ...c.shipsOf(quest.guards!)];
  }
  if (!at) return [c.flagship, ...c.shipsOf(c.escorts)];
  const captain = captainFought(c, at);
  return (captain ? [captain] : c.shipsOf(at.place.guards[at.option]))
    .map((s): FittedShip => (multiply ? upgraded(s, multiply) : s))
    .map((s, i) => withCrew(s, crewShare(c, at, i)));
}

/** How much of its crew the ship with this place among the guards starts with: less if a quest has weakened them, or if it is one of the first and the ark takes them by surprise. */
function crewShare(c: Campaign, { place, option, caught }: FoughtAt, i: number): number {
  if (c.isTrial(place, option)) return 1;
  const isFirst = i < c.enemyLaunches(c.state.ark),
    surprised = isFirst && !caught ? surprise(c, place, option) : undefined;
  return Math.min(place.weak ?? 1, surprised || 1);
}
const withCrew = (ship: FittedShip, share: number): FittedShip =>
  share < 1 ? { ...ship, aboard: Math.ceil(ship.crew * share) } : ship;

/** Do their ships lie in wait? One twist at a time: what the place itself has comes before the ambush that the terrain makes of a battle (`inWait`). */
function liesInWait({ at, guards, alone }: Subject, inWait: boolean): boolean {
  const { platforms, mines, ambush = inWait && !!at && !alone && !platforms && !mines } = guards;
  return ambush && !guards.convoy && !guards.holdOut && !guards.tug;
}

const theirSkill = (c: Campaign, { guards }: Subject): Skill => skillAbove(guards.skill, c.difficulty.enemySkill);

/** The seats of those who fight from the start, on both sides, and of theirs who come in by themselves a little later. */
function startingSeats(
  c: Campaign,
  subject: Subject,
  teamFleets: readonly FittedShip[][],
  ambushed: boolean,
): CampaignBattle['seats'] {
  const theirLaunches = subject.at || subject.quest ? c.enemyLaunches(c.state.ark) : MOST_LAUNCHES,
    sides = [c.launches, theirLaunches].flatMap((most, side) => teamFleets[side].slice(0, most).map(() => side));
  const places = placesInTeam(sides),
    gates = gatesOf(workingOf(c)),
    skill = theirSkill(c, subject);
  return teamSeats(teamFleets, sides).map((seat, i) =>
    seat.side
      ? { ...seat, skill, ...arrivalOf(c, subject, ambushed, places[i]) }
      : { ...seat, ...gates, skill: 'normal' },
  );
}

/** When their ship with this place among those of the start comes in. One kind of late arrival at most: the first ships of whoever comes one by one, or of an ambush. */
function arrivalOf(c: Campaign, { lasts }: Subject, ambushed: boolean, place: number): Pick<Seat, 'arrives'> {
  if (lasts) return { arrives: lasts.first + lasts.every * place };
  return ambushed ? { arrives: c.rules.ambushes.after } : {};
}

/** Empty seats for the ships that the ark can call: of ours that wait for their turn, and of theirs who come over. */
function calledSeats(
  c: Campaign,
  subject: Subject,
  [ours, theirs]: readonly FittedShip[][],
  help: ArkHelp | undefined,
): CampaignBattle['seats'] {
  const { reserve = 0, turncoat = 0 } = help?.calls ?? {},
    gates = gatesOf(workingOf(c)),
    skill = theirSkill(c, subject); // (who comes over flies as well as before)
  return [
    ...ours
      .slice(c.launches, c.launches + reserve)
      .map((ship) => ({ ship, ...gates, side: 0, skill: 'normal' as const, empty: true })),
    ...Array.from({ length: turncoat }, () => ({ ship: theirs[0], side: 0, skill, empty: true, turncoat: true })),
  ];
}

/** The seat of the rebels, if there are any: one at a time, or they win it by themselves. */
function rebelSeats(c: Campaign, rebels: readonly FittedShip[]): CampaignBattle['seats'] {
  const { crew: share = 1, skill = 'normal' } = c.changes.find((one) => one.rebels)?.rebels ?? {};
  const [ship, ...reserves] = rebels.map((s) => ({ ...s, aboard: Math.ceil(s.crew * share) }));
  return ship ? [{ ship, reserves, side: 0, skill, joins: true }] : [];
}

/** What else there is in a battle than two fleets: platforms, mines, something to stop, tow or protect, and ways out and back in. */
function specialRules(
  c: Campaign,
  { at, quest, guards, alone, lasts, protects }: Subject,
  ambushed: boolean,
): Partial<CampaignBattle> {
  const { platforms, mines, convoy, tug } = guards,
    { rules } = c,
    phoenix = alone ? 0 : Math.max(0, ...workingOf(c).map((m) => m.phoenix ?? 0));
  // (Nobody leaves a duel with a captain, as its loser goes over to the winner, nor a trial, where nothing is at stake.)
  const mayLeave = !at || !(captainFought(c, at) || c.isTrial(at.place, at.option));
  return {
    ...(platforms ? { platforms: { side: 1, count: platforms, spec: rules.platforms } } : {}),
    ...(mines ? { mines: { count: mines, spec: rules.mines } } : {}),
    ...(convoy ? { convoy: { side: 1, count: convoy.transports, spec: rules.convoys } } : {}),
    ...(lasts ? { holdOut: { side: 0, seconds: lasts.seconds, ...(lasts.toTheEnd ? { toTheEnd: true } : {}) } } : {}),
    ...(tug && !convoy && !guards.holdOut
      ? { tug: { side: 0, spec: rules.tugs, ...(tug.falls && quest ? { falls: true } : {}) } }
      : {}),
    ...(protects ? { ward: { side: 0, spec: rules.wards, look: lookOf(wardShip(c)) } } : {}),
    ...(ambushed ? { ambush: { side: 1, spec: rules.ambushes } } : {}),
    ...(mayLeave ? { wayOut: rules.retreat } : {}),
    ...(phoenix ? { phoenix: { side: 0, crewShare: phoenix } } : {}),
  };
}
/** The ship that one to protect looks like. */
const wardShip = (c: Campaign): ShipConfig => c.ships.find((s) => s.id === c.rules.wards.ship) ?? c.ships[0];

// ---------------------------------------------------------------- what comes of it

/** How many ships of a side came into a battle: one that is lost only brings in the next after a while. */
export const flewIn = (world: World, side: number): number => 1 + lastFlown(fleetOf(world, side));
/** The ships of a side in this battle, but for those of rebels who joined in. */
const fleetOf = (world: World, side: number): Ship[] => partnersOf(world, world.ships.find((s) => s.side === side)!);
/** The rebels (ids) that weren't destroyed in this battle. */
export const rebelsLeft = (world: World): string[] =>
  world.ships
    .flatMap((s, i) =>
      world.seats[i].joins
        ? world.fleets[i].filter((_, k) => k > s.nth || (k === s.nth && (s.alive || s.flewOff || s.onCall)))
        : [],
    )
    .map((s) => s.id);

/** How a battle went, as `Campaign.settle` takes it. */
export const howItWent = (world: World): Parameters<Campaign['settle']> => [
  [crewLeft(world, 0), crewLeft(world, 1)],
  flewIn(world, 0),
  world.held && (world.towedBy ?? 0) === 0,
  world.convoys[0]?.caught,
  rebelsLeft(world),
  world.towedBy === 1,
];

/**
 * How much crew each ship of a side has left after a battle, in the order of its fleet: 0 for those that were lost, and
 * all they came with for those that never flew. Crew still out in drones fly home.
 */
export function crewLeft(world: World, side: number): number[] {
  if (!world.sides.includes(side)) return []; // (nobody was there)
  const flown = fleetOf(world, side),
    flew = flewIn(world, side);
  const fleet: readonly FittedShip[] = world.fleets[world.ships.indexOf(flown[0])];
  return fleet.map((cfg, nth) => {
    if (nth >= flew) return cfg.aboard ?? cfg.crew;
    if (world.phoenix && flown.some((s) => s.nth === nth && s.returns)) return returningCrew(cfg, world.phoenix); // (it was still on its way back)
    const ship = flown.find((s) => s.nth === nth && (s.alive || s.flewOff));
    if (!ship) return 0;
    const out = world.drones
      .filter((d) => d.alive && d.owner === ship && d.ab.crewFromShip)
      .reduce((sum, d) => sum + Math.max(0, Math.round(d.crew)), 0);
    return Math.min(ship.crewMax, Math.max(1, ship.crew + out));
  });
}

/** What is left after a battle, however it ended. */
interface Aftermath {
  /** Who of the fleet came home, and how. */
  home: ReturnType<typeof comeHome>;
  /** Their ships (ids) that were beaten. */
  beaten: string[];
  /** What the ark's mods got out of those. */
  spoils: Outcome | null;
}

/** What came of the battle that is on, which is over: see `Campaign.settle`. */
export function settled(
  c: Campaign,
  [ours, theirs]: readonly (readonly number[])[],
  flew: number,
  held: boolean,
  stopped: number,
  rebels: string[],
  taken: boolean,
): Outcome {
  const { state } = c,
    cause = state.battle;
  if (!cause) throw new Error('There is no battle to settle.');
  const quest = questOf(c, cause);
  delete state.odd;
  if (quest) return settleQuest(c, quest, ours, theirs, flew, held);
  state.battle = null;
  const at = foughtAt(c, cause);
  if (at && c.isTrial(at.place, at.option)) return settleVault(c, at, ours[0] > 0, theirs[0] > 0);
  const { fallen } = state,
    won = isWon(c, at, theirs, held, stopped),
    home = comeHome(c, ours, flew, won),
    beaten = beatenOf(c, at, theirs),
    spoils = mayTakeSpoils(c, at, theirs) ? takeSpoils(c, beaten, won) : null,
    after: Aftermath = { home, beaten, spoils };
  if (!at) return settleFlagship(c, theirs, rebels, after);
  if (captainFought(c, at)) return settleCaptain(c, at.place, [ours[0], theirs[0]], fallen, after);
  if (taken) return loseWreck(c, at.place, after);
  const guards = at.place.guards[at.option];
  thinGuards(c, at, theirs, held, stopped);
  return isPlaceLost(c, at, held, stopped)
    ? losePlace(c, at, after)
    : winPlace(c, at, guards, { held, stopped }, after);
}

/** Have ours beaten everybody, held out, or stopped some of a convoy? */
function isWon(c: Campaign, at: FoughtAt | null, theirs: readonly number[], held: boolean, stopped: number): boolean {
  if (at && guardsAt(c, at).convoy) return held && stopped > 0;
  return held || theirs.every((n) => !(n > 0));
}

/** Their ships (ids) that have nobody left aboard, but for the flagship. */
function beatenOf(c: Campaign, at: FoughtAt | null, theirs: readonly number[]): string[] {
  const ships = at ? at.place.guards[at.option] : c.escorts,
    crew = at ? theirs : theirs.slice(1);
  return ships.filter((_, i) => !(crew[i] > 0));
}

/** Do the ark's mods get something out of this battle? (The ship of a captain goes over to the player by itself, and once the flagship is gone it is all over.) */
const mayTakeSpoils = (c: Campaign, at: FoughtAt | null, theirs: readonly number[]): boolean =>
  at ? !captainFought(c, at) : theirs[0] > 0;

/** Nothing is won, but for scans of the ships that were beaten. */
function nothingWon(c: Campaign, { home: { lost, rescued, ...home }, beaten, spoils }: Aftermath): Outcome {
  return both(
    { metal: 0, crew: rescued, blueprints: c.scan(beaten), lost, lostBattle: true, ...home, ...c.scanned(beaten) },
    spoils,
  )!;
}

/** The trial of a vault is over. Nothing of the ark's was in it. */
function settleVault(c: Campaign, { place, option }: FoughtAt, passed: boolean, theirsIsLeft: boolean): Outcome {
  const beaten = theirsIsLeft ? [] : place.guards[option],
    learnt = c.scan(beaten);
  return both(
    { ...nothing(), blueprints: learnt, ...c.scanned(beaten), ...(passed ? {} : { lostBattle: true }) },
    settleTrial(c, place, passed, () => c.gain(place, option, beaten)),
  )!;
}

/** The battle with the flagship is over, and maybe the campaign with it. `rebels`: those who are left (ids). */
function settleFlagship(
  c: Campaign,
  [flagship, ...escorts]: readonly number[],
  rebels: string[],
  after: Aftermath,
): Outcome {
  const { state } = c;
  // (It wins the campaign even if nobody lives to see it, or an escort does.)
  if (!(flagship > 0)) state.over = 'won';
  else if (c.hunted && !c.allShips.length) state.over = 'lost';
  else loseEscorts(c, escorts);
  if (rebels.length < c.rebels.length) state.rebels = rebels;
  if (!state.over) return both(nothingWon(c, after), shakeOff(c))!;
  // (Nobody builds anything any more once it is over.)
  const { lost, rescued, ...home } = after.home;
  return {
    metal: 0,
    crew: rescued,
    blueprints: [],
    lost,
    ...home,
    ...(state.over === 'lost' ? { lostBattle: true } : {}),
  };
}

/** The flagship goes on without those of its escorts who were in the battle and have no crew left. (Not those that stayed away.) */
function loseEscorts(c: Campaign, crew: readonly number[]): void {
  const came = c.escorts.length;
  c.state.escorts = c.state.escorts.filter((_, i) => i >= came || crew[i] > 0);
}

/** The duel with a captain is over, with this much crew left on each side. `fallen`: the best ace who was lost before it. */
function settleCaptain(
  c: Campaign,
  place: Place,
  [ours, theirs]: readonly [ours: number, theirs: number],
  fallen: Pilot | undefined,
  after: Aftermath,
): Outcome {
  const { state } = c,
    came = settleDuel(c, place, ours, theirs),
    { how } = came.rival!;
  if (how === 'lost') {
    state.wrecked!.pop();
    state.fallen = fallen;
  } // (their ship now, ace and all: nobody else finds the wreck)
  return both(
    { ...nothingWon(c, after), lostBattle: how !== 'won' },
    both(came, how === 'lost' || !state.fleet.length ? fallBack(c) : null),
  )!;
}

/** They have towed the wreck away that the battle was about. */
function loseWreck(c: Campaign, place: Place, after: Aftermath): Outcome {
  c.remove(place);
  return both({ ...nothingWon(c, after), towedOff: place.name }, c.state.fleet.length ? null : fallBack(c))!;
}

/** Only those who have crew left guard the place from now on, or nobody if ours held out. (A convoy that lost transports is off, with its escort.) */
function thinGuards(
  c: Campaign,
  { place, option }: FoughtAt,
  crew: readonly number[],
  held: boolean,
  stopped: number,
): void {
  const { convoy } = guardsAt(c, { place, option }),
    areGone = held || (convoy && stopped);
  place.guards[option] = areGone ? [] : place.guards[option].filter((_, i) => crew[i] > 0);
  shareGuards(c, place, option);
  delete place.weak; // (the next battle finds them with a full crew again)
}

/** Is there still somebody in the way at the place, or nobody of ours to go there? A convoy is lost if all of it got away. */
function isPlaceLost(c: Campaign, { place, option }: FoughtAt, held: boolean, stopped: number): boolean {
  if (guardsAt(c, { place, option }).convoy) return !held && !stopped;
  return !c.state.fleet.length || place.guards[option].length > 0;
}

/** The ark leaves the place to those who guard it. */
function losePlace(c: Campaign, at: FoughtAt, after: Aftermath): Outcome {
  const { place, option } = at,
    { convoy } = guardsAt(c, at),
    areGone = !place.guards[option].length;
  if (convoy && areGone) c.remove(place); // (nobody is left to stop the transports, or to guard them: they are off)
  // (They have what they were after, or are gone themselves.)
  const taken = areGone ? null : loseTo(c, place),
    came = withdraw(c, at);
  if (place.after && areGone) c.remove(place);
  return both(nothingWon(c, after), both(taken, came))!;
}

/** The ark has what the place gives. `guards`: those who were there (ids). */
function winPlace(
  c: Campaign,
  at: FoughtAt,
  guards: string[],
  { held, stopped }: { held: boolean; stopped: number },
  { home: { lost, rescued, ...home }, beaten, spoils }: Aftermath,
): Outcome {
  const { place, option } = at,
    { convoy } = guardsAt(c, at),
    gotAway = convoy && !stopped; // (which is nothing won)
  // (The scans first: what the place gives may be for a ship that they make a blueprint of, or another than that.)
  const learnt = c.scan(beaten),
    gained = c.gain(place, option, guards, stopped),
    retreat = convoy && !held ? withdraw(c, at) : null; // (what they stopped is won, though nobody came home)
  clearWayToQuest(c, place);
  const hasCounted = place.held && isHome(c, place),
    trust = hasCounted || gotAway ? null : wonAt(c, place);
  return both(
    {
      metal: 0,
      crew: rescued,
      blueprints: learnt,
      lost,
      ...home,
      ...(gotAway ? { lostBattle: true } : {}),
      ...c.scanned(beaten),
    },
    both(both(both(gained, trust), retreat), spoils),
  )!;
}

/** Ships that were in the way of a quest's own battle don't keep the ark from it. It goes no further all the same. */
function clearWayToQuest(c: Campaign, beaten: Place): void {
  const { state } = c;
  if (!state.acted || !c.kindOf(beaten).moves || !questsHere(c).some((q) => stepOf(c, q).fight)) return;
  state.moved += c.movesUnused;
  state.acted = false;
}

/**
 * The fleet after a battle, with this much crew left in its first ships, of which this many came in. Returns those lost (ids),
 * people who came aboard the ark, and what else there is to tell.
 */
function comeHome(
  c: Campaign,
  crew: readonly number[],
  flew: number,
  won: boolean,
): Pick<Outcome, 'lost' | 'saved' | 'scrap' | 'aces' | 'gone' | 'gotOut'> & { rescued: number } {
  const { state } = c,
    flown = state.fleet.slice(0, crew.length),
    sunk = flown.filter((_, i) => !(crew[i] > 0)),
    lost = sunk.map((s) => s.id);
  const { rescued, saved } = bringCrewHome(c, flown, crew);
  state.fleet = state.fleet.filter((s) => !sunk.includes(s));
  const scrap = salvage(c, sunk);
  if (lost.length) {
    state.shipsLost = shipsLost(state) + lost.length;
    (state.wrecked ??= []).push(...lost);
  }
  if (won) for (const s of flown.slice(0, flew)) if (!sunk.includes(s)) s.wins = (s.wins ?? 0) + 1;
  const { gone, gotOut } = loseAces(c, flown, sunk),
    aces = c.honourAll(); // (whose names are not those of the ones just lost)
  return {
    lost,
    rescued,
    ...(saved ? { saved } : {}),
    ...(scrap ? { scrap } : {}),
    ...(aces.length ? { aces } : {}),
    ...(gone.length ? { gone } : {}),
    ...(gotOut.length ? { gotOut } : {}),
  };
}

/** These ships have this much crew left. Those a ship took from others and has no place for go to the ark (`rescued`), and so do some of the dead, for its sick bay (`saved`). */
function bringCrewHome(
  c: Campaign,
  flown: readonly FleetShip[],
  crew: readonly number[],
): { rescued: number; saved: number } {
  const full = flown.map((s) => c.builtAs(s).crew),
    rescued = full.reduce((sum, most, i) => sum + Math.max(0, crew[i] - most), 0);
  const dead = flown.reduce((sum, s, i) => sum + Math.max(0, s.crew - crew[i]), 0),
    saved = Math.floor(dead * chanceOf(c, 'saves'));
  flown.forEach((s, i) => {
    s.crew = Math.min(full[i], crew[i]);
  });
  c.state.crew += rescued + saved;
  return { rescued, saved };
}

/** The ark gets a part of what these ships cost out of their wrecks, if it has the mods for that. Returns how much metal. */
function salvage(c: Campaign, sunk: readonly FleetShip[]): number {
  const cost = sunk.reduce((sum, s) => sum + c.costOf(s.id).metal, 0),
    scrap = Math.floor(cost * chanceOf(c, 'scrap'));
  c.state.metal += scrap;
  return scrap;
}

/** Some of the aces whose ship was lost get out, and wait for another. Returns the names of those who did and of those who didn't. */
function loseAces(
  c: Campaign,
  flown: readonly FleetShip[],
  sunk: readonly FleetShip[],
): { gone: string[]; gotOut: string[] } {
  const { state } = c,
    aces = sunk.filter((s) => s.name),
    getsOut = (s: FleetShip) => c.rngFor(POD_SEED + state.battles * 7 + flown.indexOf(s))() < chanceOf(c, 'pods');
  const out = aces.filter(getsOut),
    lost = aces.filter((s) => !out.includes(s)),
    gone = lost.map((s) => s.name!);
  if (out.length) (state.waiting ??= []).push(...out.map(pilotOf));
  for (const s of lost) state.fallen = betterAce(state.fallen, pilotOf(s));
  if (gone.length) (state.acesLost ??= []).push(...gone);
  return { gone, gotOut: out.map((s) => s.name!) };
}

/** What the ark's mods get out of the ships (ids) that were beaten: some of their crew, and now and then one of them after a win, if there is a dock for it. */
function takeSpoils(c: Campaign, beaten: readonly string[], won: boolean): Outcome | null {
  const { state } = c,
    joining = chanceOf(c, 'recruits'),
    recruits = beaten.reduce((sum, id) => sum + Math.floor(c.builtOf(id).crew * joining), 0),
    towed = won && beaten.length && state.fleet.length < c.ark.docks ? drawTowed(c, beaten) : undefined;
  state.crew += recruits;
  if (towed) state.fleet.push({ id: towed, crew: Math.ceil(c.bunksOf(towed) / 2) });
  return recruits || towed
    ? { ...nothing(), ...(recruits ? { recruits } : {}), ...(towed ? { joined: [towed] } : {}) }
    : null;
}

/** The ship (id) that is towed home, of those that were beaten, if one is this time. */
function drawTowed(c: Campaign, beaten: readonly string[]): string | undefined {
  const rng = c.rngFor(TOW_SEED + c.state.battles * 7);
  return rng() < chanceOf(c, 'tows') ? beaten[Math.floor(rng() * beaten.length)] : undefined;
}

/** The battle of a quest is over. If it isn't won, that was the quest. */
function settleQuest(
  c: Campaign,
  q: QuestState,
  ours: readonly number[],
  theirs: readonly number[],
  flew: number,
  held: boolean,
): Outcome {
  const { fly, ship } = stepOf(c, q).fight!,
    isBorrowed = fly === 'ship',
    beaten = [...(ship ? [q.ship!] : []), ...q.guards!].filter((_, i) => !(theirs[i] > 0)),
    won = isQuestWon(c, q, ours[0] > 0, beaten.length === theirs.length, held);
  c.state.battle = null;
  if (isBorrowed && ours[0] > 0) q.crew = Math.min(c.builtOf(q.ship!).crew, ours[0]);
  const learnt = c.scan(beaten),
    { lost, rescued, ...home } = isBorrowed ? { lost: [], rescued: 0 } : comeHome(c, ours, flew, won);
  const spoils = isBorrowed ? null : takeSpoils(c, beaten, won),
    came = won ? winQuest(c, q) : both({ ...nothing(), quests: [fail(c, q)] }, fallBack(c));
  return both(
    {
      metal: 0,
      crew: rescued,
      blueprints: learnt,
      lost,
      ...home,
      ...(won ? { won } : { lostBattle: true }),
      ...c.scanned(beaten),
    },
    both(came, spoils),
  )!;
}

/** Is the battle of a quest won? It is once all others are gone, or ours held out if that is what it asks for. A ship that is borrowed for it, or that has more rounds to fly, has to be still there. */
function isQuestWon(c: Campaign, q: QuestState, firstIsLeft: boolean, allBeaten: boolean, held: boolean): boolean {
  const { fly, rounds } = stepOf(c, q).fight!,
    { holdOut, tug } = guardsNow(c, q);
  const needsFirst = fly === 'ship' || !!rounds,
    onlyByLasting = holdOut ? holdOut.toTheEnd : tug?.falls;
  return (held || (allBeaten && !onlyByLasting)) && (firstIsLeft || !needsFirst);
}

/** The ark goes out of the way of whom it lost to: beside them if they have caught it, or else back to where it came from. */
const withdraw = (c: Campaign, { place, caught }: FoughtAt): Outcome | null =>
  caught ? getAway(c, place) : fallBack(c);

/** The ark leaves for the free hex beside it that is furthest from these ships. */
function getAway(c: Campaign, from: Hex): Outcome | null {
  const { state } = c,
    next = c
      .near(state.ark)
      .filter((h) => !c.isTaken(h))
      .sort((a, b) => hexDistance(b, from) - hexDistance(a, from))[0];
  if (next) state.from = state.ark = next;
  return c.look();
}

/** The ark leaves the flagship behind after a battle: out of its reach for a turn, if it hunts. */
function shakeOff(c: Campaign): Outcome | null {
  const { state } = c,
    back = sameHex(state.ark, state.flagship) ? fallBack(c) : null;
  return c.hunted && hexDistance(state.ark, state.flagship) < 2 ? both(back, getAway(c, state.flagship)) : back;
}

/** The ark goes back to where it came from, after a battle that wasn't won. */
function fallBack(c: Campaign): Outcome | null {
  const { state } = c,
    { from, ark } = state;
  // (If others have come there since, to the nearest free hex, away from those it lost to.)
  const back = !c.foesAt(from)
    ? from
    : c.freeHexes.sort(
        (a, b) => hexDistance(a, from) - hexDistance(b, from) || hexDistance(b, ark) - hexDistance(a, ark),
      )[0];
  state.ark = back ?? ark;
  state.from = state.ark;
  return c.look();
}
