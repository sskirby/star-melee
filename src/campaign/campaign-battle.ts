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
  type Place,
} from './campaign.ts';
import type { Minefield } from '../sim/world/plans.ts';
import type { PlatformGuard } from '../sim/world/plans.ts';
import type { Ship, World } from '../sim/world/world.ts';
import { skillAbove } from '../config/skill.ts';
import type { ArkHelp } from '../fight-setup/ark-help.ts';
import { workingOf } from './ark-mods.ts';
import type { ArkModLevel, CampaignGuards, FittedShip, WayOutConfig, HazardLevel, Skill } from '../config/types.ts';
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

/** The place that a battle is about, and which of its options. Null for the flagship and for a quest. */
function foughtAt(c: Campaign, cause: Cause): { place: Place; option: number } | null {
  if (cause === 'flagship' || 'quest' in cause) return null;
  if ('option' in cause) return { place: c.placeAt(c.state.ark)!, option: cause.option };
  const place = c.state.places.find((p) => p.goal && sameHex(p, cause.caughtBy))!;
  return { place, option: fightOf(place) };
}

/** Whoever guards an option of a place now guards those with the same guards too. */
export function shareGuards(c: Campaign, place: Place, option: number): void {
  const { options } = c.kindOf(place),
    those = guardsOwner(options, option);
  options.forEach((_, i) => {
    if (guardsOwner(options, i) === those) place.guards[i] = place.guards[option];
  });
}

/** The ship of the rival captain whom a battle is with, if it is with one. */
const captainFought = (c: Campaign, { place, option }: { place: Place; option: number }): FittedShip | null =>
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
  return quest
    ? stepOf(c, quest).fight!.foe || true
    : at && (at.place.after || captainFought(c, at) || c.isTrial(at.place, at.option))
      ? at.place.name
      : at && c.kindOf(at.place).insteadOf !== undefined
        ? SCAVENGERS
        : true;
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

