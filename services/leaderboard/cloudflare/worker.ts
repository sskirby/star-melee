// The shared gauntlet leaderboard's service, a Cloudflare Worker with a D1 database (services/leaderboard/README.md says how it all fits together).
//
//   GET  /runs?season=1   the best runs of a season that have been checked, and the best on its newest balance version
//   GET  /runs/daily      what everyone flies today, and the best run of each player who has. ?day=20811 for one of the days before
//                         (?players=2 with either: the same of runs of two)
//   GET  /runs/health     whether runs get through and old ones are deleted, in numbers (Health below), for whoever looks after the game
//   POST /runs            a finished run ({ name, beside, secret, ...SentRun }; `beside`: the name of the other player, in a run of two), which nobody sees until its replay came to the same points
//   POST /runs/rename     { secret, name, beside, sameDay }: another name for the run that was sent with this, once Claude has judged it ({ renamed: whether it is on the list })
//   POST /runs/delete     { secrets }: erases the runs that were sent with these, and says which those were ({ deleted: ids })
//
// Cloudflare refuses a Worker that exports anything but its default (types are fine).
//
// It never plays a run: the free plan gives a request 10 ms. A GitHub job does (services/leaderboard/github-actions/runs.ts), which this starts
// when a run comes in and no other new one was waiting. That job reads and writes the database itself, so there is nothing here that anyone could use to get a run on the list unchecked.

import {
  asSentRun,
  hashOf,
  isSecret,
  LISTED,
  MAX_DELETED,
  MAX_KEYS_LENGTH,
  MARK_LENGTH,
  namesOf,
  SEASON,
  type Refusal,
  type SentRun,
  type ShownRun,
} from '../../../src/leaderboard/sent-run.ts';
import { shipIdOfNow } from '../../../src/config/old-ship-ids.ts';
import { dayAt, endOf, firstKept, type DayRun } from '../../../src/leaderboard/day.ts';
import { rollOpponents, rollPairs } from '../../../src/gauntlet/opponents.ts';
import { isRude, nameToShow } from '../../../src/leaderboard/rude-names.ts';
import { isKeyLog } from '../../../src/replay/run-keys.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { jsonOf } from '../../shared/body.ts';
import { ERASE } from './erase.ts';
import { report, reportNowAndThen, running, type Version } from '../../shared/report.ts';
import { FIGHTS, SHIPS } from './roster.ts';
import { senderOf } from '../../shared/sender.ts';

/** The parts of Cloudflare's D1 that this uses. */
export interface Database {
  prepare(sql: string): Statement;
}
interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}
export interface Env {
  DB: Database;
  /** Counts what each address sent in the last minute (wrangler.json). */
  SENDING: { limit(by: { key: string }): Promise<{ success: boolean }> };
  /** The same for who asks to delete or rename runs, so that someone who just sent two can delete them at once. */
  DELETING: Env['SENDING'];
  /** A token of GitHub's that may start the repository's workflows. Without one, runs wait for GitHub's own timer, which can be hours late. */
  GITHUB_TOKEN?: string;
  VERSION?: Version;
}
/** What Cloudflare lets a Worker do besides answering: work on after the answer has gone. */
interface Context {
  waitUntil(work: Promise<unknown>): void;
}

/** How many runs may wait to be checked, so that nobody can fill the database, or keep the job busy for days. */
const MAX_WAITING = 500;
/** More than any run takes with its name around it. */
const MAX_BODY = 2 * MAX_KEYS_LENGTH + 2000;

const answer = (status: number, body: unknown, cache = 'no-store') =>
  new Response(JSON.stringify(body), {
    status,
    // (Any page may ask: there is nothing here that only some may see.)
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': cache },
  });
const refuse = (status: number, error: Refusal) => answer(status, { error });

/** How long a list is given out again without asking the database, which may read only so many rows a day. */
const LIST_MS = 60_000;
/** The lists asked for lately, for as long as Cloudflare keeps this Worker running. */
const lists = new WeakMap<Database, Map<string, { at: number; runs: ShownRun[] }>>();

