#!/usr/bin/env node
// Runs the shared gauntlet leaderboard from GitHub's jobs (leaderboard/README.md):
//
//   node tools/leaderboard.ts prepare                    make what the account lacks (the database, a web address), and tell wrangler which database it is
//   node tools/leaderboard.ts fetch <runs.json>          take runs to check now, and write them to a file
//                                                        and say how many there are, and how many names on the list Claude is to judge
//   node tools/leaderboard.ts replay <runs.json> <verdicts.json>   play each again, with the release it was played on
//   node tools/leaderboard.ts save <verdicts.json>       put those that came to the same points on the list
//   node tools/leaderboard.ts failed                     tell the owner that the check failed
//   node tools/leaderboard.ts remove                     take the entries of the name and points that "Remove a leaderboard entry" was started with off it, and erase them
//
// What Claude says of the names is tools/leaderboard-names.ts.
//
// All but `replay` and `failed` need $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID. `replay` works on what strangers sent, so
// it must never have the token: it gets a file, and leaves one.

import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asSentRun, type SentRun } from '../src/sent-run.ts';
import type { PlayedRun } from '../src/gauntlet-replay.ts';
import type { DayRun } from '../src/day.ts';
import { ERASE } from '../leaderboard/erase.ts';
import { balanceOf } from './balance.ts';
import { report } from '../leaderboard/report.ts';
import type { Verdict } from './replay-run.ts';

/** What Cloudflare calls both the service and its database. */
const NAME = 'star-melee-leaderboard';
const WRANGLER_CONFIG = new URL('../leaderboard/wrangler.json', import.meta.url);
/** The most runs fetched in one go. */
const AT_ONCE = 200;
/** After this long no more are played: the rest wait for the next job. */
const CHECK_MINUTES = 40;
/** How long a replay may take. The longest run that can be sent takes well under a minute. */
const REPLAY_SECONDS = 90;
/** How long after the next release a run of the one before still counts: someone may have the page open for days, but nobody should go back to a version that was easier. */
const OLD_RELEASE_DAYS = 7;
/** How often a run's replay may break down, by its own doing or the machine's, before the run fails. */
const BREAKDOWNS = 3;
/** How long it then waits for the next try, so that a passing trouble has passed, and the owner may have mended another. */
const RETRY_MS = 60 * 60 * 1000;
/** So many of the runs that failed are kept, the newest, to look at. By number, not age: at 100 KB for the largest that can be sent, junk then never fills the database (500 MB). */
const KEEP_FAILED = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A run that waits to be checked: without its name, as the file is open to anyone who can see the repository's jobs. */
export interface Waiting extends SentRun { id: number; sentAt: number; /** What everyone flew on its day, for a daily run. */ of?: DayRun }
/**
 * What came of a run. `balance`: the balance version of its release, if that can be told. `broken`: its replay broke down,
 * which says nothing about the run. `late`: there was no time for it.
 */
export type Checked = { id: number } & ({ played: PlayedRun; balance: number | null } | { problem: string; broken?: true } | { late: true });

// ---------------------------------------------------------------- the database

type Row = Record<string, string | number | null>;
/** Asks the database something. */
export type Query = (sql: string, ...params: (string | number | null)[]) => Promise<Row[]>;

/** The account's part of the service's web address (<service>.<this>.workers.dev), if it has none yet. */
const SUBDOMAIN = 'kirby-melee-game';

async function cloudflare<T>(method: 'GET' | 'POST' | 'PUT', at: string, body?: unknown): Promise<T> {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
  if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${at}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(30_000),
  });
  const said = await res.json().catch(() => null) as { success: boolean; errors: { code: number; message: string }[]; result: T } | null;
  if (!said?.success) throw Object.assign(new Error(`Cloudflare: ${said?.errors.map((e) => e.message).join('; ') || res.status}`), { codes: said?.errors.map((e) => e.code) ?? [] });
  return said.result;
}

