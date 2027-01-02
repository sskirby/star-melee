// Runs of two at the leaderboard's service (services/leaderboard/cloudflare/worker.ts), and in the job that plays them again (services/leaderboard/github-actions/runs.ts).
import '../../../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { FIGHTS, SHIPS } from '../../../../services/leaderboard/cloudflare/roster.ts';
import {
  readVerdicts,
  remove,
  save,
  take,
  type Checked,
} from '../../../../services/leaderboard/github-actions/runs.ts';
import { dayAt, type DayRun } from '../../../../src/leaderboard/day.ts';
import { KeyLog } from '../../../../src/replay/run-keys.ts';
import { SEASON, type ShownRun } from '../../../../src/leaderboard/sent-run.ts';
import { passes, RUN, service } from './worker.set-up.ts';

const PARTNER = { ship: 'concord_explorer', picks: [1, 2], keys: 'BBBB' },
  FOR_TWO = { ...RUN, partner: PARTNER };
const RESULT = { ship: PARTNER.ship, upgrades: ['reactor'], repairs: 2 };

type Passed = Extract<Checked, { played: unknown }>;

/** The verdict on a run of two that came to so many points, and to this for player 2. */
function passesForTwo(id: number, points = RUN.points, partner: Passed['played']['partner'] = RESULT): Passed {
  const verdict = passes(id, points) as Passed;
  return { ...verdict, played: { ...verdict.played, partner } };
}
/** Ann and Ben's run is on the list, and so is a run that Sean flew alone. */
async function oneOfEach() {
  const s = service();
  await s.post({ ...FOR_TWO, name: 'Ann', beside: 'Ben', secret: 'a'.repeat(32) });
  await s.post({ ...RUN, seed: 8, name: 'Sean', secret: 'b'.repeat(32) });
  await save(s.query, [passesForTwo(1), passes(2)]);
  const listOf = async (players: string) =>
    ((await s.ask(`/runs?season=${SEASON}${players}`)).body as { runs: ShownRun[] }).runs;
  return { ...s, listOf };
}

test('runs of two have a list of their own', async () => {
  const s = await oneOfEach(),
    names = async (players: string) => (await s.listOf(players)).map((r) => r.name);
  assert.deepEqual([await names('&players=2'), await names('')], [['Ann & Ben'], ['Sean']]);
});

test('the list says what player 2 flew and picked', async () => {
  const s = await oneOfEach();
  assert.deepEqual((await s.listOf('&players=2'))[0].partner, RESULT);
});

test('the check gets both sides of a run, and no names', async () => {
  const s = service();
  await s.post({ ...FOR_TWO, name: 'Ann', beside: 'Ben' });
  const [{ sentAt, ...run }] = await take(s.query, Date.now());
  assert.deepEqual(run, { ...FOR_TWO, id: 1 });
});

test('what a replay says of player 2 outlives the file it is handed on in', () => {
  assert.deepEqual(readVerdicts(JSON.stringify([passesForTwo(1)])), [passesForTwo(1)]);
});

for (const [what, beside] of [
  ['an empty name', ''],
  ['a rude name', 'fuck'],
  ['a number for a name', 5],
] as const) {
  test(`${what} of player 2's is left out`, async () => {
    const s = service();
    await s.post({ ...FOR_TWO, name: 'Ann', beside });
    assert.equal((await s.query('SELECT name FROM runs'))[0].name, 'Ann');
  });
}

test('whoever flew alone has no other name on their run', async () => {
  const s = service();
  await s.post({ ...RUN, name: 'Ann', beside: 'Ben' });
  assert.equal((await s.query('SELECT name FROM runs'))[0].name, 'Ann');
});

test('two names that are only rude together are not put together', async () => {
  const s = service();
  await s.post({ ...FOR_TWO, name: 'F U', beside: 'C K' });
  assert.equal((await s.query('SELECT name FROM runs'))[0].name, 'F U');
});

