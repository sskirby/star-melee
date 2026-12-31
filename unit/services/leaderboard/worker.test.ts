// The shared leaderboard: its service (services/leaderboard/worker.ts), and the job that plays its runs again (tools/leaderboard.ts).
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker, { type Env, type Health } from '../../../services/leaderboard/worker.ts';
import { exceptionOf, report } from '../../../services/shared/report.ts';
import * as exported from '../../../services/leaderboard/worker.ts';
import { senderOf } from '../../../services/shared/sender.ts';
import { nameToShow } from '../../../src/leaderboard/rude-names.ts';
import { check, readVerdicts, releaseProblem, remove, reportRuns, save, take, type Checked } from '../../../tools/leaderboard.ts';
import type { Query } from '../../../tools/cloudflare.ts';
import { leaderboardDatabase } from '../fakes/d1.ts';
import { dayAt } from '../../../src/leaderboard/day.ts';
import { goodRun } from '../../../integration/support/gauntlet-player.ts';
import { SEASON, type SentRun, type ShownRun, hashOf, MARK_LENGTH } from '../../../src/leaderboard/sent-run.ts';

const RUN: SentRun = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 7, picks: [0, 2], keys: 'AAAA', points: 120 };
const NOW = Date.UTC(2026, 11, 23), DAY = 24 * 60 * 60 * 1000;

/** The service with an empty database. `limit`: how many runs each address may send, and how often it may delete some. */
function service(limit = Infinity, token?: string) {
  const { db, query } = leaderboardDatabase();
  const limiter = () => { const asked = new Map<string, number>(); return { limit: async ({ key }: { key: string }) => { asked.set(key, (asked.get(key) ?? 0) + 1); return { success: asked.get(key)! <= limit }; } }; };
  const work: Promise<unknown>[] = [];
  let env = { DB: db, GITHUB_TOKEN: token, SENDING: limiter(), DELETING: limiter() };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env, { waitUntil: (w) => { work.push(w); } });
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return { status: res.status, body: await res.json() as { error?: string; deletable?: boolean; runs?: ShownRun[]; deleted?: number[] } };
  };
  const post = (body: unknown, from = '1.2.3.4') => ask('/runs', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'cf-connecting-ip': from } });
  const del = (secrets: unknown) => ask('/runs/delete', { method: 'POST', body: JSON.stringify({ secrets }), headers: { 'cf-connecting-ip': '1.2.3.4' } });
  /** The list as a Worker that has just started gives it out: one remembers its answers for a minute. */
  const list = async () => { env = { ...env, DB: { prepare: (sql) => db.prepare(sql) } }; return (await ask(`/runs?season=${SEASON}`)).body.runs!; };
  /** Cloudflare's timer goes off. */
  const timer = (at = Date.now()) => worker.scheduled({ scheduledTime: at }, env);
  /** All that the service went on doing after its answers is done. */
  const settled = () => Promise.all(work);
  return { query, ask, post, del, list, timer, settled };
}
const passes = (id: number, points = RUN.points, season = SEASON, balance: number | null = 1): Checked => ({ id, played: { season, points, won: 2, of: 8, upgrades: ['gyros'], repairs: 1 }, balance });

/** Two runs were sent, and wait for their check. */
async function twoSent() {
  const s = service();
  assert.equal((await s.post({ ...RUN, name: ' Sean ' })).status, 202);
  await s.post({ ...RUN, seed: 8, points: 300, name: 'Ann' });
  return s;
}
/** Both came through their check. */
async function twoChecked() {
  const s = await twoSent();
  await take(s.query, NOW);
  await save(s.query, [passes(1, RUN.points, SEASON, null), passes(2, 300, SEASON, 3)]);
  return s;
}
/** A Worker has given out the list, and then one run is moved to the next season. */
async function movedOn() {
  const s = await twoChecked();
  await s.list();
  await s.query(`UPDATE runs SET season = ${SEASON + 1} WHERE id = 1`);
  return s;
}

test('nobody sees a run that is not checked', async () => {
  const s = await twoSent();
  assert.deepEqual(await s.list(), []);
});

test('the check gets the runs that wait without their names', async () => {
  const s = await twoSent(), runs = await take(s.query, NOW);
  assert.deepEqual(runs.map(({ sentAt, ...run }) => run), [{ ...RUN, id: 1 }, { ...RUN, seed: 8, points: 300, id: 2 }]);
});

test('a run that was checked is not checked again', async () => {
  const s = await twoChecked();
  assert.deepEqual(await take(s.query, NOW), []);
});

test('a run is on the list once its replay came to the same points, the best first', async () => {
  const s = await twoChecked();
  assert.deepEqual((await s.list()).map(({ at, ...r }) => r), [
    { id: 2, name: 'Ann', ship: RUN.ship, points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, balance: 3, mark: null }, // (sent without a secret)
    { id: 1, name: 'Sean', ship: RUN.ship, points: 120, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, balance: null, mark: null },
  ]);
});

test('a Worker goes by the list it made for a minute', async () => {
  const s = await movedOn();
  assert.equal((await s.ask(`/runs?season=${SEASON}`)).body.runs!.length, 2);
});

test('each season has a list of its own', async () => {
  const s = await movedOn();
  assert.equal((await s.list()).length, 1);
});

test('a season that is yet to come is refused', async () => {
  const s = await twoChecked();
  assert.equal((await s.ask(`/runs?season=${SEASON + 1}`)).status, 400);
});

test('the list has the best runs of all, and the best on the newest balance version even if older ones fill it', async () => {
  const s = service();
  const add = (from: number, count: number, points: number, balance: number, season = SEASON) => s.query(`WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${from + count - 1})
    INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, won, of, upgrades, repairs, balance) SELECT 'shown', 'x', '', 's', i, '[]', '', ${points} + i, 0, ${season}, 1, 8, '[]', 0, ${balance} FROM n`);
  await add(1, 120, 1000, 1);
  await add(201, 110, 100, 2);
  await add(401, 1, 9000, 3, SEASON + 1); // another season's versions don't count
  const runs = await s.list(), of = (balance: number) => runs.filter((r) => r.balance === balance).map((r) => r.points);
  assert.deepEqual([runs.length, of(1).length, of(1).at(-1), of(2).length, of(2)[0], of(2).at(-1)], [200, 100, 1021, 100, 410, 311]);
  assert.deepEqual(runs.map((r) => r.points), runs.map((r) => r.points).sort((a, b) => b - a), 'best first');
  await add(501, 5, 5000, 2);
  assert.equal((await s.list()).length, 195, 'each run once');
});

test('a run whose replay comes to something else is kept off the list, and why is noted', async () => {
  const s = service();
  for (const seed of [1, 2]) await s.post({ ...RUN, seed, name: 'Sean' });
  await save(s.query, [passes(1, 119), { id: 2, problem: 'a choice that was not offered' }]);
  assert.deepEqual(await s.list(), []);
  const failed = () => s.query('SELECT status, problem, keys FROM runs ORDER BY id');
  assert.deepEqual((await failed()).map((r) => ({ ...r })), [{ status: 'failed', problem: 'said 120 points', keys: RUN.keys }, { status: 'failed', problem: 'a choice that was not offered', keys: RUN.keys }]);
  // A verdict that comes late changes nothing.
  await save(s.query, [passes(1), { id: 2, problem: 'later' }]);
  assert.deepEqual(await s.list(), []);
  assert.equal((await failed()).filter((r) => r.status === 'failed').length, 2);
});