/** The battle that is on, as it starts: the same however often it is asked for, so a page that is loaded again can't change it. */
export function battleOf(c: Campaign): CampaignBattle | null {
  const { battle, fleet, seed, battles } = c.state;
  if (!battle) return null;
  const at = foughtAt(c, battle),
    quest = questOf(c, battle),
    fight = quest && stepOf(c, quest).fight!,
    { convoy, multiply = undefined } = at ? c.kindOf(at.place).options[at.option].guards! : {},
    duel = !!at && c.isDuel(at.place, at.option);
  const {
    skill,
    hazards,
    platforms = 0,
    mines = 0,
    holdOut,
    ambush,
    tug,
    ward,
    setting: arena,
  }: Pick<
    CampaignGuards,
    'skill' | 'hazards' | 'platforms' | 'mines' | 'holdOut' | 'ambush' | 'tug' | 'ward' | 'setting'
  > = fight ? guardsNow(c, quest) : at ? c.kindOf(at.place).options[at.option].guards! : c.rules.flagship.escorts;
  const flown = (ships: readonly FleetShip[]): FittedShip[] => ships.map((s) => ({ ...c.builtAs(s), aboard: s.crew }));
  let mine = flown(fleet),
    theirs: FittedShip[];
  if (fight) {
    if (fight.fly) mine = fight.fly === 'ship' ? [borrowed(c, quest)] : mine.slice(0, 1);
    theirs = [...(fight.ship ? [c.builtOf(quest.ship!)] : []), ...c.shipsOf(quest.guards!)];
  } else if (at) {
    const trial = c.isTrial(at.place, at.option),
      weak = trial ? undefined : at.place.weak;
    if (trial) mine = c.shipsOf(at.place.guards[at.option]);
    else if (duel) mine = mine.slice(0, 1);
    const captain = captainFought(c, at);
    const caught = 'option' in (battle as object) ? surprise(c, at.place, at.option) : undefined,
      first = c.enemyLaunches(c.state.ark),
      shareOf = (i: number) => Math.min(weak ?? 1, (i < first && caught) || 1);
    theirs = (captain ? [captain] : c.shipsOf(at.place.guards[at.option]))
      .map((s): FittedShip => (multiply ? upgraded(s, multiply) : s))
      .map((s, i) => (shareOf(i) < 1 ? { ...s, aboard: Math.ceil(s.crew * shareOf(i)) } : s));
  } else theirs = [c.flagship, ...c.shipsOf(c.escorts)];
  const odd = oddityOf(c) ?? { multiply: undefined, setting: undefined };
  const lasts = holdOut && !convoy ? holdOut : null,
    protects = !!ward && !!lasts?.toTheEnd && !!fight;
  // (The battle for a planet is round a planet, not whatever is in the middle elsewhere, unless there is a star beside it. So is one to protect a ship: a star's flares would hide what is marked.)
  const {
    regen = 1,
    hazards: level = hazards,
    ambush: inWait = false,
    ...setting
  } = {
    ...(protects || (at && c.kindOf(at.place).look === 'planet') ? { body: 'planet' as const } : {}),
    ...arena,
    ...c.setting,
    ...odd.setting,
  };
  const changes = [...(regen === 1 ? [] : [{ regen }]), ...(odd.multiply ? [odd.multiply] : [])],
    changed = (s: FittedShip) => changes.reduce(upgraded, s),
    teamFleets = [mine, theirs].map((ships) => ships.map(changed));
  const sides = teamFleets.flatMap((ships, side) =>
    ships
      .slice(0, side ? (battle === 'flagship' ? MOST_LAUNCHES : c.enemyLaunches(c.state.ark)) : c.launches)
      .map(() => side),
  );
  // (One twist at a time: what the place itself has comes before the ambush that the terrain makes of a battle.)
  const waits = ambush ?? (inWait && !!at && !duel && !platforms && !mines),
    { ambushes } = c.rules;
  // (One kind of late arrival at most: the first ships of whoever comes one by one, or of an ambush.)
  const ambushed = waits && !convoy && !holdOut && !tug;
  const arrival = (place: number) =>
    lasts ? { arrives: lasts.first + lasts.every * place } : ambushed ? { arrives: ambushes.after } : {};
  const places = placesInTeam(sides),
    rebels = battle === 'flagship' ? c.shipsOf(c.rebels).map(changed) : [];
  const gates = gatesOf(workingOf(c));
  const seats: CampaignBattle['seats'] = teamSeats(teamFleets, sides).map((seat, i) => ({
    ...seat,
    ...(seat.side ? {} : gates),
    ...(seat.side ? { skill: skillAbove(skill, c.difficulty.enemySkill), ...arrival(places[i]) } : { skill: 'normal' }),
  }));
  const alone = !!fight?.fly || duel,
    help = alone ? undefined : helpOf(c, teamFleets[1]),
    phoenix = alone ? 0 : Math.max(0, ...workingOf(c).map((m) => m.phoenix ?? 0));
  for (const ship of teamFleets[0].slice(c.launches, c.launches + (help?.calls!.reserve ?? 0)))
    seats.push({ ship, ...gates, side: 0, skill: 'normal', empty: true });
  for (let i = 0; i < (help?.calls!.turncoat ?? 0); i++)
    seats.push({
      ship: teamFleets[1][0],
      side: 0,
      skill: skillAbove(skill, c.difficulty.enemySkill) /* (they fly as well as before) */,
      empty: true,
      turncoat: true,
    });
  const { crew: share = 1, skill: theirSkill = 'normal' } = c.changes.find((one) => one.rebels)?.rebels ?? {};
  const [rebel, ...reserves] = rebels.map((s) => ({ ...s, aboard: Math.ceil(s.crew * share) }));
  if (rebel) seats.push({ ship: rebel, reserves, side: 0, skill: theirSkill, joins: true }); // (one at a time, or they win it by themselves)
  return {
    seats,
    teamFleets,
    hazards: level,
    seed: (seed + battles * SEED_STEP) >>> 0,
    ...(Object.keys(setting).length ? { setting } : {}),
    ...(platforms ? { platforms: { side: 1, count: platforms, spec: c.rules.platforms } } : {}),
    ...(mines ? { mines: { count: mines, spec: c.rules.mines } } : {}),
    ...(convoy ? { convoy: { side: 1, count: convoy.transports, spec: c.rules.convoys } } : {}),
    ...(lasts ? { holdOut: { side: 0, seconds: lasts.seconds, ...(lasts.toTheEnd ? { toTheEnd: true } : {}) } } : {}),
    ...(tug && !convoy && !holdOut
      ? { tug: { side: 0, spec: c.rules.tugs, ...(tug.falls && fight ? { falls: true } : {}) } }
      : {}),
    ...(protects
      ? {
          ward: {
            side: 0,
            spec: c.rules.wards,
            look: lookOf(c.ships.find((s) => s.id === c.rules.wards.ship) ?? c.ships[0]),
          },
        }
      : {}),
    ...(ambushed ? { ambush: { side: 1, spec: ambushes } } : {}),
    // (Nobody leaves a duel with a captain, as its loser goes over to the winner, nor a trial, where nothing is at stake.)
    ...(at && (captainFought(c, at) || c.isTrial(at.place, at.option)) ? {} : { wayOut: c.rules.retreat }),
    ...(phoenix ? { phoenix: { side: 0, crewShare: phoenix } } : {}),
    ...(help ? { help } : {}),
  };
}

