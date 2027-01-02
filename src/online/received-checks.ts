// What another browser says in online play, checked before anything here goes by it: a player could have changed theirs. Each check
// takes what was sent, as unknown as it came (src/online/protocol.ts), and says at its top what comes of what makes no sense in this game.
// What isn't only sent but also kept or picked is checked where it is defined: src/fight-setup/teams.ts, src/melee/goals.ts, src/match/tally.ts...

import { MAX_DELAY_TICKS } from './host-ticks.ts';
import { type FleetView, type PickView, type PilotInfo, type Received, type StartInfo } from './protocol.ts';
import { isSkill } from '../config/skill.ts';
import type { DayRun } from '../leaderboard/day.ts';
import { checkArena } from '../melee/arena-choice.ts';
import { BLUE_TEAM, ORANGE_TEAM, OURS, type Side, starters, THEIRS } from '../sim/world/sides.ts';
import { checkTeam } from '../fight-setup/teams.ts';
import { clamp, isInt, isNum } from '../maths/util.ts';
import { cleanName } from '../settings/player-name.ts';
import type { CoopRun } from '../gauntlet/coop.ts';
import { checkGoal, LAST_TEAM, type GoalChoice } from '../melee/goals.ts';
import { checkMission, type MissionChoice } from '../fight-setup/missions.ts';
import type { OnlineGame } from './online-game.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { MELEE_SEATS } from '../melee/melee-seating.ts';
import type { SideFleet } from '../melee/fleets.ts';
import type { DelayTuning, NetConfig } from '../config/types.ts';
import { RANDOM_SHIP } from '../config/reserved-ids.ts';
import { HOST, playerNumber, type PlayerNumber, SPECTATOR } from '../config/players.ts';

/** Which side each player of a melee is on, as the host sent it: one of the two teams, with someone on each and a ship of these teams' for everyone. Null if not. */
export const checkSides = (sent: unknown, teams: readonly string[][]): Side[] | null =>
  Array.isArray(sent) &&
  sent.every((s) => s === BLUE_TEAM || s === ORANGE_TEAM) &&
  teams.every((team, side) => {
    const n = sent.filter((s) => s === side).length;
    return n > 0 && n <= team.length;
  })
    ? sent.slice()
    : null;

/** What a player picked, as another browser sent it: unchecked (checkPick). */
export interface SentPick {
  ship?: unknown;
  budget?: unknown;
  team?: unknown;
}

/** ...and as the host shows it: as unchecked. */
export type SentView = { [K in keyof PickView]?: unknown };

/** The ships of so many teams, as the host shows them, or null if they make no sense here. */
export function checkFleetView(g: OnlineGame, sent: unknown, teams: number): SideFleet[] | null {
  if (!Array.isArray(sent) || sent.length !== teams) return null;
  const fleets = sent.map((f: { [K in keyof FleetView]?: unknown } | null): SideFleet | null => {
    const team = checkTeam(f?.team, (id) => !!g.shipById(id)),
      { budget, kept } = f ?? {};
    if (!team || !isNum(budget) || !Array.isArray(kept) || !kept.every((k) => isInt(k) && k in team)) return null;
    return { team, budget: Math.round(budget), extra: 0, keep: { of: String(team), places: kept } };
  });
  return fleets.every((f) => f !== null) ? fleets : null;
}

/** The host's picker in a melee, as far as it was checked: the picks are still as they came (checkPick). */
export interface MeleeView {
  picks: SentView[];
  /** Our own seat, or SPECTATOR. */
  you: PlayerNumber;
  round: number;
  heard: number;
  /** What a melee of other sides than everyone for themselves has: its mission or its goal, the ships of the teams, and who is on which. */
  mission: MissionChoice | null;
  goal: GoalChoice;
  fleets: SideFleet[] | null;
  sides: Side[] | null;
}

