// What another browser says in online play, checked before anything here goes by it: a player could have changed theirs. Each check
// takes what was sent, as unknown as it came (src/online/protocol.ts), and says at its top what comes of what makes no sense in this game.
// What isn't only sent but also kept or picked is checked where it is defined: src/fight-setup/teams.ts, src/melee/goals.ts, src/match/tally.ts...

import { MAX_DELAY_TICKS } from './host-ticks.ts';
import type { FleetView, PickView, PilotInfo, Received, StartInfo } from './protocol.ts';
import { isSkill } from '../config/skill.ts';
import type { DayRun } from '../leaderboard/day.ts';
import { checkArena } from '../melee/arena-choice.ts';
import { starters } from '../sim/world/sides.ts';
import { checkTeam } from '../fight-setup/teams.ts';
import { clamp, isInt, isNum } from '../maths/util.ts';
import { cleanName } from '../settings/player-name.ts';
import type { CoopRun } from '../gauntlet/coop.ts';
import { checkGoal } from '../melee/goals.ts';
import { checkMission, OURS } from '../fight-setup/missions.ts';
import type { OnlineGame } from './online-game.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { MELEE_SEATS } from '../melee/melee-seating.ts';
import type { SideFleet } from '../melee/fleets.ts';
import type { DelayTuning, NetConfig } from '../config/types.ts';
import { RANDOM_SHIP } from '../config/reserved-ids.ts';

/** Which side each player of a melee is on, as the host sent it: 0 or 1, with someone on each and a ship of these teams' for everyone. Null if not. */
export const checkSides = (sent: unknown, teams: readonly string[][]): number[] | null =>
  Array.isArray(sent) &&
  sent.every((s) => s === 0 || s === 1) &&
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

/** A pick as another browser sent it, as far as it makes sense here: a ship or budget that doesn't is left as in `pick`, and such a team is null. */
export function checkPick(
  g: OnlineGame,
  sent: SentPick,
  pick: PlayerPick,
): { ship: string; budget: number; team: string[] | null } {
  const isShip = (id: string) => !!g.shipById(id);
  return {
    ship: typeof sent.ship === 'string' && (sent.ship === RANDOM_SHIP || isShip(sent.ship)) ? sent.ship : pick.ship,
    budget: isNum(sent.budget) ? g.seating.withinBudgets(Math.round(sent.budget)) : pick.budget,
    team: checkTeam(sent.team, isShip),
  };
}

/** Guest: the host's start message, checked; null to ignore it. */
export function checkStart(g: OnlineGame, msg: Extract<Received, { type: 'start' }>): StartInfo | null {
  const isShip = (id: string) => !!g.shipById(id);
  const melee = msg.mode === 'melee',
    most = melee ? MELEE_SEATS : 2;
  const ships = checkTeam(msg.ships, isShip, most);
  const mission = melee && msg.mission !== undefined ? checkMission(g.config.missions, msg.mission) : null;
  if (melee && msg.mission !== undefined && !mission) return null;
  const goal = melee && msg.goal !== undefined ? checkGoal(msg.goal) : undefined;
  if (goal === null) return null;
  if (!ships || ships.length < (mission ? 1 : 2)) return null;
  const { seed, delayTicks, hashEvery, countdown } = msg,
    arena = checkArena(msg.arena);
  if (!arena) return null;
  const tune = checkTuning(msg.tune);
  if (!tune) return null;
  if (!isInt(seed) || seed < 0 || seed > 0xffffffff) return null;
  if (!isInt(delayTicks) || delayTicks < 1 || delayTicks > MAX_DELAY_TICKS) return null;
  if (!isInt(hashEvery) || hashEvery < 1 || !isInt(countdown) || countdown < 0) return null;
  let teams: string[][] | null = null;
  if (melee) {
    const count = mission ? 1 : msg.sides === undefined ? ships.length : 2;
    if (!Array.isArray(msg.teams) || msg.teams.length !== count) return null;
    teams = msg.teams.map((t: unknown) => checkTeam(t, isShip)).filter((t): t is string[] => !!t);
    if (teams.length !== count) return null;
  }
  if (melee) {
    if (!Array.isArray(msg.pilots) || msg.pilots.length !== ships.length) return null;
    const pilots = msg.pilots.map(
      (p: { [K in keyof PilotInfo]?: unknown } | null): PilotInfo => ({
        name: cleanName(p?.name),
        human: p?.human !== false,
        skill: isSkill(p?.skill) ? p.skill : 'normal',
      }),
    );
    const allOurs = mission && ships.map(() => OURS);
    const sides = allOurs
      ? checkSides(allOurs, teams!)
      : msg.sides === undefined
        ? undefined
        : checkSides(msg.sides, teams!);
    if (sides === null || (sides && sides.length !== ships.length)) return null;
    return {
      seed,
      mode: 'melee',
      ships: sides ? starters(teams!, sides) : teams!.map((t) => t[0]),
      teams,
      arena,
      delayTicks,
      tune,
      hashEvery,
      countdown,
      pilots,
      ...(mission ? { mission } : sides && { sides, ...(goal && { goal }) }),
    };
  }
  if (msg.mode === 'gauntlet') {
    const { at } = msg,
      daily = msg.daily === undefined ? undefined : checkDay(msg.daily, g);
    return isInt(at) && at > 0 && daily !== null
      ? {
          seed,
          mode: 'gauntlet',
          ships: daily ? [daily.ship, daily.partner!] : ships,
          teams,
          arena,
          delayTicks,
          tune,
          hashEvery,
          countdown,
          at,
          ...(daily && { daily }),
        }
      : null;
  }
  return { seed, mode: 'duel', ships, teams, arena, delayTicks, tune, hashEvery, countdown };
}

/** More than any day has. */
const MAX_DAY_SHIPS = 100;

/** What everyone flies today in twos, as the host says, or null if it makes no sense or has ships that we haven't. */
function checkDay(sent: unknown, g: OnlineGame): DayRun | null {
  const { day, seed, ship, partner, opponents } = (sent ?? {}) as { [K in keyof DayRun]?: unknown },
    isShip = (id: unknown): id is string => typeof id === 'string' && !!g.shipById(id);
  const { today } = g.coop.daily;
  // (The day that our own page knows of, or the next: many made-up ones would push those flown out of this browser's list.)
  if (!isInt(day) || day < 0 || (today !== null && day > today + 1) || !isInt(seed) || seed < 0 || seed > 0xffffffff)
    return null;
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
    const flown = side && teamFleets ? teamFleets[side] : [ship];
    return { crewMax: Math.max(...flown.map((s) => s.crewMax ?? s.crew)) };
  });
}

/** Has both players of this run settle on what another browser named, if there is such to pick. */
export const takesOffers = (run: CoopRun, picks: unknown): boolean =>
  Array.isArray(picks) &&
  picks.length === 2 &&
  picks.every(isInt) &&
  picks.every((index, i) => index >= 0 && index < run.choices(i)) &&
  picks.every((index, i) => run.settle(i, index));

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