async function known(env: Env, key: string, ask: () => Promise<ShownRun[]>): Promise<ShownRun[]> {
  let all = lists.get(env.DB);
  if (!all) lists.set(env.DB, (all = new Map()));
  let latest = all.get(key);
  if (!latest || Date.now() - latest.at >= LIST_MS) all.set(key, (latest = { at: Date.now(), runs: await ask() }));
  return latest.runs;
}

const list = async (env: Env, season: number, two: boolean): Promise<Response> =>
  answer(
    200,
    { runs: await known(env, `season ${season}${two ? ' two' : ''}`, () => best(env, season, two)) },
    'public, max-age=60',
  );

/** The columns of a list. */
const SHOWN = `id, name, ship, points, won, of, upgrades, repairs, partner_result AS partner, sent_at AS at, balance, substr(secret_hash, 1, ${MARK_LENGTH}) AS mark, stand_in AS standIn, wanted IS NOT NULL AS renaming`;
type ShownRow = Omit<ShownRun, 'upgrades' | 'partner' | 'standIn' | 'renaming'> & {
  upgrades: string;
  partner: string | null;
  standIn: number;
  renaming: number;
};
const asShown = ({ partner, standIn, renaming, ...r }: ShownRow): ShownRun => ({
  ...r,
  upgrades: JSON.parse(r.upgrades) as string[],
  ...(partner && { partner: JSON.parse(partner) as ShownRun['partner'] }),
  ...(standIn && { standIn: true as const }),
  ...(renaming && { renaming: true as const }),
});

async function best(env: Env, season: number, two: boolean): Promise<ShownRun[]> {
  const shown = `FROM runs WHERE status = 'shown' AND season = ? AND day IS NULL AND partner IS ${two ? 'NOT NULL' : 'NULL'}`;
  const top = async (which: string, ...values: number[]) =>
    (
      await env.DB.prepare(`SELECT ${SHOWN} ${shown} ${which} ORDER BY points DESC, id LIMIT ${LISTED}`)
        .bind(season, ...values)
        .all<ShownRow>()
    ).results;
  // (Two lists: runs flown on older versions may fill the first, and the game can show the newest version's alone.)
  const rows = [...(await top('')), ...(await top(`AND balance = (SELECT MAX(balance) ${shown})`, season))];
  return [...new Map(rows.map((r) => [r.id, asShown(r)])).values()].sort((a, b) => b.points - a.points || a.id - b.id);
}

/** What everyone flies on a day, if there is anything. */
async function dayRun(env: Env, day: number, two: boolean): Promise<DayRun | null> {
  const row = await env.DB.prepare(
    `SELECT day, seed, ship, opponents${two ? ', partner FROM days_of_two' : ' FROM days'} WHERE day = ?`,
  )
    .bind(day)
    .first<Omit<DayRun, 'opponents'> & { opponents: string }>();
  return row && { ...row, opponents: JSON.parse(row.opponents) as string[] };
}

const HOUR_MS = 60 * 60_000,
  DAY_MS = 24 * HOUR_MS;
/** How far apart the timer's ticks are. */
const TICK_MS = 5 * 60_000;

/** So many of a season's best runs are kept, of one player and of two, and as many of the best on its newest balance version: more than are listed, to take the place of those that players delete. */
const KEPT = 500;
/** The others go so many days after they were sent. */
const KEPT_DAYS = 30;

/** Delete the runs that no list has any more, and note how many. (Runs that wait, failed or were erased are none of this one's business.) */
async function tidy(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare(
    `DELETE FROM runs WHERE id IN (SELECT id FROM (
     SELECT id, sent_at, balance, MAX(balance) OVER (PARTITION BY season, partner IS NULL) AS newest,
       ROW_NUMBER() OVER (PARTITION BY season, partner IS NULL ORDER BY points DESC, id) AS place,
       ROW_NUMBER() OVER (PARTITION BY season, partner IS NULL, balance ORDER BY points DESC, id) AS place_on_version
     FROM runs WHERE status = 'shown' AND day IS NULL
   ) WHERE sent_at < ? AND place > ${KEPT} AND NOT (balance IS newest AND place_on_version <= ${KEPT})) RETURNING id`,
  )
    .bind(now - KEPT_DAYS * DAY_MS)
    .all();
  await note(env, 'cleanUp', now, { deleted: results.length });
}