test('only the newest failed runs are kept, so that junk never fills the database', async () => {
  const s = service();
  const add = (n: number, status: string, seed: number) => s.query(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at) SELECT ?, 'x', '', 's', i + ?, '[]', 'k', 0, 0 FROM n`, n, status, seed);
  await add(3, 'shown', 0);
  await add(1002, 'failed', 10);
  await add(2, 'removed', 2000);
  await add(1, 'unchecked', 3000);
  await take(s.query, NOW);
  assert.deepEqual(await s.query('SELECT status, COUNT(*) AS n, MIN(id) AS first FROM runs GROUP BY status ORDER BY status').then((r) => r.map((x) => Object.values(x))),
    [['failed', 1000, 6], ['removed', 2, 1006], ['shown', 3, 1], ['unchecked', 1, 1008]]);
});

const BROKEN = { problem: 'its replay breaks down', broken: true } as const;
const rows = async (query: Query, what: string) => (await query(`SELECT ${what} FROM runs ORDER BY id`)).map((r) => Object.values(r));

test('a run whose replay breaks down is tried again, and fails only the third time', async () => {
  const s = service(), HOUR = 60 * 60_000;
  let now = NOW;
  const ids = async () => (await take(s.query, now)).map((r) => r.id);
  for (const seed of [1, 2]) await s.post({ ...RUN, seed, name: 'Sean' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await ids(), [1, 2]);
    // (Twice: "Re-run failed jobs" saves the same verdicts again.)
    for (let again = 0; again < 2; again++) await save(s.query, [1, 2].map((id) => ({ id, ...BROKEN })), now);
    now += HOUR - 1;
    assert.deepEqual(await ids(), [], 'not yet');
    now++;
  }
  assert.deepEqual(await rows(s.query, 'status, breakdowns, problem'), [['unchecked', 2, BROKEN.problem], ['unchecked', 2, BROKEN.problem]]);
  await ids();
  await save(s.query, [passes(1), { id: 2, ...BROKEN }], now);
  await save(s.query, [{ id: 1, ...BROKEN }]);
  assert.deepEqual(await rows(s.query, 'status, problem, keys'), [['shown', null, RUN.keys], ['failed', BROKEN.problem, RUN.keys]]);
  // As README.md says to. It leaves out what failed for another reason.
  await s.post({ ...RUN, seed: 3, name: 'Sean' });
  await save(s.query, [passes(3, 119)]);
  await s.query(/```sql\n(UPDATE [^`]*);\n```/.exec(readFileSync(new URL('../../../services/leaderboard/README.md', import.meta.url), 'utf8'))![1]);
  assert.deepEqual(await ids(), [2]);
});

/** A service with runs to add by the number. `ids`: what a check takes, with this for chance. */
function crowded() {
  const s = service();
  const add = (n: number, seed: number) => s.query(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at) SELECT 'x', '', 's', i + ?, '[]', 'k', 0, 0 FROM n`, n, seed);
  const ids = async (random: number) => (await take(s.query, NOW, () => random)).map((r) => r.id);
  return { ...s, add, ids };
}
/** A check took the first 200 of 201 runs and died, and the next took the last and died too. */
async function twoDied() {
  const s = crowded();
  await s.add(201, 0);
  await s.ids(0.9);
  await s.ids(0.9);
  return s;
}

test('a check takes 200 runs at most, the oldest first', async () => {
  const s = crowded();
  await s.add(201, 0);
  const first = await s.ids(0.9);
  assert.deepEqual([first.length, first[0], first.at(-1)], [200, 1, 200]);
});

test('a run that no check took yet is not mixed with those of a check that died', async () => {
  const s = crowded();
  await s.add(201, 0);
  await s.ids(0.9);
  assert.deepEqual(await s.ids(0.9), [201]);
});

test('runs of a check that died are taken again half at a time', async () => {
  const s = await twoDied();
  assert.equal((await s.ids(0.9)).length, 101);
});

test('runs of a check that died have their turn while new ones keep coming', async () => {
  const s = await twoDied();
  await s.ids(0.9);
  await s.add(1, 1000);
  assert.equal((await s.ids(0.4)).length, 101);
  assert.deepEqual(await s.ids(0.6), [202]);
});

test('runs that a check had no time for are as good as new', async () => {
  const s = crowded();
  await s.add(202, 0);
  await s.ids(0.9);
  await s.ids(0.9);
  await save(s.query, [{ id: 201, late: true }, { id: 202, late: true }]);
  assert.deepEqual(await s.ids(0.9), [201, 202]);
});

test('a run that stops every check it is in goes on waiting, and the others all come through', async () => {
  const s = crowded();
  await s.add(20, 0);
  let x = 1, checks = 0;
  const random = () => (x = (x * 16807) % 2147483647) / 2147483647;
  for (let waiting = 20; waiting > 1; checks++) {
    const batch = (await take(s.query, NOW + checks * DAY, random)).map((r) => r.id);
    if (!batch.includes(7)) await save(s.query, batch.map((id) => passes(id, 0)));
    waiting = (await s.query(`SELECT id FROM runs WHERE status = 'unchecked'`)).length;
  }
  assert.ok(checks < 40, `${checks} checks`);
  assert.deepEqual(await rows(s.query, `id, status`).then((r) => r.filter(([, status]) => status !== 'shown')), [[7, 'unchecked']]);
});

/** Sean's run was sent and came through its check. */
async function onTheList() {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  await save(s.query, [passes(1)]);
  return s;
}
/** The owner took it off the list. */
async function takenOff() {
  const s = await onTheList();
  assert.equal(await remove(s.query, 'Sean', 120), 1);
  return s;
}

test('a run that is not on the list yet cannot be taken off it', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  assert.equal(await remove(s.query, 'Sean', 120), 0);
});

test('a verdict that comes late takes nothing off the list', async () => {
  const s = await onTheList();
  await save(s.query, [{ id: 1, problem: 'late' }]);
  assert.equal((await s.list()).length, 1);
});

test('an entry is taken off the list by its name and points', async () => {
  const s = await onTheList();
  assert.equal(await remove(s.query, 'Sean', 121), 0);
  assert.equal(await remove(s.query, 'Sean', 120), 1);
  assert.deepEqual(await s.list(), []);
});

test('a run taken off the list is erased', async () => {
  const s = await takenOff();
  assert.deepEqual(await left(s, 1), ERASED);
});

test('a run taken off the list does not come back', async () => {
  const s = await takenOff();
  assert.deepEqual((await s.post({ ...RUN, name: 'Sean' })).body, { error: 'sent-before', deletable: false });
});

/** All that the database has of a run, but its number and what became of it. */
const left = async (s: ReturnType<typeof service>, id: number) => Object.entries((await s.query('SELECT * FROM runs WHERE id = ?', id))[0]).filter(([column, value]) => value && column !== 'id' && column !== 'status');
const ERASED = [['ship', RUN.ship], ['seed', RUN.seed]];

const secretOf = (n: number) => `${n}`.repeat(32);
/** Runs 1 to 3 were sent with secrets and run 4 by an older copy of the game, without. 1 and 4 passed, 2 failed, 3 waits. */
async function fourRuns() {
  const s = service();
  for (const seed of [7, 8, 9]) await s.post({ ...RUN, seed, name: 'Sean', secret: secretOf(seed) });
  await s.post({ ...RUN, seed: 10, name: 'Sean' });
  await save(s.query, [passes(1), { id: 2, problem: 'no' }, passes(4)]);
  return s;
}
/** A check has run 3 in hand as the player erases the other two, whose secrets they have, and one that no run has. */
async function twoErased() {
  const s = await fourRuns();
  await take(s.query, NOW);
  await s.ask(`/runs?season=${SEASON}`); // (which the Worker remembers)
  assert.deepEqual((await s.del([secretOf(1), secretOf(7), secretOf(8)])).body, { deleted: [1, 2] });
  return s;
}

test('the database does not have a run\'s secret itself', async () => {
  const s = await fourRuns();
  assert.ok(!JSON.stringify(await s.query('SELECT * FROM runs')).includes(secretOf(7)));
});

test('a run that failed is kept whole', async () => {
  const s = await fourRuns();
  assert.ok((await s.query('SELECT keys FROM runs WHERE id = 2'))[0].keys);
});

test('the file for the check, which anyone can see, has no trace of a secret', async () => {
  const s = await fourRuns(), taken = await take(s.query, NOW);
  assert.deepEqual([taken.length, JSON.stringify(taken).includes('secret')], [1, false]);
});

test('erased runs leave the list at once, and no others do', async () => {
  const s = await twoErased();
  assert.deepEqual((await s.ask(`/runs?season=${SEASON}`)).body.runs!.map((r) => r.id), [4]);
});

test('of an erased run only its ship and seed are kept, and not why it failed', async () => {
  const s = await twoErased();
  assert.deepEqual(await left(s, 1), ERASED);
  assert.deepEqual(await left(s, 2), [['ship', RUN.ship], ['seed', 8]]);
});

test('a run sent before is refused, and only its own secret is said to delete it', async () => {
  const s = await twoErased();
  for (const [seed, n, deletable] of [[7, 7, false], [9, 5, false], [9, 9, true], [10, 5, false]] as const) assert.deepEqual((await s.post({ ...RUN, seed, name: 'Ann', secret: secretOf(n) })).body, { error: 'sent-before', deletable });
});

test('after erasing, a new run is taken as ever', async () => {
  const s = await twoErased();
  assert.deepEqual((await s.post({ ...RUN, seed: 11, name: 'Ann', secret: secretOf(5) })).body, { taken: true, deletable: true });
});

test('a run erased while it is being checked stays erased, also what is known of its checks', async () => {
  const s = await twoErased();
  await save(s.query, [{ id: 3, problem: 'stopped', broken: true }]);
  assert.deepEqual((await s.del([secretOf(9)])).body, { deleted: [3] });
  assert.deepEqual(await left(s, 3), [['ship', RUN.ship], ['seed', 9]]);
  await save(s.query, [passes(3)]);
  assert.equal((await s.list()).length, 1);
});

test('a secret whose run is erased already deletes nothing', async () => {
  const s = await twoErased();
  assert.deepEqual((await s.del([secretOf(7)])).body, { deleted: [] });
});

test('each run on the list has the mark of the secret it was sent with, by which its browser knows it', async () => {
  const s = service(), secret = 'a'.repeat(32);
  await s.post({ ...RUN, name: 'Sean', secret });
  await save(s.query, [passes(1)]);
  const [{ mark }] = await s.list();
  assert.equal(mark, (await hashOf(secret)).slice(0, MARK_LENGTH));
  assert.deepEqual((await s.del([mark])).body, { error: 'secrets' }, 'it deletes nothing');
});

test('runs that the owner removed before removing erased them are erased too', async () => {
  const { query } = leaderboardDatabase({ before: '0004_deleting.sql', sql: `INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, won, of, upgrades, repairs, balance)
    VALUES ('removed', 'Ann', 'r', 's', 1, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1), ('shown', 'Sean', 'r', 's', 2, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1)` });
  const [removed, shown] = await query('SELECT * FROM runs ORDER BY id');
  assert.deepEqual(Object.entries(removed).filter(([, value]) => value), [['id', 1], ['status', 'removed'], ['ship', 's'], ['seed', 1]]);
  assert.deepEqual([shown.name, shown.points, shown.balance], ['Sean', 5, 1]);
});

test('what holds no secrets, or comes too often, deletes nothing', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean', secret: 'short' });
  assert.equal((await s.query('SELECT secret_hash FROM runs'))[0].secret_hash, null);
  for (const secrets of [undefined, 'x', [null], ['short'], Array(201).fill('a'.repeat(32))]) assert.deepEqual([(await s.del(secrets)).status, await left(s, 1).then((l) => l.length > 2)], [400, true]);
  assert.equal((await s.ask('/runs/delete')).status, 405);
  const busy = service(1);
  await busy.post({ ...RUN, name: 'Sean', secret: 'a'.repeat(32) });
  assert.deepEqual((await busy.del(['a'.repeat(32)])).body, { deleted: [1] }, 'sending does not count');
  assert.deepEqual((await busy.del([])).body, { error: 'too-often' });
});

test('whoever sends a copy of a run cannot delete it, and its player still can', async () => {
  const s = service(), mine = 'a'.repeat(32), other = 'b'.repeat(32), sean = { ...RUN, name: 'Sean' };
  for (const [secret, deletable] of [[mine, true], [other, false], [undefined, false], [mine, true]] as const) assert.deepEqual((await s.post({ ...sean, secret })).body, { taken: true, deletable });
  assert.deepEqual((await s.del([other])).body, { deleted: [] });
  assert.deepEqual((await s.del([mine])).body, { deleted: [1] });
  assert.deepEqual((await s.post({ ...sean, secret: mine })).body, { error: 'sent-before', deletable: false });
});

const SEAN = { ...RUN, name: 'Sean' };
/** Sean's run is sent, to a service that starts checks on GitHub. `first`: what it answered. */
async function sentOnce(t: TestContext) {
  const github = gitHub(t), s = service(Infinity, 'secret'), first = await s.post(SEAN);
  return { ...s, github, first };
}
/** Fill the queue of runs that wait, up to its last place. */
const fill = (s: ReturnType<typeof service>) => s.query(`WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 598) INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at) SELECT 'x', '', 's', i, '[]', '', 0, 0 FROM n`);

test('a run sent again while it waits gets the same answer, even when no more runs are taken', async (t) => {
  const s = await sentOnce(t);
  assert.deepEqual([s.first.status, s.first.body], [202, { taken: true, deletable: false }]);
  await fill(s);
  assert.deepEqual(await s.post(SEAN), s.first);
});

test('a run sent again once it is on the list gets the same answer', async (t) => {
  const s = await sentOnce(t);
  await save(s.query, [passes(1)]);
  assert.deepEqual(await s.post(SEAN), s.first);
});

test('a run sent again is stored once, and has no other check started', async (t) => {
  const s = await sentOnce(t);
  await s.post(SEAN);
  await save(s.query, [passes(1)]);
  await s.post(SEAN);
  await s.settled();
  assert.equal(s.github.asked, 1);
  assert.equal((await s.list()).length, 1);
});

test('a run sent again with anything different is refused', async (t) => {
  const s = await sentOnce(t);
  for (const other of [{ name: 'Thief' }, { points: 121 }, { picks: [0] }, { keys: 'BBBB' }, { release: 'b'.repeat(40) }]) assert.equal((await s.post({ ...SEAN, ...other })).status, 409, JSON.stringify(other));
});

test('a run that came to nothing is refused when sent again', async (t) => {
  const s = await sentOnce(t);
  await s.query(`UPDATE runs SET status = 'failed' WHERE id = 1`);
  assert.equal((await s.post(SEAN)).status, 409);
});

/** The status and error that sending this gets. */
const refused = async (s: ReturnType<typeof service>, body: unknown) => { const { status, body: { error } } = await s.post(body); return [status, error]; };

test('what is no run is refused', async () => {
  const s = service();
  for (const body of ['', '{', 'null', { ...RUN, name: 'Sean', seed: -1 }, JSON.stringify({ ...RUN, name: 'Sean' }) + ' '.repeat(110_000)]) assert.deepEqual(await refused(s, body), [400, 'not-a-run']);
});

test('a run without a fit name is refused', async () => {
  const s = service();
  for (const name of [undefined, 5, '  ', 'fuck you']) assert.deepEqual(await refused(s, { ...RUN, name }), [400, 'name']);
});

test('a run that was sent before cannot be sent under another name', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  assert.deepEqual(await refused(s, { ...RUN, name: 'Thief', points: 5 }), [409, 'sent-before']);
});

test('an address that sends too often is refused, and another is not', async () => {
  const busy = service(2);
  for (const [seed, status] of [[1, 202], [2, 202], [3, 429]]) assert.equal((await busy.post({ ...RUN, name: 'Sean', seed })).status, status);
  assert.equal((await busy.post({ ...RUN, name: 'Sean', seed: 3 }, '5.6.7.8')).status, 202);
});

/** Sean's run waits, with as many others as may. */
async function full(t: TestContext) {
  const s = service(), reports: { message: string; environment: string; fingerprint: string[] }[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => { reports.push(JSON.parse((init.body as string).split('\n')[2])); return new Response('{}'); });
  await s.post({ ...RUN, name: 'Sean' });
  await fill(s);
  return { ...s, reports };
}

test('no run is taken while 500 wait', async (t) => {
  assert.deepEqual(await refused(await full(t), { ...RUN, name: 'Sean', seed: 9 }), [503, 'full']);
});

test('the owner hears that no more runs are taken', async (t) => {
  const s = await full(t);
  await refused(s, { ...RUN, name: 'Sean', seed: 9 });
  await s.settled();
  assert.deepEqual(s.reports.map((e) => [e.message, e.environment, e.fingerprint]), [['The leaderboard takes no more runs: 500 wait for their check', 'leaderboard', ['leaderboard', 'too-many-waiting']]]);
});

test('only one of many that come at once gets the last place', async (t) => {
  const s = await full(t);
  await s.query(`UPDATE runs SET status = 'failed' WHERE seed = 100`);
  const waits = async () => (await s.query(`SELECT COUNT(*) AS n FROM runs WHERE status = 'unchecked'`))[0].n;
  assert.equal(await waits(), 499);
  const answers = await Promise.all([10, 11, 12, 13].map((seed) => s.post({ ...RUN, name: 'Sean', seed })));
  assert.deepEqual([answers.map((r) => r.status).sort(), await waits()], [[202, 503, 503, 503], 500]);
});

/** GitHub, as the service sees it. `asked`: how often it was asked to start a check. */
function gitHub(t: TestContext) {
  const it = { asked: 0, status: 204, latest: 'completed', conclusion: 'success', reports: [] as string[], answers: Promise.resolve() };
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    await it.answers;
    if (new URL(url).hostname.endsWith('.sentry.io')) { it.reports.push(JSON.parse((init.body as string).split('\n')[2]).message); return new Response('{}'); }
    const headers = new Headers(init.headers), at = url.split('https://api.github.com/repos/sskirby/star-melee/actions/workflows/leaderboard-check.yml')[1];
    assert.ok(headers.get('user-agent'));
    assert.equal(headers.get('authorization'), 'Bearer secret');
    if (at === '/runs?per_page=1' && !init.method) return it.status === 204 ? Response.json({ workflow_runs: it.latest ? [{ status: it.latest, conclusion: it.latest === 'completed' ? it.conclusion : null }] : [] }) : new Response(null, { status: it.status });
    assert.deepEqual([at, init.method, init.body], ['/dispatches', 'POST', '{"ref":"main"}']);
    it.asked++;
    return new Response(null, { status: it.status });
  });
  return it;
}

/** A run has been sent, and GitHub asked to start the first check there ever was. */
async function oneWaits(t: TestContext) {
  const github = gitHub(t), s = service(Infinity, 'secret');
  github.latest = ''; // no check ever ran
  await s.post({ ...RUN, name: 'Sean' });
  await s.settled();
  return { ...s, github };
}

test('the timer asks for no check while nothing waits', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  github.latest = '';
  await s.timer();
  assert.equal(github.asked, 0);
});

test('the first run to wait has GitHub start the check, and neither it again nor junk does', async (t) => {
  const s = await oneWaits(t);
  await s.post({ ...RUN, name: 'Sean' }); // sent before
  await s.post('junk');
  await s.settled();
  assert.equal(s.github.asked, 1);
});

test('a run that comes after a check was asked for starts no other', async (t) => {
  const s = await oneWaits(t);
  await s.post({ ...RUN, seed: 9, name: 'Ann' });
  await s.settled();
  assert.equal(s.github.asked, 1);
});

for (const status of ['queued', 'pending', 'in_progress']) {
  test(`the timer starts no check while one is ${status}`, async (t) => {
    const s = await oneWaits(t);
    s.github.latest = status;
    await s.timer();
    assert.equal(s.github.asked, 1);
  });
}

test('the timer asks again while a run waits and no check goes on', async (t) => {
  const s = await oneWaits(t);
  s.github.latest = 'completed';
  await s.timer();
  assert.equal(s.github.asked, 2);
});

test('the timer asks no more once all are checked', async (t) => {
  const s = await oneWaits(t);
  s.github.latest = 'completed';
  await save(s.query, [passes(1)]);
  await s.query('UPDATE runs SET judged = 1'); // (names that aren't start one too: unit/tools/leaderboard-names.test.ts)
  await s.timer();
  assert.equal(s.github.asked, 1);
});

test('without a token GitHub is not asked', async (t) => {
  const github = gitHub(t), without = service();
  assert.equal((await without.post({ ...RUN, name: 'Sean' })).status, 202);
  await without.settled();
  assert.equal(github.asked, 0);
});

test('runs that are sent at the same moment ask GitHub for one check', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  const answers = await Promise.all(Array.from({ length: 50 }, (_, seed) => s.post({ ...RUN, seed, name: 'Sean' })));
  assert.ok(answers.every((a) => a.status === 202));
  await s.settled();
  assert.equal(github.asked, 1);
});

test('after a check that failed, the next is started on the hour, however many runs are sent', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret'), MINUTE = 60_000, noon = Math.floor(NOW / (60 * MINUTE)) * 60 * MINUTE;
  github.conclusion = 'failure';
  for (let i = 0; i < 24 * 12; i++) {
    await s.post({ ...RUN, seed: i, name: 'Sean' });
    await s.settled();
    await s.timer(noon + i * 5 * MINUTE + 1500); // (Cloudflare may be a little late)
    await take(s.query, NOW, () => 0.9); // the new one, and the check dies
  }
  assert.equal(github.asked, 24);
  github.conclusion = 'success';
  await s.timer(noon + 5 * MINUTE);
  assert.equal(github.asked, 25, 'the runs that check took are waiting, and it works again');
  await s.post({ ...RUN, seed: 1000, name: 'Sean' });
  await s.settled();
  assert.equal(github.asked, 26, 'they hold up no new one');
});

test('a run is taken before GitHub answers, and whatever it answers', { timeout: 10_000 }, async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret');
  github.status = 401; // the token has run out
  let answer = () => {};
  github.answers = new Promise((done) => { answer = done; });
  assert.equal((await s.post({ ...RUN, name: 'Sean' })).status, 202);
  answer();
  await s.settled();
  assert.equal(github.asked, 1);
  await save(s.query, [passes(1)]);
  github.answers = Promise.reject(new Error('GitHub is down'));
  github.answers.catch(() => {});
  assert.equal((await s.post({ ...RUN, seed: 8, name: 'Sean' })).status, 202);
  await assert.rejects(s.settled(), /GitHub is down/);
});

test('a run whose replay broke down waits for its hour, and holds up no others', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret'), HOUR = 60 * 60_000, now = Date.now();
  await s.post({ ...RUN, name: 'Sean' });
  await take(s.query, now);
  await save(s.query, [{ id: 1, ...BROKEN }], now);
  await s.settled();
  github.asked = 0;
  await s.timer(now + HOUR - 1);
  assert.equal(github.asked, 0);
  await s.post({ ...RUN, seed: 8, name: 'Sean' });
  await s.settled();
  assert.equal(github.asked, 1);
  await save(s.query, [passes(2)]);
  await s.timer(now + HOUR);
  assert.equal(github.asked, 2);
});

test('the owner hears once an hour that GitHub does not start the check', async (t) => {
  const github = gitHub(t), s = service(Infinity, 'secret'), HOUR = 60 * 60_000, noon = Math.floor(NOW / HOUR) * HOUR;
  github.status = 401;
  await s.post({ ...RUN, name: 'Sean' });
  await s.settled();
  for (let at = noon; at < noon + 2 * HOUR; at += HOUR / 12) await s.timer(at);
  assert.deepEqual(github.reports, Array(2).fill("GitHub does not start the leaderboard's check: 401"));
});

/**
 * The check of five runs has saved what it found: one passed, one broke down, one came to other points, one is no run
 * and one had no time. `sent`: what went to Sentry. `answers`: what Sentry says to what comes next.
 */
async function reported(t: TestContext) {
  const sent: { url: string; body: string }[] = [], sentry = { answers: () => new Response('{}') };
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string, { body }: RequestInit) => { sent.push({ url, body: body as string }); return sentry.answers(); });
  const s = service(), verdicts: Checked[] = [passes(1), { id: 2, ...BROKEN }, passes(3, 5), { id: 4, problem: 'not a run' }, { id: 5, late: true }];
  for (let seed = 1; seed <= 5; seed++) await s.post({ ...RUN, seed, name: 'Pilot' });
  await take(s.query, Date.now());
  const other = await save(s.query, verdicts);
  await reportRuns(verdicts, other);
  return { ...s, sent, sentry, verdicts, other };
}

test('saving names the runs that came to other points, also when the job is run again', async (t) => {
  const s = await reported(t);
  assert.deepEqual(s.other, [3]);
  assert.deepEqual(await save(s.query, s.verdicts), [3]);
});

test('the owner hears of runs whose replay breaks down, and of runs that came to other points', async (t) => {
  const events = (await reported(t)).sent.map(({ body }) => JSON.parse(body.split('\n')[2]));
  assert.deepEqual(events.map((e) => [e.message, e.level, e.environment, e.fingerprint]), [
    ['The replay of 1 of 4 leaderboard runs broke down', 'error', 'leaderboard', ['leaderboard', 'replay-broke-down']],
    ['1 of 4 leaderboard runs came to other points than they were sent with', 'error', 'leaderboard', ['leaderboard', 'other-points']],
  ]);
  assert.deepEqual([events[0].extra.broken, events[1].extra.runs], [[{ run: 2, problem: BROKEN.problem }], [3]]);
});

test('the report of the check goes to Sentry as its events do', async (t) => {
  const [first] = (await reported(t)).sent;
  assert.match(first.url, /^https:\/\/o\d+\.ingest\.us\.sentry\.io\/api\/\d+\/envelope\/\?sentry_version=7&sentry_key=[0-9a-f]{32}$/);
  assert.match(first.body, /^\{"event_id":"[0-9a-f]{32}"\}\n\{"type":"event"\}\n/);
});

test('the report of the check names no player', async (t) => {
  const bodies = (await reported(t)).sent.map((r) => r.body).join();
  assert.ok(!bodies.includes('Pilot'), bodies);
});

test('good runs, and those there was no time for, are not reported', async (t) => {
  const s = await reported(t);
  s.sent.length = 0;
  await reportRuns([passes(1), { id: 5, late: true }], []);
  assert.deepEqual(s.sent, []);
});

test('Sentry\'s trouble is not the check\'s', async (t) => {
  const s = await reported(t);
  s.sentry.answers = () => { throw new Error('Sentry is down'); };
  await reportRuns(s.verdicts, s.other);
});

const HOUR = 60 * 60_000;
const healthOf = async (s: ReturnType<typeof service>) => (await s.ask('/runs/health')).body as unknown as Health;
/**
 * Nine runs, sent ten minutes before the hour `at`. 1 to 3 take 61, 121 and 361 s, 4 breaks down before it passes,
 * 5 comes to other points, 6 is no run, 7 breaks down thrice, 8 once and is an hour older, and 9 is new.
 */
async function nineRuns() {
  const s = service(), at = Math.ceil(Date.now() / HOUR) * HOUR + HOUR, sent = at - 10 * 60_000;
  const BROKE: Omit<Extract<Checked, { problem: string }>, 'id'> = { problem: 'its replay breaks down', broken: true };
  for (let seed = 1; seed <= 9; seed++) await s.post({ ...RUN, seed, name: 'Pilot' });
  await s.query('UPDATE runs SET sent_at = ?', sent);
  await s.query('UPDATE runs SET sent_at = ? WHERE id = 8', sent - HOUR);
  await s.query('UPDATE runs SET day = ? WHERE id = 2', dayAt(at));
  const breaks = async (id: number, now: number) => { await s.query('UPDATE runs SET taken = 1 WHERE id = ?', id); await save(s.query, [{ id, ...BROKE }], now); };
  await save(s.query, [passes(1)], sent + 61_000);
  await save(s.query, [passes(2)], sent + 121_000);
  for (const id of [4, 7, 7, 7, 8]) await breaks(id, sent + 200_000);
  await save(s.query, [passes(3), passes(4), passes(5, 5), { id: 6, problem: 'x'.repeat(300) }], sent + 361_000);
  return { ...s, at };
}

test('before the timer has run, nothing is known of the leaderboard\'s health', async () => {
  assert.deepEqual(await healthOf(service()), { runs: null, cleanUp: null });
});

test('the runs are only counted on the hour', async () => {
  const s = await nineRuns();
  await s.timer(s.at + 5 * 60_000);
  assert.equal((await healthOf(s)).runs, null);
});

test('the health of the leaderboard tells how long runs wait and take, why some failed, and what is stored', async () => {
  const s = await nineRuns();
  await s.timer(s.at);
  const { at: counted, ...runs } = (await healthOf(s)).runs!, bytes = RUN.keys.length;
  assert.equal(counted, s.at);
  assert.deepEqual(runs, {
    waiting: { runs: 1, oldest: 600 }, retrying: { runs: 1, oldest: 4200 }, live: { runs: 4, retried: 1, median: 121, slowest: 361 },
    failed: [{ problem: 'its replay breaks down', runs: 1 }, { problem: 'other points', runs: 1 }, { problem: 'x'.repeat(100), runs: 1 }],
    stored: [{ status: 'failed', runs: 3, daily: 0, bytes: 3 * bytes }, { status: 'shown', runs: 4, daily: 1, bytes: 4 * bytes }, { status: 'unchecked', runs: 2, daily: 0, bytes: 2 * bytes }],
    overdue: { runs: 0, days: 0 },
  });
  assert.ok(!JSON.stringify(runs).includes('Pilot'));
});

test('a day later the health tells only of what still waits and is stored', async () => {
  const s = await nineRuns();
  await s.timer(s.at);
  await s.timer(s.at + DAY);
  const later = (await healthOf(s)).runs!;
  assert.deepEqual([later.live.runs, later.failed, later.waiting, later.stored.length], [0, [], { runs: 1, oldest: 600 + DAY / 1000 }, 3]);
});

const MIDNIGHT = NOW + 5 * DAY, TODAY = dayAt(MIDNIGHT), OLD = MIDNIGHT - 40 * DAY;
/** The timer has gone off at midnight, with 503 old runs, three too many, and a day of daily runs that is over. */
async function tidied(t: TestContext) {
  const github = gitHub(t), s = service(Infinity, 'secret');
  t.mock.method(console, 'error', () => {});
  const add = (from: number, count: number, day: number | null) => s.query(`WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${from + count - 1})
    INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, balance, day) SELECT 'shown', 'x', '', 's', i, '[]', '', i, ${OLD}, ${SEASON}, 1, ${day} FROM n`);
  const oldDay = () => s.query(`INSERT INTO days (day, seed, ship, opponents) VALUES (?, 1, 's', '[]')`, TODAY - 7);
  await add(1, 503, null);
  await add(1000, 2, TODAY - 7);
  await oldDay();
  await s.timer(MIDNIGHT);
  return { ...s, github, add, oldDay };
}
/** A run came just after the timer went off, and the timer's time is still midnight. */
async function lateRun(t: TestContext) {
  const s = await tidied(t);
  await s.post({ ...RUN, name: 'Pilot' });
  await s.settled();
  await s.query('UPDATE runs SET sent_at = ? WHERE seed = ? AND points = ?', MIDNIGHT + 20_000, RUN.seed, RUN.points);
  await s.timer(MIDNIGHT);
  return s;
}
/** The timer goes off for an hour from here, every five minutes. */
async function anHour(s: ReturnType<typeof service>, from: number) {
  for (let at = from; at < from + 60 * 60_000; at += 5 * 60_000) await s.timer(at);
}
/** A day later, nothing can be deleted any more, for an hour. A run waits. */
async function stuck(t: TestContext) {
  const s = await lateRun(t);
  await s.add(2000, 2, TODAY - 7);
  await s.query(`CREATE TRIGGER stuck BEFORE DELETE ON runs BEGIN SELECT RAISE(ABORT, 'stuck'); END`);
  await s.add(3000, 1, null);
  s.github.asked = 0;
  await anHour(s, MIDNIGHT + DAY);
  return s;
}

test('the timer notes what it deleted', async (t) => {
  const now = await healthOf(await tidied(t));
  assert.deepEqual([now.cleanUp, now.runs!.overdue], [{ at: MIDNIGHT, deleted: 3 }, { runs: 0, days: 0 }]);
});

test('a run that came just after the timer went off has not waited less than no time', async (t) => {
  assert.deepEqual((await healthOf(await lateRun(t))).runs!.waiting, { runs: 1, oldest: 0 });
});

test('when the timer cannot delete, it has the check started all the same', async (t) => {
  assert.equal((await stuck(t)).github.asked, 12);
});

test('the owner hears once an hour of each part of the timer that fails', async (t) => {
  assert.deepEqual((await stuck(t)).github.reports, ['The leaderboard\'s timer could not delete old days', 'The leaderboard\'s timer could not delete runs that are on no list']);
});

test('what the timer could not delete is counted as overdue', async (t) => {
  const now = await healthOf(await stuck(t));
  assert.deepEqual([now.cleanUp!.at, now.runs!.at, now.runs!.overdue], [MIDNIGHT, MIDNIGHT + DAY, { runs: 2, days: 0 }]);
});

test('when GitHub cannot be reached and the numbers cannot be noted, old days are still deleted', async (t) => {
  const s = await stuck(t);
  await s.query('DROP TRIGGER stuck');
  await s.oldDay();
  await s.query('DROP TABLE health');
  s.github.answers = Promise.reject(new Error('no connection'));
  s.github.answers.catch(() => {});
  const { fetch } = globalThis, told: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (!new URL(url).hostname.endsWith('.sentry.io')) return fetch(url, init);
    told.push(JSON.parse((init.body as string).split('\n')[2]).message);
    return new Response('{}');
  });
  await anHour(s, MIDNIGHT + DAY + 60 * 60_000);
  assert.deepEqual(told, ['The leaderboard\'s timer could not start the check', 'The leaderboard\'s timer could not count the runs']);
  assert.deepEqual([...await s.query('SELECT day FROM days'), ...await s.query('SELECT id FROM runs WHERE day IS NOT NULL')], []);
});

test('Cloudflare has a timer that goes off as often as the service expects', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../../services/leaderboard/wrangler.json', import.meta.url), 'utf8')).triggers, { crons: ['*/5 * * * *'] });
});

test('a deploy hands the service its GitHub token and tries it, or takes it away once the secret is gone', () => {
  const step = /check, if there is one[^\n]*\n        run: \|\n((?: {10}.*\n)+)/.exec(readFileSync(new URL('../../../.github/workflows/leaderboard-deploy.yml', import.meta.url), 'utf8'))![1];
  const deploy = (token: string, has = '', refused = false) => {
    // (Stand-ins that say what they were asked to do. What `wrangler secret put` reads is the token.)
    const standIns = `npx() { if [ "$3" = list ]; then echo '${has}'; else echo "$*" >&2; [ "$3" = put ] && cat >&2; fi; true; }\ngh() { echo "gh $*" >&2; ${refused ? 'false' : 'true'}; }\n`;
    const { status, stderr } = spawnSync('bash', ['-ec', standIns + step], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token, GITHUB_REPOSITORY: 'o/r' } });
    return [status === 0, stderr.trim()];
  };
  const started = 'wrangler secret put GITHUB_TOKEN --config leaderboard/wrangler.json\nt0kengh api -X POST repos/o/r/actions/workflows/leaderboard-check.yml/dispatches -f ref=main';
  assert.deepEqual(deploy('t0ken'), [true, started]);
  assert.deepEqual(deploy('t0ken', '', true), [false, started], 'red when GitHub refuses it');
  assert.deepEqual(deploy(''), [true, '']);
  assert.deepEqual(deploy('', '[{ "name": "GITHUB_TOKEN" }]'), [true, 'wrangler secret delete GITHUB_TOKEN --config leaderboard/wrangler.json']);
});

test('the service exports nothing else, or Cloudflare would not start it', () => {
  assert.deepEqual(Object.keys(exported), ['default']);
});

for (const [what, at, init, status] of [
  ['another address', '/', undefined, 404],
  ['the list without a season', '/runs', undefined, 400],
  ['the list of half a season', '/runs?season=1.5', undefined, 400],
  ['deleting the list', '/runs', { method: 'DELETE' }, 405],
  ['posting to its health', '/runs/health', { method: 'POST' }, 405],
] as const) {
  test(`the service answers ${what} with ${status}`, async () => {
    assert.equal((await service().ask(at, init)).status, status);
  });
}

test('the word list has no lookbehind, which the game could not even start with on an older iPhone', () => {
  assert.ok(!/\(\?<[=!]/.test(readFileSync(new URL('../../../src/leaderboard/rude-names.ts', import.meta.url), 'utf8')));
});

test('names are made fit to show, and rude ones are refused', () => {
  for (const name of ['Dickens', 'Essex', 'grape', 'Cassandra', 'Hancock', 'shiitake', 'Con', 'Niger', 'Poorna', 'Poornima', 'MC Rapper', 'Annal', 'Pennis', 'Kikelomo', 'Penistone', 'Pornchai', 'Ewan Kerr', 'Orbit Chief',
    'Nikki Kelly', 'Open Issue', 'Ana L', 'Ace 5', 'J. R. R. Tolkien', '李雷', 'Zoë K',
    'Scunthorpe', 'Snigger', 'Cockburn', 'Moby Dick', 'Pussy Cat', 'Scunthorpe1', 'Snigger!']) assert.equal(nameToShow(name), name);
  for (const name of ['FUCK', 'fuuuck', 'f.u.c.k', 'f u c k off', 'sh1t', 'fück', 'KKK', 'KKKK', 'assshole', 'niggger', 'xXn1ggerXx', 'cocksucker', 'Shits', 'Shitface', 'rapists', 'xXcuntXx', 'fag', 'retards', 'pedo', 'sniggerfuck']) assert.equal(nameToShow(name), null, name);
  assert.equal(nameToShow('  a\u202eb\u200b\n c '), 'ab c');
  for (const nothing of ['', ' ', '\u200b', '\u3164', undefined, 5]) assert.equal(nameToShow(nothing), null);
});

test('the verdicts of the job that replays runs are not taken on trust', () => {
  const good: Checked[] = [passes(1), passes(4, 5, 1, null), { id: 2, problem: 'x' }, { id: 3, problem: 'y', broken: true }, { id: 5, late: true }];
  assert.deepEqual(readVerdicts(JSON.stringify(good)), good);
  for (const bad of [{ problem: 'x' }, { id: 1, played: { points: 5 } }, { ...passes(1), id: 'x' }, { id: 1, played: { season: 1, points: 1, won: 1, of: 8, repairs: 0, upgrades: [5] }, balance: 1 }, { ...passes(1), balance: 'x' }, { ...passes(1), balance: undefined }]) {
    assert.throws(() => readVerdicts(JSON.stringify([bad])));
  }
});

/** A repository to stand in for ours, with a commit each day from `NOW` on. */
const repo = mkdtempSync(path.join(os.tmpdir(), 'star-releases-'));
after(() => rmSync(repo, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(day: number, message: string): string {
  git('add', '-A');
  const date = new Date(NOW + day * DAY).toISOString();
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', message, '--allow-empty'], { cwd: repo, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
  return git('rev-parse', 'HEAD');
}
git('init', '-q', '-b', 'main');
const bare = commit(0, 'before the leaderboard');
for (const folder of ['src', 'config', 'schemas']) cpSync(new URL(`../../../${folder}`, import.meta.url), path.join(repo, folder), { recursive: true });
writeFileSync(path.join(repo, 'package.json'), '{ "type": "module" }');
const first = commit(1, 'first release');
git('switch', '-qc', 'branch');
const branch = commit(2, 'on a branch');
git('switch', '-q', 'main');
const FIGHTS = path.join(repo, 'config/gauntlet.json'), rules = readFileSync(FIGHTS, 'utf8');
writeFileSync(FIGHTS, rules.replace('"choices"', '"unused": 1, "choices"'));
const second = commit(3, 'the next balance');
writeFileSync(path.join(repo, 'src/leaderboard/gauntlet-replay.ts'), 'import "nowhere";');
const broken = commit(3, 'a release that does not load');
rmSync(path.join(repo, 'src/leaderboard/day.ts'));
const beforeDaily = commit(3, 'as before there were daily runs');
// Plays no fights, which take most of the time of a replay: for the tests of what the check makes of an answer, or of none.
writeFileSync(path.join(repo, 'src/config/config.ts'), 'export const loadConfig = async () => ({});');
writeFileSync(path.join(repo, 'src/leaderboard/gauntlet-replay.ts'), `export function playRun(_, { picks }) {
  if (!picks.length) throw new Error('a choice that was not offered');
  return { season: 1, points: 7, won: 2, of: 8, upgrades: [], repairs: 0 };
}`);
const quick = commit(3, 'a stand-in for a release');
for (const [now, then] of [['src/config/config.ts', 'src/config.ts'], ['src/leaderboard/gauntlet-replay.ts', 'src/gauntlet-replay.ts']]) renameSync(path.join(repo, now), path.join(repo, then));
writeFileSync(path.join(repo, 'src/day.ts'), '');
const inOneFolder = commit(3, 'a stand-in for one from before src/ had directories');
git('merge', '-q', '--no-ff', '-m', 'merge', 'branch');

/** Why the leaderboard would not take a run of this release, this many days on. */
const problem = (release: string, day: number) => releaseProblem(repo, release, NOW + day * DAY, 'main');

test('a release counts until a while after the next one came', () => {
  assert.equal(problem(first, 9), null);
  assert.ok(problem(first, 11)!.includes('replaced long ago'), problem(first, 11)!);
});

test('the newest release counts, however old', () => {
  assert.equal(problem(git('rev-parse', 'main'), 1000), null);
});

test('what was on a branch is no next release', () => {
  assert.equal(problem(first, 10), null); // the next release came on day 3, and the branch's commit on day 2
});

for (const [what, release, why] of [['a commit on a branch', branch, /not on main/], ['a commit that there is not', 'b'.repeat(40), /no such release/], ['what is no commit\'s name', '--output=x', /no release/]] as const) {
  test(`${what} does not count as a release`, () => assert.match(problem(release, 3)!, why));
}

test('each run is played again with the release it was played on, which needs no packages installed', async () => {
  // (one test: flying a run, and playing it again from a real git repository, take many seconds)
  const { game } = await goodRun(), sent = { ...game.gauntlet.toSend!, release: first };
  const at = NOW + 4 * DAY;
  // The same fights as a daily run, whose own seed only tells it from other tries.
  const of = { day: 5, seed: sent.seed, ship: sent.ship, opponents: game.gauntlet.run!.opponents.map((s) => s.id) }, daily = { ...sent, seed: 999, day: 5, of };
  const { error } = console;
  console.error = () => {}; // (what broke down, for the job's log)
  const away = path.join(repo, '.git', 'away');
  git('worktree', 'add', '--detach', away, 'main');
  rmSync(away, { recursive: true });
  const verdicts = check(repo, [
    { ...sent, id: 1, sentAt: at },
    { ...sent, id: 2, sentAt: at, release: broken },
    { ...sent, id: 3, sentAt: at, release: bare },
    { ...sent, id: 4, sentAt: at, release: 'b'.repeat(40) },
    { ...sent, id: 5, sentAt: at, keys: '?' },
    { ...sent, id: 6, sentAt: at, picks: [] },
    { ...sent, id: 7, sentAt: at, release: second },
    { ...daily, id: 8, sentAt: at },
    { ...daily, id: 9, sentAt: at, release: beforeDaily },
    { ...daily, id: 10, sentAt: at, of: undefined },
  ], { main: 'main', first: bare, good: sent });
  // What breaks down for a run that is known to be good too says nothing about any run, and fails the check.
  const alone = (options: Parameters<typeof check>[2]) => check(repo, [{ ...sent, id: 1, sentAt: at }], { main: 'main', first: bare, good: sent, ...options });
  const goesWrong = (why: string) => (e: Error) => { const at = e.message.indexOf('the check itself goes wrong'); assert.ok(at >= 0 && e.message.indexOf(why, at) >= 0, e.message); return true; };
  assert.throws(() => alone({ main: 'nowhere' }), goesWrong('its check breaks down'));
  assert.throws(() => alone({ replaySeconds: 0.01 }), goesWrong('its replay takes too long'));
  // So does one whose replays only come to something else, as after an update of Node.
  const short = { ...sent, release: quick, points: 7 };
  for (const odd of [{ release: broken }, { picks: [] }, { points: 1 }]) assert.throws(() => check(repo, [{ ...short, id: 1, sentAt: at, ...odd }], { main: 'main', first: bare, good: { ...short, points: 2 } }), /the check itself goes wrong/);
  // A git that is killed once is not the run's doing either. (While it adds a worktree, it leaves half a release and a lock behind.) It works again for the next run.
  const bin = path.join(repo, '.git', 'bin'), { PATH } = process.env;
  mkdirSync(bin);
  for (const command of ['cat-file', 'worktree', 'rev-parse']) {
    const once = path.join(bin, command);
    writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nPATH='${PATH}'\nif [ "$1" = ${command} ] && [ ! -e '${once}' ]; then\n  touch '${once}'\n  [ "$2" = add ] && git "$@" --lock && rm -r "$6/src"\n  kill -9 $$\nfi\nexec git "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}:${PATH}`;
    const both = check(repo, [1, 2].map((id) => ({ ...short, id, sentAt: at })), { main: 'main', first: bare, good: short });
    process.env.PATH = PATH;
    assert.deepEqual(both[0], { id: 1, problem: 'its check breaks down', broken: true }, command);
    assert.ok('played' in both[1], `${command}: ${JSON.stringify(both[1])}`);
  }
  console.error = error;
  const { points, won } = game.gauntlet.run!;
  assert.ok('played' in verdicts[0] && verdicts[0].played.points === points && verdicts[0].played.won === won && verdicts[0].balance === 1, JSON.stringify(verdicts[0]));
  const [today, old, lost] = verdicts.splice(7);
  assert.ok('played' in today && today.played.points === points && today.played.won === won, JSON.stringify(today));
  assert.deepEqual(old, { id: 9, problem: 'a release from before there were daily runs' });
  assert.ok('problem' in lost && /not the run of that day/.test(lost.problem), JSON.stringify(lost));
  const { balance } = verdicts.pop() as { balance?: number };
  assert.equal(balance, 2, 'the version of its own release');
  assert.deepEqual(verdicts.slice(1), [
    { id: 2, problem: 'its replay breaks down', broken: true },
    { id: 3, problem: 'a release from before there was a leaderboard' },
    { id: 4, problem: 'no such release' },
    { id: 5, problem: 'not a run' },
    { id: 6, problem: 'a choice that was not offered' },
  ]);
  assert.deepEqual(alone({ minutes: 0 }), [{ id: 1, late: true }], 'the rest wait for the next job');
  const worktrees = git('worktree', 'list').split('\n');
  assert.equal(worktrees.length, 2, 'nothing is left behind');
  assert.ok(worktrees[1].includes('/.git/away '), 'and a worktree of the developer, whose folder is not there just now, is not forgotten');
});

