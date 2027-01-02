// The daily run at the leaderboard's service (services/leaderboard/cloudflare/worker.ts), and in the job that plays its runs again (services/leaderboard/github-actions/runs.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../../../services/leaderboard/cloudflare/worker.ts';
import { FIGHTS, SHIPS } from '../../../../services/leaderboard/cloudflare/roster.ts';
import { remove, save, take } from '../../../../services/leaderboard/github-actions/runs.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { RENAMED_SHIPS } from '../../../../src/config/old-ship-ids.ts';
import { dayAt, dayName, DAYS_KEPT, endOf, type DayRun } from '../../../../src/leaderboard/day.ts';
import { KeyLog } from '../../../../src/replay/run-keys.ts';
import { SEASON, type SentRun, type ShownRun } from '../../../../src/leaderboard/sent-run.ts';
import { leaderboardDatabase } from '../../fakes/d1.ts';
import { readJson } from '../../../support/helpers.ts';
import { addRuns } from './worker.set-up.ts';

const HOUR = 60 * 60_000,
  NOON = Date.UTC(2026, 11, 24, 17),
  TODAY = dayAt(NOON);
interface Day {
  today: number;
  left: number;
  run: DayRun | null;
  runs: ShownRun[];
}

/** The keys of a run as the game writes them, others for each number. */
function keysOf(n: number): string {
  const log = new KeyLog();
  for (let i = 0; i <= n; i++) log.add(3);
  return log.text();
}

