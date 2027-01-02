// The menu choices this browser remembers between visits: the arena (its hazards and its special rule), and for local play the
// mode, the seats of a melee and what they may spend, and each player's ship, how their ship list is sorted, whether a person or the computer flies it or it is a target, and how well the computer does. Read and written
// here; the MatchFlow (match-flow.ts) and the Game (main.ts) say when, and check them against the config. Nothing of
// that is remembered from the menu of an online game, and neither is an arena the other player picks there.
// Also the player's name, the best runs of the gauntlet and of the last days' daily runs, what each ship has come to in it, whether this browser has been here before, whether an iPhone player has closed the hint about the home screen, the online seat this browser last had,
// and the room that a host whose page reloads opens again, with the fight that was on in it.
//
// localStorage may be blocked or hold anything (private mode, an older version of the game), so
// everything read is checked, and whatever doesn't fit is left out.

import { checkArena, USUAL_ARENA, type ArenaChoice } from '../melee/arena-choice.ts';
import { checkCustom, NORMAL_CUSTOM, type CustomHazards } from '../sim/world/custom-hazards.ts';
import { isSkill } from '../config/skill.ts';
import type { Skill } from '../config/types.ts';
import { isShipSort } from '../melee/ship-sort.ts';
import { DAYS_KEPT } from '../leaderboard/day.ts';
import { parseCoopRuns, withCoopRun, type CoopRecord } from '../gauntlet/coop.ts';
import { parseRuns, withRun, type RunRecord } from '../gauntlet/gauntlet.ts';
import { mergedRecords, parseShipRecords, withRuns, type ShipRecords } from '../gauntlet/ship-records.ts';
import { checkGoal } from '../melee/goals.ts';
import { withShipIdsOfNow } from '../config/old-ship-ids.ts';
import { isMode, type Mode } from '../config/modes.ts';
import { cleanName } from '../settings/player-name.ts';
import { parseList } from '../browser/saved-list.ts';
import { isOurs, keep, readKept } from '../browser/storage.ts';
import type { MeleeChoices, SeatChoice } from '../melee/melee-seating.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { newId } from '../maths/util.ts';
import { BLUE_TEAM, ORANGE_TEAM } from '../sim/world/sides.ts';

const ARENA_KEY = 'starMelee.arena';
/** Where the hazard level was kept, before there was more to pick for the arena. */
const HAZARD_KEY = 'starMelee.hazards';
const LOCAL_KEY = 'starMelee.picks';
const VISITED_KEY = 'starMelee.visited';
const NAME_KEY = 'starMelee.name';
const PARTNER_NAME_KEY = 'starMelee.partnerName';
const RUNS_KEY = 'starMelee.gauntlet';
const SHIP_RECORDS_KEY = 'starMelee.gauntletShips';
const COOP_RUNS_KEY = 'starMelee.coopRuns';
const DAY_RUNS_KEY = 'starMelee.dayRuns',
  COOP_DAY_RUNS_KEY = 'starMelee.coopDayRuns';
const HOME_HINT_KEY = 'starMelee.homeScreenHint';
/** In the tab's own storage, which a reload keeps, and in the browser's, for a tab that was closed: another tab may play in another room. */
const SEAT_KEY = 'starMelee.seat';

/** What was saved as this text: anything, or null if it is none of ours. */
function parsed(text: string | null): any {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
}

/** What is remembered of one player's column of the menu. */
export type PlayerChoice = Pick<PlayerPick, 'ship' | 'human' | 'target' | 'skill' | 'sort'>;
/** The local choices: all of them as the menu has them, but perhaps only some as read back. */
export interface LocalChoices extends MeleeChoices {
  mode?: Mode;
  /** The sides last picked on the melee's tab weren't a duel. (`mode` says so too, but not while the menu is on another tab.) */
  melee?: boolean;
  /** In the gauntlet, today's run rather than a ship of the player's own. */
  today?: boolean;
  /** In the gauntlet, two players side by side (src/gauntlet/coop.ts). */
  together?: boolean;
  /** ...of whom the second is a computer. */
  wingman?: boolean;
  /** ...and how well it flies. */
  wingmanSkill?: Skill;
  players: Partial<PlayerChoice>[];
}

