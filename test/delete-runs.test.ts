// Deleting the runs that were sent to the shared leaderboard from this browser (src/sent-runs.ts, src/leaderboard.ts,
// src/gauntlet-ui.tsx). What the service does then: test/leaderboard.test.ts. Holding the button: e2e/gauntlet.spec.ts.
import { clearReports, counted, errors, logs } from './fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { htmlOf } from './react.ts';
import { parseSecrets } from '../src/sent-runs.ts';
import type { SentRun } from '../src/sent-run.ts';

const { DeleteRuns } = await import('../src/gauntlet-ui.tsx'); // (which only bare-game.ts makes Node able to read)

const KEY = 'kirbyMelee.sentRuns';
const run = (seed: number): SentRun => ({ release: 'a'.repeat(40), ship: 'talon_interceptor', seed, picks: [0], keys: 'AAAA', points: 9 });
const kept = (p: BareGame): any[] => JSON.parse(p.page.localStorage.getItem(KEY) ?? '[]');
const shown = ({ game: g }: BareGame) => words(htmlOf(DeleteRuns, { g }));
const entry = (id: number) => ({ id, name: 'Ann', ship: 'talon_interceptor', points: 9, won: 1, of: 8, upgrades: [], repairs: 0, at: 1, balance: 1 });

/** What was sent, and what the service says to the next. */
let asked: { url: string; body: any }[] = [];
/** What the browser was told about its cache the last time the list was asked for. */
let cache: RequestCache | undefined;
let answer: (url: string, body: any) => object | string | Error | Promise<object>;
const usual = (url: string, body: any) => (url.endsWith('/delete') ? { deleted: body.secrets.map((_: string, i: number) => i + 1) } : body ? { taken: true, deletable: true } : { runs: [entry(1), entry(500)] });
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  clearReports();
  answer = usual;
  mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (url, init) => {
    const body = init?.body && JSON.parse(String(init.body));
    if (body) asked.push({ url: String(url).split('workers.dev')[1], body });
    else ({ cache } = init!);
    const said = await answer(String(url), body);
    if (said instanceof Error) throw said;
    if (said === 'cut off') return { status: 200, text: async () => { throw new TypeError('network error'); } } as unknown as Response;
    return new Response(typeof said === 'string' ? said : JSON.stringify(said));
  };
});
afterEach(() => { globalThis.fetch = fetch; mock.timers.reset(); });

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
async function menu(saved: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved });
  p.game.setMode('gauntlet');
  return p;
}

test('each run is sent with a secret of its own, and those are all it takes to delete them', async () => {
  const p = await menu(), { leaderboard } = p.game.gauntlet;
  assert.equal(shown(p), '');
  await leaderboard.send(run(1), 'Ann');
  leaderboard.nextRun();
  assert.match(shown(p), /^1 run sent from this browser\. Deleting it is for good\..*Delete my runs \(hold\)$/);
  await leaderboard.send(run(2), 'Ann');
  const secrets = kept(p).map((k) => k.secret);
  assert.deepEqual(asked.map((a) => a.body.secret), secrets);
  assert.equal(new Set(secrets).size, 2);
  const later = await menu(p.page.localStorage.all());
  await later.game.gauntlet.leaderboard.load();
  assert.match(shown(later), /2 runs sent/);
  asked = [];
  later.game.gauntlet.deleteSent();
  assert.match(shown(later), /Deleting…/);
  later.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(asked, [{ url: '/runs/delete', body: { secrets } }]);
  assert.deepEqual([kept(later), shown(later)], [[], 'Your runs are deleted.']);
  assert.match(later.text('announcer'), /Your runs are deleted/);
  assert.deepEqual(later.game.gauntlet.leaderboard.runs!.map((r) => r.id), [500]);
  await later.game.gauntlet.leaderboard.load(); // the service may still give the old list out
  assert.deepEqual(later.game.gauntlet.leaderboard.runs!.map((r) => r.id), [500]);
  assert.ok(counted.includes('leaderboard/deleted'));
  later.game.gauntlet.leaderboard.nextRun();
  assert.equal(shown(later), '');
});

