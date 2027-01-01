// The totals of how the game is played, as the service (services/usage/cloudflare/worker.ts) counts them and the usage page (tools/usage.html) gets them: never a
// row of one visit or match. They come in slices, by what can be picked on the page. A visit is in one slice only, with
// all its matches, so the page adds up the slices it wants (src/pages/shared/usage-figures.ts), and one count does for every choice.
//
// Bots are left out, and so are visits to the pilot arena. Anyone can send made-up matches, so names and values are cut to a length that the kept totals have room for.

import type { Database } from './worker.ts';

/** Raise it whenever Totals changes, so that no older ones are shown for them. */
export const SHAPE = 2;

const DAY_MS = 24 * 60 * 60_000;
/** Visits are this many days old at most, by `age`: 0, 1, 2... The last is all that is older. */
export const AGES = [7, 30, 90, Infinity] as const;
/** How many balance versions are told apart, from the newest that has so many visits: a single made-up one doesn't count. The others are 0. */
const VERSIONS = 6,
  ENOUGH_VISITS = 5;
/** How many days have a count of their own, today (UTC) included. */
export const DAYS = 14;
/** The most rows of one kind, those with the most behind them first: more than there are of ships in every slice that comes up. (Made-up messages could bring any number of names, and a row of the database holds 2 MB.) */
export const MOST_ROWS = 4500;
/** The most characters of a name, and of what an option or setting was set to. */
const LONGEST_NAME = 40,
  LONGEST_VALUE = 24;

/** What picking on the page goes by. (1 and 0 are yes and no.) */
export interface Slice {
  age: number;
  balance_version: number;
  /** This browser had played no match before. NULL: it can't tell. */
  is_new: 0 | 1 | null;
  has_touch_screen: 0 | 1;
}
export interface Totals {
  counted_at: number;
  /** `played`: visits with a match. `browser_matches`: matches, an online one for each player's browser. The last three leave practice out: visits with a match, with one that ended, and with two or more. */
  visits: (Slice & {
    visits: number;
    played: number;
    browser_matches: number;
    started: number;
    finished: number;
    again: number;
  })[];
  /** `day`: counted from 1970. Whatever the age. */
  days: (Omit<Slice, 'age'> & { day: number; visits: number })[];
  /** `seconds`: every player's own, online. */
  modes: (Slice & { mode: string; melee_sides: string; matches: number; seconds: number })[];
  /** Duels of one person's ship against another's by the game's own rules. `scores`: its scores in those fights, added up, and `opponent_scores` those of the ships it met. */
  ships: (Slice & {
    ship_id: string;
    fights: number;
    won: number;
    drawn: number;
    scores: number;
    opponent_scores: number;
    visits: number;
  })[];
  /** Fights of people, `unused` without the special. */
  specials: (Slice & { ship_id: string; fights: number; unused: number })[];
  /** Visits with a match that could have the option, and those with one that did not leave it as usual. */
  options: (Slice & { option: string; visits: number; changed: number })[];
  /** What the options were set to, by match. Of settings, `setting.<name>`, only what was changed. */
  values: (Slice & { option: string; value: string; matches: number })[];
  /** Online games: rooms, and tries to join one that never came to it. By the slice of whoever told of it first. `trouble`: the last there was in the game, or null. */
  online: (Slice & { outcome: OnlineOutcome; trouble: OnlineTrouble | null; games: number })[];
}
/** `played-on`: the last trouble was got over. `nobody-came`: a room was opened, and nobody got in. */
export type OnlineOutcome = 'went-well' | 'played-on' | 'went-wrong' | 'nobody-came';
export type OnlineTrouble = 'versions' | 'lost' | 'connecting' | 'stuck' | 'broke-down';