const databaseId = async (): Promise<string | undefined> =>
  (await cloudflare<{ uuid: string; name: string }[]>('GET', `/d1/database?name=${NAME}`)).find((d) => d.name === NAME)?.uuid;

export async function connect(): Promise<Query> {
  const id = await databaseId();
  if (!id) throw new Error('there is no database yet: deploy the leaderboard first');
  return async (sql, ...params) => (await cloudflare<{ results: Row[] }[]>('POST', `/d1/database/${id}/query`, { sql, params }))[0].results;
}

/** Cloudflare's error for an account without an address. */
const NO_ADDRESS = 10007;

/** (Exported for the tests, which give it a file of their own.) */
export async function prepare(wranglerConfig: URL | string = WRANGLER_CONFIG): Promise<void> {
  const address = await cloudflare<{ subdomain?: string } | null>('GET', '/workers/subdomain').catch((e: Error & { codes?: number[] }) => {
    if (e.codes?.includes(NO_ADDRESS)) return null;
    throw e;
  });
  if (!address?.subdomain) await cloudflare('PUT', '/workers/subdomain', { subdomain: SUBDOMAIN });
  const id = await databaseId() ?? (await cloudflare<{ uuid: string }>('POST', '/d1/database', { name: NAME })).uuid;
  const config = JSON.parse(readFileSync(wranglerConfig, 'utf8'));
  config.d1_databases[0].database_id = id;
  writeFileSync(wranglerConfig, JSON.stringify(config, null, 2));
}

/**
 * Take runs to check now, and note that they are taken. Those that were taken already are of a check that died, and one of
 * them may have been the cause. So they go apart from the others, and only half of them at a time, drawn at random: the
 * rest is then checked sooner or later without that one, and after an outage a few checks get through them all.
 * (Failed ones too many are deleted here, as only this part of the job always runs.)
 */
export async function take(query: Query, now: number, random = Math.random): Promise<Waiting[]> {
  await query(`DELETE FROM runs WHERE id IN (SELECT id FROM runs WHERE status = 'failed' ORDER BY id DESC LIMIT -1 OFFSET ${KEEP_FAILED})`);
  const all = await query(`SELECT id, taken FROM runs WHERE status = 'unchecked' AND retry_at <= ? ORDER BY id`, now);
  const fresh = all.filter((r) => !r.taken), again = all.filter((r) => r.taken);
  let batch = fresh;
  if (!fresh.length || (again.length && random() < 0.5)) {
    for (let i = again.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [again[i], again[j]] = [again[j], again[i]]; }
    batch = again.slice(0, Math.ceil(again.length / 2));
  }
  const ids = batch.slice(0, AT_ONCE).map((r) => r.id as number);
  const rows = await query(`UPDATE runs SET taken = 1 WHERE status = 'unchecked' AND id IN (SELECT value FROM json_each(?)) RETURNING id, release, ship, seed, picks, keys, points, sent_at, day`, JSON.stringify(ids));
  const days = rows.some((r) => r.day !== null) ? (await query('SELECT day, seed, ship, opponents FROM days')).map((d) => ({ ...d, opponents: JSON.parse(d.opponents as string) }) as unknown as DayRun) : [];
  return rows.sort((a, b) => (a.id as number) - (b.id as number)).map(({ sent_at, picks, day, ...r }) => ({
    ...r, picks: JSON.parse(picks as string), sentAt: sent_at, ...(day !== null && { day, of: days.find((d) => d.day === day) }),
  }) as unknown as Waiting);
}

/**
 * The names that Claude is to judge now, each once: those of runs on the list, a new one that their player chose first, and
 * those of the runs that are about to get on it, by these verdicts. (Those come first. The names of runs that fail are nobody's business, and each costs money.)
 */
export async function unjudged(query: Query, now: number, verdicts: Checked[] = []): Promise<string[]> {
  const rows = await query(`SELECT COALESCE(wanted, name) AS name FROM runs WHERE ${UNJUDGED} AND name_retry_at <= ?2 GROUP BY 1 ORDER BY MAX(status = 'unchecked') DESC, MAX(id) DESC`, passing(verdicts), now);
  return rows.map((r) => r.name as string);
}