/** The arena this browser last picked (the usual one the first time), and the hazards it last picked one by one, which are kept while a level is picked. */
export function loadArena(): { arena: ArenaChoice; custom: CustomHazards } {
  const saved = parsed(readKept(ARENA_KEY));
  return {
    arena: checkArena(saved) ?? checkArena({ hazards: readKept(HAZARD_KEY) }) ?? { ...USUAL_ARENA },
    custom: checkCustom(saved?.custom) ?? { ...NORMAL_CUSTOM },
  };
}

export function saveArena(arena: ArenaChoice, custom: CustomHazards): void {
  keep(ARENA_KEY, JSON.stringify({ ...arena, custom }));
}

/** The name this browser's player gave themselves, or '' if none. */
export const loadName = (): string => cleanName(readKept(NAME_KEY));

export function saveName(name: string): void {
  keep(NAME_KEY, name);
}

/** The name of whoever flies the gauntlet as player 2 at this keyboard, or '' if none. */
export const loadPartnerName = (): string => cleanName(readKept(PARTNER_NAME_KEY));

export function savePartnerName(name: string): void {
  keep(PARTNER_NAME_KEY, name);
}

/** The best runs of the gauntlet played in this browser, best first. */
export const loadBestRuns = (): RunRecord[] => parseRuns(readKept(RUNS_KEY));

/** The list as it is once this run is in it, which is saved. (Read afresh: another tab may have played too.) `known`: the list as the page has it, for when nothing can be read. */
export function saveBestRun(run: RunRecord, known: readonly RunRecord[]): RunRecord[] {
  const runs = withRun([...known, ...loadBestRuns()].reduce<RunRecord[]>(withRun, []), run);
  keep(RUNS_KEY, JSON.stringify(runs));
  return runs;
}

/** What each ship has come to in the gauntlet, in this browser. The runs still in the lists count too: they may be from before the records were kept. */
export const loadShipRecords = (): ShipRecords =>
  withRuns(parseShipRecords(readKept(SHIP_RECORDS_KEY)), [...loadBestRuns(), ...loadDayRuns().flatMap((d) => d.runs)]);

/** The same once this run is counted, which is saved. `known`: as in saveBestRun. */
export function saveShipRecord(run: RunRecord, known: ShipRecords): ShipRecords {
  const records = withRuns(mergedRecords(known, loadShipRecords()), [run]);
  keep(SHIP_RECORDS_KEY, JSON.stringify(records));
  return records;
}

/** The best runs for two played in this browser, best first. */
export const loadCoopRuns = (): CoopRecord[] => parseCoopRuns(readKept(COOP_RUNS_KEY));

/** The same once this run is in it, which is saved. `known`: as in saveBestRun. */
export function saveCoopRun(run: CoopRecord, known: readonly CoopRecord[]): CoopRecord[] {
  const runs = withCoopRun([...known, ...loadCoopRuns()].reduce<CoopRecord[]>(withCoopRun, []), run);
  keep(COOP_RUNS_KEY, JSON.stringify(runs));
  return runs;
}

/** The best runs of a day (src/leaderboard/day.ts) played in this browser, best first. */
export interface DayRuns<R = RunRecord> {
  day: number;
  runs: R[];
}

const parseDays = <R>(text: string | null, parse: (runs: string) => R[]): DayRuns<R>[] =>
  (parseList(text) as (Partial<Record<keyof DayRuns, unknown>> | null)[]).flatMap((d) =>
    Number.isSafeInteger(d?.day) ? [{ day: d!.day as number, runs: parse(JSON.stringify(d!.runs ?? null)) }] : [],
  );
export const parseDayRuns = (text: string | null): DayRuns[] => parseDays(text, parseRuns);

/** The best runs of the last days played in this browser, the newest day first. */
export const loadDayRuns = (): DayRuns[] => parseDayRuns(readKept(DAY_RUNS_KEY));