function service(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: NOON });
  const { db, query } = leaderboardDatabase(),
    limit = { limit: async () => ({ success: true }) };
  // (Each request goes to a Worker that has just started: one remembers its lists for a minute.)
  const env = (DB = { prepare: (sql: string) => db.prepare(sql) }) => ({ DB, SENDING: limit, DELETING: limit });
  const ask = async (at: string, body?: unknown, DB?: typeof db) => {
    const res = await worker.fetch(
      new Request(`https://scores.test/runs${at}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      env(DB),
      { waitUntil: () => {} },
    );
    return {
      status: res.status,
      cache: res.headers.get('cache-control'),
      body: (await res.json()) as Record<string, unknown>,
    };
  };
  const day = async (n?: number) => (await ask(`/daily${n === undefined ? '' : `?day=${n}`}`)).body as unknown as Day;
  let seed = 0;
  /** Send a try at a day's run, and have it pass its check. */
  const fly = async (name: string, points: number, { run }: Day, more: Partial<SentRun> & { secret?: string } = {}) => {
    const answer = await ask('', {
      release: 'a'.repeat(40),
      ship: run!.ship,
      seed: ++seed,
      picks: [],
      keys: keysOf(seed),
      points,
      day: run!.day,
      name,
      ...more,
    });
    await save(
      query,
      (await take(query, Date.now())).map(({ id, points }) => ({
        id,
        played: { season: SEASON, points, won: 2, of: 8, upgrades: [], repairs: 0 },
        balance: 5,
      })),
    );
    return answer;
  };
  return { db, query, ask, day, fly, timer: (at: number) => worker.scheduled({ scheduledTime: at }, env()) };
}

test('a day begins at midnight in Toronto', () => {
  const midnight = Date.UTC(2026, 11, 24, 5);
  assert.deepEqual(
    [dayName(dayAt(midnight)), dayName(dayAt(midnight - 1)), endOf(dayAt(midnight)) - midnight],
    ['Dec 24', 'Dec 23', 24 * HOUR],
  );
});

test('the service knows every ship and fight there is', () => {
  const { ships, gauntlet } = loadConfig(readJson);
  assert.deepEqual(
    SHIPS.map((s) => [s.id, s.score]),
    ships.map((s) => [s.id, s.score]),
  );
  assert.deepEqual(
    FIGHTS.map((f) => f.score),
    gauntlet.fights.map((f) => f.score),
  );
});

/** The run of each of 20 days running, as it was first asked for (`runs`) and in the day's last hour. */
async function twentyDays(t: TestContext): Promise<{ runs: DayRun[]; inTheLastHour: DayRun[] }> {
  const s = service(t),
    runs: DayRun[] = [],
    inTheLastHour: DayRun[] = [];
  for (let i = 0; i < 20; i++) {
    runs.push((await s.day()).run!);
    t.mock.timers.setTime(NOON + 11 * HOUR + i * 24 * HOUR);
    inTheLastHour.push((await s.day()).run!);
    t.mock.timers.setTime(NOON + (i + 1) * 24 * HOUR);
  }
  return { runs, inTheLastHour };
}

/** The ships that come in this run with a score that is not in the range of their fight. */
const outOfRange = ({ opponents }: DayRun) =>
  opponents.filter((id, fight) => {
    const { score } = SHIPS.find((x) => x.id === id)!,
      [min, max] = FIGHTS[fight].score;
    return score < min || score > max;
  });

test('everyone who asks gets the same run, also when several ask first', async (t) => {
  const s = service(t),
    asked = await Promise.all([s.day(), s.day(), s.day()]);
  assert.deepEqual(asked[1].run, asked[0].run);
  assert.deepEqual(asked[2].run, asked[0].run);
});

test('an answer says which day it is, and how long it has left', async (t) => {
  const { today, left } = await service(t).day();
  assert.deepEqual([today, left], [TODAY, 12 * HOUR]);
});

test("a day's run is the same to its last hour", async (t) => {
  const { runs, inTheLastHour } = await twentyDays(t);
  assert.deepEqual(inTheLastHour, runs);
});

test("every day's run has another ship against each fight", async (t) => {
  const { runs } = await twentyDays(t),
    different = runs.map((r) => new Set([r.ship, ...r.opponents]).size);
  assert.deepEqual(different, Array(20).fill(1 + FIGHTS.length));
});

test("each ship that comes in a day's run has a score in the range of its fight", async (t) => {
  const { runs } = await twentyDays(t);
  assert.deepEqual(runs.flatMap(outOfRange), []);
});

test('no ship is flown twice in a week', async (t) => {
  const flown = (await twentyDays(t)).runs.map((r) => r.ship),
    again = flown.filter((ship, day) => flown.slice(Math.max(0, day - DAYS_KEPT + 1), day).includes(ship));
  assert.deepEqual(again, []);
});

test('an answer about today is not kept past its end', async (t) => {
  const s = service(t);
  assert.equal((await s.ask('/daily')).cache, 'public, max-age=60');
  t.mock.timers.setTime(endOf(TODAY) - 5000);
  assert.equal((await s.ask('/daily')).cache, 'public, max-age=5');
});

/** Five tries at today's run, by two players. */
async function fiveTries(t: TestContext) {
  const s = service(t),
    today = await s.day();
  for (const [name, points] of [
    ['Ann', 100],
    ['Bo', 200],
    ['ann', 300],
    ['Ann', 250],
    ['Bo', 200],
  ] as const)
    assert.equal((await s.fly(name, points, today)).status, 202);
  return { ...s, today };
}
/** The same the next day. */
async function nextDay(t: TestContext) {
  const s = await fiveTries(t);
  t.mock.timers.setTime(NOON + 24 * HOUR);
  return s;
}

test("a day's list has each player's best run, however they wrote their name", async (t) => {
  const s = await fiveTries(t);
  assert.deepEqual(
    (await s.day()).runs.map((r) => [r.id, r.name, r.points]),
    [
      [3, 'ann', 300],
      [2, 'Bo', 200],
    ],
  );
});

test("a day's list tells of a run only what is shown", async (t) => {
  const s = await fiveTries(t);
  assert.deepEqual(Object.keys((await s.day()).runs[0]).sort(), [
    'at',
    'balance',
    'id',
    'mark',
    'name',
    'of',
    'points',
    'repairs',
    'ship',
    'upgrades',
    'won',
  ]);
});

test('the list of all runs has no daily ones', async (t) => {
  const s = await fiveTries(t);
  assert.deepEqual((await s.ask(`?season=${SEASON}`)).body, { runs: [] });
});

test('the next day starts with an empty list', async (t) => {
  assert.deepEqual((await (await nextDay(t)).day()).runs, []);
});

test('the day before can still be looked at, with its run and its list', async (t) => {
  const s = await nextDay(t),
    before = await s.day(TODAY);
  assert.deepEqual([before.run, before.runs.length, before.today], [s.today.run, 2, TODAY + 1]);
});

test('a run flown to its end after midnight, or sent late, still counts', async (t) => {
  const s = await nextDay(t);
  assert.equal((await s.fly('Cy', 400, s.today)).status, 202);
  assert.equal((await s.day(TODAY)).runs[0].name, 'Cy');
});

/** Ann has sent a try at today's run. */
async function annSent(t: TestContext, more: { secret?: string; keys?: string } = {}) {
  const s = service(t),
    today = await s.day(),
    keys = more.keys ?? keysOf(500);
  assert.equal((await s.fly('Ann', 100, today, { keys, seed: 1000, ...more })).status, 202);
  return { ...s, today, keys };
}
const stored = async (s: ReturnType<typeof service>) => (await s.query('SELECT COUNT(*) AS n FROM runs'))[0].n;

test('a run sent again, as after an answer that got lost, is taken and stored once', async (t) => {
  const s = await annSent(t);
  assert.equal((await s.fly('Ann', 100, s.today, { keys: s.keys, seed: 1000 })).status, 202);
  assert.equal(await stored(s), 1);
});

for (const [what, seed] of [
  ['with its seed', 1000],
  ['with another seed', 1001],
] as const) {
  test(`nobody else can send a run that was sent, ${what}`, async (t) => {
    const s = await annSent(t);
    assert.equal((await s.fly('Thief', 100, s.today, { keys: s.keys, seed })).body.error, 'sent-before');
    assert.equal(await stored(s), 1);
  });
}

test("a try with another ship than the day's is not a run", async (t) => {
  const s = await annSent(t),
    ship = SHIPS.find((x) => x.id !== s.today.run!.ship)!.id;
  assert.equal((await s.fly('Ann', 100, s.today, { ship })).body.error, 'not-a-run');
});

for (const [what, day] of [
  ['the day after', TODAY + 1],
  ['the day before', TODAY - 1],
] as const) {
  test(`a run sent for ${what} its own is refused, as that day is over`, async (t) => {
    const s = await annSent(t),
      { status, body } = await s.fly('Ann', 100, s.today, { day });
    assert.deepEqual([status, body.error], [410, 'day-over']);
  });
}

for (const [what, day] of [
  ['what is no day', 'x'],
  ['tomorrow', TODAY + 1],
  ['a day that is no longer kept', TODAY - DAYS_KEPT],
  ['half a day', 1.5],
] as const) {
  test(`the list of ${what} cannot be asked for`, async (t) => {
    assert.equal((await service(t).ask(`/daily?day=${day}`)).status, 400);
  });
}

test('a day on which nobody came has no run', async (t) => {
  assert.deepEqual((await service(t).day(TODAY - 1)).run, null);
});

/** Ann sent a run with a secret, and the owner took it off the list. */
async function takenOff(t: TestContext) {
  const keys = keysOf(40),
    secret = '1'.repeat(32),
    s = await annSent(t, { keys, secret });
  assert.equal(await remove(s.query, 'Ann', 100), 1);
  return { ...s, secret };
}
const thief = async (s: ReturnType<typeof service> & { today: Day }, more: object) =>
  (await s.fly('Thief', 100, s.today, more)).body;

test('the same keys written in other words are not a run', async (t) => {
  const keys = keysOf(40),
    s = await annSent(t, { keys });
  assert.equal((await thief(s, { keys: keys.replace(/=+$/, '') })).error, 'not-a-run');
});

test('a run that was taken off the list cannot come back', async (t) => {
  const s = await takenOff(t);
  assert.equal((await thief(s, { keys: s.keys, seed: 1001 })).error, 'sent-before');
});

test('a run that its player deleted cannot come back', async (t) => {
  const s = await takenOff(t),
    keys = keysOf(41);
  await s.fly('Bo', 100, s.today, { keys, seed: 1002, secret: s.secret });
  assert.deepEqual((await s.ask('/delete', { secrets: [s.secret] })).body, { deleted: [2] }, 'not the one taken off');
  assert.equal((await thief(s, { keys })).error, 'sent-before');
  assert.deepEqual((await s.day()).runs, []);
});

test('a run that an old copy of the game sent without its day is not taken for the daily run', async (t) => {
  const s = service(t),
    today = await s.day(),
    run = { seed: 1000, keys: keysOf(40) };
  await s.fly('Ann', 100, today, { ...run, day: undefined });
  assert.equal((await s.fly('Ann', 100, today, run)).body.error, 'sent-before');
});

test("each day's list is kept apart from the others and from the list of all runs", async (t) => {
  const s = service(t),
    list = async (at: string) => ((await s.ask(at, undefined, s.db)).body as unknown as Day).runs.map((r) => r.name);
  await s.fly('Ann', 100, await s.day());
  t.mock.timers.setTime(NOON + 24 * HOUR);
  await s.fly('Bo', 100, await s.day());
  // (One Worker, which remembers its lists.)
  assert.deepEqual(
    [await list('/daily'), await list(`/daily?day=${TODAY}`), await list('/daily'), await list(`?season=${SEASON}`)],
    [['Bo'], ['Ann'], ['Bo'], []],
  );
});

/** How the database goes about a query. */
const plan = async (s: ReturnType<typeof service>, sql: string) =>
  (await s.query(`EXPLAIN QUERY PLAN ${sql}`)).map((r) => r.detail).join();

/** How many of the indexes of the shown runs leave out the daily runs and those of two. */
const indexesOfOnes = async (s: ReturnType<typeof service>) =>
  (
    await s.query(
      `SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'runs_shown%' AND sql LIKE '%WHERE day IS NULL AND partner IS NULL'`,
    )
  )[0].n;

test('the list of all runs reads no daily ones', async (t) => {
  const s = service(t);
  const shown = `SELECT id FROM runs WHERE status = 'shown' AND season = 1 AND day IS NULL AND partner IS NULL`;
  assert.match(
    await plan(s, `${shown} ORDER BY points DESC, id`),
    /USING .*INDEX runs_shown \(status=\? AND season=\?\)$/,
  );
  assert.match(
    await plan(s, `${shown} AND balance = 1 ORDER BY points DESC, id`),
    /USING .*INDEX runs_shown_by_balance \([^)]*\)$/,
  );
  assert.equal(await indexesOfOnes(s), 2);
});

for (const status of ['unchecked', 'failed']) {
  test(`counting the ${status} runs does not read them all`, async (t) => {
    const detail = await plan(service(t), `SELECT COUNT(*) FROM runs WHERE status = '${status}'`);
    assert.ok(detail.startsWith('SEARCH '), detail);
  });
}

/** Ann has sent a try at today's run, and a run of their own, which is of no day. */
async function annToday(t: TestContext) {
  const s = service(t),
    first = await s.day();
  await s.fly('Ann', 100, first);
  await s.fly('Ann', 100, first, { day: undefined });
  return { ...s, first };
}
/** So many days go by. */
const daysGoBy = (t: TestContext, days: number) => t.mock.timers.setTime(NOON + days * 24 * HOUR);

test('a daily run is kept for a week, and can be seen until its last day', async (t) => {
  const s = await annToday(t);
  daysGoBy(t, 6);
  await s.timer(Date.now());
  assert.equal((await s.query('SELECT id FROM runs')).length, 2);
  assert.equal((await s.query('SELECT day FROM days')).length, 1);
  assert.equal((await s.day(TODAY)).runs.length, 1, 'the last day it can be seen');
});

test('a week on, a day can be neither looked at nor sent to', async (t) => {
  const s = await annToday(t);
  daysGoBy(t, 7);
  assert.equal((await s.ask(`/daily?day=${TODAY}`)).status, 400);
  assert.equal((await s.fly('Ann', 100, s.first)).body.error, 'day-over');
});

test('a week on, the daily run and its day are deleted, and every other run stays', async (t) => {
  const s = await annToday(t);
  daysGoBy(t, 7);
  await s.timer(Date.now());
  assert.deepEqual(
    (await s.query('SELECT day FROM runs')).map((r) => r.day),
    [null],
  );
  assert.equal((await s.query('SELECT day FROM days WHERE day = ?', TODAY)).length, 0);
});

const DAY = 24 * HOUR,
  MIDNIGHT = Date.UTC(2027, 1, 1);
/** Runs of every kind, most of them over 30 days old. `left`: how many of each kind there are. */
async function monthsOfRuns(t: TestContext) {
  const s = service(t),
    old = MIDNIGHT - 31 * DAY;
  /** `points`: of the run with this seed. */
  const add = (
    what: string,
    count: number,
    points: (seed: number) => number,
    {
      balance = 1 as number | null,
      season = SEASON as number | null,
      sent = old,
      status = 'shown',
      day = null as number | null,
    } = {},
  ) =>
    addRuns(s.query, 1, count, (seed) => ({
      ...{ status, name: what, ship: what, keys: `k${seed}`, season, won: 1, of: 8, upgrades: '[]', repairs: 0 },
      ...{ balance, day },
      points: points(seed),
      sent_at: sent,
    }));
  const left = async () =>
    Object.fromEntries((await s.query('SELECT name, COUNT(*) AS n FROM runs GROUP BY name')).map((r) => [r.name, r.n]));
  await add('best', 450, (i) => 9000 + i, { balance: 1 });
  await add('tied', 100, () => 8000, { balance: 2 }); // the first 50 of them are in the best 500
  await add('newest', 600, (i) => 100 + i, { balance: 3 });
  await add('unknown version', 5, () => 50, { balance: null });
  await add('recent', 20, () => 1, { sent: MIDNIGHT - 29 * DAY });
  await add('another season', 510, () => 1, { season: SEASON + 1, balance: 9 });
  await add('another season, old version', 30, () => 0, { season: SEASON + 1, balance: 8 });
  for (const status of ['failed', 'removed', 'deleted', 'unchecked'])
    await add(status, 3, () => 0, { status, season: null, balance: null });
  await add('daily', 3, () => 0, { day: dayAt(MIDNIGHT) });
  return { ...s, left };
}

/** The timer has gone off at midnight. `before`: how many of each kind there were. */
async function tidiedMonths(t: TestContext) {
  const s = await monthsOfRuns(t),
    before = await s.left();
  await s.timer(MIDNIGHT);
  const { 'unknown version': _, 'another season, old version': __, ...others } = before;
  return { ...s, before, after: { ...others, tied: 50, newest: 500, 'another season': 500 } };
}

test('runs that no list has are not looked for every hour, only once a day', async (t) => {
  const s = await monthsOfRuns(t),
    before = await s.left();
  await s.timer(MIDNIGHT + HOUR);
  assert.deepEqual(await s.left(), before);
});

test('once a day, runs over 30 days old go unless they are among the best 500 of their season or of its newest balance version', async (t) => {
  const s = await tidiedMonths(t);
  assert.deepEqual(await s.left(), s.after);
});

test('of old runs with the same points, those that came first stay', async (t) => {
  const s = await tidiedMonths(t);
  assert.equal((await s.query(`SELECT MAX(seed) AS last FROM runs WHERE name = 'tied'`))[0].last, 50);
});

test('of old runs of one balance version, the best stay', async (t) => {
  const s = await tidiedMonths(t);
  assert.equal((await s.query(`SELECT MIN(points) AS least FROM runs WHERE name = 'newest'`))[0].least, 201);
});

test('nothing more goes the next day', async (t) => {
  const s = await tidiedMonths(t);
  await s.timer(MIDNIGHT + DAY);
  assert.deepEqual(await s.left(), s.after);
});

test('a player can delete daily runs, one after another', async (t) => {
  const s = service(t),
    today = await s.day(),
    secrets = ['1'.repeat(32), '2'.repeat(32)];
  for (const secret of secrets) await s.fly('Ann', 100, today, { secret });
  assert.deepEqual((await s.ask('/delete', { secrets })).body, { deleted: [1, 2] });
  assert.deepEqual((await s.day()).runs, []);
  assert.deepEqual(
    (await s.query('SELECT keys, name, points FROM runs')).map((r) => Object.values(r)),
    [
      ['', '', 0],
      ['', '', 0],
    ],
  );
});

test('the check gets what everyone flew with each daily run, and nothing more with others', async (t) => {
  const s = service(t),
    { run } = await s.day(),
    sent = { release: 'a'.repeat(40), ship: run!.ship, picks: [], points: 5, name: 'Ann' };
  await s.ask('', { ...sent, seed: 1, keys: keysOf(9), day: run!.day });
  await s.ask('', { ...sent, seed: 2, keys: keysOf(9) });
  assert.deepEqual(
    (await take(s.query, NOON)).map(({ day, of, ...r }) => [day, of, 'day' in r]),
    [
      [run!.day, run, false],
      [undefined, undefined, false],
    ],
  );
});

/** Today's run was drawn with this ship. */
async function drawnWith(t: TestContext, ship: string) {
  const s = service(t);
  await s.day();
  await s.query('UPDATE days SET ship = ?', ship);
  return { ...s, today: await s.day() };
}

for (const [drawn, flown] of [
  ['scrap_krusha', 'scrap_crusher'],
  ['scrap_crusher', 'scrap_krusha'],
])
  test(`a run with ${flown} is one of a day that was drawn with ${drawn}`, async (t) => {
    const s = await drawnWith(t, drawn);
    assert.equal((await s.fly('Ann', 100, s.today, { ship: flown })).status, 202);
  });

test('a ship that was flown in the last week is not drawn again under the id it has now', async (t) => {
  const s = service(t),
    { today } = await s.day();
  for (const [i, ship] of Object.keys(RENAMED_SHIPS).entries())
    await s.query('INSERT INTO days (day, seed, ship, opponents) VALUES (?, 1, ?, ?)', today - 1 - i, ship, '[]');
  const drawn = new Set<string>();
  for (let i = 0; i < 100; i++) {
    await s.query('DELETE FROM days WHERE day = ?', today);
    drawn.add((await s.day()).run!.ship);
  }
  assert.ok(drawn.size > 10, `${drawn.size} ships were drawn`);
  assert.deepEqual(
    Object.values(RENAMED_SHIPS).filter((id) => drawn.has(id)),
    [],
  );
});