/** The numbers of `GET /runs/health`. Times are in seconds. */
interface Counts {
  /** The runs not checked yet, and how long the oldest has waited. */
  waiting: { runs: number; oldest: number | null };
  /** The same for those whose replay broke down, which are tried again an hour later. */
  retrying: { runs: number; oldest: number | null };
  /** The runs that went live in the last 24 hours, how many of those after a replay that broke down, and how long after they were sent the others did. */
  live: { runs: number; retried: number; median: number | null; slowest: number | null };
  /** The runs that failed their check in the last 24 hours, by why. */
  failed: { problem: string; runs: number }[];
  /** All that is stored, by status ('unchecked', 'shown', 'failed', 'removed' by the owner, 'deleted' by the player), how many of those are daily runs, and the size of their keys. */
  stored: { status: string; runs: number; daily: number; bytes: number }[];
  /** Daily runs and days that are older than those kept. Counted just after they are deleted, so any is one too many. */
  overdue: { runs: number; days: number };
}
/** `at`: when it was counted. `cleanUp`: when the runs on no list were last deleted, and how many. Null until the timer has done either once. */
export type Health = {
  [K in 'runs' | 'cleanUp']: ((K extends 'runs' ? Counts : { deleted: number }) & { at: number }) | null;
};

const note = (env: Env, part: keyof Health, at: number, said: object) =>
  env.DB.prepare(
    'INSERT INTO health (part, at, said) VALUES (?, ?, ?) ON CONFLICT (part) DO UPDATE SET at = excluded.at, said = excluded.said',
  )
    .bind(part, at, JSON.stringify(said))
    .all();

/** What a query of the database finds. */
const rowsOf = async <T>(env: Env, sql: string, ...values: number[]): Promise<T[]> =>
  (
    await env.DB.prepare(sql)
      .bind(...values)
      .all<T>()
  ).results;

const seconds = (ms: number): number => Math.round(ms / 1000);

/** Count how the leaderboard is doing. It reads every run, so only the timer does it, and whoever asks gets what it noted. */
async function count(env: Env, now: number): Promise<void> {
  const since = now - DAY_MS;
  const live = await wentLive(env, since);
  const [overdue] = await rowsOf<Counts['overdue']>(
    env,
    'SELECT (SELECT COUNT(*) FROM runs WHERE day < ?1) AS runs, (SELECT COUNT(*) FROM (SELECT day FROM days UNION ALL SELECT day FROM days_of_two) WHERE day < ?1) AS days',
    firstKept(dayAt(now)),
  );
  const counts: Counts = {
    waiting: await uncheckedRuns(env, 'breakdowns = 0', now),
    retrying: await uncheckedRuns(env, 'breakdowns > 0', now),
    live,
    failed: await rowsOf(
      env,
      `SELECT CASE WHEN problem LIKE 'said %' THEN 'other points' ELSE substr(problem, 1, 100) END AS problem, COUNT(*) AS runs FROM runs WHERE status = 'failed' AND checked_at >= ? GROUP BY 1 ORDER BY runs DESC, 1 LIMIT 20`,
      since,
    ),
    stored: await rowsOf(
      env,
      'SELECT status, COUNT(*) AS runs, COUNT(day) AS daily, SUM(LENGTH(keys) + COALESCE(LENGTH(partner), 0)) AS bytes FROM runs GROUP BY status ORDER BY status',
    ),
    overdue,
  };
  await note(env, 'runs', now, counts);
}

/** The runs that went live since then. */
async function wentLive(env: Env, since: number): Promise<Counts['live']> {
  const live = await rowsOf<{ ms: number; breakdowns: number }>(
    env,
    `SELECT checked_at - sent_at AS ms, breakdowns FROM runs WHERE status = 'shown' AND checked_at >= ? ORDER BY ms`,
    since,
  );
  const took = live.filter((r) => !r.breakdowns).map((r) => seconds(r.ms));
  return {
    runs: live.length,
    retried: live.length - took.length,
    median: took[took.length >> 1] ?? null,
    slowest: took.at(-1) ?? null,
  };
}