/** The same once this run is among its day's, which is saved. `known`: as in saveBestRun. */
export const saveDayRun = (day: number, run: RunRecord, known: readonly DayRuns[]): DayRuns[] =>
  keepDays(DAY_RUNS_KEY, [...known, ...loadDayRuns()], day, run, withRun);

/** The best runs for two of the last days, and the same once this run is among them. */
export const loadCoopDayRuns = (): DayRuns<CoopRecord>[] => parseDays(readKept(COOP_DAY_RUNS_KEY), parseCoopRuns);
export const saveCoopDayRun = (
  day: number,
  run: CoopRecord,
  known: readonly DayRuns<CoopRecord>[],
): DayRuns<CoopRecord>[] => keepDays(COOP_DAY_RUNS_KEY, [...known, ...loadCoopDayRuns()], day, run, withCoopRun);

/** Keep the last days of `all`, with this run in the list of its day (`adding` says how). */
function keepDays<R>(
  key: string,
  all: readonly DayRuns<R>[],
  day: number,
  run: R,
  adding: (runs: readonly R[], run: R) => R[],
): DayRuns<R>[] {
  const lastDays = [...new Set([day, ...all.map((d) => d.day)])].sort((a, b) => b - a).slice(0, DAYS_KEPT),
    runsOf = (d: number) => [...all.flatMap((o) => (o.day === d ? o.runs : [])), ...(d === day ? [run] : [])];
  const days = lastDays.map((d) => ({ day: d, runs: runsOf(d).reduce<R[]>(adding, []) }));
  keep(key, JSON.stringify(days));
  return days;
}

/** Has this browser's player closed the "Add to Home Screen" hint? */
export const homeHintClosed = (): boolean => readKept(HOME_HINT_KEY) === 'closed';

export function saveHomeHintClosed(): void {
  keep(HOME_HINT_KEY, 'closed');
}

/** Is this the first visit from this browser? From then on it isn't. Nor is it if anything of ours is saved from before this was, or if nothing can be saved, as then every visit would be. */
export function firstVisit(): boolean {
  try {
    const first = !Object.keys(localStorage).some((key) => isOurs(key));
    return keep(VISITED_KEY, 'yes') && first;
  } catch {
    return false;
  }
}

/** The local choices as this browser last had them; whatever is missing or makes no sense is left out. */
export const loadLocalChoices = (): LocalChoices => parseLocalChoices(readKept(LOCAL_KEY));

export function saveLocalChoices(choices: LocalChoices): void {
  keep(LOCAL_KEY, JSON.stringify(choices));
}

export function parseLocalChoices(text: string | null): LocalChoices {
  const saved = parsed(withShipIdsOfNow(text ?? 'null')),
    players: unknown[] = Array.isArray(saved?.players) ? saved.players : [];
  return {
    ...(isMode(saved?.mode) ? { mode: saved.mode } : {}),
    ...(saved?.melee === true ? { melee: true } : {}),
    ...(saved?.today === true ? { today: true } : {}),
    ...(saved?.together === true ? { together: true } : {}),
    ...(saved?.wingman === true ? { wingman: true } : {}),
    ...(isSkill(saved?.wingmanSkill) ? { wingmanSkill: saved.wingmanSkill } : {}),
    ...(saved?.twoTeams === true ? { twoTeams: true } : {}),
    ...(saved?.pve === true ? { pve: true } : {}),
    ...parseMission(saved?.mission),
    ...(checkGoal(saved?.goal) && { goal: checkGoal(saved.goal)! }),
    ...parseExtras(saved?.extras),
    players: players.map(parseColumn),
    ...(Array.isArray(saved?.crowd) ? { crowd: saved.crowd.map(parseSeat) } : {}),
  };
}

const parseMission = (m: any): Pick<LocalChoices, 'mission'> =>
  typeof m?.id === 'string' && isSkill(m.level) ? { mission: { id: m.id, level: m.level } } : {};

/** What each of two teams may spend more than the other. */
const parseExtras = (e: any): Pick<LocalChoices, 'extras'> =>
  Array.isArray(e) && e.length === 2 && e.every(Number.isFinite) ? { extras: e.map(Math.round) } : {};

