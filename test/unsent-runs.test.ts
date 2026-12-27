// Runs that were sent to the shared leaderboard and didn't arrive: kept in the browser, and tried again by
// themselves (src/unsent-runs.ts, src/leaderboard.ts), until there is a button for it (src/gauntlet-ui.tsx).
import { clearReports, counted, errors } from './fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { goodRun } from './gauntlet-player.ts';
import { MAX_HELD } from '../src/held-runs.ts';
import { parseUnsent } from '../src/unsent-runs.ts';
import type { SentRun } from '../src/sent-run.ts';

const KEY = 'kirbyMelee.unsentRuns';
const run = (seed: number, release = 'a'.repeat(40)): SentRun => ({ release, ship: 'talon_interceptor', seed, picks: [0], keys: 'AAAA', points: 9 });
/** When they were sent: just now. */
const AT = Date.now(), DAY = 24 * 60 * 60_000;
const saved = (...runs: object[]) => ({ [KEY]: JSON.stringify(runs) });
const inBrowser = (p: BareGame): any[] => JSON.parse(p.page.localStorage.getItem(KEY) ?? '[]');

/** The seed and name of each run sent, and what the service says to the next ones. */
let asked: [seed: number, name: string][] = [];
let answer: (seed: number, name: string) => object | Error | Promise<object>;
const down = () => new Error('offline'), taken = () => ({ taken: true });
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  clearReports();
  answer = down;
  mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (_url, init) => {
    const { seed, name } = JSON.parse(String(init!.body));
    asked.push([seed, name]);
    const said = await answer(seed, name);
    if (said instanceof Error) throw said;
    return new Response(JSON.stringify(said));
  };
});
afterEach(() => { globalThis.fetch = fetch; mock.timers.reset(); });

/** Let the answers arrive. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
const pass = async (seconds: number) => { mock.timers.tick(seconds * 1000); await settle(); };
/** The gauntlet's side of the menu. */
async function menu(browser: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved: browser });
  p.game.setMyName('Ann');
  p.game.setMode('gauntlet');
  return p;
}

test('a run is kept before it is sent, so a page closed too early loses nothing', async () => {
  const first = await menu();
  answer = () => new Promise(() => {}); // the page closes before there is one
  void first.game.gauntlet.leaderboard.send(run(1), 'Ann');
  assert.deepEqual(inBrowser(first), [{ run: run(1), name: 'Ann', at: inBrowser(first)[0].at, tries: 0 }]);
  assert.ok(Date.now() - inBrowser(first)[0].at < 60_000);
  const next = await menu(first.page.localStorage.all());
  next.game.setMyName('Bob');
  answer = taken;
  await pass(3);
  assert.deepEqual(asked, [[1, 'Ann'], [1, 'Ann']], 'by itself, under the name it was sent with');
  assert.deepEqual(inBrowser(next), []);
  assert.deepEqual(counted.filter((c) => /leaderboard/.test(c)), ['leaderboard/sent']);
  assert.ok(!next.shows('btn-resend'));
  await pass(1000);
  assert.equal(asked.length, 2);
});

test('a run whose answer got lost is done with once the service says that it has it', async () => {
  const p = await menu();
  await p.game.gauntlet.leaderboard.send(run(1), 'Ann');
  answer = () => ({ error: 'sent-before' });
  await pass(10);
  assert.deepEqual([asked.length, inBrowser(p), p.game.gauntlet.leaderboard.sending], [2, [], 'sent-before']);
});