test('a run of a release from before src/ had directories is still played again', () => {
  const run = { ...JSON.parse(readFileSync(new URL('../../../tools/good-run.json', import.meta.url), 'utf8')) as SentRun, release: inOneFolder, points: 7, id: 1, sentAt: NOW + 4 * DAY };
  const [played, daily] = check(repo, [run, { ...run, id: 2, day: 5 }], { main: 'main', first: bare });
  assert.ok('played' in played && played.played.points === 7, JSON.stringify(played));
  assert.ok('played' in daily, `a daily run: ${JSON.stringify(daily)}`);
});

test('a sender is one connection, however many addresses it has', () => {
  assert.equal(senderOf('1.2.3.4'), '1.2.3.4');
  const home = senderOf('2001:db8:0:7:1:2:3:4');
  for (const same of ['2001:db8:0:7::1', '2001:DB8::7:0:0:0:9', '2001:0db8:0000:0007:ffff::']) assert.equal(senderOf(same), home, same);
  assert.notEqual(senderOf('2001:db8:0:8::1'), home);
  assert.notEqual(senderOf('2001:db8::1'), home);
});

test('the run that the check tries itself on is good', (t) => {
  const root = path.join(import.meta.dirname, '../../..'), good = JSON.parse(readFileSync(path.join(root, 'tools/good-run.json'), 'utf8')) as SentRun;
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  let from = root, main = 'origin/main';
  if (git('rev-parse', '--is-shallow-repository').stdout.trim() !== 'false' || git('merge-base', '--is-ancestor', good.release, main).status !== 0) {
    // CI has only the newest commit, so it takes main's history from GitHub, into a folder of its own.
    from = mkdtempSync(path.join(os.tmpdir(), 'star-main-')); main = 'main';
    t.after(() => rmSync(from, { recursive: true, force: true }));
    const { status, stderr } = git('clone', '-q', '--bare', '--filter=blob:none', '--single-branch', '--branch', main, git('remote', 'get-url', 'origin').stdout.trim(), from);
    if (status !== 0 && !process.env.CI) { t.skip('no history and no network'); return; }
    assert.equal(status, 0, stderr);
  }
  const [verdict] = check(from, [{ ...good, id: 1, sentAt: 0 }], { main });
  assert.ok('played' in verdict && verdict.played.points === good.points, JSON.stringify(verdict));
});

