// Judging the names on the shared leaderboard (tools/leaderboard-names.ts), and players choosing another (services/leaderboard/worker.ts).
import '../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import worker from '../../services/leaderboard/worker.ts';
import { passing, save, unjudged, type Checked } from '../../tools/leaderboard.ts';
import { codeOf, JUDGE, judgeNames, postpone, reasonOf, settleKnown } from '../../tools/leaderboard-names.ts';
import { askAll } from '../../evals/ask.ts';
import type { Client } from '../../evals/judge.ts';
import { SEASON, type SentRun, type ShownRun } from '../../src/leaderboard/sent-run.ts';
import { leaderboardDatabase } from '../services/fakes/d1.ts';

const RUN: SentRun = {
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed: 1,
  picks: [0],
  keys: 'AAAA',
  points: 120,
};
const HOUR = 60 * 60_000;
const secretOf = (id: number): string => String(id).padStart(32, '0');
const cameTo =
  (points: number) =>
  (id: number): Checked => ({
    id,
    played: { season: SEASON, points, won: 1, of: 8, upgrades: [], repairs: 0 },
    balance: 1,
  });
const passes = cameTo(RUN.points);
const STAND_IN = /^Pilot [1-9]\d{3}$/;

/** Claude, who finds the names with "bad" in them rude, won't talk about those with "unspeakable", and gives no answer while it is `down`, or `fails`. */
function claude() {
  const asked: string[] = [],
    models: string[] = [],
    it: { asked: string[]; models: string[]; down: boolean; fails?: () => Error } = { asked, models, down: false };
  const client: Client = {
    messages: {
      create: async ({ model, messages }) => {
        const name = JSON.parse((messages[0].content as string).replace(/^[^"]*/, '')) as string;
        models.push(model);
        asked.push(name);
        if (it.fails) throw it.fails();
        if (it.down) throw new Error(`529 Not now, ${name} (path: /v1/messages, type: overloaded_error)`);
        return {
          stop_reason: name.includes('unspeakable') ? 'refusal' : 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
          content: [{ type: 'text', text: JSON.stringify({ why: '', rude: name.toLowerCase().includes('bad') }) }],
        } as unknown as Awaited<ReturnType<Client['messages']['create']>>;
      },
    },
  };
  return Object.assign(it, { client });
}

/** The service and its database, with Claude, GitHub (`started`: the checks) and Sentry (`reports`). */
function leaderboard(t: TestContext) {
  const { db, query } = leaderboardDatabase(),
    judge = claude(),
    started: string[] = [],
    reports: string[] = [],
    work: Promise<unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('sentry')) reports.push(init!.body as string);
    else if (url.endsWith('/dispatches')) started.push(url);
    return new Response('{"workflow_runs":[]}');
  });
  const limits = { sending: true, deleting: true },
    fresh = () => ({ prepare: (sql: string) => db.prepare(sql) }),
    DB = fresh();
  const env = () => ({
    DB,
    GITHUB_TOKEN: 'secret',
    SENDING: { limit: async () => ({ success: limits.sending }) },
    DELETING: { limit: async () => ({ success: limits.deleting }) },
  });
  /** `anew`: of a copy of the service that has given out no list yet. */
  const ask = async (at: string, body?: object, anew = false) => {
    const res = await worker.fetch(
      new Request(`https://scores.test${at}`, body && { method: 'POST', body: JSON.stringify(body) }),
      { ...env(), ...(anew && { DB: fresh() }) },
      {
        waitUntil: (w) => {
          work.push(w);
        },
      },
    );
    await Promise.all(work);
    return { status: res.status, body: (await res.json()) as { error?: string; renamed?: boolean; runs?: ShownRun[] } };
  };
  const send = (id: number, name: string) => ask('/runs', { ...RUN, seed: id, name, secret: secretOf(id) });
  /** The job's part after the replays, of which those of these runs passed. */
  const check = async (ids: number[] = [], now = Date.now()) => {
    const verdicts = ids.map(passes);
    if (await settleKnown(query, verdicts, now)) await judgeNames(query, judge.client, verdicts, now);
    await save(query, verdicts, now);
  };
  const list = async () =>
    (await ask(`/runs?season=${SEASON}`, undefined, true)).body.runs!.sort((a, b) => a.id - b.id);
  const names = async () => (await list()).map((r) => r.name);
  const rename = (id: number, name: string, ...sameDay: number[]) =>
    ask('/runs/rename', { secret: secretOf(id), name, sameDay: sameDay.map(secretOf) });
  const timer = (at: number) => worker.scheduled({ scheduledTime: at }, env());
  return { query, limits, judge, started, reports, ask, send, check, list, names, rename, timer };
}