/** The runs whose name is still to be judged. `?1`: `passing`. */
export const UNJUDGED = `judged = 0 AND (status = 'shown' OR (status = 'unchecked' AND EXISTS (SELECT 1 FROM json_each(?1) WHERE value ->> 0 = runs.id AND value ->> 1 = runs.points)))`;
/** The ids and points of the runs that were played again. (Not all pass: only those that were sent with the same points.) */
export const passing = (verdicts: Checked[]): string => JSON.stringify(verdicts.flatMap((v) => ('played' in v ? [[v.id, v.played.points]] : [])));

const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** What `replay` left in its file, checked: the job that wrote it worked on what strangers sent. */
export function readVerdicts(text: string): Checked[] {
  return (JSON.parse(text) as Checked[]).map((v) => {
    if (!count(v.id)) throw new Error('a verdict on no run');
    if ('late' in v) return { id: v.id, late: true };
    if ('problem' in v) return { id: v.id, problem: String(v.problem).slice(0, 300), ...('broken' in v ? { broken: true } : {}) };
    const { season, points, won, of, upgrades, repairs } = v.played;
    if (![season, points, won, of, repairs].every(count) || !Array.isArray(upgrades) || !upgrades.every((u) => typeof u === 'string') || !(v.balance === null || count(v.balance))) throw new Error(`a verdict that makes no sense, on run ${v.id}`);
    return { id: v.id, played: { season, points, won, of, upgrades, repairs }, balance: v.balance };
  });
}

/**
 * Show or fail each run. Only those still unchecked: a job that is run again brings its old verdicts. One whose replay broke
 * down waits an hour for another check, and fails after a few. The owner can still have it checked again (README.md).
 * Returns the runs whose replay came to other points.
 */