/** Each option, what it is for whoever changes nothing, and what a match (`m`) had, or NULL if it could not have it. */
export const OPTIONS = {
  special_rule: { usual: 'none', sql: "CASE m.mode WHEN 'melee' THEN m.special_rule END" },
  hazards: { usual: 'normal', sql: "CASE m.mode WHEN 'melee' THEN m.hazard_level END" },
  changing_centre: {
    usual: 'off',
    sql: "CASE WHEN m.melee_sides = 'free' OR m.team_goal = 'last' THEN iif(m.has_changing_central_body, 'on', 'off') END",
  },
  team_goal: { usual: 'last', sql: "CASE m.melee_sides WHEN 'teams' THEN m.team_goal END" },
  mission_level: { usual: 'normal', sql: "CASE m.melee_sides WHEN 'pve' THEN m.difficulty END" },
  campaign_difficulty: { usual: 'normal', sql: "CASE m.mode WHEN 'campaign' THEN m.difficulty END" },
  computer_level: {
    usual: 'normal',
    sql: `CASE WHEN m.mode = 'melee' AND m.melee_sides <> 'pve' THEN (SELECT iif(MIN(s.pilot_kind) = MAX(s.pilot_kind), substr(MIN(s.pilot_kind), 10), 'mixed')
    FROM fight_ships s WHERE s.fight_id = m.match_id || '/1' AND s.pilot_kind <> 'human' HAVING COUNT(*) > 0) END`,
  },
  budgets: {
    usual: 'off',
    sql: "CASE m.melee_sides WHEN 'free' THEN iif(m.other_changed_options_json ->> 'budgets' IS NULL, 'off', 'on') END",
  },
  extra_points: {
    usual: 'off',
    sql: "CASE m.melee_sides WHEN 'teams' THEN iif(m.other_changed_options_json ->> 'extraPoints' IS NULL, 'off', 'on') END",
  },
  ships_kept: {
    usual: 'off',
    sql: "CASE WHEN m.melee_sides IN ('free', 'teams', 'pve') THEN iif(m.other_changed_options_json ->> 'shipsKept' IS NULL, 'off', 'on') END",
  },
  daily_run: {
    usual: 'off',
    sql: "CASE m.mode WHEN 'gauntlet' THEN iif(m.other_changed_options_json ->> 'dailyRun' IS NULL, 'off', 'on') END",
  },
  tweaks: { usual: 'off', sql: "iif(m.tweaked_field_names_json = '[]', 'off', 'on')" },
} as const satisfies Record<string, { usual: string; sql: string }>;
export type Option = keyof typeof OPTIONS;

const SLICE = 'age, balance_version, is_new, has_touch_screen';
/** Which visits count. */
const COUNTING = "page_name = 'game' AND browser <> 'headless-chrome'";
/** The visits that count, each with its slice. ?1: the time now. */
const VISITS = `v AS (SELECT visit_id, opened_at, CASE ${AGES.slice(0, -1)
  .map((days, i) => `WHEN opened_at > ?1 - ${days * DAY_MS} THEN ${i}`)
  .join(' ')} ELSE ${AGES.length - 1} END AS age,
    iif(balance_version IN (SELECT balance_version FROM visits WHERE ${COUNTING} GROUP BY 1 HAVING COUNT(*) >= ${ENOUGH_VISITS} ORDER BY balance_version DESC LIMIT ${VERSIONS}), balance_version, 0) AS balance_version,
    CASE matches_played_before_at_least WHEN -1 THEN NULL ELSE matches_played_before_at_least = 0 END AS is_new, has_touch_screen
  FROM visits WHERE ${COUNTING})`;
/** Everyone's matches but those of whoever only watched. An online one is here for each player's browser: `game` is the same for all of them. */
const PLAYED =
  "m AS (SELECT *, COALESCE(shared_online_match_id, match_id) AS game FROM matches WHERE browser_role NOT IN ('spectator', 'watching'))"; // ('watching': the oldest rows, services/usage/README.md)
const USUAL = `json('${JSON.stringify(Object.fromEntries(Object.entries(OPTIONS).map(([name, { usual }]) => [name, usual])))}')`;
/** The options of each match, as whoever set them up had them, and everyone's settings. */
const PICKS = `picks AS (
    SELECT m.visit_id, o.key AS option, o.value, o.value <> ${USUAL} ->> o.key AS changed FROM m, json_each(json_object(${Object.entries(
      OPTIONS,
    )
      .map(([name, { sql }]) => `'${name}', ${sql}`)
      .join(', ')})) o
      WHERE m.mode <> 'practice' AND m.browser_role <> 'guest' AND o.value IS NOT NULL
    UNION ALL SELECT m.visit_id, 'setting.' || substr(s.key, 1, ${LONGEST_NAME}), s.value, 1 FROM m, json_each(m.changed_settings_json) s WHERE s.type NOT IN ('array', 'object'))`;