test('a run tried again has the secret it had, as the first try may have arrived', async () => {
  const p = await menu();
  answer = () => new Error('offline');
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = () => ({ error: 'sent-before', deletable: true });
  mock.timers.tick(10_000);
  await settle();
  assert.equal(asked.length, 2);
  assert.equal(asked[0].body.secret, asked[1].body.secret);
  assert.equal(kept(p).length, 1);
});

test('a run that the leaderboard can never take leaves nothing to delete', async () => {
  const p = await menu();
  answer = () => ({ error: 'not-a-run' });
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  assert.deepEqual(kept(p), []);
});

test('holding the button deletes them, unless it goes away meanwhile', async () => {
  const p = await menu(), { game } = p;
  await game.gauntlet.leaderboard.send(run(1), 'Ann');
  game.holdButton('deleteRuns');
  p.tick(30);
  game.setMode('duel');
  p.tick(5);
  game.setMode('gauntlet');
  p.tick(60);
  assert.equal(kept(p).length, 1);
  game.holdButton('deleteRuns');
  p.tick(62);
  await settle();
  assert.deepEqual(kept(p), []);
});

test('a run on its way arrives before it is deleted, and those that wait are not sent any more', async () => {
  const p = await menu({ 'kirbyMelee.unsentRuns': JSON.stringify([1, 2].map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 0 }))) });
  let reply = (_: object): void => {};
  answer = () => new Promise((r) => { reply = r; });
  mock.timers.tick(3000);
  await settle();
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(asked.map((a) => a.url), ['/runs']);
  answer = usual;
  reply({ taken: true, deletable: true });
  await settle();
  mock.timers.tick(1_000_000);
  await settle();
  assert.deepEqual(asked.map((a) => a.url), ['/runs', '/runs/delete']);
  assert.deepEqual(asked[1].body.secrets, [asked[0].body.secret]);
  assert.equal(p.page.localStorage.getItem('kirbyMelee.unsentRuns'), null);
});

test('a run on its way from another tab is deleted once it arrives, and can be deleted later if that fails', async () => {
  for (const works of [true, false]) {
    asked = [];
    const p = await menu(), { leaderboard } = p.game.gauntlet;
    let reply = (_: object): void => {};
    answer = () => new Promise((r) => { reply = r; });
    const sending = leaderboard.send(run(1), 'Ann'), [{ secret }] = kept(p);
    p.page.localStorage.removeItem(KEY); // which the other tab does
    answer = works ? usual : () => new Error('offline');
    reply({ taken: true, deletable: true });
    await sending;
    assert.deepEqual(asked.slice(1), [{ url: '/runs/delete', body: { secrets: [secret] } }]);
    assert.deepEqual(kept(p).map((k) => k.secret), works ? [] : [secret]);
  }
});

test('a run sent while others are being deleted is not one of them', async () => {
  const p = await menu(), { leaderboard } = p.game.gauntlet;
  await leaderboard.send(run(1), 'Ann');
  let reply = (_: object): void => {};
  answer = (url, body) => (url.endsWith('/delete') ? new Promise((r) => { reply = r; }) : usual(url, body));
  p.game.gauntlet.deleteSent();
  await settle();
  leaderboard.nextRun(); // (which forgets how deleting went, but not that it goes on)
  assert.match(shown(p), /Deleting…/);
  await leaderboard.send(run(2), 'Ann');
  reply({ deleted: [1] });
  await settle();
  assert.deepEqual(asked.filter((a) => a.url === '/runs/delete').map((a) => a.body.secrets), [[asked[0].body.secret]]);
  assert.deepEqual(kept(p).map((k) => k.seed), [2]);
});