/** The quest that a battle is for, if it is for one. */
function questOf(c: Campaign, cause: Cause): QuestState | null {
  return typeof cause === 'object' && 'quest' in cause ? questsOf(c).find((q) => q.id === cause.quest)! : null;
}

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
        ? world.fleets[i].filter((_, k) => k > s.nth || (k === s.nth && (s.alive || s.left || s.onCall)))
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
    const ship = flown.find((s) => s.nth === nth && (s.alive || s.left));
    if (!ship) return 0;
    const out = world.drones
      .filter((d) => d.alive && d.owner === ship && d.ab.crewFromShip)
      .reduce((sum, d) => sum + Math.max(0, Math.round(d.crew)), 0);
    return Math.min(ship.crewMax, Math.max(1, ship.crew + out));
  });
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
  if (at && c.isTrial(at.place, at.option)) {
    const beaten = theirs[0] > 0 ? [] : at.place.guards[at.option],
      learnt = c.scan(beaten);
    return both(
      { ...nothing(), blueprints: learnt, ...c.scanned(beaten), ...(ours[0] > 0 ? {} : { lostBattle: true }) },
      settleTrial(c, at.place, ours[0] > 0, () => c.gain(at.place, at.option, beaten)),
    )!;
  }
  const { fallen } = state,
    convoy = at && c.kindOf(at.place).options[at.option].guards!.convoy,
    won = convoy ? held && stopped > 0 : held || theirs.every((n) => !(n > 0)),
    { lost, rescued, ...home } = comeHome(c, ours, flew, won);
  const beaten = (at ? at.place.guards[at.option] : c.escorts).filter((_, i) => !(theirs[at ? i : i + 1] > 0));
  // (The ship of a captain goes over to the player by itself, and once the flagship is gone it is all over.)
  const spoils = at
    ? captainFought(c, at)
      ? null
      : takeSpoils(c, beaten, won)
    : theirs[0] > 0
      ? takeSpoils(c, beaten, won)
      : null;
  /** Nothing is won, but for scans of the ships that were beaten. */
  const none = (): Outcome =>
    both(
      { metal: 0, crew: rescued, blueprints: c.scan(beaten), lost, lostBattle: true, ...home, ...c.scanned(beaten) },
      spoils,
    )!;
  const left = <T>(ships: T[], crew: readonly number[]) => ships.filter((_, i) => crew[i] > 0);
  if (cause === 'flagship') {
    const [flagship, ...escorts] = theirs;
    // (It wins the campaign even if nobody lives to see it, or an escort does.)
    if (!(flagship > 0)) state.over = 'won';
    else if (c.hunted && !c.allShips.length) state.over = 'lost';
    else {
      const { length } = c.escorts;
      state.escorts = state.escorts.filter((_, i) => i >= length || escorts[i] > 0);
    } // (not those that stayed away)
    if (rebels.length < c.rebels.length) state.rebels = rebels;
    // (Nobody builds anything any more once it is over.)
    return state.over
      ? {
          metal: 0,
          crew: rescued,
          blueprints: [],
          lost,
          ...home,
          ...(state.over === 'lost' ? { lostBattle: true } : {}),
        }
      : both(none(), shakeOff(c))!;
  }
  const { place, option } = at!,
    guards = place.guards[option];
  if (captainFought(c, at!)) {
    const came = settleDuel(c, place, ours[0], theirs[0]);
    if (came.rival!.how === 'lost') {
      state.wrecked!.pop();
      state.fallen = fallen;
    } // (their ship now, ace and all: nobody else finds the wreck)
    return both(
      { ...none(), lostBattle: came.rival!.how !== 'won' },
      both(came, came.rival!.how === 'lost' || !state.fleet.length ? fallBack(c) : null),
    )!;
  }
  if (taken) {
    c.remove(place);
    return both({ ...none(), towedOff: place.name }, state.fleet.length ? null : fallBack(c))!;
  }
  place.guards[option] = held || (convoy && stopped) ? [] : left(guards, theirs); // (a convoy that lost transports is off, with its escort)
  shareGuards(c, place, option);
  delete place.weak; // (the next battle finds them with a full crew again)
  if (convoy ? !held && !stopped : !state.fleet.length || place.guards[option].length) {
    if (convoy && !place.guards[option].length) c.remove(place); // (nobody is left to stop the transports, or to guard them: they are off)
    // (They have what they were after, or are gone themselves.)
    const taken = place.guards[option].length ? loseTo(c, place) : null,
      came = 'caughtBy' in cause ? getAway(c, place) : fallBack(c);
    if (place.after && !place.guards[option].length) c.remove(place);
    return both(none(), both(taken, came))!;
  }
  // (The scans first: what the place gives may be for a ship that they make a blueprint of, or another than that.)
  const learnt = c.scan(beaten),
    gained = c.gain(place, option, guards, stopped);
  const retreat = !convoy || held ? null : 'caughtBy' in cause ? getAway(c, place) : fallBack(c); // (what they stopped is won, though nobody came home)
  // (Ships that were in the way of a quest's own battle don't keep the ark from it. It goes no further all the same.)
  if (state.acted && c.kindOf(place).moves && questsHere(c).some((q) => stepOf(c, q).fight)) {
    state.moved += c.movesUnused;
    state.acted = false;
  }
  const trust =
    (place.held && isHome(c, place)) /* (that has counted) */ || (convoy && !stopped) /* (which is nothing won) */
      ? null
      : wonAt(c, place);
  return both(
    {
      metal: 0,
      crew: rescued,
      blueprints: learnt,
      lost,
      ...home,
      ...(convoy && !stopped ? { lostBattle: true } : {}) /* (it got away) */,
      ...c.scanned(beaten),
    },
    both(both(both(gained, trust), retreat), spoils),
  )!;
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
    mods = workingOf(c),
    flown = state.fleet.slice(0, crew.length),
    sunk = flown.filter((_, i) => !(crew[i] > 0)),
    lost = sunk.map((s) => s.id);
  // (Crew that a ship took from others and has no place for go to the ark.)
  const full = flown.map((s) => c.builtAs(s).crew),
    rescued = full.reduce((sum, most, i) => sum + Math.max(0, crew[i] - most), 0);
  const dead = flown.reduce((sum, s, i) => sum + Math.max(0, s.crew - crew[i]), 0),
    saved = Math.floor(
      dead *
        Math.min(
          1,
          mods.reduce((sum, m) => sum + (m.saves ?? 0), 0),
        ),
    );
  const fought = flown.slice(0, flew).filter((s) => !sunk.includes(s));
  flown.forEach((s, i) => {
    s.crew = Math.min(full[i], crew[i]);
  });
  state.fleet = state.fleet.filter((s) => !sunk.includes(s));
  const scrap = Math.floor(
    sunk.reduce((sum, s) => sum + c.costOf(s.id).metal, 0) *
      Math.min(
        1,
        mods.reduce((sum, m) => sum + (m.scrap ?? 0), 0),
      ),
  );
  state.crew += rescued + saved;
  state.metal += scrap;
  if (lost.length) {
    state.shipsLost = shipsLost(state) + lost.length;
    (state.wrecked ??= []).push(...lost);
  }
  if (won) for (const s of fought) s.wins = (s.wins ?? 0) + 1;
  const pods = mods.reduce((sum, m) => sum + (m.pods ?? 0), 0),
    out = sunk.filter((s) => s.name && c.rngFor(POD_SEED + state.battles * 7 + flown.indexOf(s))() < pods);
  if (out.length) (state.waiting ??= []).push(...out.map(pilotOf));
  for (const s of sunk) if (s.name && !out.includes(s)) state.fallen = betterAce(state.fallen, pilotOf(s));
  const gone = sunk.flatMap((s) => (out.includes(s) ? [] : (s.name ?? []))),
    gotOut = out.map((s) => s.name!);
  if (gone.length) (state.acesLost ??= []).push(...gone);
  const aces = c.honourAll(); // (whose names are not those of the ones just lost)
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