test('after three failed tries alone, one button sends every run', async () => {
  const p = await menu(), { game } = p;
  await game.gauntlet.leaderboard.send(run(1), 'Ann');
  for (const seconds of [10, 60]) {
    await pass(seconds);
    assert.ok(!p.shows('btn-resend'));
  }
  assert.equal(asked.length, 3);
  await pass(60);
  assert.equal(asked.length, 4);
  await pass(300);
  assert.deepEqual(errors.map(({ err, tags }) => [err.message, tags]), [['A run can\'t be sent to the leaderboard', { why: 'down' }]], 'once');
  assert.match(p.text('gauntlet'), /A run you sent hasn't reached the leaderboard yet\./);
  assert.match(p.text('announcer'), /hasn't reached/);
  // Two players have their ship lists in the place of all that.
  p.game.coop.setTogether(true);
  assert.doesNotMatch(p.text('announcer'), /hasn't reached/);
  p.game.coop.setTogether(false);
  game.gauntlet.leaderboard.nextRun();
  await game.gauntlet.leaderboard.send(run(2), 'Ann');
  assert.match(p.text('gauntlet'), /2 runs you sent haven't reached/);
  assert.equal(p.all('id="btn-resend"').length, 1);
  // Pressed in vain, it stays.
  asked = [];
  game.gauntlet.resend();
  assert.match(p.html('id="btn-resend"'), /aria-disabled="true".*Sending…/);
  game.gauntlet.resend();
  await settle();
  assert.deepEqual(asked, [[1, 'Ann'], [2, 'Ann']]);
  assert.match(p.html('id="btn-resend"'), /aria-disabled="false".*Send again/);
  answer = taken;
  game.gauntlet.resend();
  await settle();
  assert.deepEqual(inBrowser(p), []);
  assert.ok(!p.shows('btn-resend'));
  assert.match(p.text('gauntlet'), /All your runs are sent/);
  game.gauntlet.leaderboard.nextRun();
  game.render();
  assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);
});

test('that all runs are sent is said for a few seconds only', async () => {
  const p = await menu(), send = async (seed: number) => {
    p.game.gauntlet.leaderboard.unsent.add(run(seed), 'Ann');
    p.game.gauntlet.leaderboard.unsent.change(run(seed), { tries: 3 });
    p.game.gauntlet.resend();
    await settle();
    assert.match(p.text('gauntlet'), /All your runs are sent/);
  };
  answer = taken;
  await send(1);
  await pass(5);
  assert.match(p.text('gauntlet'), /All your runs are sent/);
  await send(2); // said anew, for as long again
  await pass(5);
  assert.match(p.text('gauntlet'), /All your runs are sent/);
  await pass(1);
  assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);
});

test('failed tries count from one visit to the next, and it goes on trying', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 2 }));
  assert.ok(!p.shows('btn-resend'));
  await pass(3);
  assert.ok(p.shows('btn-resend'));
  await pass(59);
  assert.equal(asked.length, 1);
  answer = taken;
  await pass(1);
  assert.equal(asked.length, 2);
  assert.ok(!p.shows('btn-resend'));
});

test('a connection that is back is used at once', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 3 }));
  await pass(3);
  answer = taken;
  p.page.window.send('online');
  await pass(3);
  assert.deepEqual([asked.length, inBrowser(p)], [2, []]);
});

test('one press while a try is under way waits for it, and then sends the rest', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 3 }, { run: run(2), name: 'Ann', at: AT, tries: 3, badName: true }));
  let reply = (_: object): void => {};
  answer = () => new Promise((r) => { reply = r; });
  await pass(3);
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual(asked, [[1, 'Ann']]);
  answer = async () => { assert.ok(p.game.gauntlet.leaderboard.resending, 'until its own round is done'); return { taken: true }; };
  reply({ taken: true });
  await settle();
  assert.deepEqual(asked, [[1, 'Ann'], [2, 'Ann']]);
  assert.deepEqual([inBrowser(p), p.game.gauntlet.leaderboard.resending], [[], false]);
});

test('a refusal that goes for every run ends the round, any other does not', async () => {
  const p = await menu(saved(...[1, 2, 3].map((seed) => ({ run: run(seed), name: 'Ann', at: AT, tries: 0 }))));
  answer = (seed) => (seed === 1 ? new Error('offline') : seed === 2 ? { error: 'too-often' } : { taken: true });
  await pass(3);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2]);
  assert.deepEqual(inBrowser(p).map((u) => u.tries), [1, 1, 0]);
  answer = (seed) => (seed === 1 ? { error: 'not-a-run' } : { taken: true });
  await pass(60);
  assert.deepEqual(inBrowser(p).map((u) => [u.run.seed, u.over]), [[1, 'refused']]);
  assert.match(p.text('gauntlet'), /The leaderboard can't take a run you sent\./);
  assert.deepEqual(errors.map(({ err }) => err.message), ['The leaderboard refused a run of this game']);
});

