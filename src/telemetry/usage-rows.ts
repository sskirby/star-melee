// What the game sends about how it is played, and the service that keeps it (services/usage/cloudflare/worker.ts) takes: one visit, with the
// match that has just ended if there is one, its fights, and the ships in them. Every row is a table's row with the same column
// names, which services/usage/cloudflare/migrations explains. The service fills in the columns that aren't here: the ids that join the rows,
// the times and the country. It has no page and imports nothing of the game's, so that the service can check rows with it.

/** Where the service is: its name in services/usage/cloudflare/wrangler.json, at the account's address. */
export const USAGE_SERVICE = 'https://star-melee-usage.sskirby-melee.workers.dev';

/** Whether a value may stand in a column. */
type Check<T> = (v: unknown) => v is T;
type Columns = Record<string, Check<unknown>>;
type Row<C extends Columns> = { [K in keyof C]: C[K] extends Check<infer T> ? T : never };

/** One of these words. */
const oneOf =
  <const W extends string>(...words: W[]): Check<W> =>
  (v): v is W =>
    words.includes(v as W);
/** A name that the game gave something. Any will do, so that a new ship or hazard needs no new service. (The game has to leave out those that a player made up: this can't tell.) */
const word: Check<string> = (v): v is string => typeof v === 'string' && /^[A-Za-z0-9][\w.-]{0,59}$/.test(v);
const hostname: Check<string> = (v): v is string => typeof v === 'string' && /^[\w.-]{1,253}$/.test(v);
/** What the game's newId() makes. */
export const isId: Check<string> = (v): v is string => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v);
const bool: Check<boolean> = (v): v is boolean => typeof v === 'boolean';
const whole =
  (most: number): Check<number> =>
  (v): v is number =>
    Number.isInteger(v) && (v as number) >= 0 && (v as number) <= most;
const positive =
  (most: number): Check<number> =>
  (v): v is number =>
    typeof v === 'number' && v > 0 && v <= most;
const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (v): v is T | null =>
    v === null || check(v);

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
/** The most characters in a column of JSON. The game has to cut what is longer. */
export const MAX_JSON = 8000;
/** The most lists and objects in each other. (SQLite refuses JSON with more than 1,000.) */
const MAX_DEPTH = 5;
const small = (v: unknown) => plain(v) && JSON.stringify(v).length <= MAX_JSON;

function plain(v: unknown, depth = MAX_DEPTH): boolean {
  if (typeof v === 'string') return isPath(v);
  if (typeof v === 'object' && v)
    return depth > 0 && Object.entries(v).every(([k, inside]) => isPath(k) && plain(inside, depth - 1));
  return v === null || typeof v === 'boolean' || typeof v === 'number';
}

/** A field's name with where it is, such as ships/talon_interceptor.primary.damage or game.variety.centralBodyTypes[0].weight. */
const isPath = (v: string) => /^[\w.:/[\]-]{0,120}$/.test(v);

const object: Check<{ [key: string]: Json }> = (v): v is { [key: string]: Json } =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && small(v);
/** The most settings of a match: far more than the game has. (Counting the totals goes through each.) */
export const MAX_SETTINGS = 50;
const settings: typeof object = (v): v is { [key: string]: Json } => object(v) && Object.keys(v).length <= MAX_SETTINGS;
const names: Check<string[]> = (v): v is string[] =>
  Array.isArray(v) && v.every((one) => typeof one === 'string') && small(v);

/** The most matches that a visit tells of. */
const MOST_MATCHES = 1_000_000;
/**
 * Matches played, rounded down to 0, 1, 2, 4, 8, 16, 32 or a multiple of 64. An exact number would go up from one visit to the next by just what
 * was played, and so tell which visits are the same person's. -1 if it can't be told.
 */
export function matchesAtLeast(matches: number): number {
  if (!(matches >= 0)) return -1;
  const most = Math.min(matches, MOST_MATCHES);
  if (most < 1) return 0;
  return most < 64 ? 2 ** (31 - Math.clz32(most)) : Math.floor(most / 64) * 64;
}
const matchesInSteps: Check<number> = (v): v is number => typeof v === 'number' && v === matchesAtLeast(v);

