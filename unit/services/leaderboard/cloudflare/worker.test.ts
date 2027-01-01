// The shared leaderboard's service (services/leaderboard/cloudflare/worker.ts), with the job that plays its runs again where the two meet (services/leaderboard/github-actions/runs.ts).
import '../../../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import worker, { type Env, type Health } from '../../../../services/leaderboard/cloudflare/worker.ts';
import * as exported from '../../../../services/leaderboard/cloudflare/worker.ts';
import { remove, save, take } from '../../../../services/leaderboard/github-actions/runs.ts';
import type { Query } from '../../../../services/shared/cloudflare.ts';
import { leaderboardDatabase } from '../../fakes/d1.ts';
import { dayAt } from '../../../../src/leaderboard/day.ts';
import { SEASON, hashOf, MARK_LENGTH, type ShownRun } from '../../../../src/leaderboard/sent-run.ts';
import { RUN, service, passes, BROKEN, addRuns } from './worker.set-up.ts';
import { sentryEvent, sentryHears } from '../../fakes/sentry.ts';
const NOW = Date.UTC(2026, 11, 23),
  MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;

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
  const s = await twoSent(),
    runs = await take(s.query, NOW);
  assert.deepEqual(
    runs.map(({ sentAt, ...run }) => run),
    [
      { ...RUN, id: 1 },
      { ...RUN, seed: 8, points: 300, id: 2 },
    ],
  );
});

test('a run that was checked is not checked again', async () => {
  const s = await twoChecked();
  assert.deepEqual(await take(s.query, NOW), []);
});

