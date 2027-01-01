// Deleting the runs that were sent to the shared leaderboard from this browser (src/leaderboard/sent-runs.ts, src/leaderboard/leaderboard.ts,
// src/gauntlet/ui/gauntlet-ui.tsx). What the service does then: unit/services/leaderboard/worker.test.ts. Holding the button: e2e/gauntlet/gauntlet.spec.ts.
import { clearReports, counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { htmlOf } from '../support/react.ts';
import { parseSecrets } from '../../src/leaderboard/sent-runs.ts';
import type { SentRun } from '../../src/leaderboard/sent-run.ts';

const { DeleteRuns } = await import('../../src/gauntlet/ui/gauntlet-ui.tsx'); // (which only bare-game.ts makes Node able to read)

const KEY = 'starMelee.sentRuns',
  UNSENT = 'starMelee.unsentRuns';
const run = (seed: number): SentRun => ({
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed,
  picks: [0],
  keys: 'AAAA',
  points: 9,
});
/** These runs, saved as waiting to be sent, each after this many failed tries. */
const unsent = (tries: number, seeds: number[]) => ({
  [UNSENT]: JSON.stringify(seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries }))),
});
const kept = (p: BareGame): any[] => JSON.parse(p.page.localStorage.getItem(KEY) ?? '[]');
const shown = ({ game: g }: BareGame) => words(htmlOf(DeleteRuns, { g }));
const entry = (id: number) => ({
  id,
  name: 'Ann',
  ship: 'talon_interceptor',
  points: 9,
  won: 1,
  of: 8,
  upgrades: [],
  repairs: 0,
  at: 1,
  balance: 1,
});

/** What was sent, and what the service says to the next. */
let asked: { url: string; body: any }[] = [];
/** What the browser was told about its cache the last time the list was asked for. */
let cache: RequestCache | undefined;
let answer: (url: string, body: any) => object | string | Error | Promise<object>;
const TAKEN = { taken: true, deletable: true };
const offline = () => new Error('offline');
const usual = (url: string, body: any) =>
  url.endsWith('/delete')
    ? { deleted: body.secrets.map((_: string, i: number) => i + 1) }
    : body
      ? TAKEN
      : { runs: [entry(1), entry(500)] };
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
    if (said === 'cut off')
      return {
        status: 200,
        text: async () => {
          throw new TypeError('network error');
        },
      } as unknown as Response;
    return new Response(typeof said === 'string' ? said : JSON.stringify(said));
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
  mock.timers.reset();
});

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};
async function menu(saved: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved });
  p.game.setMode('gauntlet');
  return p;
}
/**
 * The service keeps to itself what it has to say (of what `which` picks), until what this returns tells it to whoever
 * asked last.
 */
function holdAnswers(which: (url: string, body: any) => boolean = () => true): (said: object | Error) => void {
  let reply = (_: object): void => {};
  const others = answer;
  answer = (url, body) =>
    which(url, body)
      ? new Promise((r) => {
          reply = r;
        })
      : others(url, body);
  return (said) => reply(said);
}
const isDeletion = (url: string) => url.endsWith('/delete');

/** The gauntlet's menu, after a run was sent and the next one begun. */
async function sentOne() {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  await leaderboard.send(run(1), 'Ann');
  leaderboard.nextRun();
  return p;
}
/** The same after a second run. */
async function sentTwo() {
  const p = await sentOne();
  await p.game.gauntlet.leaderboard.send(run(2), 'Ann');
  return p;
}
const secretsOf = (p: BareGame) => kept(p).map((k) => k.secret);
/** The next visit after that, with the list loaded. */
async function nextVisit() {
  const before = await sentTwo(),
    p = await menu(before.page.localStorage.all());
  await p.game.gauntlet.leaderboard.load();
  return Object.assign(p, { secrets: secretsOf(before) });
}
/** The button for deleting was pressed. `asked` counts from the press. */
async function deleting() {
  const p = await nextVisit();
  asked = [];
  p.game.gauntlet.deleteSent();
  return p;
}
/** The same once the service has deleted them. */
async function deleted() {
  const p = await deleting();
  await settle();
  return p;
}
const listed = (p: BareGame) => p.game.gauntlet.leaderboard.runs!.map((r) => r.id);

test('before any run is sent there is nothing to delete', async () => {
  assert.equal(shown(await menu()), '');
});