/** What the run sent with this secret is to be called, once it was given another name. */
async function renamed(secret: string, names: object) {
  const s = await oneOfEach();
  await s.ask('/runs/rename', { method: 'POST', body: JSON.stringify({ secret, ...names }) });
  return (await s.query(`SELECT wanted FROM runs WHERE wanted IS NOT NULL`)).map((r) => r.wanted);
}

test('a run of two can be given other names', async () =>
  assert.deepEqual(await renamed('a'.repeat(32), { name: 'Cleo', beside: 'Ben' }), ['Cleo & Ben']));

test('a run of one gets no second name by being renamed', async () =>
  assert.deepEqual(await renamed('b'.repeat(32), { name: 'Cleo', beside: 'Ben' }), ['Cleo']));

test('the same run of two sent again gets the same answer', async () => {
  const s = service(),
    sent = { ...FOR_TWO, name: 'Ann', beside: 'Ben' };
  assert.equal((await s.post(sent)).status, 202);
  assert.equal((await s.post(sent)).status, 202);
});

test('another run of two with the same seed is refused', async () => {
  const s = service(),
    sent = { ...FOR_TWO, name: 'Ann', beside: 'Ben' };
  await s.post(sent);
  assert.equal((await s.post({ ...sent, partner: { ...PARTNER, keys: 'CCCC' } })).status, 409);
});

test('a run of two that is taken off loses both sides of it', async () => {
  const s = await oneOfEach();
  await remove(s.query, 'Ann & Ben', RUN.points);
  const [row] = await s.query('SELECT name, partner, partner_result FROM runs WHERE id = 1');
  assert.deepEqual({ ...row }, { name: '', partner: null, partner_result: null });
});

/** What player 1 sends who had a computer as wingman. */
const WITH_WINGMAN = { ...RUN, partner: { ...PARTNER, keys: '', computer: 'easy' as const } };

test('the check hears how well a wingman flew', async () => {
  const s = service();
  await s.post({ ...WITH_WINGMAN, name: 'Ann' });
  assert.deepEqual((await take(s.query, Date.now()))[0].partner, WITH_WINGMAN.partner);
});

test('the list of runs of two says how well a wingman flew', async () => {
  const s = service();
  await s.post({ ...WITH_WINGMAN, name: 'Ann' });
  const partner = { ...RESULT, computer: 'easy' as const };
  await save(s.query, readVerdicts(JSON.stringify([passesForTwo(1, RUN.points, partner)])));
  const { runs } = (await s.ask(`/runs?season=${SEASON}&players=2`)).body as { runs: ShownRun[] };
  assert.deepEqual(
    runs.map((r) => [r.name, r.partner]),
    [['Ann', partner]],
  );
});

test('a wingman has no name that could go on the list', async () => {
  const s = service();
  await s.post({ ...WITH_WINGMAN, name: 'Ann', beside: 'Ben' });
  assert.equal((await s.query('SELECT name FROM runs'))[0].name, 'Ann');
});

test('a run with a wingman gets no second name by being renamed', async () => {
  const s = service(),
    secret = 'c'.repeat(32);
  await s.post({ ...WITH_WINGMAN, name: 'Ann', secret });
  await save(s.query, [passesForTwo(1)]);
  await s.ask('/runs/rename', { method: 'POST', body: JSON.stringify({ secret, name: 'Cleo', beside: 'Ben' }) });
  assert.equal((await s.query('SELECT wanted FROM runs'))[0].wanted, 'Cleo');
});

test('a verdict with a level that there is not says nothing of it', () => {
  const partner = { ...RESULT, computer: 'superb' as 'hard' },
    [read] = readVerdicts(JSON.stringify([passesForTwo(1, RUN.points, partner)])) as Passed[];
  assert.equal(read.played.partner!.computer, undefined);
});

// ---------------------------------------------------------------- the run of a day

const NOON = Date.UTC(2026, 11, 24, 17),
  TODAY = dayAt(NOON);