/**
 * What a step says of trouble. That the host could not open a room, or that its code died, spoils no game; nor does a wrong code or a full room, or a connection
 * lost between two matches, which may be somebody who has had enough. Of a release that differs, `versions-differ` tells.
 */
const TROUBLE = `CASE step_name WHEN 'versions-differ' THEN 'versions' WHEN 'stuck' THEN 'stuck' WHEN 'broke-down' THEN 'broke-down' WHEN 'stopped-waiting' THEN 'lost'
    WHEN 'connection-lost' THEN iif(step_reason LIKE '%-in-match', 'lost', NULL)
    WHEN 'connecting-failed' THEN CASE WHEN browser_role = 'host' OR step_reason LIKE '%-peer-unavailable' OR step_reason LIKE '%-full' THEN NULL
      WHEN step_reason IN ('answer-version', 'hello-config') THEN 'versions' WHEN step_reason = 'hello-tweaks' THEN 'broke-down' ELSE 'connecting' END END`;
/**
 * Each online game, by what its players' browsers say. Whoever failed to join doesn't know the room: that belongs to the next one that they got into, or is a
 * game of its own if they never did or hosted one, and is left out if they only watched there. `first`: when and by whom it was first told of.
 * `troubled`: when it last had trouble, and which (a time has 13 digits, so that they compare as words). `played`: when a match last went on after all.
 * What two browsers tell of the same moment comes in either order. So a player who is back may be heard from up to a second before the host tells that they
 * were lost, and after a breakdown the other side may still tell that the match begins: only what is heard five seconds later shows that they played on.
 */
const GAMES = `s AS (SELECT s.*, MIN(printf('%9d', step_number_in_visit) || browser_role || ' ' || shared_online_room_id) OVER (PARTITION BY visit_id ORDER BY step_number_in_visit DESC) AS next_room FROM online_steps s),
  roles AS (SELECT *, MAX(shared_online_room_id IS NOT NULL AND browser_role <> 'spectator') OVER (PARTITION BY visit_id, substr(next_room, -16)) AS played_there FROM s),
  of_players AS (SELECT *, iif(next_room IS NULL OR (shared_online_room_id IS NULL AND next_room LIKE '%host %'), visit_id, substr(next_room, -16)) AS game FROM roles
    WHERE browser_role <> 'spectator' AND (next_room IS NULL OR played_there)),
  games AS (SELECT MIN(happened_at || visit_id) AS first, MAX(step_name = 'joined') AS joined, MAX(step_name = 'room-opened') AS opened, MAX(happened_at || ${TROUBLE}) AS troubled,
      MAX(CASE step_name WHEN 'match-began' THEN happened_at WHEN 'match-went-on' THEN happened_at + 1000 WHEN 'unstuck' THEN iif(step_reason = 'fight', happened_at, 0) ELSE 0 END) AS played,
      MAX(iif(step_name = 'joined', happened_at, 0)) AS last_joined FROM of_players GROUP BY game),
  told AS (SELECT substr(first, 14) AS visit_id, joined, opened, substr(troubled, 14) AS trouble,
      iif(substr(troubled, 14) = 'connecting', MAX(played, last_joined), played) > substr(troubled, 1, 13) + iif(substr(troubled, 14) = 'broke-down', 5000, 0) AS went_on FROM games)`;

const SHIP_ID = `substr(ship_id, 1, ${LONGEST_NAME}) AS ship_id`;

