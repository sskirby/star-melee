// The menu choices this browser remembers between visits: the arena (its hazards and its special rule), and for local play the
// mode, the seats of a melee and what they may spend, and each player's ship, how their ship list is sorted, whether a person or the computer flies it or it is a target, and how well the computer does. Read and written
// here; the MatchFlow (match-flow.ts) and the Game (main.ts) say when, and check them against the config. Nothing of
// that is remembered from the menu of an online game, and neither is an arena the other player picks there.
// Also the player's name, the best runs of the gauntlet and of the last days' daily runs, what each ship has come to in it, what is set on the Settings page, whether this browser has been here before, whether an iPhone player has closed the hint about the home screen, the online seat this browser last had,
// and the room that a host whose page reloads opens again, with the fight that was on in it.
//
// localStorage may be blocked or hold anything (private mode, an older version of the game), so
// everything read is checked, and whatever doesn't fit is left out.

import type { MissionChoice } from './missions.ts';
import { checkArena, USUAL_ARENA, type ArenaChoice } from './arena-choice.ts';
import { checkCustom, NORMAL_CUSTOM, type CustomHazards } from './custom-hazards.ts';
import { isSkill } from './skill.ts';
import { isShipSort } from './picks.ts';
import { DAYS_KEPT } from './day.ts';
import { parseCoopRuns, withCoopRun, type CoopRecord } from './coop.ts';
import { parseRuns, withRun, type RunRecord } from './gauntlet.ts';
import { mergedRecords, parseShipRecords, withRuns, type ShipRecords } from './ship-records.ts';
import { checkGoal, type GoalChoice } from './goals.ts';
import { isMode, type Mode } from './modes.ts';
import { cleanName } from './player-name.ts';
import { parseList } from './saved-list.ts';
import { isOurs, keep } from './storage.ts';
import type { PlayerPick } from './match-flow.ts';
import type { Settings } from './settings.ts';
import { checkKeys, isKeyLayout, isLetters } from './key-layouts.ts';
import { newId } from './util.ts';

const ARENA_KEY = 'kirbyMelee.arena';
/** Where the hazard level was kept, before there was more to pick for the arena. */
const HAZARD_KEY = 'kirbyMelee.hazards';
const LOCAL_KEY = 'kirbyMelee.picks';
const SETTINGS_KEY = 'kirbyMelee.settings';
/** Where the camera shake was kept (on / off) before there was a Settings page. */
const SHAKE_KEY = 'kirbyMelee.cameraShake';
const VISITED_KEY = 'kirbyMelee.visited';
const NAME_KEY = 'kirbyMelee.name';
const RUNS_KEY = 'kirbyMelee.gauntlet';
const SHIP_RECORDS_KEY = 'kirbyMelee.gauntletShips';
const COOP_RUNS_KEY = 'kirbyMelee.coopRuns';
const DAY_RUNS_KEY = 'kirbyMelee.dayRuns';
const HOME_HINT_KEY = 'kirbyMelee.homeScreenHint';
/** In the tab's own storage, which a reload keeps, and in the browser's, for a tab that was closed: another tab may play in another room. */
const SEAT_KEY = 'kirbyMelee.seat';

/** What is remembered of one player's column of the menu. */
export type PlayerChoice = Pick<PlayerPick, 'ship' | 'human' | 'target' | 'skill' | 'sort'>;
/** The local choices: all of them as the menu has them, but perhaps only some as read back. */
export interface LocalChoices {
  mode?: Mode;
  /** The sides last picked on the melee's tab weren't a duel. (`mode` says so too, but not while the menu is on another tab.) */
  melee?: boolean;
  /** In the gauntlet, today's run rather than a ship of the player's own. */
  today?: boolean;
  /** In the gauntlet, two players side by side (src/coop.ts). */
  together?: boolean;
  /** A melee is between two teams, and how much more each side may spend than usual. */
  twoTeams?: boolean;
  /** ...or one, with a mission, and which one was picked last. (Whether there is such a mission is for MeleeSeating to say.) */
  pve?: boolean;
  mission?: MissionChoice;
  /** What two teams fight about, if it isn't to be the last one flying. */
  goal?: GoalChoice;
  extras?: number[];
  players: Partial<PlayerChoice>[];
  /** The seats of a melee, once they were changed. */
  crowd?: Partial<SeatChoice>[];
}
/** What is remembered of one seat of a melee. */
export type SeatChoice = Pick<PlayerPick, 'human' | 'skill' | 'budget' | 'side'>;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