test('after a run is sent, the gauntlet offers to delete it', async () => {
  const said = shown(await sentOne());
  assert.ok(said.startsWith('1 run sent from this browser. Deleting it is for good.'), said);
  assert.ok(said.endsWith('Delete my runs (hold)'), said);
});

test('each run is sent with a secret of its own, which the browser keeps', async () => {
  const p = await sentTwo(),
    secrets = secretsOf(p);
  assert.deepEqual(
    asked.map((a) => a.body.secret),
    secrets,
  );
  assert.equal(new Set(secrets).size, 2);
});

test('the next visit still has the runs to delete', async () => {
  const says = shown(await nextVisit());
  assert.ok(says.includes('2 runs sent'), says);
});

test('the secrets are all it takes to delete the runs', async () => {
  const p = await deleted();
  assert.deepEqual(asked, [{ url: '/runs/delete', body: { secrets: p.secrets } }]);
});

test('while runs are being deleted the player is told so, and pressing again asks for nothing', async () => {
  const p = await deleting();
  assert.ok(shown(p).includes('Deleting…'), shown(p));
  p.game.gauntlet.deleteSent();
  await settle();
  assert.equal(asked.length, 1);
});

test('once the runs are deleted the player is told, and the browser forgets their secrets', async () => {
  const p = await deleted();
  assert.deepEqual([kept(p), shown(p)], [[], 'Your runs are deleted.']);
  p.board().assertSays('announcer', 'Your runs are deleted');
});

test('deleted runs leave the list, also when the service still gives the old list out', async () => {
  const p = await deleted();
  assert.deepEqual(listed(p), [500]);
  await p.game.gauntlet.leaderboard.load(); // the service may still give the old list out
  assert.deepEqual(listed(p), [500]);
});

test('deleting runs is counted', async () => {
  await deleted();
  assert.ok(counted.includes('leaderboard/deleted'));
});

test('that the runs are deleted is no longer said after the next run', async () => {
  const p = await deleted();
  p.game.gauntlet.leaderboard.nextRun();
  assert.equal(shown(p), '');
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

/** The button was held, and the menu went to another mode and back before the hold was over. */
async function holdInterrupted() {
  const p = await menu(),
    { game } = p;
  await game.gauntlet.leaderboard.send(run(1), 'Ann');
  game.holdButton('deleteRuns');
  p.tick(30);
  game.setMode('duel');
  p.tick(5);
  game.setMode('gauntlet');
  p.tick(60);
  return p;
}

test('a hold that the button goes away under deletes nothing', async () => {
  const p = await holdInterrupted();
  assert.equal(kept(p).length, 1);
});

test('holding the button deletes the runs, also after it went away under an earlier hold', async () => {
  const p = await holdInterrupted();
  p.game.holdButton('deleteRuns');
  p.tick(62);
  await settle();
  assert.deepEqual(kept(p), []);
});

test('a run on its way arrives before it is deleted, and those that wait are not sent any more', async () => {
  const p = await menu(unsent(0, [1, 2])),
    reply = holdAnswers();
  mock.timers.tick(3000);
  await settle();
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs'],
  );
  answer = usual;
  reply(TAKEN);
  await settle();
  mock.timers.tick(1_000_000);
  await settle();
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs', '/runs/delete'],
  );
  assert.deepEqual(asked[1].body.secrets, [asked[0].body.secret]);
  assert.equal(p.page.localStorage.getItem(UNSENT), null);
});

/**
 * A run on its way, whose secret another tab takes to delete. Then it arrives, and from then on the service answers like
 * this.
 */
async function deletedOnItsWay(afterwards: typeof answer) {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet,
    reply = holdAnswers();
  const sending = leaderboard.send(run(1), 'Ann'),
    [{ secret }] = kept(p);
  p.page.localStorage.removeItem(KEY); // which the other tab does
  answer = afterwards;
  reply(TAKEN);
  await sending;
  return { p, secret };
}

test('a run on its way as another tab deletes it is deleted once it arrives', async () => {
  const { p, secret } = await deletedOnItsWay(usual);
  assert.deepEqual(asked.slice(1), [{ url: '/runs/delete', body: { secrets: [secret] } }]);
  assert.deepEqual(secretsOf(p), []);
});