const DAY_SECONDS = 24 * 60 * 60;
const pixels = whole(100_000);

export const VISIT = {
  visit_id: isId,
  page_name: oneOf('game', 'pilot-arena'),
  game_version: word,
  balance_version: whole(1_000_000), // (0 if it isn't known)
  matches_played_before_at_least: matchesInSteps,
  browser: word,
  operating_system: word,
  screen_width: pixels,
  screen_height: pixels,
  window_width: pixels,
  window_height: pixels,
  pixel_density: positive(100),
  has_touch_screen: bool,
  referring_site: hostname,
} satisfies Columns;

export const MATCH = {
  match_id: isId,
  shared_online_match_id: orNull(word),
  /** 'watching' is the old word for 'spectator', and kept as that (services/usage/cloudflare/worker.ts). The last release to send it is e19971a, of 31 December 2026 (UTC). */
  browser_role: oneOf('local', 'host', 'guest', 'spectator', 'watching'),
  mode: oneOf('melee', 'gauntlet', 'campaign', 'practice'),
  melee_sides: oneOf('duel', 'free', 'teams', 'pve', 'not-applicable'),
  team_goal: oneOf('last', 'tug', 'convoy', 'tow', 'not-applicable'),
  difficulty: oneOf('easy', 'normal', 'hard', 'not-applicable'),
  human_count: whole(100),
  /** Those in a seat beside the people, not the enemies that a mission, the gauntlet or the campaign brings: `pilot_kind` has every ship's. */
  computer_count: whole(100),
  hazard_level: word,
  special_rule: word,
  has_changing_central_body: bool,
  was_finished: bool,
  seconds_played: whole(DAY_SECONDS),
  changed_settings_json: settings,
  tweaked_field_names_json: names,
  other_changed_options_json: object,
} satisfies Columns;

export const FIGHT = {
  fight_number_in_match: whole(1000),
  gauntlet_stop_kind: oneOf('ship', 'ace', 'mission', 'boss', 'not-applicable'),
  mission_id: word,
  central_body_kind: oneOf('planet', 'star', 'blackHole', 'none'),
  seconds_fought: whole(DAY_SECONDS),
} satisfies Columns;

export const FIGHT_SHIP = {
  seat_number: whole(1000),
  ship_number_in_seat: whole(1000),
  team_number: whole(1000),
  ship_id: word,
  ship_score: orNull(whole(1_000_000)),
  pilot_kind: oneOf('human', 'computer-easy', 'computer-normal', 'computer-hard'),
  fight_result: oneOf('won', 'lost', 'draw', 'unfinished'),
  crew_percent_at_start: whole(100_000),
  crew_percent_at_end: whole(100_000),
  seconds_alive: whole(DAY_SECONDS),
  destroyed_by: word,
  primary_ability_uses: whole(1_000_000),
  special_ability_uses: whole(1_000_000),
  upgrade_ids_json: names,
} satisfies Columns;

/** One thing that happened in an online game, as one browser saw it (src/online/online-log.ts). */
export const ONLINE_STEP = {
  step_number_in_visit: whole(1_000_000_000),
  shared_online_room_id: orNull(isId),
  shared_online_match_id: orNull(word),
  browser_role: oneOf('host', 'guest', 'spectator'),
  step_name: oneOf(
    'room-opened',
    'connecting-failed',
    'connecting-given-up',
    'knock-failed',
    'joined',
    'versions-differ',
    'match-began',
    'match-went-on',
    'stuck',
    'unstuck',
    'connection-lost',
    'coming-back',
    'not-back',
    'stopped-waiting',
    'broke-down',
    'other-left',
    'left',
  ),
  step_reason: word,
  other_game_version: word,
} satisfies Columns;