/** The runs that wait for their check, those of `which` (a condition in SQL) alone. */
async function uncheckedRuns(env: Env, which: string, now: number): Promise<Counts['waiting']> {
  const [{ runs, first }] = await rowsOf<{ runs: number; first: number | null }>(
    env,
    `SELECT COUNT(*) AS runs, MIN(sent_at) AS first FROM runs WHERE status = 'unchecked' AND ${which}`,
  );
  // (One may have come since the timer went off.)
  return { runs, oldest: first === null ? null : Math.max(0, seconds(now - first)) };
}

/** The workflow that checks runs. */
const CHECK = 'https://api.github.com/repos/sskirby/star-melee/actions/workflows/leaderboard-check.yml';

/**
 * Have the waiting runs checked now, unless a check is on its way or at work. Not after one that failed either, until
 * it `isTimeToRetry`, or each run sent would start another while something is wrong. (If two ask at the same moment, GitHub
 * still runs one at a time: `concurrency` in the workflow.)
 */
async function startCheck(
  { GITHUB_TOKEN, VERSION }: Env,
  { isTimeToRetry }: { isTimeToRetry: boolean },
): Promise<void> {
  if (!GITHUB_TOKEN) return;
  // (GitHub answers nobody who doesn't say who they are.)
  const headers = {
    authorization: `Bearer ${GITHUB_TOKEN}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'star-melee-leaderboard',
  };
  const latest = await fetch(`${CHECK}/runs?per_page=1`, { headers });
  if (latest.ok) {
    const {
      workflow_runs: [run],
    } = (await latest.json()) as { workflow_runs: { status: string; conclusion: string | null }[] };
    if (run && (run.status !== 'completed' || (run.conclusion !== 'success' && !isTimeToRetry))) return;
  }
  const res = await fetch(`${CHECK}/dispatches`, { method: 'POST', headers, body: JSON.stringify({ ref: 'main' }) });
  if (res.ok) return;
  console.error(`GitHub did not start the check: ${res.status}`); // (in the Worker's log; the timer below asks again)
  if (isTimeToRetry)
    await report(
      'check-not-started',
      `GitHub does not start the leaderboard's check: ${res.status}`,
      running('leaderboard', VERSION),
    );
}

/** How many runs wait, how many of them may be checked now, and the first of those that no check has taken yet. */
const waiting = async (env: Env, now: number) =>
  (await env.DB.prepare(
    `SELECT COUNT(*) AS n, COUNT(CASE WHEN retry_at <= ?1 THEN 1 END) AS ready, MIN(CASE WHEN taken = 0 AND retry_at <= ?1 THEN id END) AS first FROM runs WHERE status = 'unchecked'`,
  )
    .bind(now)
    .first<{ n: number; ready: number; first: number | null }>())!;