test('a refused name waits for another, and is not tried alone', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 0 }));
  answer = (_, name) => (name === 'Ann' ? { error: 'name' } : { taken: true });
  await pass(3);
  assert.match(p.text('gauntlet'), /The leaderboard refuses the name on a run you sent\. Try another/);
  assert.ok(p.shows('unsent-name') && p.shows('btn-resend'));
  await pass(1000);
  assert.equal(asked.length, 1);
  p.game.setMyName('');
  p.game.gauntlet.resend();
  await settle();
  assert.equal(asked.length, 1);
  assert.match(p.text('gauntlet'), /Type a name first/);
  p.game.setMyName('Bob');
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual([asked.at(-1), inBrowser(p)], [[1, 'Bob'], []]);
  assert.match(p.text('gauntlet'), /All your runs are sent/);
});

test('a good name goes on every refused run at once, and those that one press doesn\'t get sent go by themselves', async () => {
  const p = await menu(saved(...[1, 2, 3, 4, 5].map((seed) => ({ run: run(seed), name: 'Rude', at: AT, tries: 0, badName: true }))));
  let left = 2;
  answer = () => (left-- > 0 ? { taken: true } : { error: 'too-often' });
  p.game.gauntlet.resend();
  await settle();
  assert.deepEqual(inBrowser(p).map((u) => [u.run.seed, u.name, u.badName]), [3, 4, 5].map((seed) => [seed, 'Ann', undefined]));
  assert.doesNotMatch(p.text('gauntlet'), /refuses the name/);
  answer = taken;
  await pass(60);
  assert.deepEqual(inBrowser(p), []);
});

test('a run that went by itself counts that try, one that the player sent does not', async () => {
  const p = await menu();
  for (const byItself of [true, false]) {
    p.game.gauntlet.leaderboard.nextRun();
    await p.game.gauntlet.leaderboard.send(run(byItself ? 1 : 2), 'Ann', byItself);
  }
  assert.deepEqual(inBrowser(p).map((u) => u.tries), [1, 0]);
});

test('a run that the leaderboard no longer takes is given up, and the player told', async () => {
  const now = 'b'.repeat(40);
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 1, tries: 0 }, { run: run(2, now), name: 'Ann', at: 1, tries: 0 }, { run: run(3), name: 'Ann', at: Date.now(), tries: 0 }));
  p.game.gauntlet.leaderboard.release = { id: now, at: Date.now() - 6 * DAY };
  await pass(3);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2, 3], 'it may have been replaced as late as six days ago');
  p.game.gauntlet.leaderboard.release = { id: now, at: Date.now() - 8 * DAY };
  await pass(60);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2, 3, 2, 3], 'the third was sent after this page was released: perhaps from a newer one');
  assert.match(p.text('gauntlet'), /A run you sent is too old for the leaderboard now\. ?OK/);
  // On the next visit too, until the player has read it. It is in nobody's way.
  const next = await menu(p.page.localStorage.all());
  assert.match(next.text('gauntlet'), /too old/);
  answer = taken;
  await pass(3);
  assert.equal(asked.length, 7);
  next.game.gauntlet.leaderboard.forgetOver();
  assert.doesNotMatch(next.text('gauntlet'), /too old|OK/);
  assert.deepEqual(inBrowser(next), []);
});

test('two tabs share the runs, and one that can save nothing still tries', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 0 }));
  p.page.localStorage.setItem(KEY, '[]'); // another tab sent it
  await pass(3);
  assert.equal(asked.length, 0);
  p.page.localStorage.setItem = () => { throw new Error('full'); };
  await p.game.gauntlet.leaderboard.send(run(2), 'Ann');
  answer = taken;
  await pass(10);
  assert.equal(asked.length, 2);
  await pass(1000);
  assert.equal(asked.length, 2);
});