/** The arena this browser last picked (the usual one the first time), and the hazards it last picked one by one, which are kept while a level is picked. */
export function loadArena(): { arena: ArenaChoice; custom: CustomHazards } {
  let saved: any;
  try { saved = JSON.parse(read(ARENA_KEY) ?? 'null'); } catch { saved = null; }
  return { arena: checkArena(saved) ?? checkArena({ hazards: read(HAZARD_KEY) }) ?? { ...USUAL_ARENA }, custom: checkCustom(saved?.custom) ?? { ...NORMAL_CUSTOM } };
}

export function saveArena(arena: ArenaChoice, custom: CustomHazards): void { keep(ARENA_KEY, JSON.stringify({ ...arena, custom })); }

/** The name this browser's player gave themselves, or '' if none. */
export const loadName = (): string => cleanName(read(NAME_KEY));

export function saveName(name: string): void { keep(NAME_KEY, name); }

/** The best runs of the gauntlet played in this browser, best first. */
export const loadBestRuns = (): RunRecord[] => parseRuns(read(RUNS_KEY));

/** The list as it is once this run is in it, which is saved. (Read afresh: another tab may have played too.) `known`: the list as the page has it, for when nothing can be read. */
export function saveBestRun(run: RunRecord, known: readonly RunRecord[]): RunRecord[] {
  const runs = withRun([...known, ...loadBestRuns()].reduce<RunRecord[]>(withRun, []), run);
  keep(RUNS_KEY, JSON.stringify(runs));
  return runs;
}

/** What each ship has come to in the gauntlet, in this browser. The runs still in the lists count too: they may be from before the records were kept. */
export const loadShipRecords = (): ShipRecords => withRuns(parseShipRecords(read(SHIP_RECORDS_KEY)), [...loadBestRuns(), ...loadDayRuns().flatMap((d) => d.runs)]);

/** The same once this run is counted, which is saved. `known`: as in saveBestRun. */
export function saveShipRecord(run: RunRecord, known: ShipRecords): ShipRecords {
  const records = withRuns(mergedRecords(known, loadShipRecords()), [run]);
  keep(SHIP_RECORDS_KEY, JSON.stringify(records));
  return records;
}

/** The best runs for two played in this browser, best first. */
export const loadCoopRuns = (): CoopRecord[] => parseCoopRuns(read(COOP_RUNS_KEY));

/** The same once this run is in it, which is saved. `known`: as in saveBestRun. */
export function saveCoopRun(run: CoopRecord, known: readonly CoopRecord[]): CoopRecord[] {
  const runs = withCoopRun([...known, ...loadCoopRuns()].reduce<CoopRecord[]>(withCoopRun, []), run);
  keep(COOP_RUNS_KEY, JSON.stringify(runs));
  return runs;
}

/** The best runs of a day (src/day.ts) played in this browser, best first. */
export interface DayRuns { day: number; runs: RunRecord[] }

export function parseDayRuns(text: string | null): DayRuns[] {
  return (parseList(text) as (Partial<Record<keyof DayRuns, unknown>> | null)[])
    .flatMap((d) => (Number.isSafeInteger(d?.day) ? [{ day: d!.day as number, runs: parseRuns(JSON.stringify(d!.runs ?? null)) }] : []));
}

/** The best runs of the last days played in this browser, the newest day first. */
export const loadDayRuns = (): DayRuns[] => parseDayRuns(read(DAY_RUNS_KEY));