/** How to count each part of the totals. */
const COUNTS: Record<Exclude<keyof Totals, 'counted_at'>, string> = {
  visits: `WITH ${VISITS}, ${PLAYED}, by_visit AS (SELECT visit_id, COUNT(*) AS n, COUNT(DISTINCT iif(mode <> 'practice', game, NULL)) AS fought, MAX(mode <> 'practice' AND was_finished) AS finished FROM m GROUP BY visit_id)
    SELECT ${SLICE}, COUNT(*) AS visits, COUNT(n) AS played, TOTAL(n) AS browser_matches, TOTAL(fought > 0) AS started, TOTAL(finished) AS finished, TOTAL(fought > 1) AS again
    FROM v LEFT JOIN by_visit USING (visit_id) GROUP BY ${SLICE} ORDER BY visits DESC`,
  days: `WITH ${VISITS} SELECT balance_version, is_new, has_touch_screen, opened_at / ${DAY_MS} AS day, COUNT(*) AS visits
    FROM v WHERE opened_at / ${DAY_MS} > ?1 / ${DAY_MS} - ${DAYS} GROUP BY 1, 2, 3, 4 ORDER BY visits DESC`,
  modes: `WITH ${VISITS}, ${PLAYED} SELECT ${SLICE}, mode, melee_sides, COUNT(DISTINCT iif(browser_role <> 'guest', game, NULL)) AS matches, SUM(seconds_played) AS seconds
    FROM m JOIN v USING (visit_id) GROUP BY ${SLICE}, mode, melee_sides ORDER BY seconds DESC`,
  ships: `WITH ${VISITS}, between_two AS (SELECT fight_id, SUM(ship_score) AS both_scores FROM fight_ships GROUP BY fight_id
      HAVING COUNT(*) = 2 AND COUNT(ship_score) = 2 AND SUM(pilot_kind = 'human') = 2 AND MIN(team_number) <> MAX(team_number) AND MIN(ship_id) <> MAX(ship_id) AND SUM(fight_result = 'unfinished') = 0)
    SELECT ${SLICE}, ${SHIP_ID}, COUNT(*) AS fights, SUM(fight_result = 'won') AS won, SUM(fight_result = 'draw') AS drawn, SUM(ship_score) AS scores, SUM(both_scores - ship_score) AS opponent_scores, COUNT(DISTINCT visit_id) AS visits
    FROM between_two JOIN fight_ships USING (fight_id) JOIN fights USING (fight_id) JOIN matches USING (match_id) JOIN v USING (visit_id)
    WHERE melee_sides = 'duel' AND special_rule = 'none' AND tweaked_field_names_json = '[]' GROUP BY ${SLICE}, 5 ORDER BY fights DESC`,
  specials: `WITH ${VISITS} SELECT ${SLICE}, ${SHIP_ID}, COUNT(*) AS fights, SUM(special_ability_uses = 0) AS unused
    FROM fight_ships JOIN fights USING (fight_id) JOIN matches USING (match_id) JOIN v USING (visit_id)
    WHERE pilot_kind = 'human' AND ship_score IS NOT NULL AND fight_result <> 'unfinished' AND mode <> 'practice' AND tweaked_field_names_json = '[]' GROUP BY ${SLICE}, 5 ORDER BY fights DESC`,
  options: `WITH ${VISITS}, ${PLAYED}, ${PICKS} SELECT ${SLICE}, option, COUNT(DISTINCT visit_id) AS visits, COUNT(DISTINCT iif(changed, visit_id, NULL)) AS changed
    FROM picks JOIN v USING (visit_id) GROUP BY ${SLICE}, option ORDER BY visits DESC`,
  values: `WITH ${VISITS}, ${PLAYED}, ${PICKS} SELECT ${SLICE}, option, substr(value, 1, ${LONGEST_VALUE}) AS value, COUNT(*) AS matches
    FROM picks JOIN v USING (visit_id) GROUP BY ${SLICE}, option, 6 ORDER BY matches DESC`,
  online: `WITH ${VISITS}, ${GAMES} SELECT ${SLICE}, CASE WHEN went_on THEN 'played-on' WHEN trouble IS NOT NULL THEN 'went-wrong' WHEN joined THEN 'went-well' ELSE 'nobody-came' END AS outcome, trouble, COUNT(*) AS games
    FROM told JOIN v USING (visit_id) WHERE joined OR opened OR trouble IS NOT NULL GROUP BY ${SLICE}, outcome, trouble ORDER BY games DESC`,
};

/** The most rows a day that counting may read: Cloudflare allows the whole account, so the leaderboard too, 5 million. */
const MOST_READ_A_DAY = 2_000_000;
const HOUR_MS = 60 * 60_000;
/** With more rows than this in the database they are not counted any more: one count reads each some 20 times, so it could come to the leaderboard's share. */
export const MOST_TO_COUNT = 125_000;