test('such a run can be deleted later if deleting it fails', async () => {
  const { p, secret } = await deletedOnItsWay(offline);
  assert.deepEqual(asked.slice(1), [{ url: '/runs/delete', body: { secrets: [secret] } }]);
  assert.deepEqual(secretsOf(p), [secret]);
});

test('a run sent while others are being deleted is not one of them', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  await leaderboard.send(run(1), 'Ann');
  const reply = holdAnswers(isDeletion);
  p.game.gauntlet.deleteSent();
  await settle();
  leaderboard.nextRun(); // (which forgets how deleting went, but not that it goes on)
  assert.ok(shown(p).includes('Deleting…'), shown(p));
  await leaderboard.send(run(2), 'Ann');
  reply({ deleted: [1] });
  await settle();
  assert.deepEqual(
    asked.filter((a) => a.url === '/runs/delete').map((a) => a.body.secrets),
    [[asked[0].body.secret]],
  );
  assert.deepEqual(
    kept(p).map((k) => k.seed),
    [2],
  );
});

/** The service takes what is sent to it only once what this returns is called. */
function holdSends(): () => void {
  const replies: ((_: object) => void)[] = [];
  answer = (url, body) =>
    isDeletion(url)
      ? usual(url, body)
      : new Promise((r) => {
          replies.push(r);
        });
  return () => {
    for (const reply of replies) reply(TAKEN);
  };
}

test('nor is one that is sent while those on their way are waited for', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet,
    arriveAll = holdSends();
  const first = leaderboard.send(run(1), 'Ann');
  p.game.gauntlet.deleteSent();
  leaderboard.nextRun();
  const second = leaderboard.send(run(2), 'Ann');
  arriveAll();
  await Promise.all([first, second]);
  await settle();
  assert.deepEqual(
    asked.slice(2).map((a) => a.body),
    [{ secrets: [asked[0].body.secret] }],
  );
  assert.deepEqual(
    kept(p).map((k) => k.seed),
    [2],
  );
  assert.ok(shown(p).startsWith('1 run sent from this browser'), 'and not that it is deleted');
});

async function sendAnswered(said: object) {
  const p = await menu();
  answer = () => said;
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  return p;
}

test('a run taken by an older service, which keeps no secrets, leaves nothing to delete', async () => {
  const p = await sendAnswered({ taken: true });
  assert.deepEqual(kept(p), []);
});

test('a run that an older copy of the game had sent leaves nothing to delete', async () => {
  const p = await sendAnswered({ error: 'sent-before', deletable: false });
  assert.deepEqual(kept(p), []);
});

/** These runs, which have failed for long, are being sent again, and the service has not answered for the first. */
async function resendingStuck(...seeds: number[]) {
  const p = await menu(unsent(3, seeds)),
    reply = holdAnswers();
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  return { p, reply };
}
/** Another tab took what was saved of all runs, to delete them. */
function otherTabTakesAll(p: BareGame): void {
  p.page.localStorage.removeItem(KEY);
  p.page.localStorage.removeItem(UNSENT);
}

test('runs deleted unsent are not said to be sent', async () => {
  const { p, reply } = await resendingStuck(1, 2);
  p.game.gauntlet.deleteSent();
  answer = usual;
  reply({ error: 'full' });
  await settle();
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs', '/runs/delete'],
  );
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');
  p.assertNeverSays('announcer', 'All your runs are sent');
});

for (const [runs, seeds] of [
  ['two runs', [1, 2]],
  ['one run', [1]],
] as const) {
  test(`nor are ${runs} that another tab deleted`, async () => {
    const { p, reply } = await resendingStuck(...seeds);
    otherTabTakesAll(p);
    p.page.window.send('storage');
    answer = usual;
    reply(TAKEN);
    await settle();
    assert.ok(!p.game.gauntlet.leaderboard.resending);
    p.board().assertNeverSays('leaderboard', 'All your runs are sent');
  });
}

/** Another tab deleted the run that was being sent again, but could not delete it from the service, and kept its secret. */
async function otherTabCouldNotDelete() {
  const { p, reply } = await resendingStuck(1);
  p.page.localStorage.removeItem(UNSENT);
  reply(new Error('offline'));
  await settle();
  return p;
}

test('nor when the other tab could not delete those that were sent before, whose secrets it keeps', async () => {
  const p = await otherTabCouldNotDelete();
  assert.equal(kept(p).length, 1);
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');
});