export type VisitRow = Row<typeof VISIT>;
export type MatchRow = Row<typeof MATCH>;
export type FightRow = Row<typeof FIGHT>;
export type FightShipRow = Row<typeof FIGHT_SHIP>;
/** (The service works out the time from how many seconds ago it was as the message was sent.) */
export type OnlineStepRow = Row<typeof ONLINE_STEP> & { seconds_ago: number };

/** What one message says. */
export interface SentUsage {
  /** Checked as any other, but not kept: from a copy of the game that isn't the live site, or a browser that a test drives. */
  is_trial: boolean;
  /** With how long ago the page was opened, by which the service tells when that was (opened_at): the clocks of some players' devices are wrong. */
  visit: VisitRow & { seconds_since_opened: number };
  /** Null when the page has just opened. */
  match: (MatchRow & { fights: (FightRow & { ships: FightShipRow[] })[] }) | null;
  /** What happened in online games since the last message. Pages from before there was any leave it out. */
  online_steps?: OnlineStepRow[];
}

/** The most that one match may have. */
export const MAX_FIGHTS = 100,
  MAX_SHIPS = 400;
/** The most steps of online games in one message. */
export const MAX_ONLINE_STEPS = 100;
/** The most characters in a message. */
export const MAX_USAGE_LENGTH = 200_000;

/** What is wrong with a message that came from anywhere, by column. It is a SentUsage if nothing is. */
export function wrongInUsage(sent: unknown): string[] {
  const { is_trial, visit, match, online_steps = [] } = (sent ?? {}) as { [K in keyof SentUsage]?: unknown };
  const wrong = [
    ...wrongIn('message', { is_trial: bool }, { is_trial }),
    ...wrongIn('visit', { ...VISIT, seconds_since_opened: whole(1000 * DAY_SECONDS) }, visit),
  ];
  if (isList(online_steps, MAX_ONLINE_STEPS)) {
    if (twice(online_steps, 'step_number_in_visit')) wrong.push('step.step_number_in_visit');
    wrong.push(
      ...new Set(
        online_steps.flatMap((step) =>
          wrongIn('step', { ...ONLINE_STEP, seconds_ago: whole(1000 * DAY_SECONDS) }, step),
        ),
      ),
    );
  } else wrong.push('online_steps');
  if (match === null) return wrong;
  const { fights } = (match ?? {}) as { fights?: unknown };
  wrong.push(...wrongIn('match', MATCH, match));
  if (!isList(fights, MAX_FIGHTS)) return [...wrong, 'match.fights'];
  if (twice(fights, 'fight_number_in_match')) wrong.push('fight.fight_number_in_match');
  let ships = 0;
  for (const fight of fights) {
    wrong.push(...wrongIn('fight', FIGHT, fight));
    const own = (fight as { ships?: unknown } | null)?.ships;
    if (!isList(own, MAX_SHIPS) || (ships += own.length) > MAX_SHIPS) return [...wrong, 'fight.ships'];
    if (twice(own, 'seat_number', 'ship_number_in_seat')) wrong.push('ship.ship_number_in_seat');
    for (const ship of own) wrong.push(...wrongIn('ship', FIGHT_SHIP, ship));
  }
  return [...new Set(wrong)];
}

/** The columns that are missing in what should be a row, or hold what they may not. */
const wrongIn = (name: string, columns: Columns, row: unknown): string[] =>
  Object.entries(columns)
    .filter(([column, check]) => !check((row as Record<string, unknown> | null | undefined)?.[column]))
    .map(([column]) => `${name}.${column}`);

const isList = (v: unknown, most: number): v is unknown[] => Array.isArray(v) && v.length <= most;

/** Are two of these rows the same one to the database, by these columns? (Those that are no numbers are wrong anyway.) */
function twice(rows: readonly unknown[], ...key: string[]): boolean {
  const keys = rows
    .map((r) => key.map((k) => (r as Record<string, unknown> | null)?.[k]))
    .filter((k) => k.every((v) => typeof v === 'number'));
  return new Set(keys.map((k) => k.join())).size < keys.length;
}