test('what makes no sense in the browser\'s storage is left out', () => {
  const good = { run: run(1), name: 'Ann', at: AT, tries: 1 };
  for (const junk of [null, 'x', '{}', '[null, 4, {}]', 'null']) assert.deepEqual(parseUnsent(junk), []);
  assert.deepEqual(parseUnsent(JSON.stringify([good, { ...good, name: 5 }, { ...good, at: 'x' }, { ...good, run: { ...run(2), ship: 7 } }, { ...good, tries: 'x' }, { ...good, badName: true }])), [good, { ...good, tries: 0 }, { ...good, badName: true }]);
});

/** Each saved run, not tried yet. */
const several = (...seeds: number[]) => saved(...seeds.map((seed) => ({ run: run(seed), name: 'Ann', at: AT, tries: 0 })));

test('a service that is full is asked less and less often, however many runs wait', async () => {
  const p = await menu(several(1, 2, 3));
  answer = () => ({ error: 'full' });
  await pass(3);
  for (let i = 0; i < 60; i++) await pass(10);
  assert.equal(asked.length, 4, 'in ten minutes');
  assert.ok(p.shows('btn-resend'));
});

test('sending too often is no failure while runs get through, and waits a minute', async () => {
  const p = await menu(several(1, 2, 3, 4, 5, 6));
  let left = 2;
  answer = () => (left-- > 0 ? { taken: true } : { error: 'too-often' });
  await pass(3);
  assert.equal(asked.length, 3);
  await pass(59);
  assert.equal(asked.length, 3);
  for (let i = 0; i < 2; i++) { left = 2; await pass(60); assert.ok(!p.shows('btn-resend')); }
  assert.deepEqual([inBrowser(p), errors], [[], []]);
  // Nothing gets through at all: somebody else sends from this address.
  await p.game.gauntlet.leaderboard.send(run(7), 'Ann');
  for (let i = 0; i < 3; i++) await pass(60);
  assert.ok(p.shows('btn-resend'));
});

test('a connection that comes back during a round counts, and brings what another tab left', async () => {
  const p = await menu(several(1));
  let fail = (): void => {};
  answer = () => new Promise((_, reject) => { fail = () => reject(new Error('offline')); });
  await pass(3);
  p.page.window.send('online');
  fail();
  await settle();
  answer = taken;
  await pass(3);
  assert.equal(asked.length, 2);
  p.page.localStorage.setItem(KEY, several(2)[KEY]);
  p.page.window.send('online');
  await pass(3);
  assert.deepEqual(asked.at(-1), [2, 'Ann']);
});

test('a run is not sent twice while a round goes on, and what it is called now counts', async () => {
  const p = await menu(several(1)), board = p.game.gauntlet.leaderboard;
  let first = (_: object): void => {};
  const answers: Record<number, object> = { 1: new Promise<object>((r) => { first = r; }), 2: { taken: true } };
  answer = (seed) => answers[seed];
  board.unsent.add(run(2), 'Ann');
  await pass(3); // the first hangs
  await board.send(run(2), 'Ann');
  assert.equal(board.sending, 'taken');
  first({ taken: true });
  await settle();
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2]);
  assert.equal(board.sending, 'taken');
  // Refused under a name it no longer has.
  let refuse = (_: object): void => {};
  answers[3] = new Promise<object>((r) => { refuse = r; });
  board.nextRun();
  const sending = board.send(run(3), 'Rude');
  board.unsent.add(run(3), 'Bob');
  refuse({ error: 'name' });
  await sending;
  assert.deepEqual([board.sending, inBrowser(p)[0].name, inBrowser(p)[0].badName], ['down', 'Bob', undefined]);
  answers[3] = { taken: true };
  // Under way already: the round leaves it alone.
  answers[4] = new Promise(() => {});
  board.nextRun();
  void board.send(run(4), 'Ann');
  await pass(10);
  assert.deepEqual(asked.slice(2), [[3, 'Rude'], [4, 'Ann'], [3, 'Bob']]);
  p.page.window.send('online');
  await pass(3);
  assert.equal(asked.length, 5);
});