/** The totals as they are kept and sent: each part's columns are named once, as there may be thousands of rows. */
export type PackedTotals = { counted_at: number } & Record<
  keyof typeof COUNTS,
  { columns: string[]; rows: unknown[][] }
>;
export function unpacked({ counted_at, ...parts }: PackedTotals): Totals {
  const rowsOf = ({ columns, rows }: PackedTotals['visits']) =>
    rows.map((values) => Object.fromEntries(columns.map((c, i) => [c, values[i]])));
  const none = Object.fromEntries(Object.keys(COUNTS).map((name) => [name, []])); // (a service older than this page doesn't send every part)
  return {
    counted_at,
    ...none,
    ...Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, rowsOf(part)])),
  } as unknown as Totals;
}

/**
 * The PackedTotals, as JSON: those that were kept, or new ones. Null: there are none, and too many rows to count.
 * `trouble` tells the owner what is wrong with them all the same.
 */
export async function totalsJson(
  db: Database,
  now: number,
  trouble: (what: 'too-much-to-count' | 'totals-not-kept', cause?: unknown) => void,
): Promise<string | null> {
  const [
    {
      results: [kept],
    },
    {
      results: [{ total }],
    },
  ] = await db.batch<{ counted_at: number; rows_read: number; totals_json: string; total: number }>([
    db.prepare('SELECT * FROM kept_totals WHERE totals_shape = ?').bind(SHAPE),
    db.prepare('SELECT TOTAL(row_count) AS total FROM rows_written_by_day'),
  ]);
  if (kept && now < kept.counted_at + keptFor(kept.rows_read)) return kept.totals_json;
  if (total > MOST_TO_COUNT) {
    trouble('too-much-to-count');
    return kept?.totals_json ?? null;
  }
  // (Of several who ask at once, one counts, and the others get the older ones. So does whoever asks after a count that broke down.)
  if (kept && !(await claimCount(db, kept.counted_at, now))) return kept.totals_json;
  const { json, rowsRead } = await countTotals(db, now);
  try {
    await db.batch([
      db
        .prepare(`INSERT INTO kept_totals (totals_shape, counted_at, rows_read, totals_json) VALUES (?, ?, ?, ?)
      ON CONFLICT (totals_shape) DO UPDATE SET counted_at = excluded.counted_at, rows_read = excluded.rows_read, totals_json = excluded.totals_json`)
        .bind(SHAPE, now, rowsRead, json),
    ]);
  } catch (cause) {
    trouble('totals-not-kept', cause);
  }
  return json;
}

/** How long totals are kept: an hour, or longer once counting them again every hour would read too much. */
const keptFor = (rowsRead: number): number => Math.max(HOUR_MS, (rowsRead / MOST_READ_A_DAY) * DAY_MS);

/** Take it on to count anew what was last counted then. False if somebody else just has. */
async function claimCount(db: Database, countedAt: number, now: number): Promise<boolean> {
  const [
    {
      results: [mine],
    },
  ] = await db.batch([
    db
      .prepare('UPDATE kept_totals SET counted_at = ? WHERE totals_shape = ? AND counted_at = ? RETURNING 1')
      .bind(now, SHAPE, countedAt),
  ]);
  return !!mine;
}

/** Count everything as of now. Returns it as it is given out, and how many rows that took to read. */
async function countTotals(db: Database, now: number): Promise<{ json: string; rowsRead: number }> {
  const names = Object.keys(COUNTS) as (keyof typeof COUNTS)[];
  const counted = await db.batch<object>(
    names.map((name) => db.prepare(`${COUNTS[name]} LIMIT ${MOST_ROWS}`).bind(now)),
  );
  const json = JSON.stringify({
    counted_at: now,
    ...Object.fromEntries(names.map((name, i) => [name, packed(counted[i].results)])),
  });
  return { json, rowsRead: counted.reduce((sum, { meta }) => sum + meta.rows_read, 0) };
}

const packed = (rows: object[]) => ({ columns: Object.keys(rows[0] ?? {}), rows: rows.map((r) => Object.values(r)) });