/** Run 1 is on the list under a stand-in. */
async function replaced(t: TestContext) {
  const l = leaderboard(t);
  await l.send(1, 'bad name');
  await l.check([1]);
  l.started.length = l.judge.asked.length = 0;
  return l;
}

test('a run whose name is fine goes on the list under it', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  await l.check([1]);
  assert.deepEqual(await l.names(), ['Ann']);
  assert.ok(!('standIn' in (await l.list())[0]));
});

test('a run whose name is rude goes on the list under a stand-in, and says so', async (t) => {
  const l = await replaced(t),
    [run] = await l.list();
  assert.match(run.name, STAND_IN);
  assert.equal(run.standIn, true);
});

test('every run with the same rude name has the same stand-in, in capitals too', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'bad name');
  await l.send(2, 'Bad Name');
  await l.check([1, 2]);
  await l.send(3, 'BAD name');
  await l.check([3]);
  assert.equal(new Set(await l.names()).size, 1);
});

test('so it is if the run that was refused with it has a fine name by now', async (t) => {
  const l = await replaced(t);
  await l.rename(1, 'Ann');
  await l.check();
  await l.send(2, 'bad name');
  await l.send(3, 'Bad Name');
  await l.check([2, 3]);
  assert.equal(new Set((await l.names()).slice(1)).size, 1);
});

test('another rude name has another stand-in, which says nothing of the name', async (t) => {
  const stand = async () => {
    const l = leaderboard(t);
    for (const id of [1, 2, 3, 4]) await l.send(id, `bad ${id}`);
    await l.check([1, 2, 3, 4]);
    return l.names();
  };
  assert.notDeepEqual(await stand(), await stand());
});

test('the judge is the one that the owner picked', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  await l.check([1]);
  assert.deepEqual(l.judge.models, [JUDGE]);
});

test('Claude is asked once about a name, however many runs have it', async (t) => {
  const l = leaderboard(t);
  for (const id of [1, 2]) await l.send(id, 'Ann');
  for (const id of [3, 4]) await l.send(id, 'bad name');
  await l.check([1, 2, 3, 4]);
  assert.deepEqual(l.judge.asked.sort(), ['Ann', 'bad name']);
  await l.send(5, 'Ann');
  await l.send(6, 'bad name');
  await l.check([5, 6]);
  assert.equal(l.judge.asked.length, 2, 'nor again for later runs');
});

test('Claude is not asked about a run that failed its check', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  const failed: Checked = { id: 1, problem: 'not a run' };
  assert.equal(await settleKnown(l.query, [failed]), 0);
  await judgeNames(l.query, l.judge.client, [failed]);
  assert.deepEqual(l.judge.asked, []);
});

test('if Claude does not answer, the run goes on the list as it is, and its name is judged an hour later', async (t) => {
  const l = leaderboard(t),
    now = Date.now();
  l.judge.down = true;
  await l.send(1, 'bad name');
  await l.check([1], now);
  assert.deepEqual(await l.names(), ['bad name']);
  l.judge.down = false;
  await l.check([], now + HOUR - 1);
  assert.deepEqual(await l.names(), ['bad name']);
  await l.check([], now + HOUR);
  assert.match((await l.names())[0], STAND_IN);
});