/** The same once this run is among its day's, which is saved. `known`: as in saveBestRun. */
export function saveDayRun(day: number, run: RunRecord, known: readonly DayRuns[]): DayRuns[] {
  const saved = loadDayRuns(), all = [...known, ...saved];
  const days = [...new Set([day, ...all.map((d) => d.day)])].sort((a, b) => b - a).slice(0, DAYS_KEPT).map((d) => ({
    day: d, runs: withAll(all.flatMap((o) => (o.day === d ? o.runs : [])), d === day ? run : undefined),
  }));
  keep(DAY_RUNS_KEY, JSON.stringify(days));
  return days;
}
const withAll = (runs: readonly RunRecord[], last?: RunRecord): RunRecord[] => [...runs, ...(last ? [last] : [])].reduce<RunRecord[]>(withRun, []);

/** What the player has set on the Settings page. */
export function loadSettings(): Partial<Settings> {
  let saved: any;
  try { saved = JSON.parse(read(SETTINGS_KEY) ?? 'null'); } catch { saved = null; }
  const shake = read(SHAKE_KEY), out: Partial<Settings> = shake === 'on' || shake === 'off' ? { cameraShake: shake === 'on' } : {};
  saved = { jokes: saved?.roasts, ...saved }; // (they were called roasts until December 2026)
  for (const key of ['cameraShake', 'frameRate', 'shipGauges', 'gravityRings', 'wayOut', 'jokes', 'highlights'] as const) if (typeof saved[key] === 'boolean') out[key] = saved[key];
  if (['auto', 'high', 'low', 'battery'].includes(saved.detail)) out.detail = saved.detail;
  if (typeof saved.shipMarks === 'boolean') out.shipMarks = saved.shipMarks ? 'on' : 'off'; // (as it was until the end of December 2026)
  else if (['auto', 'on', 'off'].includes(saved.shipMarks)) out.shipMarks = saved.shipMarks;
  if (isLetters(saved.letters)) out.letters = saved.letters;
  const own = checkKeys(saved.customKeys);
  if (own) out.customKeys = own;
  if (isKeyLayout(saved.keyLayout) && (own || saved.keyLayout !== 'custom')) out.keyLayout = saved.keyLayout;
  return out;
}

/** False if the browser keeps nothing for us. */
export function saveSettings(set: Partial<Settings>): boolean {
  const saved = JSON.stringify(set);
  keep(SETTINGS_KEY, saved);
  return read(SETTINGS_KEY) === saved;
}

/** Has this browser's player closed the "Add to Home Screen" hint? */
export const homeHintClosed = (): boolean => read(HOME_HINT_KEY) === 'closed';

export function saveHomeHintClosed(): void { keep(HOME_HINT_KEY, 'closed'); }

/** Is this the first visit from this browser? From then on it isn't. Nor is it if anything of ours is saved from before this was, or if nothing can be saved, as then every visit would be. */
export function firstVisit(): boolean {
  try {
    const first = !Object.keys(localStorage).some((key) => isOurs(key));
    return keep(VISITED_KEY, 'yes') && first;
  } catch { return false; }
}

/** The local choices as this browser last had them; whatever is missing or makes no sense is left out. */
export const loadLocalChoices = (): LocalChoices => parseLocalChoices(read(LOCAL_KEY));

export function saveLocalChoices(choices: LocalChoices): void { keep(LOCAL_KEY, JSON.stringify(choices)); }