/** The keys of a run that are so many steps long. */
function keysOfLength(steps: number): string {
  const log = new KeyLog();
  for (let i = 0; i < steps; i++) log.add(3);
  return log.text();
}
/** It is noon, and the day's run of two has been drawn. */
async function dailyForTwo(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const s = service(),
    day = async (query = '?players=2') =>
      (await s.ask(`/runs/daily${query}`)).body as unknown as { run: DayRun; runs: ShownRun[] };
  const { run } = await day();
  const sent = (seed: number, more: object = {}) => ({
    ...RUN,
    name: 'Ann',
    seed,
    day: TODAY,
    ship: run.ship,
    keys: keysOfLength(seed),
    partner: { ...PARTNER, ship: run.partner!, keys: keysOfLength(3) },
    ...more,
  });
  /** The day's list of runs of one. */
  const dayOfOne = () => day('');
  return { ...s, day, dayOfOne, run, sent };
}

test("a day's run of two has two ships to fly, and two others against each fight", async (t) => {
  const { run } = await dailyForTwo(t);
  assert.equal(run.opponents.length, 2 * FIGHTS.length);
  assert.equal(new Set([run.ship, run.partner, ...run.opponents]).size, 2 + 2 * FIGHTS.length);
});

test("a day's run of two stays the same", async (t) => {
  const { day, run } = await dailyForTwo(t);
  assert.deepEqual((await day()).run, run);
});

test("a day's run of two is another than that of one", async (t) => {
  const { dayOfOne, run } = await dailyForTwo(t);
  const alone = (await dayOfOne()).run;
  assert.equal(alone.partner, undefined);
  assert.notEqual(alone.seed, run.seed);
});

/** The ships that the two players of the day's runs fly, from today's over a week. */
async function shipsOfAWeek(t: TestContext) {
  const { day, run } = await dailyForTwo(t),
    flown = [run.ship, run.partner];
  for (let i = 1; i < 7; i++) {
    t.mock.timers.setTime(NOON + i * 24 * 60 * 60_000);
    const { run } = await day();
    flown.push(run.ship, run.partner);
  }
  return flown;
}

test("no ship is flown twice in a week of days' runs of two", async (t) => {
  assert.equal(new Set(await shipsOfAWeek(t)).size, 14);
});

/** Ann has flown the day's run of two twice with Ben, and once more at one keyboard. */
async function flownToday(t: TestContext) {
  const s = await dailyForTwo(t);
  assert.equal((await s.post(s.sent(1, { beside: 'Ben' }))).status, 202);
  assert.equal((await s.post(s.sent(2, { beside: 'Ben', points: 300 }))).status, 202);
  assert.equal((await s.post(s.sent(3))).status, 202);
  await save(s.query, [passesForTwo(1), passesForTwo(2, 300), passesForTwo(3)]);
  t.mock.timers.setTime(NOON + 60_000); // (a Worker remembers its lists for a minute)
  return s;
}

test("a day's list of two has each pair's best run", async (t) => {
  const s = await flownToday(t);
  assert.deepEqual(
    (await s.day()).runs.map((r) => [r.name, r.points]),
    [
      ['Ann & Ben', 300],
      ['Ann', RUN.points],
    ],
  );
});

test("a day's runs of two are not on the list of those of one", async (t) => {
  const s = await flownToday(t);
  assert.deepEqual((await s.dayOfOne()).runs, []);
});

test("a day's run of two in other ships is refused", async (t) => {
  const s = await dailyForTwo(t);
  const other = SHIPS.find(({ id }) => id !== s.run.partner)!.id;
  assert.equal((await s.post(s.sent(1, { partner: { ...PARTNER, ship: other } }))).status, 400);
});

test('the check is told what everyone flew in twos on that day', async (t) => {
  const s = await dailyForTwo(t);
  await s.post(s.sent(1));
  assert.deepEqual((await take(s.query, NOON))[0].of, s.run);
});

test("a day's run of two counts that was drawn before the second ship was renamed", async (t) => {
  const s = await dailyForTwo(t);
  await s.query('UPDATE days_of_two SET partner = ?', 'grid_lightjet');
  assert.equal((await s.post(s.sent(1, { partner: { ...PARTNER, ship: 'grid_racer' } }))).status, 202);
});