test('the owner hears that Claude does not answer, but not the names', async (t) => {
  const l = leaderboard(t);
  l.judge.down = true;
  await l.send(1, 'bad name');
  await l.check([1]);
  assert.equal(l.reports.length, 1);
  assert.ok(l.reports[0].includes('Claude gave no verdict on 1 of 1 leaderboard names'), l.reports[0]);
  assert.ok(!l.reports[0].includes('bad name'));
});

test("the job's log says why Claude does not answer, but not the names", async (t) => {
  const l = leaderboard(t),
    said = t.mock.method(console, 'error', () => {});
  l.judge.down = true;
  await l.send(1, 'bad name');
  await l.check([1]);
  assert.deepEqual(
    said.mock.calls.map((c) => c.arguments),
    [['529 overloaded_error']],
  );
});

test('a sign-in that fails is told in full, as no name goes with it', () => {
  const said =
    'Token exchange failed with status 401: {"error":"invalid_grant"} Ensure your federation rule matches your identity token.';
  assert.equal(reasonOf(said), said);
});

for (const [what, answer, told] of [
  [
    'Claude is overloaded',
    () =>
      Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'Not now, Ann' } }, { status: 529 }),
    /^529 overloaded_error$/,
  ],
  [
    'the credit has run out',
    () =>
      Response.json(
        { type: 'error', error: { type: 'invalid_request_error', message: 'No credit for Ann' } },
        { status: 400 },
      ),
    /^400 invalid_request_error$/,
  ],
  [
    'the network is down',
    () => {
      throw new TypeError('fetch failed');
    },
    /^Connection to api\.anthropic\.com failed/,
  ],
] as const) {
  test(`what Anthropic's library says is told as far as it can't hold a name: ${what}`, async () => {
    const client = new Anthropic({ apiKey: 'x', maxRetries: 0, fetch: async () => answer() });
    const { problems } = await askAll(client, JUDGE, ['Ann']);
    assert.match([...problems.keys()].map(reasonOf).join(), told);
  });
}

test('Sentry gets a code for why Claude does not answer', async (t) => {
  const l = leaderboard(t);
  t.mock.method(console, 'error', () => {});
  l.judge.down = true;
  await l.send(1, 'bad name');
  await l.check([1]);
  assert.deepEqual(JSON.parse(l.reports[0].split('\n')[2]).extra.problems, ['claude-overloaded 529']);
});

for (const [reason, code] of [
  [
    'Token exchange failed with status 401: {"error":"invalid_grant"} Ensure your token matches.',
    'sign-in-refused 401',
  ],
  ['Failed to reach token endpoint', 'sign-in-unreachable'],
  ['Request to https://api.example timed out', 'claude-too-slow'],
  ['401 authentication_error', 'key-refused 401'],
  ['Connection to https://api.example failed: reset', 'claude-unreachable'],
  ['stopped by max_tokens', 'answer-stopped'],
  ['the answer has no verdict', 'answer-unreadable'],
  ['authentication_error', 'key-refused'],
  ['403 permission_error', 'not-allowed 403'],
  ['429 rate_limit_error', 'over-the-limit 429'],
  ['400 invalid_request_error', 'invalid_request_error 400'],
  ['another error', 'another error'],
]) {
  test(`"${reason.slice(0, 30)}" is ${code} to Sentry`, () => assert.equal(codeOf(reason), code));
  test(`Sentry leaves ${code} alone`, () => assert.doesNotMatch(codeOf(reason), /token|auth|secret|passw|credential/i));
}

test('names that fail for the same reason are one code', async (t) => {
  const l = leaderboard(t);
  t.mock.method(console, 'error', () => {});
  let request = 0;
  l.judge.fails = () => new Error(`Token exchange failed with status 401 (request-id ${request++})`);
  await l.send(1, 'one name');
  await l.send(2, 'other name');
  await l.check([1, 2]);
  assert.deepEqual(JSON.parse(l.reports[0].split('\n')[2]).extra.problems, ['sign-in-refused 401']);
});