export function parseLocalChoices(text: string | null): LocalChoices {
  let saved: any;
  try { saved = JSON.parse(text ?? 'null'); } catch { saved = null; }
  const players: unknown[] = Array.isArray(saved?.players) ? saved.players : [];
  return {
    ...(isMode(saved?.mode) ? { mode: saved.mode } : {}),
    ...(saved?.melee === true ? { melee: true } : {}),
    ...(saved?.today === true ? { today: true } : {}),
    ...(saved?.together === true ? { together: true } : {}),
    ...(saved?.twoTeams === true ? { twoTeams: true } : {}),
    ...(saved?.pve === true ? { pve: true } : {}),
    ...(typeof saved?.mission?.id === 'string' && isSkill(saved.mission.level) ? { mission: { id: saved.mission.id, level: saved.mission.level } } : {}),
    ...(checkGoal(saved?.goal) && { goal: checkGoal(saved.goal)! }),
    ...(Array.isArray(saved?.extras) && saved.extras.length === 2 && saved.extras.every(Number.isFinite) ? { extras: saved.extras.map(Math.round) } : {}),
    players: players.map((p: any) => ({
      ...parsePilot(p),
      ...(typeof p?.ship === 'string' ? { ship: p.ship } : {}),
      ...(p?.target === true ? { target: true } : {}),
      ...(isShipSort(p?.sort) ? { sort: p.sort } : {}),
    })),
    ...(Array.isArray(saved?.crowd) ? { crowd: saved.crowd.map(parseSeat) } : {}),
  };
}

const parsePilot = (p: any): Pick<Partial<SeatChoice>, 'human' | 'skill'> => ({
  ...(typeof p?.human === 'boolean' ? { human: p.human } : {}),
  ...(isSkill(p?.skill) ? { skill: p.skill } : {}),
});

/** (Budgets are whole numbers now, but one saved before that may not be.) */
const parseSeat = (p: any): Partial<SeatChoice> => ({
  ...parsePilot(p),
  ...(Number.isFinite(p?.budget) ? { budget: Math.round(p.budget) } : {}),
  ...(p?.side === 0 || p?.side === 1 ? { side: p.side } : {}),
});

/** The online seat this page last had, for when nothing can be saved. */
let seat: { code: string; token: string } | null = null;

/** What to ask for the guest's seat in this room with: the token this tab, or else this browser, last had it with, or a new one. */
export function seatToken(code: string): string {
  if (seat?.code === code) return seat.token;
  for (const store of [() => sessionStorage, () => localStorage]) {
    try {
      const saved = JSON.parse(store().getItem(SEAT_KEY) ?? 'null') as { code?: unknown; token?: unknown } | null;
      if (saved?.code === code && typeof saved.token === 'string' && saved.token) return saved.token;
    } catch { /* blocked, or not ours */ }
  }
  return newId(16);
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
  code: string; token?: string;
  /** What the reports call it (OnlineLog.room). */
  id?: string;
  /** What was played in it (OnlineSession.savedGame), if anything: unchecked. */
  game?: unknown;
}

/** In this tab only: another may host a room of its own. */
const ROOM_KEY = 'kirbyMelee.room';
/** A page that comes back later than this was not just reloading. */
const REOPEN_WITHIN_MS = 60_000;

/** This page closes, and if it is a reload its room should open again. False if the browser keeps nothing: then it can't. */
export function saveRoomToReopen({ code, token, id, game }: RoomToReopen): boolean {
  const save = (more: object) => keep(ROOM_KEY, JSON.stringify({ code, token, id, at: Date.now(), ...more }), 'sessionStorage');
  return (game !== undefined && save({ game })) || save({}); // (a fight may be too big for the browser: then the room comes back without it)
}

/** The room this page should open again, if any. Asked once: the next reload opens the menu. */
export function takeRoomToReopen(): RoomToReopen | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(ROOM_KEY) ?? 'null') as { code?: unknown; token?: unknown; id?: unknown; at?: unknown; game?: unknown } | null;
    sessionStorage.removeItem(ROOM_KEY);
    if (typeof saved?.code !== 'string' || !saved.code || typeof saved.at !== 'number' || Math.abs(Date.now() - saved.at) > REOPEN_WITHIN_MS) return null;
    return { code: saved.code, ...(typeof saved.token === 'string' && saved.token && { token: saved.token }), ...(typeof saved.id === 'string' && { id: saved.id }), ...(saved.game !== undefined && { game: saved.game }) };
  } catch { return null; }
}