/** How many runs on the list have a name that Claude is to judge now: a new one from their player, or one that got no answer. */
const unjudged = async (env: Env, now: number): Promise<number> =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM runs WHERE status = 'shown' AND judged = 0 AND name_retry_at <= ?`)
    .bind(now)
    .first<{ n: number }>())!.n;

const senderIn = (request: Request) => ({ key: senderOf(request.headers.get('cf-connecting-ip') ?? '') });

/** What to call a run: the player's name, with that of whoever flew `beside` them. '' if theirs isn't fit to show. (The other's, which they didn't choose, is then just left out, also if only the two together are rude.) */
function namesTyped(name: unknown, beside?: unknown): string {
  const own = nameToShow(name);
  if (!own) return '';
  const both = namesOf(own, nameToShow(beside) ?? '');
  return isRude(both) ? own : both;
}

type Entry = Awaited<ReturnType<typeof asEntry>>;

/** Are these secrets of runs, and no more than may come at once? */
const areSecrets = (list: unknown): list is string[] =>
  Array.isArray(list) && list.length <= MAX_DELETED && list.every(isSecret);

async function answerTo(request: Request, env: Env, context: Context): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url),
    two = searchParams.get('players') === '2';
  switch (`${request.method} ${pathname}`) {
    case 'GET /runs':
      return seasonList(env, searchParams.get('season'), two);
    case 'GET /runs/daily':
      return daily(env, searchParams.get('day'), two);
    case 'GET /runs/health':
      return answer(200, await healthOf(env));
    case 'POST /runs':
      // (Sent as plain text: a browser asks for leave first (OPTIONS) before it sends JSON to another site.)
      return take(request, env, context);
    case 'POST /runs/rename':
      return rename(request, env, context);
    case 'POST /runs/delete':
      return erase(request, env);
  }
  return ADDRESSES.includes(pathname) ? answer(405, { error: 'method' }) : answer(404, { error: 'not-found' });
}

/** A season's list, if `asked` is a season that has one. */
function seasonList(env: Env, asked: string | null, two: boolean): Response | Promise<Response> {
  const season = Number(asked);
  return Number.isInteger(season) && season > 0 && season <= SEASON
    ? list(env, season, two)
    : answer(400, { error: 'season' });
}

/** The list of a day: each name's best run. `left`: how long today still lasts, in ms, as the player's clock may be wrong. */
async function daily(env: Env, asked: string | null, two: boolean): Promise<Response> {
  const now = Date.now(),
    today = dayAt(now),
    day = asked === null ? today : Number(asked);
  if (!Number.isInteger(day) || day < firstKept(today) || day > today) return answer(400, { error: 'day' });
  const run = day === today ? await todaysRun(env, today, two) : await dayRun(env, day, two);
  const runs = run ? await known(env, `day ${day}${two ? ' two' : ''}`, () => bestOfDay(env, day, two)) : [];
  const left = endOf(today) - now;
  return answer(200, { today, left, run, runs }, `public, max-age=${Math.min(60, Math.floor(left / 1000))}`);
}

/** Today's, for one or for two, drawn by whoever asks first. Its ships are none of the last few days'. (Nobody can know it, or practise, before the day.) */
async function todaysRun(env: Env, today: number, two: boolean): Promise<DayRun> {
  const drawn = await dayRun(env, today, two);
  if (drawn) return drawn;
  await keepDayRun(env, drawDayRun(today, two, await flownLately(env, today, two)));
  return (await dayRun(env, today, two))!;
}

/** Keep the run of a day, unless the day has one already: two may ask at the same moment, and the first one's counts. */
async function keepDayRun(env: Env, { day, seed, ship, opponents, partner }: DayRun): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO ${partner ? 'days_of_two (day, seed, ship, opponents, partner) VALUES (?, ?, ?, ?, ?)' : 'days (day, seed, ship, opponents) VALUES (?, ?, ?, ?)'} ON CONFLICT DO NOTHING RETURNING day`,
  )
    .bind(day, seed, ship, JSON.stringify(opponents), ...(partner ? [partner] : []))
    .first();
}

/** A run for a day, for one or for two, with none of the ships `flown` as a player's. */
function drawDayRun(day: number, two: boolean, flown: readonly (string | undefined)[]): DayRun {
  const [seed] = crypto.getRandomValues(new Uint32Array(1)),
    rng = makeRng(seed),
    fresh = SHIPS.filter((s) => !flown.includes(s.id));
  const [ship] = fresh.splice(Math.floor(rng() * fresh.length), 1),
    partner = two ? fresh[Math.floor(rng() * fresh.length)] : null;
  const opponents = partner ? rollPairs([ship, partner], SHIPS, FIGHTS, rng) : rollOpponents(ship, SHIPS, FIGHTS, rng);
  return { day, seed, ship: ship.id, opponents: opponents.map((s) => s.id), ...(partner && { partner: partner.id }) };
}

/** The ships of the days that are still kept, of one player or of two. */
async function flownLately(env: Env, today: number, two: boolean): Promise<(string | undefined)[]> {
  const { results } = await env.DB.prepare(
    `SELECT ship${two ? ', partner FROM days_of_two' : ' FROM days'} WHERE day >= ?`,
  )
    .bind(firstKept(today))
    .all<{ ship: string; partner?: string }>();
  return results.flatMap((r) => [r.ship, r.partner]).map((id) => id && shipIdOfNow(id));
}