test('an error that nobody has seen before is not repeated, as it may hold a name', () =>
  assert.equal(reasonOf('no such thing as Ann'), 'another error'));

test('the timer starts a check for a name that is still to be judged, once its hour is over', async (t) => {
  const l = leaderboard(t),
    now = Date.now();
  l.judge.down = true;
  await l.send(1, 'Ann');
  await l.check([1], now);
  l.started.length = 0;
  await l.timer(now + HOUR / 2);
  assert.equal(l.started.length, 0);
  await l.timer(now + HOUR);
  assert.equal(l.started.length, 1);
});

test('a new name for a replaced one is seen only once it is judged', async (t) => {
  const l = await replaced(t),
    [before] = await l.list();
  assert.deepEqual((await l.rename(1, 'Ann')).body, { renamed: true });
  assert.deepEqual(await l.list(), [{ ...before, renaming: true }]);
  await l.check();
  assert.deepEqual(await l.names(), ['Ann']);
});

test('a new name starts a check at once', async (t) => {
  const l = await replaced(t);
  await l.rename(1, 'Ann');
  assert.equal(l.started.length, 1);
  assert.deepEqual(await unjudged(l.query, Date.now()), ['Ann']);
});

test('a new name that is rude too leaves the stand-in, and the player may try again', async (t) => {
  const l = await replaced(t),
    [before] = await l.list();
  await l.rename(1, 'another bad one');
  await l.check();
  assert.deepEqual(await l.list(), [before]);
});

test('a new name with a word that is always rude is refused at once', async (t) => {
  const l = await replaced(t),
    { status, body } = await l.rename(1, 'fuck');
  assert.deepEqual([status, body.error], [400, 'name']);
  assert.equal((await l.list())[0].standIn, true);
});

test('only who sent a run can rename it', async (t) => {
  const l = await replaced(t),
    before = await l.list();
  assert.deepEqual((await l.rename(2, 'Ann')).body, { renamed: false });
  assert.deepEqual(await l.list(), before);
});

test("a run that is not on the list can't be renamed", async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  assert.deepEqual((await l.rename(1, 'Bob')).body, { renamed: false });
});

test('renaming takes a real secret, and only from a page that sends one', async (t) => {
  const l = leaderboard(t);
  assert.equal((await l.ask('/runs/rename', { secret: 'x', name: 'Ann' })).status, 400);
  assert.equal((await l.ask('/runs/rename', { secret: secretOf(1), name: 'Ann', sameDay: ['x'] })).status, 400);
  assert.equal((await l.ask('/runs/rename')).status, 405);
});

test('whoever renames too often has to wait', async (t) => {
  const l = await listed(t);
  l.limits.deleting = false;
  assert.deepEqual((await l.rename(1, 'Bob')).body, { error: 'too-often' });
});

/** Run 1 is on the list as "Ann". */
async function listed(t: TestContext) {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  await l.check([1]);
  return l;
}

test('a run whose name was fine can be renamed too, and keeps that until the new one is judged', async (t) => {
  const l = await listed(t);
  assert.deepEqual((await l.rename(1, 'Bob')).body, { renamed: true });
  assert.deepEqual(await l.names(), ['Ann']);
  await l.check();
  assert.deepEqual(await l.names(), ['Bob']);
});

test('a run that is renamed to something rude gets a stand-in', async (t) => {
  const l = await listed(t);
  await l.rename(1, 'bad name');
  await l.check();
  const [run] = await l.list();
  assert.match(run.name, STAND_IN);
  assert.equal(run.standIn, true);
});

test("a run can't get a name back that was found rude on it, in capitals either", async (t) => {
  const l = await replaced(t);
  for (const name of ['bad name', 'Bad Name']) assert.deepEqual((await l.rename(1, name)).body, { error: 'name' });
  assert.equal((await l.list())[0].standIn, true);
});

test('nor can it after it had another in between', async (t) => {
  const l = await replaced(t);
  await l.rename(1, 'Ann');
  await l.check();
  assert.deepEqual((await l.rename(1, 'bad name')).body, { error: 'name' });
  assert.deepEqual(await l.names(), ['Ann']);
});