/** Guest or spectator: the host's picker in a melee, or null if it makes no sense. */
export function checkMeleeView(g: OnlineGame, msg: Extract<Received, { type: 'view' }>): MeleeView | null {
  const { picks, you, round, heard } = msg;
  if (!Array.isArray(picks) || !picks.length || picks.length > MELEE_SEATS) return null;
  if (!isInt(you) || you === HOST || you < SPECTATOR || you >= picks.length) return null;
  if (!isInt(round) || !isInt(heard)) return null;
  const mission = msg.mission === undefined ? null : checkMission(g.config.missions, msg.mission);
  if (msg.mission !== undefined && !mission) return null;
  const fleets = msg.fleets === undefined ? null : checkFleetView(g, msg.fleets, mission ? 1 : 2);
  const sides =
    fleets &&
    checkSides(
      picks.map((p: SentView | null) => p?.side),
      fleets.map((f) => f.team),
    );
  if ((mission || msg.fleets !== undefined) && !sides) return null;
  const goal = msg.goal === undefined ? LAST_TEAM : checkGoal(msg.goal);
  if (!goal) return null;
  return {
    picks: picks.map((p: SentView | null) => p ?? {}),
    you: playerNumber(you),
    round,
    heard,
    mission,
    goal,
    fleets,
    sides,
  };
}

/** What makes sense of a pick that another browser sent. */
export interface CheckedPick {
  ship: string;
  budget: number;
  team: string[] | null;
}

/** A pick as another browser sent it, as far as it makes sense here: a ship or budget that doesn't is left as in `pick`, and such a team is null. */
export function checkPick(g: OnlineGame, sent: SentPick, pick: PlayerPick): CheckedPick {
  const isShip = (id: string) => !!g.shipById(id);
  return {
    ship: typeof sent.ship === 'string' && (sent.ship === RANDOM_SHIP || isShip(sent.ship)) ? sent.ship : pick.ship,
    budget: isNum(sent.budget) ? g.seating.withinBudgets(Math.round(sent.budget)) : pick.budget,
    team: checkTeam(sent.team, isShip),
  };
}

type SentStart = Extract<Received, { type: 'start' }>;

/** Guest: the host's start message, checked; null to ignore it. */
export function checkStart(g: OnlineGame, msg: SentStart): StartInfo | null {
  const { seed, mode } = msg,
    rules = checkRules(msg);
  if (!isSeed(seed) || !rules) return null;
  if (mode === 'melee') return checkMeleeStart(g, msg, seed, rules);
  const ships = checkTeam(msg.ships, (id) => !!g.shipById(id), 2);
  if (!ships || ships.length < 2) return null;
  if (mode !== 'gauntlet') return { seed, mode: 'duel', ships, teams: null, ...rules };
  const { at } = msg,
    daily = msg.daily === undefined ? undefined : checkDay(msg.daily, g);
  if (!isInt(at) || at <= 0 || daily === null) return null;
  return {
    seed,
    mode: 'gauntlet',
    ships: daily ? [daily.ship, daily.partner!] : ships,
    teams: null,
    ...rules,
    at,
    ...(daily && { daily }),
  };
}

/** What a match of any mode is played by: its arena, and how its ticks go. */
type StartRules = Pick<StartInfo, 'arena' | 'delayTicks' | 'tune' | 'hashEvery' | 'countdown'>;

function checkRules(msg: SentStart): StartRules | null {
  const { delayTicks, hashEvery, countdown } = msg,
    arena = checkArena(msg.arena),
    tune = checkTuning(msg.tune);
  if (!arena || !tune) return null;
  if (!isInt(delayTicks) || delayTicks < 1 || delayTicks > MAX_DELAY_TICKS) return null;
  if (!isInt(hashEvery) || hashEvery < 1 || !isInt(countdown) || countdown < 0) return null;
  return { arena, delayTicks, tune, hashEvery, countdown };
}

const isSeed = (v: unknown): v is number => isInt(v) && v >= 0 && v <= 0xffffffff;

/** A melee: everyone for themselves, two teams with a goal, or one team with a mission. */
function checkMeleeStart(g: OnlineGame, msg: SentStart, seed: number, rules: StartRules): StartInfo | null {
  const isShip = (id: string) => !!g.shipById(id);
  const mission = msg.mission === undefined ? null : checkMission(g.config.missions, msg.mission),
    goal = msg.goal === undefined ? undefined : checkGoal(msg.goal);
  if ((msg.mission !== undefined && !mission) || goal === null) return null;
  const ships = checkTeam(msg.ships, isShip, MELEE_SEATS);
  if (!ships || ships.length < (mission ? 1 : 2)) return null;
  const sentSides = mission ? ships.map(() => OURS) : msg.sides,
    withoutMission = sentSides === undefined ? ships.length : 2,
    teamCount = mission ? 1 : withoutMission,
    teams = checkTeams(msg.teams, isShip, teamCount),
    pilots = checkPilots(msg.pilots, ships.length);
  if (!teams || !pilots) return null;
  const sides = sentSides === undefined ? undefined : checkSides(sentSides, teams);
  if (sides === null || (sides && sides.length !== ships.length)) return null;
  return {
    seed,
    mode: 'melee',
    ships: sides ? starters(teams, sides) : teams.map((t) => t[0]),
    teams,
    ...rules,
    pilots,
    ...(mission ? { mission } : sides && { sides, ...(goal && { goal }) }),
  };
}