test('nor is one that is sent while those on their way are waited for', async () => {
  const p = await menu(), { leaderboard } = p.game.gauntlet, replies: ((_: object) => void)[] = [];
  answer = (url, body) => (url.endsWith('/delete') ? usual(url, body) : new Promise((r) => { replies.push(r); }));
  const first = leaderboard.send(run(1), 'Ann');
  p.game.gauntlet.deleteSent();
  leaderboard.nextRun();
  const second = leaderboard.send(run(2), 'Ann');
  for (const reply of replies) reply({ taken: true, deletable: true });
  await Promise.all([first, second]);
  await settle();
  assert.deepEqual(asked.slice(2).map((a) => a.body), [{ secrets: [asked[0].body.secret] }]);
  assert.deepEqual(kept(p).map((k) => k.seed), [2]);
  assert.match(shown(p), /^1 run sent from this browser/, 'and not that it is deleted');
});

test('only runs that the service has with their secret count as deletable', async () => {
  const p = await menu(), { leaderboard } = p.game.gauntlet;
  for (const [seed, said] of [[1, { taken: true }], [2, { error: 'sent-before', deletable: false }]] as const) {
    leaderboard.nextRun();
    answer = () => said;
    await leaderboard.send(run(seed), 'Ann');
    assert.deepEqual(kept(p), [], 'an older service, and a run that an older copy of the game sent');
  }
});

test('runs deleted unsent are not said to be sent', async () => {
  const p = await menu({ 'kirbyMelee.unsentRuns': JSON.stringify([1, 2].map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 }))) });
  let reply = (_: object): void => {};
  answer = () => new Promise((r) => { reply = r; });
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  p.game.gauntlet.deleteSent();
  answer = usual;
  reply({ error: 'full' });
  await settle();
  assert.deepEqual(asked.map((a) => a.url), ['/runs', '/runs/delete']);
  assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);
  assert.doesNotMatch(p.text('announcer'), /All your runs are sent/);
});

test('nor are those that another tab deleted', async () => {
  for (const seeds of [[1, 2], [1]]) {
    const p = await menu({ 'kirbyMelee.unsentRuns': JSON.stringify(seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 }))) });
    let reply = (_: object): void => {};
    answer = () => new Promise((r) => { reply = r; });
    p.game.setMyName('Ann');
    p.game.gauntlet.resend();
    await settle();
    for (const key of [KEY, 'kirbyMelee.unsentRuns']) p.page.localStorage.removeItem(key);
    p.page.window.send('storage');
    answer = usual;
    reply({ taken: true, deletable: true });
    await settle();
    assert.ok(!p.game.gauntlet.leaderboard.resending);
    assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);
  }
});

test('nor when the other tab could not delete those that were sent before, whose secrets it keeps', async () => {
  const p = await menu({ 'kirbyMelee.unsentRuns': JSON.stringify([{ run: run(1), name: 'Ann', at: Date.now(), tries: 3 }]) }), { leaderboard } = p.game.gauntlet;
  let reply = (_: object): void => {};
  answer = () => new Promise((r) => { reply = r; });
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  p.page.localStorage.removeItem('kirbyMelee.unsentRuns');
  reply(new Error('offline'));
  await settle();
  assert.equal(kept(p).length, 1);
  assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);

  answer = () => new Error('offline');
  await leaderboard.send(run(2), 'Ann');
  p.page.localStorage.removeItem('kirbyMelee.unsentRuns');
  mock.timers.tick(60_000);
  await settle();
  assert.equal(leaderboard.sending, null);
});

test('the run on screen that another tab deleted is not said to be sent, and can be sent again', async () => {
  const p = await menu(), { leaderboard } = p.game.gauntlet;
  answer = () => new Error('offline');
  await leaderboard.send(run(1), 'Ann');
  for (const key of [KEY, 'kirbyMelee.unsentRuns']) p.page.localStorage.removeItem(key);
  mock.timers.tick(60_000);
  await settle();
  assert.equal(leaderboard.sending, null);
  answer = usual;
  await leaderboard.send(run(1), 'Ann');
  assert.equal(leaderboard.sending, 'taken');
});