test('a run is on the list once its replay came to the same points, the best first', async () => {
  const s = await twoChecked();
  assert.deepEqual(
    (await s.list()).map(({ at, ...r }) => r),
    [
      {
        id: 2,
        name: 'Ann',
        ship: RUN.ship,
        points: 300,
        won: 2,
        of: 8,
        upgrades: ['gyros'],
        repairs: 1,
        balance: 3,
        mark: null,
      }, // (sent without a secret)
      {
        id: 1,
        name: 'Sean',
        ship: RUN.ship,
        points: 120,
        won: 2,
        of: 8,
        upgrades: ['gyros'],
        repairs: 1,
        balance: null,
        mark: null,
      },
    ],
  );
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

/** Puts runs on the list, each with `points` and its seed, which counts up from `from`. */
const listRuns = (
  s: ReturnType<typeof service>,
  from: number,
  count: number,
  points: number,
  balance: number,
  season = SEASON,
) =>
  addRuns(s.query, from, count, (seed) => ({
    ...{ status: 'shown', season, won: 1, of: 8, upgrades: '[]', repairs: 0, balance },
    points: points + seed,
  }));
/** 120 runs of the first balance version, and under all of them 110 of the second. */
async function oldFillTheList() {
  const s = service();
  await listRuns(s, 1, 120, 1000, 1);
  await listRuns(s, 201, 110, 100, 2);
  await listRuns(s, 401, 1, 9000, 3, SEASON + 1); // another season's versions don't count
  return s;
}
const pointsOn = (runs: ShownRun[], balance: number) => runs.filter((r) => r.balance === balance).map((r) => r.points);

test('the list has the best 100 runs of all', async () => {
  const best = pointsOn(await (await oldFillTheList()).list(), 1);
  assert.deepEqual([best.length, best.at(-1)], [100, 1021]);
});

test('the list has the best 100 of the newest balance version too, though older ones fill it', async () => {
  const runs = await (await oldFillTheList()).list(),
    newest = pointsOn(runs, 2);
  assert.deepEqual([newest.length, newest[0], newest.at(-1)], [100, 410, 311]);
  assert.equal(runs.length, 200);
});

test('the list is best first', async () => {
  const points = (await (await oldFillTheList()).list()).map((r) => r.points);
  assert.deepEqual(
    points,
    points.toSorted((a, b) => b - a),
  );
});

test('a run that is among the best of all and of the newest version is on the list once', async () => {
  const s = await oldFillTheList();
  await listRuns(s, 501, 5, 5000, 2);
  assert.equal((await s.list()).length, 195);
});

/** Of two runs, one came to other points than was said and one had a choice that was not offered. */
async function twoFailed() {
  const s = service();
  await s.post({ ...RUN, seed: 1, name: 'Sean' });
  await s.post({ ...RUN, seed: 2, name: 'Sean' });
  await save(s.query, [passes(1, 119), { id: 2, problem: 'a choice that was not offered' }]);
  return s;
}
const asStored = (s: ReturnType<typeof service>) => s.query('SELECT status, problem, keys FROM runs ORDER BY id');

test('a run whose replay comes to something else is kept off the list, and why is noted', async () => {
  const s = await twoFailed();
  assert.deepEqual(await s.list(), []);
  assert.deepEqual(
    (await asStored(s)).map((r) => ({ ...r })),
    [
      { status: 'failed', problem: 'said 120 points', keys: RUN.keys },
      { status: 'failed', problem: 'a choice that was not offered', keys: RUN.keys },
    ],
  );
});

test('a verdict that comes late changes nothing of a run that failed', async () => {
  const s = await twoFailed();
  await save(s.query, [passes(1), { id: 2, problem: 'later' }]);
  assert.deepEqual(await s.list(), []);
  assert.deepEqual(
    (await asStored(s)).map((r) => r.status),
    ['failed', 'failed'],
  );
});

/** How many runs there are of each status, and the first of them. */
const tally = async (query: Query) =>
  (await query('SELECT status, COUNT(*) AS n, MIN(id) AS first FROM runs GROUP BY status ORDER BY status')).map((r) =>
    Object.values(r),
  );

test('only the newest failed runs are kept, so that junk never fills the database', async () => {
  const s = service();
  const add = (count: number, status: string, from: number) => addRuns(s.query, from, count, { status, keys: 'k' });
  await add(3, 'shown', 1);
  await add(1002, 'failed', 11);
  await add(2, 'removed', 2001);
  await add(1, 'unchecked', 3001);
  await take(s.query, NOW);
  assert.deepEqual(await tally(s.query), [
    ['failed', 1000, 6],
    ['removed', 2, 1006],
    ['shown', 3, 1],
    ['unchecked', 1, 1008],
  ]);
});
const rows = async (query: Query, what: string) =>
  (await query(`SELECT ${what} FROM runs ORDER BY id`)).map((r) => Object.values(r));

/** The statement with which README.md has the owner give failed runs another try. */
const RETRY = /```sql\n(UPDATE [^`]*);\n```/.exec(
  readFileSync(new URL('../../../../services/leaderboard/README.md', import.meta.url), 'utf8'),
)![1];

const BOTH_BROKE = [
  { id: 1, ...BROKEN },
  { id: 2, ...BROKEN },
];
const taken = async (query: Query, now: number) => (await take(query, now)).map((r) => r.id);
/** Saves that both broke down, twice over, as "Re-run failed jobs" saves the same verdicts again. */
async function saveBreakdowns(query: Query, now: number): Promise<void> {
  await save(query, BOTH_BROKE, now);
  await save(query, BOTH_BROKE, now);
}
/** A check has taken two runs, and their replays broke down. */
async function brokeDownOnce() {
  const s = service();
  await s.post({ ...RUN, seed: 1, name: 'Sean' });
  await s.post({ ...RUN, seed: 2, name: 'Sean' });
  assert.deepEqual(await taken(s.query, NOW), [1, 2]);
  await saveBreakdowns(s.query, NOW);
  return s;
}
/** The same an hour later once more. `now`: an hour after that, when both are due for the third time. */
async function brokeDownTwice() {
  const s = await brokeDownOnce();
  await take(s.query, NOW + HOUR);
  await saveBreakdowns(s.query, NOW + HOUR);
  return { ...s, now: NOW + 2 * HOUR };
}

test('a run whose replay breaks down is not tried again within the hour', async () => {
  const s = await brokeDownOnce();
  assert.deepEqual(await taken(s.query, NOW + HOUR - 1), [], 'not yet');
});

test('a run whose replay breaks down is tried again after an hour', async () => {
  const s = await brokeDownOnce();
  assert.deepEqual(await taken(s.query, NOW + HOUR), [1, 2]);
});

test('a run whose replay broke down twice is tried a third time, however often a verdict was saved', async () => {
  const s = await brokeDownTwice();
  assert.deepEqual(await rows(s.query, 'status, breakdowns, problem'), [
    ['unchecked', 2, BROKEN.problem],
    ['unchecked', 2, BROKEN.problem],
  ]);
  assert.deepEqual(await taken(s.query, s.now - 1), [], 'not yet');
  assert.deepEqual(await taken(s.query, s.now), [1, 2]);
});

/** Of the two, the first passed the third time and the second broke down again. */
async function thirdTime() {
  const s = await brokeDownTwice();
  await take(s.query, s.now);
  await save(s.query, [passes(1), { id: 2, ...BROKEN }], s.now);
  return s;
}

test('a run whose replay breaks down a third time fails', async () => {
  const s = await thirdTime();
  await save(s.query, [{ id: 1, ...BROKEN }]);
  assert.deepEqual(await rows(s.query, 'status, problem, keys'), [
    ['shown', null, RUN.keys],
    ['failed', BROKEN.problem, RUN.keys],
  ]);
});

test("README.md's statement gives another try to the runs that broke down, and to no other failed ones", async () => {
  const s = await thirdTime();
  await s.post({ ...RUN, seed: 3, name: 'Sean' });
  await save(s.query, [passes(3, 119)]);
  await s.query(RETRY);
  assert.deepEqual(await taken(s.query, s.now), [2]);
});

/** A service with runs to add by the number. `ids`: what a check takes, with this for chance. */
function crowded() {
  const s = service();
  const add = (count: number, after: number) => addRuns(s.query, after + 1, count, { keys: 'k' });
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
  await save(s.query, [
    { id: 201, late: true },
    { id: 202, late: true },
  ]);
  assert.deepEqual(await s.ids(0.9), [201, 202]);
});

/** Runs checks, a day apart, until one run is left waiting: a check that has run `bad` dies. Returns how many it took. */
async function checkUntilOneWaits(query: Query, runs: number, bad: number): Promise<number> {
  let waiting = runs;
  let x = 1,
    checks = 0;
  const random = () => (x = (x * 16807) % 2147483647) / 2147483647;
  for (; waiting > 1; checks++) {
    const batch = (await take(query, NOW + checks * DAY, random)).map((r) => r.id);
    if (!batch.includes(bad))
      await save(
        query,
        batch.map((id) => passes(id, 0)),
      );
    waiting = (await query(`SELECT id FROM runs WHERE status = 'unchecked'`)).length;
  }
  return checks;
}

test('a run that stops every check it is in goes on waiting, and the others all come through', async () => {
  const s = crowded();
  await s.add(20, 0);
  const checks = await checkUntilOneWaits(s.query, 20, 7);
  assert.ok(checks < 40, `${checks} checks`);
  assert.deepEqual(await rows(s.query, `id, status`).then((r) => r.filter(([, status]) => status !== 'shown')), [
    [7, 'unchecked'],
  ]);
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
const left = async (s: ReturnType<typeof service>, id: number) =>
  Object.entries((await s.query('SELECT * FROM runs WHERE id = ?', id))[0]).filter(
    ([column, value]) => value && column !== 'id' && column !== 'status',
  );
const ERASED = [
  ['ship', RUN.ship],
  ['seed', RUN.seed],
];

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

test("the database does not have a run's secret itself", async () => {
  const s = await fourRuns();
  assert.ok(!JSON.stringify(await s.query('SELECT * FROM runs')).includes(secretOf(7)));
});

test('a run that failed is kept whole', async () => {
  const s = await fourRuns();
  assert.ok((await s.query('SELECT keys FROM runs WHERE id = 2'))[0].keys);
});

test('the file for the check, which anyone can see, has no trace of a secret', async () => {
  const s = await fourRuns(),
    taken = await take(s.query, NOW);
  assert.deepEqual([taken.length, JSON.stringify(taken).includes('secret')], [1, false]);
});

test('erased runs leave the list at once, and no others do', async () => {
  const s = await twoErased();
  assert.deepEqual(
    (await s.ask(`/runs?season=${SEASON}`)).body.runs!.map((r) => r.id),
    [4],
  );
});

test('of an erased run only its ship and seed are kept, and not why it failed', async () => {
  const s = await twoErased();
  assert.deepEqual(await left(s, 1), ERASED);
  assert.deepEqual(await left(s, 2), [
    ['ship', RUN.ship],
    ['seed', 8],
  ]);
});

for (const [what, seed, secret, deletable] of [
  ['an erased run sent again with its secret is refused, and not said to be deletable', 7, 7, false],
  ['a run sent again with another secret is refused, and not said to be deletable', 9, 5, false],
  ['a run sent again with its own secret is refused, but said to be deletable', 9, 9, true],
  ['a run without a secret sent again with one is refused, and not said to be deletable', 10, 5, false],
] as const) {
  test(what, async () => {
    const s = await twoErased(),
      { body } = await s.post({ ...RUN, seed, name: 'Ann', secret: secretOf(secret) });
    assert.deepEqual(body, { error: 'sent-before', deletable });
  });
}

test('after erasing, a new run is taken as ever', async () => {
  const s = await twoErased();
  assert.deepEqual((await s.post({ ...RUN, seed: 11, name: 'Ann', secret: secretOf(5) })).body, {
    taken: true,
    deletable: true,
  });
});

test('a run erased while it is being checked stays erased, also what is known of its checks', async () => {
  const s = await twoErased();
  await save(s.query, [{ id: 3, problem: 'stopped', broken: true }]);
  assert.deepEqual((await s.del([secretOf(9)])).body, { deleted: [3] });
  assert.deepEqual(await left(s, 3), [
    ['ship', RUN.ship],
    ['seed', 9],
  ]);
  await save(s.query, [passes(3)]);
  assert.equal((await s.list()).length, 1);
});

test('a secret whose run is erased already deletes nothing', async () => {
  const s = await twoErased();
  assert.deepEqual((await s.del([secretOf(7)])).body, { deleted: [] });
});

test('each run on the list has the mark of the secret it was sent with, by which its browser knows it', async () => {
  const s = service(),
    secret = 'a'.repeat(32);
  await s.post({ ...RUN, name: 'Sean', secret });
  await save(s.query, [passes(1)]);
  const [{ mark }] = await s.list();
  assert.equal(mark, (await hashOf(secret)).slice(0, MARK_LENGTH));
  assert.deepEqual((await s.del([mark])).body, { error: 'secrets' }, 'it deletes nothing');
});

test('runs that the owner removed before removing erased them are erased too', async () => {
  const { query } = leaderboardDatabase({
    before: '0004_deleting.sql',
    sql: `INSERT INTO runs (status, name, release, ship, seed, picks, keys, points, sent_at, season, won, of, upgrades, repairs, balance)
    VALUES ('removed', 'Ann', 'r', 's', 1, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1), ('shown', 'Sean', 'r', 's', 2, '[]', 'k', 5, 6, 1, 2, 8, '[]', 1, 1)`,
  });
  const [removed, shown] = await query('SELECT * FROM runs ORDER BY id');
  assert.deepEqual(
    Object.entries(removed).filter(([, value]) => value),
    [
      ['id', 1],
      ['status', 'removed'],
      ['ship', 's'],
      ['seed', 1],
    ],
  );
  assert.deepEqual([shown.name, shown.points, shown.balance], ['Sean', 5, 1]);
});

/** Is all that was sent of this run still in the database? */
const isWhole = async (s: ReturnType<typeof service>, id: number) => (await left(s, id)).length > 2;
/** Sean's run was sent with what can be no secret. */
async function sentWithShortSecret() {
  const s = service();
  await s.post({ ...RUN, name: 'Sean', secret: 'short' });
  return s;
}

test('what can be no secret is not kept with a run', async () => {
  const s = await sentWithShortSecret();
  assert.equal((await s.query('SELECT secret_hash FROM runs'))[0].secret_hash, null);
});

for (const [what, secrets] of [
  ['no secrets', undefined],
  ['a text in place of a list', 'x'],
  ['a list with nothing in it', [null]],
  ['a secret that is too short', ['short']],
  ['more than 200 secrets', Array(201).fill('a'.repeat(32))],
] as const) {
  test(`asking to delete with ${what} is refused, and deletes nothing`, async () => {
    const s = await sentWithShortSecret();
    assert.equal((await s.del(secrets)).status, 400);
    assert.ok(await isWhole(s, 1));
  });
}

test('runs are not deleted by asking for the address', async () => {
  assert.equal((await service().ask('/runs/delete')).status, 405);
});

test('whoever deletes too often is refused, and deletes nothing', async () => {
  const busy = service(1);
  await busy.post({ ...RUN, name: 'Sean', secret: 'a'.repeat(32) });
  assert.deepEqual((await busy.del(['a'.repeat(32)])).body, { deleted: [1] }, 'sending does not count');
  assert.deepEqual((await busy.del([])).body, { error: 'too-often' });
});

const MINE = 'a'.repeat(32),
  OTHERS = 'b'.repeat(32);
/** What sending Sean's run with this secret gets. */
const sendSeans = async (s: ReturnType<typeof service>, secret: string | undefined) =>
  (await s.post({ ...RUN, name: 'Sean', secret })).body;
/** Sean sent their run, then others sent a copy of it, and Sean sent it once more. */
async function copied() {
  const s = service();
  assert.deepEqual(await sendSeans(s, MINE), { taken: true, deletable: true });
  assert.deepEqual(await sendSeans(s, OTHERS), { taken: true, deletable: false });
  assert.deepEqual(await sendSeans(s, undefined), { taken: true, deletable: false });
  assert.deepEqual(await sendSeans(s, MINE), { taken: true, deletable: true });
  return s;
}

test('whoever sends a copy of a run cannot delete it', async () => {
  const s = await copied();
  assert.deepEqual((await s.del([OTHERS])).body, { deleted: [] });
});

test("a run's player can delete it after others sent a copy, and it does not come back", async () => {
  const s = await copied();
  assert.deepEqual((await s.del([MINE])).body, { deleted: [1] });
  assert.deepEqual(await sendSeans(s, MINE), { error: 'sent-before', deletable: false });
});

const SEAN = { ...RUN, name: 'Sean' };
/** Sean's run is sent, to a service that starts checks on GitHub. `first`: what it answered. */
async function sentOnce(t: TestContext) {
  const github = gitHub(t),
    s = service(Infinity, 'secret'),
    first = await s.post(SEAN);
  return { ...s, github, first };
}
/** Fill the queue of runs that wait, up to its last place. */
const fill = (s: ReturnType<typeof service>) => addRuns(s.query, 100, 499);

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

for (const [what, other] of [
  ['under another name', { name: 'Thief' }],
  ['with other points', { points: 121 }],
  ['with other choices', { picks: [0] }],
  ['with other keys', { keys: 'BBBB' }],
  ['from another release', { release: 'b'.repeat(40) }],
] as const) {
  test(`a run sent again ${what} is refused`, async (t) => {
    const s = await sentOnce(t);
    assert.equal((await s.post({ ...SEAN, ...other })).status, 409);
  });
}

test('a run that came to nothing is refused when sent again', async (t) => {
  const s = await sentOnce(t);
  await s.query(`UPDATE runs SET status = 'failed' WHERE id = 1`);
  assert.equal((await s.post(SEAN)).status, 409);
});

/** The status and error that sending this gets. */
const refused = async (s: ReturnType<typeof service>, body: unknown) => {
  const {
    status,
    body: { error },
  } = await s.post(body);
  return [status, error];
};

for (const [what, body] of [
  ['an empty request', ''],
  ['a broken text', '{'],
  ['nothing', 'null'],
  ['a run with a seed below zero', { ...RUN, name: 'Sean', seed: -1 }],
  ['a run with too much around it', JSON.stringify({ ...RUN, name: 'Sean' }) + ' '.repeat(210_000)],
] as const) {
  test(`${what} is refused as no run`, async () => {
    assert.deepEqual(await refused(service(), body), [400, 'not-a-run']);
  });
}

for (const [what, name] of [
  ['without a name', undefined],
  ['with a number for a name', 5],
  ['with a blank name', '  '],
  ['with a rude name', 'fuck you'],
] as const) {
  test(`a run ${what} is refused`, async () => {
    assert.deepEqual(await refused(service(), { ...RUN, name }), [400, 'name']);
  });
}

test('a run that was sent before cannot be sent under another name', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Sean' });
  assert.deepEqual(await refused(s, { ...RUN, name: 'Thief', points: 5 }), [409, 'sent-before']);
});

test('an address that sends too often is refused, and another is not', async () => {
  const busy = service(2),
    send = async (seed: number, from?: string) => (await busy.post({ ...RUN, name: 'Sean', seed }, from)).status;
  assert.equal(await send(1), 202);
  assert.equal(await send(2), 202);
  assert.equal(await send(3), 429);
  assert.equal(await send(3, '5.6.7.8'), 202);
});

/** Sean's run waits, with as many others as may. */
async function full(t: TestContext) {
  const s = service(),
    reports = sentryHears(t.mock);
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
  assert.deepEqual(
    s.reports.map((e) => [e.message, e.environment, e.fingerprint]),
    [
      [
        'The leaderboard takes no more runs: 500 wait for their check',
        'leaderboard',
        ['leaderboard', 'too-many-waiting'],
      ],
    ],
  );
});

test('only one of many that come at once gets the last place', async (t) => {
  const s = await full(t);
  await s.query(`UPDATE runs SET status = 'failed' WHERE seed = 100`);
  const waits = async () => (await s.query(`SELECT COUNT(*) AS n FROM runs WHERE status = 'unchecked'`))[0].n;
  assert.equal(await waits(), 499);
  const answers = await Promise.all([10, 11, 12, 13].map((seed) => s.post({ ...RUN, name: 'Sean', seed })));
  assert.deepEqual([answers.map((r) => r.status).sort(), await waits()], [[202, 503, 503, 503], 500]);
});

const isSentry = (url: string) => new URL(url).hostname.endsWith('.sentry.io');

/** No request to GitHub gets through from here on. */
function cutOffGitHub(github: ReturnType<typeof gitHub>, why: string): void {
  github.answers = Promise.reject(new Error(why));
  github.answers.catch(() => {});
}

/** GitHub keeps its answers to itself, until what this returns is called. */
function holdBack(github: ReturnType<typeof gitHub>): () => void {
  let answer = () => {};
  github.answers = new Promise((done) => {
    answer = done;
  });
  return answer;
}

/** Sentry takes reports though GitHub can't be reached, and gives the messages as they come. */
function sentryStillReached(t: TestContext): string[] {
  const { fetch } = globalThis,
    told: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (!isSentry(url)) return fetch(url, init);
    told.push(sentryEvent(init.body).message);
    return new Response('{}');
  });
  return told;
}

/** What GitHub says of the check's runs, of which the latest has this status, or which there are none of. */
const checkRuns = (latest: string, conclusion: string) =>
  Response.json({
    workflow_runs: latest ? [{ status: latest, conclusion: latest === 'completed' ? conclusion : null }] : [],
  });

/** GitHub, as the service sees it. `asked`: how often it was asked to start a check. */
function gitHub(t: TestContext) {
  const it = {
    asked: 0,
    status: 204,
    latest: 'completed',
    conclusion: 'success',
    reports: [] as string[],
    answers: Promise.resolve(),
  };
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    await it.answers;
    if (isSentry(url)) {
      it.reports.push(sentryEvent(init.body).message);
      return new Response('{}');
    }
    const headers = new Headers(init.headers),
      at = url.split('https://api.github.com/repos/sskirby/star-melee/actions/workflows/leaderboard-check.yml')[1];
    assert.ok(headers.get('user-agent'));
    assert.equal(headers.get('authorization'), 'Bearer secret');
    if (at === '/runs?per_page=1' && !init.method)
      return it.status === 204 ? checkRuns(it.latest, it.conclusion) : new Response(null, { status: it.status });
    assert.deepEqual([at, init.method, init.body], ['/dispatches', 'POST', '{"ref":"main"}']);
    it.asked++;
    return new Response(null, { status: it.status });
  });
  return it;
}

/** A run has been sent, and GitHub asked to start the first check there ever was. */
async function oneWaits(t: TestContext) {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
  github.latest = ''; // no check ever ran
  await s.post({ ...RUN, name: 'Sean' });
  await s.settled();
  return { ...s, github };
}

test('the timer asks for no check while nothing waits', async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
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
  await s.query('UPDATE runs SET judged = 1'); // (names that aren't start one too: unit/services/leaderboard/github-actions/rude-names/check.test.ts)
  await s.timer();
  assert.equal(s.github.asked, 1);
});

test('without a token GitHub is not asked', async (t) => {
  const github = gitHub(t),
    without = service();
  assert.equal((await without.post({ ...RUN, name: 'Sean' })).status, 202);
  await without.settled();
  assert.equal(github.asked, 0);
});

test('runs that are sent at the same moment ask GitHub for one check', async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
  const answers = await Promise.all(Array.from({ length: 50 }, (_, seed) => s.post({ ...RUN, seed, name: 'Sean' })));
  assert.ok(answers.every((a) => a.status === 202));
  await s.settled();
  assert.equal(github.asked, 1);
});

/** For a day from `noon` on: a run is sent every five minutes, the timer goes off, and a check takes the run and dies. */
async function aDayOfDyingChecks(s: ReturnType<typeof service>, noon: number): Promise<void> {
  for (let i = 0; i < 24 * 12; i++) {
    await s.post({ ...RUN, seed: i, name: 'Sean' });
    await s.settled();
    await s.timer(noon + i * 5 * MINUTE + 1500); // (Cloudflare may be a little late)
    await take(s.query, NOW, () => 0.9); // the new one
  }
}

test('after a check that failed, the next is started on the hour, however many runs are sent', async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret'),
    noon = Math.floor(NOW / HOUR) * HOUR;
  github.conclusion = 'failure';
  await aDayOfDyingChecks(s, noon);
  assert.equal(github.asked, 24);
  github.conclusion = 'success';
  await s.timer(noon + 5 * MINUTE);
  assert.equal(github.asked, 25, 'the runs that check took are waiting, and it works again');
  await s.post({ ...RUN, seed: 1000, name: 'Sean' });
  await s.settled();
  assert.equal(github.asked, 26, 'they hold up no new one');
});

test('a run is taken before GitHub answers, whatever it then answers', { timeout: 10_000 }, async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
  github.status = 401; // the token has run out
  const answer = holdBack(github);
  assert.equal((await s.post({ ...RUN, name: 'Sean' })).status, 202);
  answer();
  await s.settled();
  assert.equal(github.asked, 1);
});

test('a run is taken when GitHub cannot be reached', async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
  cutOffGitHub(github, 'GitHub is down');
  assert.equal((await s.post({ ...RUN, name: 'Sean' })).status, 202);
  await assert.rejects(s.settled(), /GitHub is down/);
});

/** Sean's run waits for the hour to be over, as its replay broke down at `now`. GitHub hasn't been asked since. */
async function waitsOutItsHour(t: TestContext) {
  const github = gitHub(t),
    s = service(Infinity, 'secret'),
    now = Date.now();
  await s.post({ ...RUN, name: 'Sean' });
  await take(s.query, now);
  await save(s.query, [{ id: 1, ...BROKEN }], now);
  await s.settled();
  github.asked = 0;
  return { ...s, github, now };
}

test('a run whose replay broke down has no check started before its hour is over', async (t) => {
  const s = await waitsOutItsHour(t);
  await s.timer(s.now + HOUR - 1);
  assert.equal(s.github.asked, 0);
  await s.timer(s.now + HOUR);
  assert.equal(s.github.asked, 1);
});

test('a run whose replay broke down holds up no others', async (t) => {
  const s = await waitsOutItsHour(t);
  await s.post({ ...RUN, seed: 8, name: 'Sean' });
  await s.settled();
  assert.equal(s.github.asked, 1);
});

/** The timer goes off for an hour from here, every five minutes. */
async function anHour(s: ReturnType<typeof service>, from: number) {
  for (let at = from; at < from + HOUR; at += 5 * MINUTE) await s.timer(at);
}

test('the owner hears once an hour that GitHub does not start the check', async (t) => {
  const github = gitHub(t),
    s = service(Infinity, 'secret'),
    noon = Math.floor(NOW / HOUR) * HOUR;
  github.status = 401;
  await s.post({ ...RUN, name: 'Sean' });
  await s.settled();
  await anHour(s, noon);
  await anHour(s, noon + HOUR);
  assert.deepEqual(github.reports, Array(2).fill("GitHub does not start the leaderboard's check: 401"));
});

const healthOf = async (s: ReturnType<typeof service>) => (await s.ask('/runs/health')).body as unknown as Health;
/** The replay of this run, which a check has taken, breaks down at `now`. */
async function breaksDown(query: Query, id: number, now: number): Promise<void> {
  await query('UPDATE runs SET taken = 1 WHERE id = ?', id);
  await save(query, [{ id, ...BROKEN }], now);
}
/**
 * Nine runs, sent ten minutes before the hour `at`. 1 to 3 take 61, 121 and 361 s, 4 breaks down before it passes,
 * 5 comes to other points, 6 is no run, 7 breaks down thrice, 8 once and is an hour older, and 9 is new.
 */
async function nineRuns() {
  const s = service(),
    at = Math.ceil(Date.now() / HOUR) * HOUR + HOUR,
    sent = at - 10 * 60_000;
  for (let seed = 1; seed <= 9; seed++) await s.post({ ...RUN, seed, name: 'Pilot' });
  await s.query('UPDATE runs SET sent_at = ?', sent);
  await s.query('UPDATE runs SET sent_at = ? WHERE id = 8', sent - HOUR);
  await s.query('UPDATE runs SET day = ? WHERE id = 2', dayAt(at));
  await save(s.query, [passes(1)], sent + 61_000);
  await save(s.query, [passes(2)], sent + 121_000);
  for (const id of [4, 7, 7, 7, 8]) await breaksDown(s.query, id, sent + 200_000);
  await save(s.query, [passes(3), passes(4), passes(5, 5), { id: 6, problem: 'x'.repeat(300) }], sent + 361_000);
  return { ...s, at };
}

test("before the timer has run, nothing is known of the leaderboard's health", async () => {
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
  const { at: counted, ...runs } = (await healthOf(s)).runs!,
    bytes = RUN.keys.length;
  assert.equal(counted, s.at);
  assert.deepEqual(runs, {
    waiting: { runs: 1, oldest: 600 },
    retrying: { runs: 1, oldest: 4200 },
    live: { runs: 4, retried: 1, median: 121, slowest: 361 },
    failed: [
      { problem: 'its replay breaks down', runs: 1 },
      { problem: 'other points', runs: 1 },
      { problem: 'x'.repeat(100), runs: 1 },
    ],
    stored: [
      { status: 'failed', runs: 3, daily: 0, bytes: 3 * bytes },
      { status: 'shown', runs: 4, daily: 1, bytes: 4 * bytes },
      { status: 'unchecked', runs: 2, daily: 0, bytes: 2 * bytes },
    ],
    overdue: { runs: 0, days: 0 },
  });
  assert.ok(!JSON.stringify(runs).includes('Pilot'));
});

test('a day later the health tells only of what still waits and is stored', async () => {
  const s = await nineRuns();
  await s.timer(s.at);
  await s.timer(s.at + DAY);
  const later = (await healthOf(s)).runs!;
  assert.deepEqual(
    [later.live.runs, later.failed, later.waiting, later.stored.length],
    [0, [], { runs: 1, oldest: 600 + DAY / 1000 }, 3],
  );
});

const MIDNIGHT = NOW + 5 * DAY,
  TODAY = dayAt(MIDNIGHT),
  OLD = MIDNIGHT - 40 * DAY;
/** The timer has gone off at midnight, with 503 old runs, three too many, and a day of daily runs that is over. */
async function tidied(t: TestContext) {
  const github = gitHub(t),
    s = service(Infinity, 'secret');
  t.mock.method(console, 'error', () => {});
  /** Runs on the list that are over a month old, each with its seed as its points. */
  const add = (from: number, count: number, day: number | null) =>
    addRuns(s.query, from, count, (seed) => ({
      ...{ status: 'shown', season: SEASON, balance: 1, day },
      points: seed,
      sent_at: OLD,
    }));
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
  assert.deepEqual(
    [now.cleanUp, now.runs!.overdue],
    [
      { at: MIDNIGHT, deleted: 3 },
      { runs: 0, days: 0 },
    ],
  );
});

test('a run that came just after the timer went off has not waited less than no time', async (t) => {
  assert.deepEqual((await healthOf(await lateRun(t))).runs!.waiting, { runs: 1, oldest: 0 });
});

test('when the timer cannot delete, it has the check started all the same', async (t) => {
  assert.equal((await stuck(t)).github.asked, 12);
});

test('the owner hears once an hour of each part of the timer that fails', async (t) => {
  assert.deepEqual((await stuck(t)).github.reports, [
    "The leaderboard's timer could not delete old days",
    "The leaderboard's timer could not delete runs that are on no list",
  ]);
});

test('what the timer could not delete is counted as overdue', async (t) => {
  const now = await healthOf(await stuck(t));
  assert.deepEqual(
    [now.cleanUp!.at, now.runs!.at, now.runs!.overdue],
    [MIDNIGHT, MIDNIGHT + DAY, { runs: 2, days: 0 }],
  );
});

test('when GitHub cannot be reached and the numbers cannot be noted, old days are still deleted', async (t) => {
  const s = await stuck(t);
  await s.query('DROP TRIGGER stuck');
  await s.oldDay();
  await s.query('DROP TABLE health');
  cutOffGitHub(s.github, 'no connection');
  const told = sentryStillReached(t);
  await anHour(s, MIDNIGHT + DAY + HOUR);
  assert.deepEqual(told, [
    "The leaderboard's timer could not start the check",
    "The leaderboard's timer could not count the runs",
  ]);
  assert.deepEqual(
    [...(await s.query('SELECT day FROM days')), ...(await s.query('SELECT id FROM runs WHERE day IS NOT NULL'))],
    [],
  );
});

/** What Cloudflare is told of the service. */
const wrangler = () =>
  JSON.parse(
    readFileSync(new URL('../../../../services/leaderboard/cloudflare/wrangler.json', import.meta.url), 'utf8'),
  ) as {
    triggers: object;
    version_metadata: object;
  };

test('Cloudflare has a timer that goes off as often as the service expects', () => {
  assert.deepEqual(wrangler().triggers, { crons: ['*/5 * * * *'] });
});

/**
 * Runs the deploy workflow's step for the GitHub token, with this secret, while the service `has` these. `refused`:
 * GitHub turns the token down. Returns whether the step passed, and what it had wrangler and gh do.
 */
function deploy(token: string, has = '', refused = false) {
  const step = /check, if there is one[^\n]*\n        run: \|\n((?: {10}.*\n)+)/.exec(
    readFileSync(new URL('../../../../.github/workflows/leaderboard-deploy.yml', import.meta.url), 'utf8'),
  )![1];
  // (Stand-ins that say what they were asked to do. What `wrangler secret put` reads is the token.)
  const standIns = `npx() { if [ "$3" = list ]; then echo '${has}'; else echo "$*" >&2; [ "$3" = put ] && cat >&2; fi; true; }\ngh() { echo "gh $*" >&2; ${refused ? 'false' : 'true'}; }\n`;
  const { status, stderr } = spawnSync('bash', ['-ec', standIns + step], {
    encoding: 'utf8',
    env: { ...process.env, GH_TOKEN: token, GITHUB_REPOSITORY: 'o/r' },
  });
  return [status === 0, stderr.trim()];
}

test('a deploy hands the service its GitHub token and tries it', () => {
  const started =
    'wrangler secret put GITHUB_TOKEN --config leaderboard/cloudflare/wrangler.json\nt0kengh api -X POST repos/o/r/actions/workflows/leaderboard-check.yml/dispatches -f ref=main';
  assert.deepEqual(deploy('t0ken'), [true, started]);
  assert.deepEqual(deploy('t0ken', '', true), [false, started], 'red when GitHub refuses it');
});

test('a deploy takes the token away from the service once the secret is gone', () => {
  assert.deepEqual(deploy(''), [true, '']);
  assert.deepEqual(deploy('', '[{ "name": "GITHUB_TOKEN" }]'), [
    true,
    'wrangler secret delete GITHUB_TOKEN --config leaderboard/cloudflare/wrangler.json',
  ]);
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

/** A service whose database is down, by which Sentry has heard of it (`events`). */
function down(t: TestContext) {
  const work: Promise<unknown>[] = [];
  const said = t.mock.method(console, 'error', () => {}),
    events = sentryHears(t.mock);
  const always = { limit: async () => ({ success: true }) };
  const env: Env = {
    DB: {
      prepare(): never {
        throw new TypeError('the database is down');
      },
    },
    SENDING: always,
    DELETING: always,
    VERSION: { id: 'abc', timestamp: '2026-12-30T00:00:00Z' },
  };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, init), env, {
      waitUntil: (w) => {
        work.push(w);
      },
    });
    await Promise.all(work);
    return res;
  };
  return { ask, env, events, said };
}

test('a request that the service breaks down over is still answered so that the game can read it', async (t) => {
  const res = await down(t).ask('/runs?season=1');
  assert.deepEqual(
    [res.status, res.headers.get('access-control-allow-origin'), await res.json()],
    [500, '*', { error: 'broken' }],
  );
});

test('the owner hears which request the service broke down over, and where in its code', async (t) => {
  const { ask, events } = down(t);
  await ask('/runs/daily');
  const [{ message, exception }] = events,
    [{ type, value, stacktrace }] = exception!.values,
    { frames } = stacktrace;
  assert.deepEqual(
    [message, type, value],
    [
      'The leaderboard could not answer GET /runs/daily',
      'TypeError',
      'The leaderboard could not answer GET /runs/daily: the database is down',
    ],
  );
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

for (const [minutes, times, reports] of [
  [9.9, 'once', 1],
  [10, 'twice', 2],
] as const) {
  test(`a database that is still down after ${minutes} minutes has been reported ${times}`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
    const { ask, events } = down(t);
    await ask('/runs?season=1');
    t.mock.timers.tick(minutes * MINUTE);
    await ask('/runs?season=1');
    assert.equal(events.length, reports);
  });
}

test('an answer does not wait for Sentry to take the report', { timeout: 10_000 }, async (t) => {
  const { env } = down(t);
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  assert.equal(
    (await worker.fetch(new Request('https://scores.test/runs?season=1'), env, { waitUntil: () => {} })).status,
    500,
  );
});

test('a service that was deployed without its database answers too', async (t) => {
  const { ask, env } = down(t);
  Object.assign(env, { DB: undefined });
  assert.equal((await ask('/runs?season=1')).status, 500);
});

test('what the timer fails over is reported with where in the code, and the version', async (t) => {
  const { env, events } = down(t);
  await worker.scheduled({ scheduledTime: 0 }, env);
  const [{ release, exception }] = events,
    [{ type, stacktrace }] = exception!.values,
    { frames } = stacktrace;
  assert.deepEqual([type, release], ['TypeError', 'leaderboard@abc']);
  assert.ok(frames.some((f) => f.filename.endsWith('worker.ts')));
});

test('Cloudflare tells the service which version it is', () => {
  assert.deepEqual(wrangler().version_metadata, { binding: 'VERSION' });
});