/** A service whose database is down, by which Sentry has heard of it (`events`). */
function down(t: TestContext) {
  const events: { message: string; release?: string; extra: object; exception: { values: { type: string; value: string; stacktrace: { frames: { function: string; filename: string }[] } }[] } }[] = [], work: Promise<unknown>[] = [];
  const said = t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => { events.push(JSON.parse((init.body as string).split('\n')[2])); return new Response('{}'); });
  const always = { limit: async () => ({ success: true }) };
  const env: Env = { DB: { prepare(): never { throw new TypeError('the database is down'); } }, SENDING: always, DELETING: always, VERSION: { id: 'abc', timestamp: '2026-12-30T00:00:00Z' } };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env, { waitUntil: (w) => { work.push(w); } });
    await Promise.all(work);
    return res;
  };
  return { ask, env, events, said };
}

test('a request that the service breaks down over is still answered so that the game can read it', async (t) => {
  const res = await down(t).ask('/runs?season=1');
  assert.deepEqual([res.status, res.headers.get('access-control-allow-origin'), await res.json()], [500, '*', { error: 'broken' }]);
});

test('the owner hears which request the service broke down over, and where in its code', async (t) => {
  const { ask, events } = down(t);
  await ask('/runs/daily');
  const [{ message, exception: { values: [{ type, value, stacktrace: { frames } }] } }] = events;
  assert.deepEqual([message, type, value], ['The leaderboard could not answer GET /runs/daily', 'TypeError', 'The leaderboard could not answer GET /runs/daily: the database is down']);
  assert.ok(frames.at(-1)!.filename.endsWith('worker.test.ts'), 'the innermost last');
  assert.ok(frames.some((f) => f.filename.endsWith('worker.ts')));
});