test('what was sent late may not count, and the player is told', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: Date.now() - 8 * DAY, tries: 3 }));
  answer = taken;
  p.game.gauntlet.resend();
  await settle();
  assert.match(p.text('gauntlet'), /An older run has reached the leaderboard, perhaps too late to count\./);
  assert.doesNotMatch(p.text('gauntlet'), /All your runs are sent/);
  assert.match(p.text('announcer'), /too late to count/);
});

test('a refused name is not blamed for the other runs', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: AT, tries: 0, badName: true }, { run: run(2), name: 'Ann', at: AT, tries: 1 }));
  assert.match(p.text('gauntlet'), /refuses the name on a run you sent/);
  assert.doesNotMatch(p.text('gauntlet'), /2 runs|reached/);
  await pass(3);
  await pass(60);
  assert.match(p.text('gauntlet'), /A run you sent hasn't reached the leaderboard yet\. The leaderboard refuses the name on a run/);
  assert.deepEqual(asked.map(([seed]) => seed), [2, 2]);
});

test('a run sent again keeps count of its tries, and of when it was first sent', async () => {
  const p = await menu(saved({ run: run(1), name: 'Ann', at: 5, tries: 2 }));
  assert.deepEqual(p.game.gauntlet.leaderboard.unsent.add(run(1), 'Bob'), { run: run(1), name: 'Bob', at: 5, tries: 2 });
});

test('a browser that stores nothing says so, and leaves alone what other tabs stored', async () => {
  const p = await goodRun(), { game, page } = p, { setItem } = page.localStorage;
  game.setMyName('Ann');
  page.localStorage.setItem = () => { throw new Error('full'); };
  game.gauntlet.send();
  await settle();
  assert.match(p.text('send-run'), /sent by itself later\. Keep this page open until then: your browser stores nothing\./);
  page.localStorage.setItem = setItem; // (there is room again)
  page.localStorage.setItem(KEY, several(9)[KEY]);
  game.gauntlet.leaderboard.unsent.remove(game.gauntlet.toSend!);
  assert.deepEqual(inBrowser(p).map((u) => u.run.seed), [9]);
});

