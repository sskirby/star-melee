// The totals of how the game is played, as the service (usage/worker.ts) counts them and the usage page (tools/usage.html) gets them: never a
// row of one visit or match. They come in slices, by what can be picked on the page. A visit is in one slice only, with
// all its matches, so the page adds up the slices it wants (src/usage-figures.ts), and one count does for every choice.
//
// Bots are left out, and so are visits to the pilot arena.

import type { Database } from './worker.ts';

/** Raise it whenever Totals changes, so that no older ones are shown for them. */
export const SHAPE = 1;

const DAY_MS = 24 * 60 * 60_000;
/** Visits are this many days old at most, by `age`: 0, 1, 2... The last is all that is older. */
export const AGES = [7, 30, 90, Infinity] as const;
/** How many balance versions are told apart, from the newest. Older ones are 0. */
const VERSIONS = 6;
/** How many days have a count of their own, today (UTC) included. */
export const DAYS = 14;
/** The most rows of one kind, those with the most behind them first: more than all the ships in every slice. (Made-up messages could bring any number of names, and a row of the database holds 2 MB.) */
const MOST_ROWS = 5000;

/** What picking on the page goes by. (1 and 0 are yes and no.) */
export interface Slice {
  age: number;
  balance_version: number;
  /** This browser had played no match before. */
  is_new: 0 | 1;
  has_touch_screen: 0 | 1;
}
export interface Totals {
  counted_at: number;
  /** `played`: visits with a match. `browser_matches`: matches, an online one for each player's browser. The last three leave practice out: visits with a match, with one that ended, and with two or more. */
  visits: (Slice & { visits: number; played: number; browser_matches: number; started: number; finished: number; again: number })[];
  /** `day`: counted from 1970. Whatever the age. */
  days: (Omit<Slice, 'age'> & { day: number; visits: number })[];
  /** `seconds`: every player's own, online. */
  modes: (Slice & { mode: string; melee_sides: string; matches: number; seconds: number })[];
  /** Fights of one person's ship against another's by the game's own rules. `scores`: its scores in those fights, added up. */
  ships: (Slice & { ship_id: string; fights: number; won: number; drawn: number; scores: number; visits: number })[];
  /** Fights of people, `unused` without the special. */
  specials: (Slice & { ship_id: string; fights: number; unused: number })[];
  /** Visits with a match that could have the option, and those with one that did not leave it as usual. */
  options: (Slice & { option: string; visits: number; changed: number })[];
  /** What the options were set to, by match. Of settings, `setting.<name>`, only what was changed. */
  values: (Slice & { option: string; value: string; matches: number })[];
}

/** Each option, what it is for whoever changes nothing, and what a match (`m`) had, or NULL if it could not have it. */
export const OPTIONS = {
  special_rule: { usual: 'none', sql: "CASE m.mode WHEN 'melee' THEN m.special_rule END" },
  hazards: { usual: 'normal', sql: "CASE m.mode WHEN 'melee' THEN m.hazard_level END" },
  changing_centre: { usual: 'off', sql: "CASE WHEN m.melee_sides = 'free' OR m.team_goal = 'last' THEN iif(m.has_changing_central_body, 'on', 'off') END" },
  team_goal: { usual: 'last', sql: "CASE m.melee_sides WHEN 'teams' THEN m.team_goal END" },
  mission_level: { usual: 'normal', sql: "CASE m.melee_sides WHEN 'pve' THEN m.difficulty END" },
  campaign_difficulty: { usual: 'normal', sql: "CASE m.mode WHEN 'campaign' THEN m.difficulty END" },
  computer_level: { usual: 'normal', sql: `CASE WHEN m.mode = 'melee' AND m.melee_sides <> 'pve' THEN (SELECT iif(MIN(s.pilot_kind) = MAX(s.pilot_kind), substr(MIN(s.pilot_kind), 10), 'mixed')
    FROM fight_ships s WHERE s.fight_id = m.match_id || '/1' AND s.pilot_kind <> 'human' HAVING COUNT(*) > 0) END` },
  budgets: { usual: 'off', sql: "CASE m.melee_sides WHEN 'free' THEN iif(m.other_changed_options_json ->> 'budgets' IS NULL, 'off', 'on') END" },
  extra_points: { usual: 'off', sql: "CASE m.melee_sides WHEN 'teams' THEN iif(m.other_changed_options_json ->> 'extraPoints' IS NULL, 'off', 'on') END" },
  ships_kept: { usual: 'off', sql: "CASE WHEN m.melee_sides IN ('free', 'teams', 'pve') THEN iif(m.other_changed_options_json ->> 'shipsKept' IS NULL, 'off', 'on') END" },
  daily_run: { usual: 'off', sql: "CASE m.mode WHEN 'gauntlet' THEN iif(m.other_changed_options_json ->> 'dailyRun' IS NULL, 'off', 'on') END" },
  tweaks: { usual: 'off', sql: "iif(m.tweaked_field_names_json = '[]', 'off', 'on')" },
} as const satisfies Record<string, { usual: string; sql: string }>;
export type Option = keyof typeof OPTIONS;