/** So many teams of ships that we have, or null. */
function checkTeams(sent: unknown, isShip: (id: string) => boolean, count: number): string[][] | null {
  if (!Array.isArray(sent) || sent.length !== count) return null;
  const teams = sent.map((team: unknown) => checkTeam(team, isShip));
  return teams.every((team) => team !== null) ? teams : null;
}

/** Who flies each of so many ships, or null if it says nothing of some. */
function checkPilots(sent: unknown, count: number): PilotInfo[] | null {
  if (!Array.isArray(sent) || sent.length !== count) return null;
  return sent.map(
    (p: { [K in keyof PilotInfo]?: unknown } | null): PilotInfo => ({
      name: cleanName(p?.name),
      human: p?.human !== false,
      skill: isSkill(p?.skill) ? p.skill : 'normal',
    }),
  );
}

/** More than any day has. */
const MAX_DAY_SHIPS = 100;

/** What everyone flies today in twos, as the host says, or null if it makes no sense or has ships that we haven't. */
function checkDay(sent: unknown, g: OnlineGame): DayRun | null {
  const { day, seed, ship, partner, opponents } = (sent ?? {}) as { [K in keyof DayRun]?: unknown },
    isShip = (id: unknown): id is string => typeof id === 'string' && !!g.shipById(id);
  const { today } = g.coop.daily;
  // (The day that our own page knows of, or the next: many made-up ones would push those flown out of this browser's list.)
  if (!isInt(day) || day < 0 || (today !== null && day > today + 1) || !isSeed(seed)) return null;
  if (!isShip(ship) || !isShip(partner)) return null;
  // (A tweaked gauntlet may have more or fewer fights than the day: CoopRun flies as many as there are both of.)
  if (!Array.isArray(opponents) || !opponents.length || opponents.length % 2 || opponents.length > MAX_DAY_SHIPS)
    return null;
  if (!opponents.every(isShip)) return null;
  return { day, seed, ship, partner, opponents };
}

/** The most that each ship in this run's next fight can have left of its crew, whichever of its side's it is by then. */
export function limitsOf({ start: { seats, teamFleets } }: CoopRun): { crewMax: number }[] {
  return seats.map(({ ship, side }) => {
    const flown = side === THEIRS && teamFleets ? teamFleets[side] : [ship];
    return { crewMax: Math.max(...flown.map((s) => s.crewMax ?? s.crew)) };
  });
}

/** Has both players of this run settle on what another browser named, if there is such to pick. */
export const takesOffers = (run: CoopRun, picks: unknown): boolean =>
  Array.isArray(picks) &&
  picks.length === 2 &&
  picks.every(isInt) &&
  picks.every((index, i) => index >= 0 && index < run.choices(playerNumber(i))) &&
  picks.every((index, i) => run.settle(playerNumber(i), index));

/** The highest number the guest takes for an input delay setting. */
const MAX_TUNING = 60_000;

/** Host: the input delay settings a start carries to the guest (StartInfo.tune), within what checkTuning takes. */
export function pickTuning({
  adaptiveDelay,
  minInputDelayMs,
  maxInputDelayMs,
  delayMarginMs,
  delayWindowSeconds,
}: NetConfig): DelayTuning {
  const within = (v: number) => clamp(v, 0, MAX_TUNING);
  return {
    adaptiveDelay,
    minInputDelayMs: within(minInputDelayMs),
    maxInputDelayMs: within(maxInputDelayMs),
    delayMarginMs: within(delayMarginMs),
    delayWindowSeconds: within(delayWindowSeconds),
  };
}

/** Guest: the host's input delay settings, checked; null if they are not sensible numbers. */
function checkTuning(t: unknown): DelayTuning | null {
  if (!t || typeof t !== 'object') return null;
  const { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = t as Record<
    string,
    unknown
  >;
  const ms = [minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds];
  if (typeof adaptiveDelay !== 'boolean' || !ms.every((v) => isNum(v) && v >= 0 && v <= MAX_TUNING)) return null;
  return { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } as DelayTuning;
}
