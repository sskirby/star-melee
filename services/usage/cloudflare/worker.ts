// The service that keeps how the game is played, a Cloudflare Worker with a D1 database (services/usage/README.md says how it all fits together).
//
//   POST /usage   a visit, with the match that has just ended if there is one, and what happened in online games (SentUsage, src/telemetry/usage-rows.ts)
//   GET  /totals  what it all comes to (PackedTotals, services/usage/cloudflare/totals.ts), for whoever has the page's key (authorization: Bearer <key>)
//
// Cloudflare refuses a Worker that exports anything but its default (types are fine).

import { jsonOf } from '../../shared/body.ts';
import { reportNowAndThen, running, type Version } from '../../shared/report.ts';
import { senderOf } from '../../shared/sender.ts';
import {
  FIGHT,
  FIGHT_SHIP,
  MATCH,
  MAX_USAGE_LENGTH,
  ONLINE_STEP,
  VISIT,
  wrongInUsage,
  type SentUsage,
} from '../../../src/telemetry/usage-rows.ts';
import { totalsJson } from './totals.ts';

/** The parts of Cloudflare's D1 that this uses. */
export interface Database {
  prepare(sql: string): Statement;
  /** Does all of them, or none if one fails. */
  batch<Row>(statements: Statement[]): Promise<{ results: Row[]; meta: { rows_read: number } }[]>;
}
export interface Statement {
  bind(...values: (string | number)[]): Statement;
}
export interface Env {
  DB: Database;
  /** Counts what each address sent in the last minute (wrangler.json). */
  SENDING: { limit(by: { key: string }): Promise<{ success: boolean }> };
  VERSION?: Version;
  /** The key that opens the totals. Without one nobody gets them. */
  PAGE_KEY?: string;
}
/** What Cloudflare lets a Worker do besides answering: work on after the answer has gone. */
interface Context {
  waitUntil(work: Promise<unknown>): void;
}

/** What the database refuses a message with that would take it over its rows for the day (services/usage/cloudflare/migrations). */
const FULL = 'leaves_the_leaderboard_its_share';
const DAY_MS = 24 * 60 * 60_000;

const answer = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
  });