test('what became of the others is still told when another tab deleted one, or this page sent one by itself', async () => {
  const stuck = (...seeds: number[]) => ({ 'kirbyMelee.unsentRuns': JSON.stringify(seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 }))) });
  let reply = (_: object): void => {};
  answer = (_, body) => (body.seed === 1 ? new Promise((r) => { reply = r; }) : usual(_, body));
  const p = await menu(stuck(1, 2, 3)), { leaderboard } = p.game.gauntlet;
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  leaderboard.unsent.remove(run(2)); // (deleted before it was ever tried)
  reply({ error: 'not-a-run' });
  await settle();
  assert.ok(leaderboard.unstuck);

  const q = await menu(stuck(1, 2));
  q.game.setMyName('Ann');
  q.game.gauntlet.resend();
  await settle();
  await q.game.gauntlet.leaderboard.send(run(2), 'Bob');
  reply({ taken: true, deletable: true });
  await settle();
  assert.match(q.text('gauntlet'), /All your runs are sent/);
});

test('after deleting, the list is asked for again, past what the browser kept of it', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.load();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = (url, body) => (url.endsWith('/delete') ? { deleted: [] } /* an earlier try did it, whose answer got lost */ : body ? usual(url, body) : { runs: [entry(500)] });
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(p.game.gauntlet.leaderboard.runs!.map((r) => r.id), [500]);
  assert.equal(cache, 'reload');
});

test('what another tab sent or deleted shows here too', async () => {
  const p = await menu();
  p.page.localStorage.setItem(KEY, JSON.stringify([{ ship: 'x', seed: 1, secret: 'a'.repeat(32) }]));
  p.page.window.send('storage');
  assert.match(shown(p), /^1 run sent/);
  p.page.localStorage.removeItem(KEY);
  p.page.window.send('storage');
  assert.equal(shown(p), '');
});

test('the same seed with another ship is another run', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  p.game.gauntlet.leaderboard.nextRun();
  await p.game.gauntlet.leaderboard.send({ ...run(1), ship: 'red_marlin' }, 'Ann');
  assert.notEqual(asked[0].body.secret, asked[1].body.secret);
});

test('what could not be deleted stays to be tried again, and the player hears why', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  for (const [said, told, reported] of [
    [new Error('offline'), /can't be reached/, [0, 1]], [{ error: 'too-often' }, /in a minute/, [0, 0]], ['cut off', /can't be reached/, [0, 1]], ['<html>Bad gateway', /can't be reached/, [1, 0]],
  ] as const) {
    clearReports();
    answer = () => said;
    p.game.gauntlet.deleteSent();
    await settle();
    assert.match(shown(p), told);
    assert.match(shown(p), /Delete my runs/);
    assert.equal(kept(p).length, 1);
    assert.deepEqual([errors.length, logs.length], reported, 'only what is ours to mend is an error');
  }
});

test('many runs go in several requests', async () => {
  const secrets = Array.from({ length: 450 }, (_, i) => i.toString(16).padStart(32, '0'));
  const p = await menu({ [KEY]: JSON.stringify(secrets.map((secret, seed) => ({ ship: 'x', seed, secret }))) });
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(asked.map((a) => a.body.secrets.length), [200, 200, 50]);
  assert.deepEqual(kept(p), []);
});

test('what makes no sense in the browser\'s storage is no secret', () => {
  const good = { ship: 'x', seed: 1, secret: 'a'.repeat(32) };
  for (const junk of [null, 'x', '{}', '[null, 4, {}]']) assert.deepEqual(parseSecrets(junk), []);
  assert.deepEqual(parseSecrets(JSON.stringify([good, { ...good, secret: 'a' }, { ...good, seed: 'x' }, { ...good, ship: 1 }])), [good]);
});