test('the result screen says what became of its run, and has the button for older ones', async () => {
  const p = await goodRun(), { game } = p, board = game.gauntlet.leaderboard;
  game.setMyName('Ann');
  board.unsent.add(run(901), 'Ann');
  board.unsent.change(run(901), { tries: 3 });
  game.render();
  assert.ok(!p.shows('btn-resend') && p.shows('btn-send-run'), 'first things first');
  assert.doesNotMatch(p.text('announcer'), /reached/);
  answer = (seed) => (seed === 901 ? new Error('offline') : { taken: true, deletable: true });
  game.gauntlet.send();
  await settle();
  assert.match(p.text('send-run'), /^Sent! .*A run you sent hasn't reached the leaderboard yet\. ?Send again$/);
  assert.match(p.text('announcer'), /hasn't reached/);
  p.press('KeyR');
  p.tickUntil(() => game.overlay === 'replay', 600);
  assert.match(p.text('announcer'), /hasn't reached/, 'or it is read again after the replay');
  p.press('Escape');
  // Another tab sends the run on screen.
  board.sending = 'down';
  p.page.window.send('online');
  await pass(3);
  assert.equal(board.sending, 'sent-before');
});

test('after "Send again" the screen says what became of the runs', async () => {
  const stuck = { run: run(901), name: 'Ann', at: AT, tries: 3 };
  const p = await menu(saved(stuck, { ...stuck, run: run(902), tries: 0 }, { ...stuck, run: run(903), tries: 0 }));
  const again = async () => { p.game.gauntlet.resend(); await settle(); };
  answer = (seed) => (seed === 903 ? { error: 'too-often' } : { taken: true });
  await again();
  assert.match(p.text('gauntlet'), /A run is still to be sent\. It goes by itself\./);
  answer = taken;
  await pass(60); // that has gone by then, and the last run goes without a word
  assert.deepEqual(inBrowser(p), []);
  assert.doesNotMatch(p.text('gauntlet'), /to be sent|are sent/);
  // One refused, and two still to go: OK is about words that are there to read.
  const both = await menu(saved(stuck, { ...stuck, run: run(902), tries: 0 }, { ...stuck, run: run(903), tries: 0 }));
  answer = (seed) => (seed === 901 ? { error: 'not-a-run' } : new Error('offline'));
  both.game.gauntlet.resend();
  await settle();
  assert.match(both.text('gauntlet'), /can't take a run you sent\. 2 runs are still to be sent\. They go by themselves\. ?OK/);
  // One that can't be sent at all: never "sent", not after OK either.
  const q = await menu(saved(stuck));
  answer = () => ({ error: 'not-a-run' });
  q.game.gauntlet.resend();
  await settle();
  assert.match(q.text('gauntlet'), /can't take a run you sent\. ?OK/);
  q.game.gauntlet.leaderboard.forgetOver();
  assert.doesNotMatch(q.text('gauntlet'), /are sent|can't take/);
  // On the result screen, beside a run that was just sent.
  const r = await goodRun(), board = r.game.gauntlet.leaderboard;
  r.game.setMyName('Ann');
  for (const [said, words] of [[{ taken: true }, /All your runs are sent/], [{ error: 'not-a-run' }, /can't take a run you sent/]] as const) {
    board.nextRun();
    board.unsent.add(run(901), 'Ann');
    board.unsent.change(run(901), { tries: 3 });
    answer = (seed) => (seed === 901 ? said : { taken: true });
    r.game.gauntlet.send();
    await settle();
    assert.ok(r.shows('btn-resend'));
    r.game.gauntlet.resend();
    await settle();
    assert.match(r.text('send-run'), words);
    assert.match(r.text('announcer'), words);
    assert.ok(!r.shows('btn-resend'));
  }
  // The run on screen is refused itself, after failing for long. The menu says so too.
  board.forgetOver();
  board.nextRun();
  answer = down;
  r.game.gauntlet.send();
  for (const seconds of [10, 60, 60]) await pass(seconds);
  answer = () => ({ error: 'not-a-run' });
  r.game.gauntlet.resend();
  await settle();
  assert.match(r.text('send-run'), /^The leaderboard can't take this run\.$/);
  r.game.showMenu();
  assert.match(r.text('gauntlet'), /can't take a run you sent/);
  assert.doesNotMatch(r.text('gauntlet'), /are sent/);
});

test('that older runs are sent is not said beside a run that is still to go', async () => {
  const p = await goodRun(), { game } = p, board = game.gauntlet.leaderboard;
  game.setMyName('Ann');
  board.unsent.add(run(901), 'Ann');
  board.unsent.change(run(901), { tries: 3 });
  board.resume();
  answer = taken;
  await pass(3);
  answer = () => ({ error: 'full' });
  game.gauntlet.send();
  await settle();
  assert.match(p.text('send-run'), /sent by itself later\.$/);
});

test('a new name that could not be sent yet goes by itself', async () => {
  const p = await menu(saved({ run: run(1), name: 'Rude', at: AT, tries: 0, badName: true }));
  p.game.gauntlet.resend();
  await settle();
  assert.match(p.text('gauntlet'), /A run is still to be sent\. It goes by itself/);
  answer = taken;
  await pass(60);
  assert.deepEqual([asked, inBrowser(p)], [[[1, 'Ann'], [1, 'Ann']], []]);
});

test('a run that sends itself and arrives says nothing, and an older one that is stuck is called earlier', async () => {
  const p = await goodRun(), { game } = p;
  game.setMyName('Ann');
  await game.gauntlet.leaderboard.send(run(99), 'Ann');
  game.gauntlet.leaderboard.unsent.change(run(99), { tries: 3 });
  game.gauntlet.leaderboard.nextRun();
  answer = (seed) => (seed === 99 ? down() : taken());
  game.gauntlet.send(true);
  await settle();
  assert.equal(game.gauntlet.leaderboard.sending, 'taken');
  assert.match(p.text('send-run'), /^An earlier run hasn't reached the leaderboard yet\./);
});

/** A finished run with no name given, as its page leaves it behind. */
async function nameless(): Promise<{ p: BareGame; mine: SentRun }> {
  const p = await goodRun(), { game } = p;
  assert.equal(game.myName, '');
  assert.equal(asked.length, 0);
  return { p, mine: game.gauntlet.toSend! };
}
const HELD = 'kirbyMelee.heldRuns';

test('a run finished with no name is kept, and goes once one is given on the menu', async () => {
  const { p, mine } = await nameless(), { game } = p;
  answer = taken;
  game.gauntlet.nameGiven();
  await pass(3);
  assert.equal(asked.length, 0, 'still no name');
  game.setMyName('Ann');
  game.gauntlet.nameGiven();
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
  assert.equal(p.page.localStorage.getItem(HELD), null);
  game.gauntlet.nameGiven();
  await pass(1000);
  assert.equal(asked.length, 1);
});

test('leaving the settings, where the name is, sends a run that waited for one', async () => {
  const { p: { game }, mine } = await nameless();
  answer = taken;
  game.showMenu();
  game.openSidePage('settings');
  game.setMyName('Ann');
  await pass(3);
  assert.equal(asked.length, 0, 'it may be half typed');
  game.openSidePage(null);
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
});

test('held runs go as the next run starts, or with a run that is sent, and not just because the page opens', async () => {
  const { p, mine } = await nameless();
  answer = taken;
  const next = await menu(p.page.localStorage.all()); // (the name may be half of one, the page closed as it was typed)
  next.game.gauntlet.leaderboard.resume();
  await pass(1000);
  assert.equal(asked.length, 0);
  next.game.startMatch({ seed: 3 });
  await pass(3);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);

  asked = [];
  const other = await menu(p.page.localStorage.all());
  await other.game.gauntlet.leaderboard.send(run(99), 'Ann');
  await pass(10);
  assert.deepEqual(asked.map(([seed]) => seed).sort((a, b) => a - b), [mine.seed, 99].sort((a, b) => a - b));
});

test('leaving the name box with nothing held does not hurry the runs that are unsent', async () => {
  const p = await menu(), { game } = p;
  await game.gauntlet.leaderboard.send(run(1), 'Ann');
  for (let n = 0; n < 4; n++) { game.gauntlet.nameGiven(); await pass(2); }
  assert.equal(asked.length, 1, 'the next try is after ten seconds');
  await pass(2);
  assert.equal(asked.length, 2);
});

test('sending the held run on screen sends it once', async () => {
  const { p, mine } = await nameless(), { game } = p;
  answer = taken;
  game.setMyName('Ann');
  game.gauntlet.send();
  await settle();
  game.gauntlet.nameGiven();
  await pass(1000);
  assert.deepEqual(asked, [[mine.seed, 'Ann']]);
});

test('held runs are dropped after a week and by deleting, and only the newest are kept', async () => {
  const old = await menu(saved());
  old.page.localStorage.setItem(HELD, JSON.stringify([{ run: run(1), at: AT - 8 * DAY }, { run: run(2), at: AT - 6 * DAY }]));
  old.game.gauntlet.nameGiven();
  assert.deepEqual(inBrowser(old).map((u) => [u.run.seed, u.at]), [[2, AT - 6 * DAY]], 'as old as it is');
  answer = taken;
  await pass(3);
  assert.deepEqual(asked, [[2, 'Ann']]);

  const { leaderboard } = old.game.gauntlet;
  for (let seed = 1; seed <= MAX_HELD + 2; seed++) leaderboard.hold(run(seed));
  assert.deepEqual(leaderboard.held.all.map((h) => h.run.seed), Array.from({ length: MAX_HELD }, (_, i) => i + 3));
  await leaderboard.deleteSent();
  assert.deepEqual(leaderboard.held.all, []);
});

test('a held run released while others are being sent follows them shortly', async () => {
  const p = await menu(), { game } = p;
  let arrive!: (said: object) => void;
  answer = () => new Promise((resolve) => { arrive = resolve; });
  game.gauntlet.leaderboard.unsent.add(run(1), 'Ann');
  game.gauntlet.leaderboard.resume();
  await pass(3);
  game.gauntlet.leaderboard.hold(run(2));
  game.gauntlet.nameGiven();
  answer = taken;
  arrive({ taken: true });
  await settle();
  await pass(3);
  assert.deepEqual(asked.map(([seed]) => seed), [1, 2]);
});
