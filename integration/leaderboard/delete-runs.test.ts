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

const KEY = 'starMelee.sentRuns';
const run = (seed: number): SentRun => ({
  release: 'a'.repeat(40),
  ship: 'talon_interceptor',
  seed,
  picks: [0],
  keys: 'AAAA',
  points: 9,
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
const usual = (url: string, body: any) =>
  url.endsWith('/delete')
    ? { deleted: body.secrets.map((_: string, i: number) => i + 1) }
    : body
      ? { taken: true, deletable: true }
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

test('holding the button deletes them, unless it goes away meanwhile', async () => {
  const p = await menu(),
    { game } = p;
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
  const p = await menu({
    'starMelee.unsentRuns': JSON.stringify(
      [1, 2].map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 0 })),
    ),
  });
  let reply = (_: object): void => {};
  answer = () =>
    new Promise((r) => {
      reply = r;
    });
  mock.timers.tick(3000);
  await settle();
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs'],
  );
  answer = usual;
  reply({ taken: true, deletable: true });
  await settle();
  mock.timers.tick(1_000_000);
  await settle();
  assert.deepEqual(
    asked.map((a) => a.url),
    ['/runs', '/runs/delete'],
  );
  assert.deepEqual(asked[1].body.secrets, [asked[0].body.secret]);
  assert.equal(p.page.localStorage.getItem('starMelee.unsentRuns'), null);
});

/** A run on its way, whose secret another tab takes to delete. Then it arrives, and the service deletes it or not. */
async function deletedOnItsWay(works: boolean) {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  let reply = (_: object): void => {};
  answer = () =>
    new Promise((r) => {
      reply = r;
    });
  const sending = leaderboard.send(run(1), 'Ann'),
    [{ secret }] = kept(p);
  p.page.localStorage.removeItem(KEY); // which the other tab does
  answer = works ? usual : () => new Error('offline');
  reply({ taken: true, deletable: true });
  await sending;
  return { p, secret };
}

test('a run on its way as another tab deletes it is deleted once it arrives', async () => {
  const { p, secret } = await deletedOnItsWay(true);
  assert.deepEqual(asked.slice(1), [{ url: '/runs/delete', body: { secrets: [secret] } }]);
  assert.deepEqual(secretsOf(p), []);
});

test('such a run can be deleted later if deleting it fails', async () => {
  const { p, secret } = await deletedOnItsWay(false);
  assert.deepEqual(asked.slice(1), [{ url: '/runs/delete', body: { secrets: [secret] } }]);
  assert.deepEqual(secretsOf(p), [secret]);
});

test('a run sent while others are being deleted is not one of them', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  await leaderboard.send(run(1), 'Ann');
  let reply = (_: object): void => {};
  answer = (url, body) =>
    url.endsWith('/delete')
      ? new Promise((r) => {
          reply = r;
        })
      : usual(url, body);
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

test('nor is one that is sent while those on their way are waited for', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet,
    replies: ((_: object) => void)[] = [];
  answer = (url, body) =>
    url.endsWith('/delete')
      ? usual(url, body)
      : new Promise((r) => {
          replies.push(r);
        });
  const first = leaderboard.send(run(1), 'Ann');
  p.game.gauntlet.deleteSent();
  leaderboard.nextRun();
  const second = leaderboard.send(run(2), 'Ann');
  for (const reply of replies) reply({ taken: true, deletable: true });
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

test('only runs that the service has with their secret count as deletable', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  for (const [seed, said] of [
    [1, { taken: true }],
    [2, { error: 'sent-before', deletable: false }],
  ] as const) {
    leaderboard.nextRun();
    answer = () => said;
    await leaderboard.send(run(seed), 'Ann');
    assert.deepEqual(kept(p), [], 'an older service, and a run that an older copy of the game sent');
  }
});

test('runs deleted unsent are not said to be sent', async () => {
  const p = await menu({
    'starMelee.unsentRuns': JSON.stringify(
      [1, 2].map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 })),
    ),
  });
  let reply = (_: object): void => {};
  answer = () =>
    new Promise((r) => {
      reply = r;
    });
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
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

test('nor are those that another tab deleted', async () => {
  for (const seeds of [[1, 2], [1]]) {
    const p = await menu({
      'starMelee.unsentRuns': JSON.stringify(
        seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 })),
      ),
    });
    let reply = (_: object): void => {};
    answer = () =>
      new Promise((r) => {
        reply = r;
      });
    p.game.setMyName('Ann');
    p.game.gauntlet.resend();
    await settle();
    for (const key of [KEY, 'starMelee.unsentRuns']) p.page.localStorage.removeItem(key);
    p.page.window.send('storage');
    answer = usual;
    reply({ taken: true, deletable: true });
    await settle();
    assert.ok(!p.game.gauntlet.leaderboard.resending);
    p.board().assertNeverSays('leaderboard', 'All your runs are sent');
  }
});

test('nor when the other tab could not delete those that were sent before, whose secrets it keeps', async () => {
  const p = await menu({
      'starMelee.unsentRuns': JSON.stringify([{ run: run(1), name: 'Ann', at: Date.now(), tries: 3 }]),
    }),
    { leaderboard } = p.game.gauntlet;
  let reply = (_: object): void => {};
  answer = () =>
    new Promise((r) => {
      reply = r;
    });
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  p.page.localStorage.removeItem('starMelee.unsentRuns');
  reply(new Error('offline'));
  await settle();
  assert.equal(kept(p).length, 1);
  p.board().assertNeverSays('leaderboard', 'All your runs are sent');

  answer = () => new Error('offline');
  await leaderboard.send(run(2), 'Ann');
  p.page.localStorage.removeItem('starMelee.unsentRuns');
  mock.timers.tick(60_000);
  await settle();
  assert.equal(leaderboard.sending, null);
});