/** What the ark's mods get out of the ships (ids) that were beaten: some of their crew, and now and then one of them after a win, if there is a dock for it. */
function takeSpoils(c: Campaign, beaten: readonly string[], won: boolean): Outcome | null {
  const { state } = c,
    mods = workingOf(c),
    chance = (of: 'recruits' | 'tows') =>
      Math.min(
        1,
        mods.reduce((sum, m) => sum + (m[of] ?? 0), 0),
      );
  const recruits = beaten.reduce((sum, id) => sum + Math.floor(c.builtOf(id).crew * chance('recruits')), 0),
    rng = c.rngFor(TOW_SEED + state.battles * 7);
  const towed =
    won && beaten.length && rng() < chance('tows') && state.fleet.length < c.ark.docks
      ? beaten[Math.floor(rng() * beaten.length)]
      : undefined;
  state.crew += recruits;
  if (towed) state.fleet.push({ id: towed, crew: Math.ceil(c.bunksOf(towed) / 2) });
  return recruits || towed
    ? { ...nothing(), ...(recruits ? { recruits } : {}), ...(towed ? { joined: [towed] } : {}) }
    : null;
}

/** The battle of a quest is over. It is won once all others are gone, if a ship that is borrowed for it, or that has more rounds to fly, is still there. Otherwise that was the quest. */
function settleQuest(
  c: Campaign,
  q: QuestState,
  ours: readonly number[],
  theirs: readonly number[],
  flew: number,
  held: boolean,
): Outcome {
  const { state } = c,
    { fly, ship, rounds } = stepOf(c, q).fight!,
    { holdOut, tug } = guardsNow(c, q),
    borrowed = fly === 'ship';
  const beaten = [...(ship ? [q.ship!] : []), ...q.guards!].filter((_, i) => !(theirs[i] > 0));
  state.battle = null;
  if (borrowed && ours[0] > 0) q.crew = Math.min(c.builtOf(q.ship!).crew, ours[0]);
  const learnt = c.scan(beaten),
    won =
      (held || (!(holdOut ? holdOut.toTheEnd : tug?.falls) && beaten.length === theirs.length)) &&
      (!(borrowed || rounds) || ours[0] > 0);
  const { lost, rescued, ...home } = borrowed ? { lost: [], rescued: 0 } : comeHome(c, ours, flew, won);
  const spoils = borrowed ? null : takeSpoils(c, beaten, won),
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
