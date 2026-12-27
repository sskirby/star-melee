// Judging the names on the shared leaderboard (tools/leaderboard-names.ts), and players choosing another (leaderboard/worker.ts).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../leaderboard/worker.ts';
import { save, unjudged, type Checked } from '../tools/leaderboard.ts';
import { JUDGE, judgeNames, settleKnown, standInFor } from '../tools/leaderboard-names.ts';
import type { Client } from '../evals/judge.ts';
import { SEASON, type SentRun, type ShownRun } from '../src/sent-run.ts';
import { leaderboardDatabase } from './fakes/d1.ts';

const RUN: SentRun = { release: 'a'.repeat(40), ship: 'talon_interceptor', seed: 1, picks: [0], keys: 'AAAA', points: 120 };
const HOUR = 60 * 60_000;
const secretOf = (id: number): string => String(id).padStart(32, '0');
const passes = (id: number): Checked => ({ id, played: { season: SEASON, points: RUN.points, won: 1, of: 8, upgrades: [], repairs: 0 }, balance: 1 });

/** Claude, who finds the names with "bad" in them rude, and gives no answer while it is `down`. */
function claude() {
  const asked: string[] = [], models: string[] = [], it = { asked, models, down: false };
  const client: Client = { messages: { create: async ({ model, messages }) => {
    const name = JSON.parse((messages[0].content as string).replace(/^[^"]*/, '')) as string;
    models.push(model);
    asked.push(name);
    if (it.down) throw new Error('overloaded');
    return { stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ why: '', rude: name.includes('bad') }) }] } as unknown as Awaited<ReturnType<Client['messages']['create']>>;
  } } };
  return Object.assign(it, { client });
}

/** The service and its database, with Claude, GitHub (`started`: the checks) and Sentry (`reports`). */
function leaderboard(t: TestContext) {
  const { db, query } = leaderboardDatabase(), judge = claude(), started: string[] = [], reports: string[] = [], work: Promise<unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('sentry')) reports.push(init!.body as string);
    else if (url.endsWith('/dispatches')) started.push(url);
    return new Response('{"workflow_runs":[]}');
  });
  const limiter = { limit: async () => ({ success: true }) };
  const env = () => ({ DB: { prepare: (sql: string) => db.prepare(sql) }, GITHUB_TOKEN: 'secret', SENDING: limiter, DELETING: limiter });
  const ask = async (at: string, body?: object) => {
    const res = await worker.fetch(new Request(`https://scores.test${at}`, body && { method: 'POST', body: JSON.stringify(body) }), env(), { waitUntil: (w) => { work.push(w); } });
    await Promise.all(work);
    return { status: res.status, body: await res.json() as { error?: string; renamed?: boolean; runs?: ShownRun[] } };
  };
  const send = (id: number, name: string) => ask('/runs', { ...RUN, seed: id, name, secret: secretOf(id) });
  /** The job's part after the replays, of which those of these runs passed. */
  const check = async (ids: number[] = [], now = Date.now()) => {
    const verdicts = ids.map(passes);
    if (await settleKnown(query, verdicts, now)) await judgeNames(query, judge.client, verdicts, now);
    await save(query, verdicts, now);
  };
  const list = async () => (await ask(`/runs?season=${SEASON}`)).body.runs!.sort((a, b) => a.id - b.id);
  const names = async () => (await list()).map((r) => r.name);
  const rename = (id: number, name: string) => ask('/runs/rename', { secret: secretOf(id), name });
  const timer = (at: number) => worker.scheduled({ scheduledTime: at }, env());
  return { query, judge, started, reports, ask, send, check, list, names, rename, timer };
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
  const l = await replaced(t), [run] = await l.list();
  assert.equal(run.name, standInFor('bad name'));
  assert.equal(run.standIn, true);
});

test('a stand-in is a pilot with a number, the same for the same name', () => {
  assert.match(standInFor('bad name'), /^Pilot [1-9]\d{3}$/);
  assert.equal(standInFor('BAD name'), standInFor('bad name'));
  assert.notEqual(standInFor('bad name'), standInFor('bad names'));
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
  const pilot = standInFor('bad name');
  assert.deepEqual(await l.names(), ['Ann', 'Ann', pilot, pilot, 'Ann', pilot]);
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
  const l = leaderboard(t), now = Date.now();
  l.judge.down = true;
  await l.send(1, 'bad name');
  await l.check([1], now);
  assert.deepEqual(await l.names(), ['bad name']);
  l.judge.down = false;
  await l.check([], now + HOUR - 1);
  assert.deepEqual(await l.names(), ['bad name']);
  await l.check([], now + HOUR);
  assert.deepEqual(await l.names(), [standInFor('bad name')]);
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

test('the timer starts a check for a name that is still to be judged, once its hour is over', async (t) => {
  const l = leaderboard(t), now = Date.now();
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
  const l = await replaced(t);
  assert.deepEqual((await l.rename(1, 'Ann')).body, { renamed: true });
  const [waiting] = await l.list();
  assert.equal(waiting.name, standInFor('bad name'));
  assert.ok(!waiting.standIn, 'its player is not asked again meanwhile');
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
  const l = await replaced(t), [before] = await l.list();
  await l.rename(1, 'another bad one');
  await l.check();
  assert.deepEqual(await l.list(), [before]);
});

test('a new name with a word that is always rude is refused at once', async (t) => {
  const l = await replaced(t), { status, body } = await l.rename(1, 'fuck');
  assert.deepEqual([status, body.error], [400, 'name']);
  assert.equal((await l.list())[0].standIn, true);
});

test('only who sent a run can rename it', async (t) => {
  const l = await replaced(t);
  assert.deepEqual((await l.rename(2, 'Ann')).body, { renamed: false });
  assert.equal((await l.ask('/runs/rename', { secret: 'x', name: 'Ann' })).status, 400);
  assert.equal((await l.ask('/runs/rename')).status, 405);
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
  assert.deepEqual((await l.list()).map((r) => [r.name, r.standIn]), [[standInFor('bad name'), true]]);
});

test('a run can\'t get the name back that was found rude on it', async (t) => {
  const l = await replaced(t);
  assert.deepEqual((await l.rename(1, 'bad name')).body, { renamed: false });
  assert.equal((await l.list())[0].standIn, true);
});

test('a run sent again after its name was replaced gets the same answer', async (t) => {
  const l = await replaced(t);
  assert.equal((await l.send(1, 'bad name')).status, 202);
});