test('a run sent after that, and deleted by another tab before its next try, is no longer said to be on its way', async () => {
  const p = await otherTabCouldNotDelete(),
    { leaderboard } = p.game.gauntlet;
  answer = offline;
  await leaderboard.send(run(2), 'Ann');
  p.page.localStorage.removeItem(UNSENT);
  mock.timers.tick(60_000);
  await settle();
  assert.equal(leaderboard.sending, null);
});

/** The run on screen could not be sent, another tab deleted it, and the time for its next try has come. */
async function runOnScreenDeleted() {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  answer = offline;
  await leaderboard.send(run(1), 'Ann');
  otherTabTakesAll(p);
  mock.timers.tick(60_000);
  await settle();
  return leaderboard;
}

test('the run on screen that another tab deleted is not said to be sent', async () => {
  const leaderboard = await runOnScreenDeleted();
  assert.equal(leaderboard.sending, null);
});

test('the run on screen that another tab deleted can be sent again', async () => {
  const leaderboard = await runOnScreenDeleted();
  answer = usual;
  await leaderboard.send(run(1), 'Ann');
  assert.equal(leaderboard.sending, 'taken');
});

/** A menu with these runs, which have failed for long, being sent again. Run 1 waits for `arrive`. */
async function sendingStuck(...seeds: number[]) {
  const arrive = holdAnswers((_, body) => body.seed === 1);
  const p = await menu(unsent(3, seeds));
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  return { p, leaderboard: p.game.gauntlet.leaderboard, arrive };
}

test('what became of the others is still told when another tab deleted one of them', async () => {
  const { leaderboard, arrive } = await sendingStuck(1, 2, 3);
  leaderboard.unsent.remove(run(2)); // (deleted before it was ever tried)
  arrive({ error: 'not-a-run' });
  await settle();
  assert.ok(leaderboard.unstuck);
});

test('what became of the others is still told when this page sent one of them by itself', async () => {
  const { p, leaderboard, arrive } = await sendingStuck(1, 2);
  await leaderboard.send(run(2), 'Bob');
  arrive({ taken: true, deletable: true });
  await settle();
  p.board().assertSays('leaderboard', 'All your runs are sent');
});

/**
 * A service that says it deleted these (none: an earlier try did it, whose answer got lost), and that has these on its
 * lists.
 */
const service = (deleted: number[], runs: object[]) => (url: string, body: any) =>
  isDeletion(url) ? { deleted } : body ? usual(url, body) : { runs };

test('after deleting, the list is asked for again, past what the browser kept of it', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.load();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = service([], [entry(500)]);
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    p.game.gauntlet.leaderboard.runs!.map((r) => r.id),
    [500],
  );
  assert.equal(cache, 'reload');
});

test('after deleting, the lists of other seasons are asked for again too', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  leaderboard.go(-1);
  await settle();
  await leaderboard.send(run(1), 'Ann');
  leaderboard.leave();
  answer = service([], [entry(501)]);
  p.game.gauntlet.deleteSent();
  await settle();
  leaderboard.season--;
  assert.deepEqual(
    leaderboard.runs!.map((r) => r.id),
    [501],
  );
});

test('runs of an earlier season that were deleted are gone from its list too', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  answer = service([500], [entry(500), entry(501)]);
  leaderboard.go(-1);
  await settle();
  await leaderboard.send(run(1), 'Ann');
  leaderboard.leave();
  p.game.gauntlet.deleteSent();
  await settle();
  leaderboard.season--;
  assert.deepEqual(
    leaderboard.runs!.map((r) => r.id),
    [501],
  );
});

/** Another tab has sent a run, and this one has heard of it. */
async function sentByOtherTab() {
  const p = await menu();
  p.page.localStorage.setItem(KEY, JSON.stringify([{ ship: 'x', seed: 1, secret: 'a'.repeat(32) }]));
  p.page.window.send('storage');
  return p;
}

test('what another tab sent shows here too', async () => {
  const p = await sentByOtherTab();
  assert.ok(shown(p).startsWith('1 run sent'), shown(p));
});