/** Each name's best run of a day, best first. */
async function bestOfDay(env: Env, day: number, two: boolean): Promise<ShownRun[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM (SELECT ${SHOWN}, ROW_NUMBER() OVER (PARTITION BY lower(name) ORDER BY points DESC, id) AS place FROM runs WHERE day = ? AND status = 'shown' AND partner IS ${two ? 'NOT NULL' : 'NULL'}) WHERE place = 1 ORDER BY points DESC, id LIMIT ${LISTED}`,
  )
    .bind(day)
    .all<ShownRow & { place?: number }>();
  return results.map(({ place, ...r }) => asShown(r));
}

async function healthOf(env: Env): Promise<Health> {
  const { results } = await env.DB.prepare('SELECT part, at, said FROM health').all<{
    part: keyof Health;
    at: number;
    said: string;
  }>();
  return {
    runs: null,
    cleanUp: null,
    ...Object.fromEntries(results.map(({ part, at, said }) => [part, { at, ...JSON.parse(said) }])),
  };
}

async function take(request: Request, env: Env, context: Context): Promise<Response> {
  // (Cloudflare sets this header. The address is only counted, never kept.)
  const { success } = await env.SENDING.limit(senderIn(request));
  if (!success) return refuse(429, 'too-often');
  const sent = await jsonOf(request, MAX_BODY);
  const run = asSentRun(sent);
  if (!run) return refuse(400, 'not-a-run');
  const { name: typed, beside, secret } = sent as { name?: unknown; beside?: unknown; secret?: unknown },
    name = namesTyped(typed, run.partner && !run.partner.computer && beside);
  if (!name) return refuse(400, 'name');
  if (run.day !== undefined) {
    const refusal = await refusalOfDayRun(env, run, run.day);
    if (refusal) return refusal;
  }
  const entry = await asEntry(run, name, secret);
  // (`deletable`: the player can delete it with this secret. Not a run that somebody else sent, or that came without one.)
  const stored = await store(env, entry);
  if (!stored) return answerUnstored(env, context, entry);
  // (Only the first in line asks, so a flood of runs asks once. The timer below sees to any that its check doesn't take.)
  if ((await waiting(env, Date.now())).first === stored.id)
    context.waitUntil(startCheck(env, { isTimeToRetry: false }));
  return answer(202, { taken: true, deletable: !!entry.hash });
}

/** Why a run of the day can't be taken, or null. */
async function refusalOfDayRun(env: Env, run: SentRun, day: number): Promise<Response | null> {
  const today = dayAt(Date.now()),
    of = day >= firstKept(today) && day <= today ? await dayRun(env, day, !!run.partner) : null;
  if (!of) return refuse(410, 'day-over');
  // (The day may have been drawn, or the run flown, before a ship was renamed.)
  if (!isSameShip(of.ship, run.ship) || !isSameShip(of.partner, run.partner?.ship)) return refuse(400, 'not-a-run');
  if (!isKeyLog(run.keys) || (run.partner && !isKeyLog(run.partner.keys))) return refuse(400, 'not-a-run');
  return null;
}

const isSameShip = (a = '', b = ''): boolean => shipIdOfNow(a) === shipIdOfNow(b);

/** A run that was sent, as the database has it. */
const asEntry = async (run: SentRun, name: string, secret: unknown) => ({
  run,
  name,
  day: run.day ?? null,
  picks: JSON.stringify(run.picks),
  partner: run.partner ? JSON.stringify(run.partner) : null,
  hash: isSecret(secret) ? await hashOf(secret) : null,
  fingerprint: run.day === undefined ? null : await hashOf(run.keys + (run.partner?.keys ?? '')),
});

/** Keep a run until it is checked, unless it is there already or too many are waiting: then null. */
const store = (env: Env, { run, name, day, picks, partner, hash, fingerprint }: Entry) =>
  env.DB.prepare(
    `INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at, secret_hash, day, fingerprint, partner) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM runs WHERE status = 'unchecked') < ${MAX_WAITING} ON CONFLICT DO NOTHING RETURNING id`,
  )
    .bind(
      name,
      run.release,
      run.ship,
      run.seed,
      picks,
      run.keys,
      run.points,
      Date.now(),
      hash,
      day,
      fingerprint,
      partner,
    )
    .first<{ id: number }>();

/** The answer for a run that wasn't kept: it was sent before, or too many are waiting. */
async function answerUnstored(
  env: Env,
  context: Context,
  { run, name, day, picks, partner, hash, fingerprint }: Entry,
): Promise<Response> {
  const before = await env.DB.prepare(
    `SELECT status IN ('unchecked', 'shown') AND seed = ?1 AND (name = ?3 OR refused = ?3) AND release = ?4 AND picks = ?5 AND keys = ?6 AND points = ?7 AND day IS ?9 AND partner IS ?11 AS same, secret_hash = ?8 AS theirs FROM runs WHERE (seed = ?1 AND ship = ?2) OR (day = ?9 AND fingerprint = ?10) ORDER BY seed = ?1 DESC`,
  )
    .bind(run.seed, run.ship, name, run.release, picks, run.keys, run.points, hash, day, fingerprint, partner)
    .first<{ same: number; theirs: number | null }>();
  if (!before) {
    context.waitUntil(
      reportNowAndThen(
        env.DB,
        'too-many-waiting',
        `The leaderboard takes no more runs: ${MAX_WAITING} wait for their check`,
        running('leaderboard', env.VERSION),
      ),
    );
    return refuse(503, 'full');
  }
  // The answer to the first time may have got lost, so the same run once more gets the same answer.
  const deletable = !!before.theirs;
  return before.same
    ? answer(202, { taken: true, deletable })
    : answer(409, { error: 'sent-before' satisfies Refusal, deletable });
}

/**
 * Take another name for the run that was sent with this secret, but not one that was found rude on it. Claude judges it before anyone sees it.
 * `sameDay`: the secrets of other runs of that day from the same browser. Those with the same name get the new one too, or the day's list would have the player twice.
 */
async function rename(request: Request, env: Env, context: Context): Promise<Response> {
  if (!(await env.DELETING.limit(senderIn(request))).success) return refuse(429, 'too-often');
  const asked = (await jsonOf(request, MAX_BODY)) ?? {},
    { secret, name: typed, beside, sameDay = [] } = asked as Partial<Record<string, unknown>>;
  if (!isSecret(secret) || !areSecrets(sameDay)) return answer(400, { error: 'secret' });
  const [alone, both] = [namesTyped(typed), namesTyped(typed, beside)];
  if (!alone) return refuse(400, 'name');
  const hash = await hashOf(secret);
  const run = await listedRun(env, hash, alone, both);
  if (!run) return answer(200, { renamed: false });
  const name = run.two ? both : alone;
  if (run.rude) return refuse(400, 'name');
  const others = await unjudged(env, Date.now());
  await wantName(env, name, hash, run, sameDay);
  lists.delete(env.DB);
  // (As for new runs: only the first in line asks, and the timer sees to the rest.)
  if (!others) context.waitUntil(startCheck(env, { isTimeToRetry: false }));
  return answer(200, { renamed: true });
}

/** Whether a second player has a name on a run, which a computer hasn't. */
const BESIDE = `(partner IS NOT NULL AND partner ->> '$.computer' IS NULL)`;

/** The run on the list that was sent with the secret of this hash. `rude`: the name it would get now was found rude on it. */
const listedRun = (env: Env, hash: string, alone: string, both: string) =>
  env.DB.prepare(
    `SELECT name, day, lower(refused) IS lower(CASE WHEN ${BESIDE} THEN ?3 ELSE ?2 END) AS rude, ${BESIDE} AS two FROM runs WHERE status = 'shown' AND secret_hash = ?1`,
  )
    .bind(hash, alone, both)
    .first<{ name: string; day: number | null; rude: number; two: number }>();

/** Have Claude judge this name for the run with the secret of `hash`, and for those of `sameDay` that share its old one. */
async function wantName(
  env: Env,
  name: string,
  hash: string,
  run: { name: string; day: number | null },
  sameDay: readonly string[],
): Promise<void> {
  await env.DB.prepare(
    `UPDATE runs SET wanted = ?1, judged = 0, name_retry_at = 0 WHERE lower(refused) IS NOT lower(?1) AND ((status = 'shown' AND secret_hash = ?2) OR (status IN ('shown', 'unchecked') AND day = ?3 AND lower(name) = lower(?5) AND secret_hash IN (SELECT value FROM json_each(?4))))`,
  )
    .bind(name, hash, run.day, JSON.stringify(await Promise.all(sameDay.map(hashOf))), run.name)
    .all();
}

/** Erase the runs that were sent with these secrets, whatever came of them. Those that no run has don't matter. */
async function erase(request: Request, env: Env): Promise<Response> {
  if (!(await env.DELETING.limit(senderIn(request))).success) return refuse(429, 'too-often');
  const secrets = ((await jsonOf(request, MAX_BODY)) as { secrets?: unknown } | null)?.secrets;
  if (!areSecrets(secrets)) return answer(400, { error: 'secrets' });
  const { results } = await env.DB.prepare(
    `UPDATE runs SET status = 'deleted', ${ERASE} WHERE secret_hash IN (SELECT value FROM json_each(?)) RETURNING id`,
  )
    .bind(JSON.stringify(await Promise.all(secrets.map(hashOf))))
    .all<{ id: number }>();
  lists.delete(env.DB); // (Other copies of this Worker may give them out for up to a minute more.)
  return answer(200, { deleted: results.map((r) => r.id) });
}

/** All there are: another method is refused at these, and nothing is found anywhere else. */
const ADDRESSES: readonly string[] = ['/runs', '/runs/daily', '/runs/health', '/runs/rename', '/runs/delete'];

/** Delete the runs of the days that are no longer kept, and those days. */
async function deleteOldDays(env: Env, now: number): Promise<void> {
  for (const table of ['runs', 'days', 'days_of_two'])
    await env.DB.prepare(`DELETE FROM ${table} WHERE day < ?`)
      .bind(firstKept(dayAt(now)))
      .all();
}

export default {
  async fetch(request: Request, env: Env, context: Context): Promise<Response> {
    try {
      return await answerTo(request, env, context);
    } catch (cause) {
      const what = `${request.method} ${new URL(request.url).pathname}`; // (one of the addresses above: any other is turned away before it can fail)
      console.error(`could not answer ${what}:`, cause);
      context.waitUntil(
        reportNowAndThen(env.DB, 'request-failed', `The leaderboard could not answer ${what}`, {
          ...running('leaderboard', env.VERSION),
          cause,
        }),
      );
      return answer(500, { error: 'broken' });
    }
  },
  /**
   * Every five minutes (wrangler.json): runs still waiting, or names not judged yet, had their check fail to start, or came too late for the last one.
   * If the last check failed, the next is started on the hour. The runs of days that are no longer kept go then too, and
   * once a day the runs that no list has. Then it counts how things stand, for `GET /runs/health`.
   */
  async scheduled({ scheduledTime }: { scheduledTime: number }, env: Env): Promise<void> {
    const onTheHour = scheduledTime % HOUR_MS < TICK_MS;
    // (Each part apart, so that one that fails doesn't stop the others. The owner hears of it once an hour.)
    const attempt = async (what: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (e) {
        console.error(`could not ${what}:`, e);
        if (onTheHour)
          await report('timer-failed', `The leaderboard's timer could not ${what}`, {
            ...running('leaderboard', env.VERSION),
            cause: e,
          });
      }
    };
    await attempt('start the check', async () => {
      if ((await waiting(env, scheduledTime)).ready || (await unjudged(env, scheduledTime)))
        await startCheck(env, { isTimeToRetry: onTheHour });
    });
    if (!onTheHour) return;
    await attempt('delete old days', () => deleteOldDays(env, scheduledTime));
    if (scheduledTime % DAY_MS < TICK_MS)
      await attempt('delete runs that are on no list', () => tidy(env, scheduledTime)); // (once a day, as it reads every run)
    await attempt('count the runs', () => count(env, scheduledTime));
  },
};