const parsePilot = (p: any): Pick<Partial<SeatChoice>, 'human' | 'skill'> => ({
  ...(typeof p?.human === 'boolean' ? { human: p.human } : {}),
  ...(isSkill(p?.skill) ? { skill: p.skill } : {}),
});

const parseColumn = (p: any): Partial<PlayerChoice> => ({
  ...parsePilot(p),
  ...(typeof p?.ship === 'string' ? { ship: p.ship } : {}),
  ...(p?.target === true ? { target: true } : {}),
  ...(isShipSort(p?.sort) ? { sort: p.sort } : {}),
});

/** (Budgets are whole numbers now, but one saved before that may not be.) */
const parseSeat = (p: any): Partial<SeatChoice> => ({
  ...parsePilot(p),
  ...(Number.isFinite(p?.budget) ? { budget: Math.round(p.budget) } : {}),
  ...(p?.side === BLUE_TEAM || p?.side === ORANGE_TEAM ? { side: p.side } : {}),
});

/** The online seat this page last had, for when nothing can be saved. */
let seat: { code: string; token: string } | null = null;

/** What to ask for the guest's seat in this room with: the token this tab, or else this browser, last had it with, or a new one. */
export function seatToken(code: string): string {
  if (seat?.code === code) return seat.token;
  return savedToken(code, () => sessionStorage) ?? savedToken(code, () => localStorage) ?? newId(16);
}

function savedToken(code: string, store: () => Storage): string | null {
  try {
    const saved = JSON.parse(store().getItem(SEAT_KEY) ?? 'null') as { code?: unknown; token?: unknown } | null;
    return saved?.code === code && typeof saved.token === 'string' && saved.token ? saved.token : null;
  } catch {
    return null; // blocked, or not ours
  }
}

/** We have the guest's seat in this room, with this token: a reloaded page gets it back with it. */
export function rememberSeat(code: string, token: string): void {
  seat = { code, token };
  const saved = JSON.stringify(seat);
  keep(SEAT_KEY, saved);
  keep(SEAT_KEY, saved, 'sessionStorage');
}

/** A host's room, to open again after a reload: its code, and the token of the guest it is kept for, if someone else could take the seat first. */
export interface RoomToReopen {
  code: string;
  token?: string;
  /** What the reports call it (OnlineLog.room). */
  id?: string;
  /** What was played in it (OnlineSession.savedGame), if anything: unchecked. */
  game?: unknown;
}

/** In this tab only: another may host a room of its own. */
const ROOM_KEY = 'starMelee.room';
/** A page that comes back later than this was not just reloading. */
const REOPEN_WITHIN_MS = 60_000;

/** This page closes, and if it is a reload its room should open again. False if the browser keeps nothing: then it can't. */
export function saveRoomToReopen({ code, token, id, game }: RoomToReopen): boolean {
  const save = (more: object) =>
    keep(ROOM_KEY, JSON.stringify({ code, token, id, at: Date.now(), ...more }), 'sessionStorage');
  return (game !== undefined && save({ game })) || save({}); // (a fight may be too big for the browser: then the room comes back without it)
}

/** The room this page should open again, if any. Asked once: the next reload opens the menu. */
export function takeRoomToReopen(): RoomToReopen | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ROOM_KEY) ?? 'null') as {
      code?: unknown;
      token?: unknown;
      id?: unknown;
      at?: unknown;
      game?: unknown;
    } | null;
    sessionStorage.removeItem(ROOM_KEY);
    if (typeof saved?.code !== 'string' || !saved.code || !justNow(saved.at)) return null;
    return {
      code: saved.code,
      ...(typeof saved.token === 'string' && saved.token && { token: saved.token }),
      ...(typeof saved.id === 'string' && { id: saved.id }),
      ...(saved.game !== undefined && { game: saved.game }),
    };
  } catch {
    return null;
  }
}

const justNow = (at: unknown): boolean => typeof at === 'number' && Math.abs(Date.now() - at) <= REOPEN_WITHIN_MS;