test('a new name is judged at once, though Claude did not answer about the last', async (t) => {
  const l = leaderboard(t);
  l.judge.down = true;
  await l.send(1, 'Ann');
  await l.check([1]);
  l.judge.down = false;
  await l.rename(1, 'Bob');
  await l.check();
  assert.deepEqual(await l.names(), ['Bob']);
});

test('the list says at once that a run is getting a new name', async (t) => {
  const l = await listed(t);
  const list = async () => (await l.ask(`/runs?season=${SEASON}`)).body.runs!;
  await list();
  await l.rename(1, 'Bob');
  assert.equal((await list())[0].renaming, true);
});

test('only the first new name in line starts a check', async (t) => {
  const l = leaderboard(t);
  for (const id of [1, 2]) await l.send(id, 'Ann');
  await l.check([1, 2]);
  l.started.length = 0;
  await l.rename(1, 'Bob');
  await l.rename(2, 'Cid');
  assert.equal(l.started.length, 1);
});

/** Runs 1 and 2 are of one day, 3 of the next, all listed as "Ann". */
async function flownDaily(t: TestContext) {
  const l = leaderboard(t);
  for (const id of [1, 2, 3]) await l.send(id, 'Ann');
  await l.check([1, 2, 3]);
  await l.query('UPDATE runs SET day = CASE id WHEN 3 THEN 8 ELSE 7 END');
  return l;
}

test("the player's other runs of that day get the new name too, or they would be on its list twice", async (t) => {
  const l = await flownDaily(t);
  await l.rename(1, 'Bob', 2, 3);
  await l.check();
  assert.deepEqual(
    (await l.query('SELECT name FROM runs ORDER BY id')).map((r) => r.name),
    ['Bob', 'Bob', 'Ann'],
  );
});

test('a run of that day under another name keeps it, as somebody else may have flown it here', async (t) => {
  const l = await flownDaily(t);
  await l.query("UPDATE runs SET name = 'Zoe' WHERE id = 2");
  await l.rename(1, 'Bob', 2);
  await l.check();
  assert.deepEqual(
    (await l.query('SELECT name FROM runs ORDER BY id')).map((r) => r.name),
    ['Bob', 'Zoe', 'Ann'],
  );
});

test('a run of that day that is still to be checked gets the new name too', async (t) => {
  const l = await flownDaily(t);
  await l.send(4, 'Ann');
  await l.query('UPDATE runs SET day = 7 WHERE id = 4');
  await l.rename(1, 'Bob', 4);
  await l.check([4]);
  assert.deepEqual(
    (await l.query('SELECT name FROM runs WHERE id = 4')).map((r) => r.name),
    ['Bob'],
  );
});

test('a player who is called like a stand-in changes nothing for the run that has it', async (t) => {
  const l = await replaced(t),
    [{ name }] = await l.list();
  await l.send(2, name);
  await l.check([2]);
  assert.deepEqual(l.judge.asked, [name]);
  assert.deepEqual(
    (await l.list()).map((r) => !!r.standIn),
    [true, false],
  );
});

test('a run that is of no day takes no others along', async (t) => {
  const l = await flownDaily(t);
  await l.query('UPDATE runs SET day = NULL');
  await l.rename(1, 'Bob', 2, 3);
  await l.check();
  assert.deepEqual(await l.names(), ['Bob', 'Ann', 'Ann']);
});

test('a run sent again after its name was replaced gets the same answer', async (t) => {
  const l = await replaced(t);
  assert.equal((await l.send(1, 'bad name')).status, 202);
});

test("a name that Claude won't talk about gets a stand-in, and nobody asks again", async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'unspeakable');
  await l.check([1]);
  assert.match((await l.names())[0], STAND_IN);
  assert.deepEqual(await unjudged(l.query, Date.now() + HOUR), []);
  assert.deepEqual(l.reports, []);
});