/** Add rows to a table, but for those it has already: a browser that got no answer may send them again. (One value however many rows, as D1 takes 100 at most.) */
function insert(db: Database, table: string, columns: readonly string[], rows: readonly object[]): Statement {
  const values = columns.map((c) => `value ->> '${c}'`),
    known = rows.map((r) => Object.fromEntries(columns.map((c) => [c, (r as Record<string, unknown>)[c]])));
  return db
    .prepare(
      `INSERT INTO ${table} (${columns.join(', ')}) SELECT ${values.join(', ')} FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
    )
    .bind(JSON.stringify(known));
}

/** What to do to the database to keep a message that came at `now` from `country`. */
function keeping(
  db: Database,
  { visit, match, online_steps = [] }: SentUsage,
  now: number,
  country: string,
): Statement[] {
  const { visit_id } = visit,
    opened_at = now - visit.seconds_since_opened * 1000;
  const kept = [
    insert(db, 'visits', [...Object.keys(VISIT), 'opened_at', 'country'], [{ ...visit, opened_at, country }]),
  ];
  if (online_steps.length) {
    const steps = online_steps.map((step) => ({ ...step, visit_id, happened_at: now - step.seconds_ago * 1000 }));
    kept.push(insert(db, 'online_steps', [...Object.keys(ONLINE_STEP), 'visit_id', 'happened_at'], steps));
  }
  if (!match) return kept;
  const { match_id } = match,
    fights = match.fights.map((f) => ({ ...f, match_id, fight_id: `${match_id}/${f.fight_number_in_match}` }));
  const ships = fights.flatMap(({ fight_id, ships }) => ships.map((s) => ({ ...s, fight_id })));
  return [
    ...kept,
    insert(
      db,
      'matches',
      [...Object.keys(MATCH), 'visit_id', 'ended_at'],
      [
        {
          ...match,
          browser_role: match.browser_role === 'watching' ? 'spectator' : match.browser_role,
          visit_id,
          ended_at: now,
        },
      ],
    ),
    insert(db, 'fights', [...Object.keys(FIGHT), 'fight_id', 'match_id'], fights),
    insert(db, 'fight_ships', [...Object.keys(FIGHT_SHIP), 'fight_id'], ships),
  ];
}

/** The most rows that a message adds to the database, with the count of them. (Often one fewer, as the visit is there already: what was really added is only known once the batch is done, too late to refuse it.) */
const rowsOf = ({ match, online_steps = [] }: SentUsage): number =>
  2 + online_steps.length + (match ? 1 + match.fights.length + match.fights.flatMap((f) => f.ships).length : 0);

/** The country that Cloudflare says a request comes from, by its two letters. (XX and T1 are its words for not knowing.) */
function countryOf(request: Request): string {
  const country = request.headers.get('cf-ipcountry') ?? '';
  return /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : 'unknown';
}

/** Add the rows that this will write to those of the day. */
const countingRows = (db: Env['DB'], usage: SentUsage, now: number) =>
  db
    .prepare(
      'INSERT INTO rows_written_by_day (day, row_count) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET row_count = row_count + excluded.row_count',
    )
    .bind(Math.floor(now / DAY_MS), rowsOf(usage));

async function take(request: Request, env: Env, context: Context): Promise<Response> {
  const sent = await jsonOf(request, MAX_USAGE_LENGTH),
    wrong = wrongInUsage(sent);
  if (wrong.length) return answer(400, { error: 'wrong', wrong: wrong.slice(0, 10) });
  const usage = sent as SentUsage;
  if (usage.is_trial) return answer(202, { kept: false });
  const now = Date.now(),
    counted = countingRows(env.DB, usage, now);
  try {
    await env.DB.batch([counted, ...keeping(env.DB, usage, now, countryOf(request))]);
  } catch (e) {
    if (!String(e).includes(FULL)) throw e;
    context.waitUntil(
      reportNowAndThen(
        env.DB,
        'full-today',
        'The usage service is at its limit of rows for today, and refuses what would take it over that until midnight UTC',
        running('usage', env.VERSION),
      ),
    );
    return answer(503, { error: 'full-today' });
  }
  return answer(202, { kept: true });
}

const digestOf = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).join();

/** Whether the request has the key to the totals. (Digests are compared, so that how long it takes says nothing about the key.) */
const bringsKey = async (request: Request, key: string): Promise<boolean> =>
  (await digestOf(request.headers.get('authorization') ?? '')) === (await digestOf(`Bearer ${key}`));

const TOTALS_TROUBLES = {
  'too-much-to-count': 'The usage service has too many rows to count, so its totals stay as they are',
  'totals-not-kept': 'The usage service could not keep its totals',
};
async function giveTotals(request: Request, { DB, PAGE_KEY, VERSION }: Env, context: Context): Promise<Response> {
  if (!PAGE_KEY) {
    context.waitUntil(
      reportNowAndThen(
        DB,
        'no-page-key',
        'The usage service was deployed without the key to its totals',
        running('usage', VERSION),
      ),
    );
    return answer(503, { error: 'no-key-set' });
  }
  if (!(await bringsKey(request, PAGE_KEY))) return answer(401, { error: 'key' });
  const totals = await totalsJson(DB, Date.now(), (what, cause) =>
    context.waitUntil(reportNowAndThen(DB, what, TOTALS_TROUBLES[what], { ...running('usage', VERSION), cause })),
  );
  return totals === null ? answer(503, { error: 'too-much-to-count' }) : answer(200, totals);
}

/** What a browser hears that asks, before the page's request, whether it may send the key along. */
const mayAsk = () =>
  new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization',
      'access-control-max-age': '86400',
    },
  });

/** The addresses there are, with what each is asked by, and what it is that fails when it breaks down. */
const ROUTES: Record<
  string,
  { method: string; work: string; does(request: Request, env: Env, context: Context): Promise<Response> }
> = {
  // (The game sends plain text: a browser asks for leave first (OPTIONS) before it sends JSON to another site.)
  '/usage': { method: 'POST', work: 'keep what a page sent', does: take },
  '/totals': { method: 'GET', work: 'give its totals', does: giveTotals },
};

export default {
  async fetch(request: Request, env: Env, context: Context): Promise<Response> {
    const { pathname } = new URL(request.url),
      route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : null;
    if (!route) return answer(404, { error: 'not-found' });
    if (request.method === 'OPTIONS' && route.does === giveTotals) return mayAsk();
    if (request.method !== route.method) return answer(405, { error: 'method' });
    try {
      // (Cloudflare sets this header. The address is only counted, never kept.)
      const { success } = await env.SENDING.limit({ key: senderOf(request.headers.get('cf-connecting-ip') ?? '') });
      return success ? await route.does(request, env, context) : answer(429, { error: 'too-often' });
    } catch (cause) {
      console.error(`could not ${route.work}:`, cause);
      context.waitUntil(
        reportNowAndThen(env.DB, 'request-failed', `The usage service could not ${route.work}`, {
          ...running('usage', env.VERSION),
          cause,
        }),
      );
      return answer(500, { error: 'broken' });
    }
  },
};