const SLICE = 'age, balance_version, is_new, has_touch_screen';
/** The visits that count, each with its slice. ?1: the time now. */
const VISITS = `v AS (SELECT visit_id, opened_at, CASE ${AGES.slice(0, -1).map((days, i) => `WHEN opened_at > ?1 - ${days * DAY_MS} THEN ${i}`).join(' ')} ELSE ${AGES.length - 1} END AS age,
    iif(balance_version >= (SELECT MIN(balance_version) FROM (SELECT DISTINCT balance_version FROM visits ORDER BY balance_version DESC LIMIT ${VERSIONS})), balance_version, 0) AS balance_version,
    matches_played_before_at_least = 0 AS is_new, has_touch_screen
  FROM visits WHERE page_name = 'game' AND browser <> 'headless-chrome')`;
/** Everyone's matches but those of whoever only watched. An online one is here for each player's browser: `game` is the same for all of them. */
const PLAYED = "m AS (SELECT *, COALESCE(shared_online_match_id, match_id) AS game FROM matches WHERE browser_role <> 'watching')";
const USUAL = `json('${JSON.stringify(Object.fromEntries(Object.entries(OPTIONS).map(([name, { usual }]) => [name, usual])))}')`;
/** The options of each match, as whoever set them up had them, and everyone's settings. */
const PICKS = `picks AS (
    SELECT m.visit_id, o.key AS option, o.value, o.value <> ${USUAL} ->> o.key AS changed FROM m, json_each(json_object(${Object.entries(OPTIONS).map(([name, { sql }]) => `'${name}', ${sql}`).join(', ')})) o
      WHERE m.mode <> 'practice' AND m.browser_role <> 'guest' AND o.value IS NOT NULL
    UNION ALL SELECT m.visit_id, 'setting.' || s.key, s.value, 1 FROM m, json_each(m.changed_settings_json) s)`;

/** How to count each part of the totals. */
const COUNTS: Record<Exclude<keyof Totals, 'counted_at'>, string> = {
  visits: `WITH ${VISITS}, ${PLAYED}, by_visit AS (SELECT visit_id, COUNT(*) AS n, COUNT(DISTINCT iif(mode <> 'practice', game, NULL)) AS fought, MAX(mode <> 'practice' AND was_finished) AS finished FROM m GROUP BY visit_id)
    SELECT ${SLICE}, COUNT(*) AS visits, COUNT(n) AS played, TOTAL(n) AS browser_matches, TOTAL(fought > 0) AS started, TOTAL(finished) AS finished, TOTAL(fought > 1) AS again
    FROM v LEFT JOIN by_visit USING (visit_id) GROUP BY ${SLICE} ORDER BY visits DESC`,
  days: `WITH ${VISITS} SELECT balance_version, is_new, has_touch_screen, opened_at / ${DAY_MS} AS day, COUNT(*) AS visits
    FROM v WHERE opened_at / ${DAY_MS} > ?1 / ${DAY_MS} - ${DAYS} GROUP BY 1, 2, 3, 4 ORDER BY visits DESC`,
  modes: `WITH ${VISITS}, ${PLAYED} SELECT ${SLICE}, mode, melee_sides, COUNT(DISTINCT iif(browser_role <> 'guest', game, NULL)) AS matches, SUM(seconds_played) AS seconds
    FROM m JOIN v USING (visit_id) GROUP BY ${SLICE}, mode, melee_sides ORDER BY seconds DESC`,
  ships: `WITH ${VISITS}, between_two AS (SELECT fight_id FROM fight_ships GROUP BY fight_id
      HAVING COUNT(*) = 2 AND COUNT(ship_score) = 2 AND SUM(pilot_kind = 'human') = 2 AND MIN(team_number) <> MAX(team_number) AND MIN(ship_id) <> MAX(ship_id) AND SUM(fight_result = 'unfinished') = 0)
    SELECT ${SLICE}, ship_id, COUNT(*) AS fights, SUM(fight_result = 'won') AS won, SUM(fight_result = 'draw') AS drawn, SUM(ship_score) AS scores, COUNT(DISTINCT visit_id) AS visits
    FROM between_two JOIN fight_ships USING (fight_id) JOIN fights USING (fight_id) JOIN matches USING (match_id) JOIN v USING (visit_id)
    WHERE mode = 'melee' AND special_rule = 'none' AND tweaked_field_names_json = '[]' GROUP BY ${SLICE}, ship_id ORDER BY fights DESC`,
  specials: `WITH ${VISITS} SELECT ${SLICE}, ship_id, COUNT(*) AS fights, SUM(special_ability_uses = 0) AS unused
    FROM fight_ships JOIN fights USING (fight_id) JOIN matches USING (match_id) JOIN v USING (visit_id)
    WHERE pilot_kind = 'human' AND ship_score IS NOT NULL AND fight_result <> 'unfinished' AND mode <> 'practice' AND tweaked_field_names_json = '[]' GROUP BY ${SLICE}, ship_id ORDER BY fights DESC`,
  options: `WITH ${VISITS}, ${PLAYED}, ${PICKS} SELECT ${SLICE}, option, COUNT(DISTINCT visit_id) AS visits, COUNT(DISTINCT iif(changed, visit_id, NULL)) AS changed
    FROM picks JOIN v USING (visit_id) GROUP BY ${SLICE}, option ORDER BY visits DESC`,
  values: `WITH ${VISITS}, ${PLAYED}, ${PICKS} SELECT ${SLICE}, option, CAST(value AS TEXT) AS value, COUNT(*) AS matches
    FROM picks JOIN v USING (visit_id) GROUP BY ${SLICE}, option, CAST(value AS TEXT) ORDER BY matches DESC`,
};