test('a report names the version of the service that sent it', async (t) => {
  const { ask, events } = down(t);
  await ask('/runs?season=1');
  assert.deepEqual([events[0].release, events[0].extra], ['leaderboard@abc', { deployed_at: '2026-12-30T00:00:00Z' }]);
});

test('every request that the service breaks down over is in its own log', async (t) => {
  const { ask, said } = down(t);
  for (let i = 0; i < 5; i++) await ask('/runs?season=1');
  assert.equal(said.mock.callCount(), 5);
});

for (const [minutes, reports] of [[9.9, 1], [10, 2]]) {
  test(`a database that is still down after ${minutes} minutes has been reported ${reports === 1 ? 'once' : 'twice'}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
    const { ask, events } = down(t);
    await ask('/runs?season=1');
    t.mock.timers.tick(minutes * 60_000);
    await ask('/runs?season=1');
    assert.equal(events.length, reports);
  });
}

test('an answer does not wait for Sentry to take the report', { timeout: 10_000 }, async (t) => {
  const { env } = down(t);
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  assert.equal((await worker.fetch(new Request('https://scores.test/runs?season=1'), env, { waitUntil: () => {} })).status, 500);
});

test('a service that was deployed without its database answers too', async (t) => {
  const { ask, env } = down(t);
  Object.assign(env, { DB: undefined });
  assert.equal((await ask('/runs?season=1')).status, 500);
});

test('what the timer fails over is reported with where in the code, and the version', async (t) => {
  const { env, events } = down(t);
  await worker.scheduled({ scheduledTime: 0 }, env);
  const [{ release, exception: { values: [{ type, stacktrace: { frames } }] } }] = events;
  assert.deepEqual([type, release], ['TypeError', 'leaderboard@abc']);
  assert.ok(frames.some((f) => f.filename.endsWith('worker.ts')));
});

test('a place in an async function without a name has its file\'s name alone', () => {
  const cause = Object.assign(new Error('no'), { stack: 'Error: no\n    at async file:///worker.ts:3:9\n    at async node:internal/x:1:2' });
  const { values: [{ stacktrace: { frames } }] } = exceptionOf('broken', cause) as { values: { stacktrace: { frames: { filename: string; in_app: boolean }[] } }[] };
  assert.deepEqual(frames.map((f) => [f.filename, f.in_app]), [['node:internal/x', false], ['file:///worker.ts', true]]);
});

test('Cloudflare tells the service which version it is', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../../services/leaderboard/wrangler.json', import.meta.url), 'utf8')).version_metadata, { binding: 'VERSION' });
});

test('a job\'s report has the commit it ran on as its release', async (t) => {
  const events: { release?: string }[] = [], before = process.env.GITHUB_SHA;
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => { events.push(JSON.parse((init.body as string).split('\n')[2])); return new Response('{}'); });
  process.env.GITHUB_SHA = 'f00';
  t.after(() => { if (before === undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA = before; });
  await report('check-failed', 'no', { service: 'leaderboard' });
  assert.equal(events[0].release, 'f00');
});
