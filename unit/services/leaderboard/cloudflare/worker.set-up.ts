// The leaderboard's service with an empty database, for the tests of it.
import assert from 'node:assert/strict';
import worker from '../../../../services/leaderboard/cloudflare/worker.ts';
import type { Checked } from '../../../../services/leaderboard/github-actions/runs.ts';
import type { Query } from '../../../../services/shared/cloudflare.ts';
import { leaderboardDatabase } from '../../fakes/d1.ts';
import { SEASON, type SentRun, type ShownRun } from '../../../../src/leaderboard/sent-run.ts';

export const RUN: SentRun = {
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed: 7,
  picks: [0, 2],
  keys: 'AAAA',
  points: 120,
};

/** The service with an empty database. `limit`: how many runs each address may send, and how often it may delete some. */
export function service(limit = Infinity, token?: string) {
  const { db, query } = leaderboardDatabase();
  const limiter = () => {
    const asked = new Map<string, number>();
    return {
      limit: async ({ key }: { key: string }) => {
        asked.set(key, (asked.get(key) ?? 0) + 1);
        return { success: asked.get(key)! <= limit };
      },
    };
  };
  const work: Promise<unknown>[] = [];
  let env = { DB: db, GITHUB_TOKEN: token, SENDING: limiter(), DELETING: limiter() };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env, {
      waitUntil: (w) => {
        work.push(w);
      },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return {
      status: res.status,
      body: (await res.json()) as { error?: string; deletable?: boolean; runs?: ShownRun[]; deleted?: number[] },
    };
  };
  const post = (body: unknown, from = '1.2.3.4') =>
    ask('/runs', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'cf-connecting-ip': from },
    });
  const del = (secrets: unknown) =>
    ask('/runs/delete', {
      method: 'POST',
      body: JSON.stringify({ secrets }),
      headers: { 'cf-connecting-ip': '1.2.3.4' },
    });
  /** The list as a Worker that has just started gives it out: one remembers its answers for a minute. */
  const list = async () => {
    env = { ...env, DB: { prepare: (sql) => db.prepare(sql) } };
    return (await ask(`/runs?season=${SEASON}`)).body.runs!;
  };
  /** Cloudflare's timer goes off. */
  const timer = (at = Date.now()) => worker.scheduled({ scheduledTime: at }, env);
  /** All that the service went on doing after its answers is done. */
  const settled = () => Promise.all(work);
  return { query, ask, post, del, list, timer, settled };
}
export const passes = (id: number, points = RUN.points, season = SEASON, balance: number | null = 1): Checked => ({
  id,
  played: { season, points, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 },
  balance,
});

export const BROKEN = { problem: 'its replay breaks down', broken: true } as const;

type Columns = Record<string, string | number | null>;
/**
 * Puts `count` runs straight into the database, as no player could send so many. Their seeds count up from `from`.
 * `columns`: what they hold that is not as usual, or what the run of each seed holds.
 */
export async function addRuns(
  query: Query,
  from: number,
  count: number,
  columns: Columns | ((seed: number) => Columns) = {},
): Promise<void> {
  for (let seed = from; seed < from + count; seed++) {
    const usual = { name: 'x', release: '', ship: 's', seed, picks: '[]', keys: '', points: 0, sent_at: 0 },
      run: Columns = { ...usual, ...(typeof columns === 'function' ? columns(seed) : columns) };
    const names = Object.keys(run);
    await query(`INSERT INTO runs (${names.join()}) VALUES (${names.map(() => '?').join()})`, ...Object.values(run));
  }
}