/** The most rows a day that counting may read: Cloudflare allows the whole account, so the leaderboard too, 5 million. */
const MOST_READ_A_DAY = 2_000_000;
const HOUR_MS = 60 * 60_000;
/** How long totals are kept: an hour, or longer once counting them again every hour would read too much. */
const keptFor = (rowsRead: number): number => Math.max(HOUR_MS, (rowsRead / MOST_READ_A_DAY) * DAY_MS);

/** The totals as they are kept and sent: each part's columns are named once, as there may be thousands of rows. */
export type PackedTotals = { counted_at: number } & Record<keyof typeof COUNTS, { columns: string[]; rows: unknown[][] }>;
const packed = (rows: object[]) => ({ columns: Object.keys(rows[0] ?? {}), rows: rows.map((r) => Object.values(r)) });
export function unpacked({ counted_at, ...parts }: PackedTotals): Totals {
  const rowsOf = ({ columns, rows }: PackedTotals['visits']) => rows.map((values) => Object.fromEntries(columns.map((c, i) => [c, values[i]])));
  return { counted_at, ...Object.fromEntries(Object.entries(parts).map(([name, part]) => [name, rowsOf(part)])) } as unknown as Totals;
}

/** The PackedTotals, as JSON: those that were kept, or new ones. */
export async function totalsJson(db: Database, now: number): Promise<string> {
  const [{ results: [kept] }] = await db.batch<{ counted_at: number; rows_read: number; totals_json: string }>([db.prepare('SELECT * FROM kept_totals WHERE totals_shape = ?').bind(SHAPE)]);
  if (kept && now < kept.counted_at + keptFor(kept.rows_read)) return kept.totals_json;
  const names = Object.keys(COUNTS) as (keyof typeof COUNTS)[];
  const counted = await db.batch<object>(names.map((name) => db.prepare(`${COUNTS[name]} LIMIT ${MOST_ROWS}`).bind(now)));
  const json = JSON.stringify({ counted_at: now, ...Object.fromEntries(names.map((name, i) => [name, packed(counted[i].results)])) });
  const rowsRead = counted.reduce((sum, { meta }) => sum + meta.rows_read, 0);
  await db.batch([db.prepare(`INSERT INTO kept_totals (totals_shape, counted_at, rows_read, totals_json) VALUES (?, ?, ?, ?)
    ON CONFLICT (totals_shape) DO UPDATE SET counted_at = excluded.counted_at, rows_read = excluded.rows_read, totals_json = excluded.totals_json`).bind(SHAPE, now, rowsRead, json)]);
  return json;
}