test('the run on screen that another tab deleted is not said to be sent, and can be sent again', async () => {
  const p = await menu(),
    { leaderboard } = p.game.gauntlet;
  answer = () => new Error('offline');
  await leaderboard.send(run(1), 'Ann');
  for (const key of [KEY, 'starMelee.unsentRuns']) p.page.localStorage.removeItem(key);
  mock.timers.tick(60_000);
  await settle();
  assert.equal(leaderboard.sending, null);
  answer = usual;
  await leaderboard.send(run(1), 'Ann');
  assert.equal(leaderboard.sending, 'taken');
});

/** A menu with these runs, which have failed for long, being sent again. Run 1 waits for `reply`. */
async function sendingStuck(...seeds: number[]) {
  let reply = (_: object): void => {};
  answer = (url, body) =>
    body.seed === 1
      ? new Promise((r) => {
          reply = r;
        })
      : usual(url, body);
  const p = await menu({
    'starMelee.unsentRuns': JSON.stringify(
      seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: Date.now(), tries: 3 })),
    ),
  });
  p.game.setMyName('Ann');
  p.game.gauntlet.resend();
  await settle();
  return { p, leaderboard: p.game.gauntlet.leaderboard, arrive: (said: object) => reply(said) };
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

test('after deleting, the list is asked for again, past what the browser kept of it', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.load();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = (url, body) =>
    url.endsWith('/delete')
      ? { deleted: [] } /* an earlier try did it, whose answer got lost */
      : body
        ? usual(url, body)
        : { runs: [entry(500)] };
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
  answer = (url, body) =>
    url.endsWith('/delete')
      ? { deleted: [] } /* an earlier try did it, whose answer got lost */
      : body
        ? usual(url, body)
        : { runs: [entry(501)] };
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
  answer = (url, body) =>
    url.endsWith('/delete') ? { deleted: [500] } : body ? usual(url, body) : { runs: [entry(500), entry(501)] };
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

test('what another tab sent or deleted shows here too', async () => {
  const p = await menu();
  p.page.localStorage.setItem(KEY, JSON.stringify([{ ship: 'x', seed: 1, secret: 'a'.repeat(32) }]));
  p.page.window.send('storage');
  assert.ok(shown(p).startsWith('1 run sent'), shown(p));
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
    assert.ok(shown(p).includes(told) && shown(p).includes('Delete my runs'), shown(p));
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

test('many runs go in several requests', async () => {
  const secrets = Array.from({ length: 450 }, (_, i) => i.toString(16).padStart(32, '0'));
  const p = await menu({ [KEY]: JSON.stringify(secrets.map((secret, seed) => ({ ship: 'x', seed, secret }))) });
  p.game.gauntlet.deleteSent();
  await settle();
  assert.deepEqual(
    asked.map((a) => a.body.secrets.length),
    [200, 200, 50],
  );
  assert.deepEqual(kept(p), []);
});

test("what makes no sense in the browser's storage is no secret", () => {
  const good = { ship: 'x', seed: 1, secret: 'a'.repeat(32) };
  for (const junk of [null, 'x', '{}', '[null, 4, {}]']) assert.deepEqual(parseSecrets(junk), []);
  assert.deepEqual(
    parseSecrets(JSON.stringify([good, { ...good, secret: 'a' }, { ...good, seed: 'x' }, { ...good, ship: 1 }])),
    [good],
  );
});

// ---------------------------------------------------------------- a run that the other player of two sends

const SECRET = '5'.repeat(32);
/** The host of a run of two has shared its secret with this browser, `days` ago, and the player deletes their runs. The leaderboard `has` it, or not yet. */
async function sharedAndDeleted({ has, days = 0 }: { has: boolean; days?: number }) {
  answer = (url, body) => (url.endsWith('/delete') && !has ? { deleted: [] } : usual(url, body));
  const p = await openGame({
    saved: {
      [KEY]: JSON.stringify([
        {
          ship: 'red_marlin',
          seed: 5,
          secret: SECRET,
          beside: 'Ann',
          besideFirst: true,
          sharedAt: Date.now() - days * 86_400_000,
        },
      ]),
    },
  });
  p.game.gauntlet.deleteSent();
  await settle();
  return p;
}

test('a shared run that the leaderboard has is deleted and forgotten', async () => {
  const p = await sharedAndDeleted({ has: true });
  assert.deepEqual(asked.at(-1)?.body.secrets, [SECRET]);
  assert.deepEqual(kept(p), []);
});

test('a shared run that the host has yet to get through is deleted again on the next visit', async () => {
  const p = await sharedAndDeleted({ has: false });
  [asked, answer] = [[], usual];
  p.game.gauntlet.leaderboard.resume();
  await settle();
  assert.deepEqual([asked.map(({ body }) => body.secrets), kept(p)], [[[SECRET]], []]);
});

test('a shared run that was deleted before it arrived counts as deleted', async () => {
  const p = await sharedAndDeleted({ has: false });
  assert.equal(shown(p), 'Your runs are deleted.');
});

test('a shared run that can no longer arrive is forgotten', async () => {
  const p = await sharedAndDeleted({ has: false, days: 9 });
  assert.deepEqual(kept(p), []);
});