test('what another tab deleted is gone here too', async () => {
  const p = await sentByOtherTab();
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

for (const [what, said, told, reported] of [
  ['with the service out of reach', new Error('offline'), "can't be reached", [0, 1]],
  ['when too much was asked', { error: 'too-often' }, 'in a minute', [0, 0]],
  ['with the answer cut off', 'cut off', "can't be reached", [0, 1]],
  ['with an answer that is a page', '<html>Bad gateway', "can't be reached", [1, 0]],
] as const) {
  test(`what could not be deleted ${what} stays to be tried again, and the player hears why`, async () => {
    const p = await menu();
    await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
    clearReports();
    answer = () => said;
    p.game.gauntlet.deleteSent();
    await settle();
    assert.ok(shown(p).includes(told), shown(p));
    assert.ok(shown(p).includes('Delete my runs'), shown(p));
    assert.equal(kept(p).length, 1);
    assert.deepEqual([errors.length, logs.length], reported, 'only what is ours to mend is an error');
  });
}

test('an answer that says nothing of deleting is reported with its status', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  clearReports();
  answer = () => ({ error: 'secrets' });
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.message, tags.why]),
    [["Runs can't be deleted from the leaderboard", '200']],
  );
});

test('what could not be deleted is deleted by pressing again', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = () => new Error('offline');
  p.game.gauntlet.deleteSent();
  await settle();
  answer = usual;
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(kept(p), []);
});

/** The browser of one that has sent this many runs. */
function savedSecrets(count: number) {
  const runs = Array.from({ length: count }, (_, seed) => ({
    ship: 'x',
    seed,
    secret: seed.toString(16).padStart(32, '0'),
  }));
  return { [KEY]: JSON.stringify(runs) };
}

test('many runs go in several requests', async () => {
  const p = await menu(savedSecrets(450));
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    asked.map((a) => a.body.secrets.length),
    [200, 200, 50],
  );
  assert.deepEqual(kept(p), []);
});

for (const junk of [null, 'x', '{}', '[null, 4, {}]']) {
  test(`no secrets are read from ${junk} in the browser's storage`, () => assert.deepEqual(parseSecrets(junk), []));
}

test("what makes no sense among the secrets in the browser's storage is left out", () => {
  const good = { ship: 'x', seed: 1, secret: 'a'.repeat(32) };
  assert.deepEqual(
    parseSecrets(JSON.stringify([good, { ...good, secret: 'a' }, { ...good, seed: 'x' }, { ...good, ship: 1 }])),
    [good],
  );
});

// ---------------------------------------------------------------- a run that the other player of two sends

const SECRET = '5'.repeat(32);
/** The leaderboard has every run that it is asked to delete. */
const hasIt = usual;
/** The leaderboard does not have the run yet. */
const notThereYet = (url: string, body: any) => (isDeletion(url) ? { deleted: [] } : usual(url, body));
/**
 * The host of a run of two has shared its secret with this browser, `days` ago, and the player deletes their runs from a
 * leaderboard that answers like this.
 */
async function sharedAndDeleted(leaderboard: typeof answer, days = 0) {
  answer = leaderboard;
  const shared = {
    ship: 'red_marlin',
    seed: 5,
    secret: SECRET,
    beside: 'Ann',
    besideFirst: true,
    sharedAt: Date.now() - days * 86_400_000,
  };
  const p = await openGame({ saved: { [KEY]: JSON.stringify([shared]) } });
  p.game.gauntlet.deleteSent();
  await settle();
  return p;
}

test('a shared run that the leaderboard has is deleted and forgotten', async () => {
  const p = await sharedAndDeleted(hasIt);
  assert.deepEqual(asked.at(-1)?.body.secrets, [SECRET]);
  assert.deepEqual(kept(p), []);
});

test('a shared run that the host has yet to get through is deleted again on the next visit', async () => {
  const p = await sharedAndDeleted(notThereYet);
  [asked, answer] = [[], usual];
  p.game.gauntlet.leaderboard.resume();
  await settle();
  assert.deepEqual([asked.map(({ body }) => body.secrets), kept(p)], [[[SECRET]], []]);
});

test('a shared run that was deleted before it arrived counts as deleted', async () => {
  const p = await sharedAndDeleted(notThereYet);
  assert.equal(shown(p), 'Your runs are deleted.');
});

test('a shared run that can no longer arrive is forgotten', async () => {
  const p = await sharedAndDeleted(notThereYet, 9);
  assert.deepEqual(kept(p), []);
});