export async function save(query: Query, verdicts: Checked[], now = Date.now()): Promise<number[]> {
  for (const v of verdicts) {
    if ('late' in v) { await query(`UPDATE runs SET taken = 0 WHERE id = ? AND status = 'unchecked'`, v.id); continue; }
    if ('broken' in v) {
      await query(`UPDATE runs SET taken = 0, breakdowns = breakdowns + 1, retry_at = ?, checked_at = ?, status = CASE WHEN breakdowns + 1 >= ${BREAKDOWNS} THEN 'failed' ELSE status END, problem = ?
        WHERE id = ? AND status = 'unchecked' AND taken = 1`, now + RETRY_MS, now, v.problem, v.id);
      continue;
    }
    if ('problem' in v) { await query(`UPDATE runs SET status = 'failed', problem = ?, checked_at = ? WHERE id = ? AND status = 'unchecked'`, v.problem, now, v.id); continue; }
    const { season, points, won, of, upgrades, repairs } = v.played;
    await query(
      `UPDATE runs SET status = CASE WHEN points = ? THEN 'shown' ELSE 'failed' END, problem = CASE WHEN points = ? THEN NULL ELSE 'said ' || points || ' points' END,
        points = ?, season = ?, won = ?, of = ?, upgrades = ?, repairs = ?, balance = ?, checked_at = ? WHERE id = ? AND status = 'unchecked'`,
      points, points, points, season, won, of, JSON.stringify(upgrades), repairs, v.balance, now, v.id);
  }
  // (Asked at the end, so that a job that is run again after it died halfway reports them all.)
  const failed = await query(`SELECT id FROM runs WHERE status = 'failed' AND problem LIKE 'said %' AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(verdicts.map((v) => v.id)));
  return failed.map((r) => r.id as number);
}

/** Where to read on. */
export const thisJob = (): string => `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;

/** Tell the owner about runs that something is wrong with, or with our replay of them. The check itself is fine. `other`: those that came to other points. */
export async function reportRuns(verdicts: Checked[], other: number[]): Promise<void> {
  const broken = verdicts.flatMap((v) => ('broken' in v ? [{ run: v.id, problem: v.problem }] : [])), played = verdicts.filter((v) => !('late' in v)).length;
  if (broken.length) await report('replay-broke-down', `The replay of ${broken.length} of ${played} leaderboard runs broke down`, { broken, job: thisJob() });
  if (other.length) await report('other-points', `${other.length} of ${played} leaderboard runs came to other points than they were sent with`, { runs: other, job: thisJob() });
}

/** Take the entries with this name and these points off the list, and erase what was sent. Returns how many there were. */
export async function remove(query: Query, name: string, points: number): Promise<number> {
  return (await query(`UPDATE runs SET status = 'removed', ${ERASE} WHERE status = 'shown' AND name = ? AND points = ? RETURNING id`, name, points)).length;
}

// ---------------------------------------------------------------- playing the runs again

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function succeeds(cwd: string, ...args: string[]): boolean {
  const { status, signal, error } = spawnSync('git', args, { cwd, stdio: 'ignore' });
  if (status === null) throw error ?? new Error(`git was stopped: ${signal}`); // (which is no answer)
  return status === 0;
}

/** Why a run on this release doesn't count, or null if it does: it has to be a commit of `main` itself, as players get those, and not one replaced long before the run was sent. */
export function releaseProblem(repo: string, release: string, sentAt: number, main = 'origin/main'): string | null {
  if (!/^[0-9a-f]{40}$/.test(release)) return 'no release'; // (it goes into commands)
  if (!succeeds(repo, 'cat-file', '-e', `${release}^{commit}`)) return 'no such release';
  const later = git(repo, 'rev-list', '--first-parent', '--reverse', '--format=%ct', '--no-commit-header', `${release}..${main}`).split('\n');
  // (Not only an ancestor: a branch that was merged with all its commits would have those on main too.)
  if (!git(repo, 'rev-list', '--first-parent', main).split('\n').includes(release)) return 'no release: not on main';
  return later[0] && sentAt - Number(later[0]) * 1000 > OLD_RELEASE_DAYS * DAY_MS ? 'a release that was replaced long ago' : null;
}

/** A run that is known to be good, on a release that loads. If even its replay goes wrong, that is not the runs' doing. (`replay-run.ts` has to go on understanding that release.) */
const GOOD_RUN = new URL('./good-run.json', import.meta.url);

/** Play each run again, each release in a checkout of its own. Throws if it is the check itself that goes wrong. */
export function check(repo: string, runs: Waiting[], { main, first, good = JSON.parse(readFileSync(GOOD_RUN, 'utf8')) as SentRun, replaySeconds = REPLAY_SECONDS, minutes = CHECK_MINUTES }: { main?: string; first?: string; good?: SentRun; replaySeconds?: number; minutes?: number } = {}): Checked[] {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'releases-')), balances = new Map<string, number | null>();
  const verdict = ({ id, sentAt, of, ...sent }: Waiting): Checked => {
    const run = asSentRun(sent);
    if (!run) return { id, problem: 'not a run' };
    const problem = releaseProblem(repo, run.release, sentAt, main);
    if (problem) return { id, problem };
    const game = path.join(folder, run.release);
    if (!existsSync(game)) {
      // (Forced, or a stopped one before it would be in the way.)
      try { git(repo, 'worktree', 'add', '-f', '-f', '--detach', game, run.release); } catch (e) {
        rmSync(game, { recursive: true, force: true }); // half a release, which the next run would take for all of it
        throw e;
      }
    }
    if (!existsSync(path.join(game, 'src/gauntlet-replay.ts'))) return { id, problem: 'a release from before there was a leaderboard' };
    // (Such a release would take no notice of the day, and play whatever the sender chose.)
    if (run.day !== undefined && !existsSync(path.join(game, 'src/day.ts'))) return { id, problem: 'a release from before there were daily runs' };
    const played = spawnSync(process.execPath, [path.join(import.meta.dirname, 'replay-run.ts'), game], { input: JSON.stringify({ ...run, of }), encoding: 'utf8', timeout: replaySeconds * 1000, killSignal: 'SIGKILL' });
    if ((played.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') return { id, problem: 'its replay takes too long', broken: true };
    // The run's doing, the machine's (out of memory, say) or ours: that release doesn't load. Either way the others still have to be checked.
    if (played.status !== 0) {
      console.error(`run ${id} on ${run.release}:\n${played.stderr || played.error}`);
      return { id, problem: 'its replay breaks down', broken: true };
    }
    const said = JSON.parse(played.stdout) as Verdict;
    if ('problem' in said) return { id, ...said };
    if (!balances.has(run.release)) balances.set(run.release, balanceOf(repo, run.release, first));
    return { id, ...said, balance: balances.get(run.release) ?? null };
  };
  const tried = (run: Waiting): Checked => {
    try { return verdict(run); } catch (e) {
      console.error(`run ${run.id} on ${run.release}:`, e);
      return { id: run.id, problem: 'its check breaks down', broken: true };
    }
  };
  try {
    const end = performance.now() + minutes * 60_000;
    const verdicts = runs.map((run): Checked => (performance.now() < end ? tried(run) : { id: run.id, late: true }));
    if (verdicts.some((v, i) => !('late' in v) && !('played' in v && v.played.points === runs[i].points))) {
      const v = tried({ ...good, id: 0, sentAt: 0 }); // (sent so early that its release is never too old)
      if (!('played' in v) || v.played.points !== good.points) throw new Error(`the check itself goes wrong, on a good run too: ${JSON.stringify(v)}`);
    }
    return verdicts;
  } finally {
    // (Not `prune`, which would also forget a developer's own worktrees whose folders are away for now.)
    for (const release of readdirSync(folder)) spawnSync('git', ['worktree', 'remove', '-f', '-f', path.join(folder, release)], { cwd: repo });
    rmSync(folder, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- the commands

async function main([command, ...files]: string[]): Promise<void> {
  if (command === 'prepare') { await prepare(); return; }
  if (command === 'fetch') {
    const query = await connect(), runs = await take(query, Date.now());
    // (The runs are taken now, so they are handed on whatever goes wrong here. The service's timer comes back for the names.)
    const names = await unjudged(query, Date.now()).catch((e) => { console.error('the names can\'t be counted:', e); return []; });
    writeFileSync(files[0], JSON.stringify(runs));
    console.log(`${runs.length} to check, ${names.length} names to judge`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `runs=${runs.length}\nnames=${names.length}\n`);
    return;
  }
  if (command === 'replay') {
    if (process.env.CLOUDFLARE_API_TOKEN) throw new Error('not with the token about');
    const verdicts = check(path.join(import.meta.dirname, '..'), JSON.parse(readFileSync(files[0], 'utf8')) as Waiting[]);
    for (const v of verdicts) console.log(v.id, 'late' in v ? 'left for the next check' : 'problem' in v ? v.problem : `${v.played.points} points`);
    writeFileSync(files[1], JSON.stringify(verdicts));
    return;
  }
  if (command === 'save') {
    const verdicts = readVerdicts(readFileSync(files[0], 'utf8'));
    await reportRuns(verdicts, await save(await connect(), verdicts));
    return;
  }
  if (command === 'failed') { await report('check-failed', 'The check of the leaderboard\'s runs failed', { job: thisJob() }); return; }
  if (command === 'remove') {
    const { inputs } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, 'utf8')) as { inputs: { name: string; points: string } };
    const points = Number(inputs.points.replace(/[,\s]/g, ''));
    const removed = await remove(await connect(), inputs.name.trim(), points);
    if (!removed) throw new Error('nobody on the list has that name and those points');
    console.log(`${removed} removed`);
    return;
  }
  throw new Error('prepare, fetch, replay, save, failed or remove? (see the top of this file)');
}

if (import.meta.main) await main(process.argv.slice(2));