test('Claude is not asked about a run that came to other points than it was sent with', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  assert.deepEqual(await unjudged(l.query, Date.now(), [cameTo(RUN.points + 1)(1)]), []);
  assert.equal(passing([cameTo(5)(1)]), '[[1,5]]');
});

test('the names of new runs come before those that wait anyway', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  await l.send(2, 'Bob');
  await l.check([2]);
  await l.rename(2, 'Cid');
  assert.deepEqual(await unjudged(l.query, Date.now(), [passes(1)]), ['Ann', 'Cid']);
});

test('each verdict is kept as it comes, so none is lost if the rest runs out of time', async (t) => {
  const l = leaderboard(t),
    { create } = l.judge.client.messages;
  await l.send(1, 'Ann');
  await l.send(2, 'slow');
  l.judge.client.messages.create = (asked) =>
    JSON.stringify(asked.messages).includes('slow') ? new Promise(() => {}) : create(asked);
  void judgeNames(l.query, l.judge.client, [passes(1), passes(2)]);
  const left = () => unjudged(l.query, Date.now(), [passes(1), passes(2)]);
  for (let i = 0; i < 1000 && (await left()).length > 1; i++)
    await new Promise((next) => {
      setImmediate(next);
    });
  assert.deepEqual(await left(), ['slow']);
});

test("if the check can't get to the names, the timer leaves them for an hour", async (t) => {
  const l = leaderboard(t),
    now = Date.now();
  await l.send(1, 'Ann');
  await postpone(l.query, [passes(1)], now);
  await save(l.query, [passes(1)], now);
  l.started.length = 0;
  await l.timer(now + HOUR / 2);
  assert.equal(l.started.length, 0);
  await l.timer(now + HOUR);
  assert.equal(l.started.length, 1);
});

test("the owner hears that the check can't get to the names", async (t) => {
  const l = leaderboard(t);
  await postpone(l.query, []);
  assert.equal(l.reports.length, 1);
  assert.ok(l.reports[0].includes('could not get to judging names'), l.reports[0]);
});

test('a deleted run keeps nothing of its names', async (t) => {
  const l = await replaced(t);
  await l.rename(1, 'Ann');
  await l.ask('/runs/delete', { secrets: [secretOf(1)] });
  const [{ name, refused, wanted, stand_in }] = await l.query('SELECT * FROM runs');
  assert.deepEqual([name, refused, wanted, stand_in], ['', null, null, 0]);
});

test('a name that is fine on one run is so on the next, though it was refused in capitals', async (t) => {
  const l = await replaced(t);
  await l.query("UPDATE runs SET refused = 'BAD NAME'");
  await l.query(
    "INSERT INTO runs (name, release, ship, seed, picks, keys, points, sent_at, status, judged) VALUES ('bad name', '', 's', 9, '', '', 0, 0, 'shown', 1)",
  );
  await l.send(2, 'bad name');
  assert.equal(await settleKnown(l.query, [passes(3)]), 0);
  assert.equal((await l.query('SELECT stand_in FROM runs WHERE id = 3'))[0].stand_in, 0);
});

test('the owner can let a name through after all, for later runs too', async (t) => {
  const l = await replaced(t),
    readme = readFileSync(new URL('../../services/leaderboard/README.md', import.meta.url), 'utf8');
  await l.query(
    readme
      .split('\n')
      .find((line) => line.endsWith("WHERE refused = 'the name';"))!
      .replace('the name', 'bad name'),
  );
  await l.send(2, 'bad name');
  await l.check([2]);
  assert.deepEqual(await l.names(), ['bad name', 'bad name']);
});

test('a refused name is refused again, also with a capital that SQLite knows no small letter for', async (t) => {
  const l = leaderboard(t);
  await l.send(1, 'Ann');
  await l.check([1]);
  await l.query("UPDATE runs SET refused = 'Ärgerlich' WHERE id = 1");
  assert.equal((await l.rename(1, 'Ärgerlich')).status, 400);
});
