// The shared leaderboard on the gauntlet's screens (src/leaderboard.ts, src/gauntlet-ui.tsx), in the real game. (Its service: test/leaderboard.test.ts.)
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { openGame, words } from './bare-game.ts';
import { flyRun, goodRun, openReleased } from './gauntlet-player.ts';
import { htmlOf } from './react.ts';
import { Leaderboard, LEADERBOARD_URL, shownRuns } from '../src/leaderboard.ts';
import { asSentRun, hashOf, MARK_LENGTH, SEASON, type SentRun, type ShownRun } from '../src/sent-run.ts';

const RUN: ShownRun = { id: 3, name: 'Ann', ship: 'talon_interceptor', points: 300, won: 2, of: 8, upgrades: ['gyros'], repairs: 1, at: 5, balance: 3 };

/** What the service was asked, and the answer it gives next (an Error: it can't be reached). */
let asked: { url: string; method: string; type: string | null; body: any }[] = [];
let answer: { status?: number; body: unknown } | Error;
const { fetch } = globalThis;
beforeEach(() => {
  asked = [];
  answer = { body: { runs: [RUN] } };
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), method: init?.method ?? 'GET', type: new Request(url, init).headers.get('content-type'), body: init?.body && JSON.parse(String(init.body)) });
    assert.ok(init?.signal, 'a service that never answers is given up on');
    if (answer instanceof Error) throw answer;
    return new Response(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body), { status: answer.status ?? 200 });
  };
});
afterEach(() => { globalThis.fetch = fetch; });

/** Wait until the answer has been read, which takes a few turns of Node's loop. */
const answered = async (waiting: () => boolean) => { while (waiting()) await sleep(1); };

test('a finished run is sent once, under the name typed on the result screen', async () => {
  const p = await goodRun(), { game } = p, button = () => p.html('id="btn-send-run"');
  assert.equal(game.gauntlet.leaderboard.sending, null, 'without a name, nothing is said of it unasked');
  game.setMyName('Player 1'); // which is no name
  game.gauntlet.send();
  assert.equal(asked.length, 0);
  assert.match(p.text('send-run'), /Type a name first/);
  game.setMyName('Sean');
  answer = { status: 202, body: { taken: true } };
  game.gauntlet.send();
  assert.match(button(), /aria-disabled="true"/, 'on its way');
  assert.doesNotMatch(button(), / disabled=/, 'which would lose the focus, and the next Enter starts a run');
  assert.ok(!p.shows('run-name'), 'nobody is typing in it as the answer takes it away');
  game.gauntlet.send();
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  game.gauntlet.send();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].type, 'text/plain;charset=UTF-8', 'a browser asks first before it sends anything else, which the service refuses');
  assert.deepEqual([asked[0].url, asked[0].method, asked[0].body.name], [LEADERBOARD_URL, 'POST', 'Sean']);
  assert.deepEqual(asSentRun(asked[0].body), game.gauntlet.toSend);
  assert.match(p.text('send-run'), /^Sent! It should appear on the leaderboard within a few minutes if it makes the best 100\./);
  assert.match(p.text('announcer'), /Sent! /);
  assert.ok(!p.shows('btn-send-run') && !p.shows('run-name'));
  // A screen reader hears it once, and not with the result of a duel.
  p.press('KeyR');
  p.tickUntil(() => game.overlay === 'replay', 600);
  assert.match(p.text('announcer'), /Sent! /);
  p.press('Escape');
  p.press('Escape');
  game.setMode('duel');
  p.press('Enter');
  p.destroy(1);
  assert.equal(game.overlay, 'over');
  assert.doesNotMatch(p.text('announcer'), /Sent! /);
  // The next run has not been sent.
  game.setMode('gauntlet');
  game.startMatch({ seed: 3 });
  assert.equal(game.gauntlet.leaderboard.sending, null);
  p.destroy(0);
  assert.ok(!p.shows('send-run'), 'nothing won, nothing to send');
});

test('with a name, a finished run is sent by itself, and nothing asks the player to', async () => {
  const p = await openReleased(), { game } = p;
  game.setMyName('Sean');
  answer = { status: 202, body: { taken: true } };
  for (let seed = 1; !asked.length && seed < 12; seed++) flyRun(p, seed);
  assert.ok(game.gauntlet.run!.won, 'a run without a win stays here');
  assert.deepEqual([asked.length, asked[0].body.name], [1, 'Sean']);
  assert.deepEqual(asSentRun(asked[0].body), game.gauntlet.toSend);
  const quiet = () => {
    assert.equal(p.text('send-run'), '');
    assert.doesNotMatch(p.text('announcer'), /Sending|Sent|sent already/);
    assert.ok(!p.shows('btn-send-run') && !p.shows('run-name'));
  };
  quiet();
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  assert.equal(game.gauntlet.leaderboard.sending, 'taken');
  quiet();
  // Nor when it turns out to be there already.
  game.gauntlet.leaderboard.nextRun();
  answer = { status: 409, body: { error: 'sent-before' } };
  game.gauntlet.send(true);
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  quiet();
  // What goes wrong is said.
  game.gauntlet.leaderboard.nextRun();
  answer = new Error('offline');
  game.gauntlet.send(true);
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  assert.match(p.text('send-run'), /can't be reached/);
  assert.match(p.text('announcer'), /can't be reached/);
  // Once something has been said to go wrong, so is that the run arrived after all.
  answer = { status: 202, body: { taken: true } };
  await game.gauntlet.leaderboard.resend('Sean');
  assert.match(p.text('send-run'), /^Sent! /);
  assert.match(p.text('announcer'), /Sent! /);
  // A name the leaderboard refuses: there is the box for another, and the button.
  game.gauntlet.leaderboard.nextRun();
  answer = { status: 400, body: { error: 'name' } };
  game.gauntlet.send(true);
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  assert.ok(p.shows('btn-send-run') && p.shows('run-name'));
  answer = { status: 202, body: { taken: true } };
  game.setMyName('Bob');
  game.gauntlet.send();
  assert.ok(p.shows('btn-send-run'), 'pressed, it keeps the focus');
  await answered(() => game.gauntlet.leaderboard.sending === 'sending');
  assert.equal(asked.at(-1)!.body.name, 'Bob');
});

test('a run that was not taken says why, and can be sent again if that takes the player', async () => {
  const p = await goodRun(), { game } = p;
  game.setMyName('Sean');
  const send = async (next: typeof answer) => { answer = next; game.gauntlet.send(); await answered(() => game.gauntlet.leaderboard.sending === 'sending'); return p.text('send-run'); };
  assert.match(await send(new Error('offline')), /can't be reached/);
  assert.match(await send({ status: 502, body: '<html>Bad gateway' }), /can't be reached/);
  assert.match(await send({ status: 500, body: { error: 'something new' } }), /can't be reached/);
  assert.match(await send({ status: 429, body: { error: 'too-often' } }), /sent by itself in a minute/);
  assert.match(await send({ status: 503, body: { error: 'full' } }), /sent by itself later/);
  assert.ok(!p.shows('btn-send-run'), 'there is nothing to press for a run that goes by itself');
  assert.match(await send({ status: 400, body: { error: 'name' } }), /Try another/);
  assert.equal(asked.length, 6);
  assert.ok(p.shows('btn-send-run'));
  assert.match(await send({ status: 409, body: { error: 'sent-before' } }), /sent already/); // (the first answer may have got lost)
  assert.ok(!p.shows('btn-send-run'));
  game.gauntlet.leaderboard.nextRun();
  assert.match(await send({ status: 400, body: { error: 'not-a-run' } }), /can't take this run/);
  assert.ok(!p.shows('btn-send-run'));
});

test('an answer about the last run says nothing about the next', async () => {
  const p = await goodRun(), { game } = p;
  game.setMyName('Sean');
  answer = { body: { taken: true } };
  const sending = game.gauntlet.leaderboard.send(game.gauntlet.toSend!, 'Sean');
  assert.equal(game.gauntlet.leaderboard.sending, 'sending');
  game.startMatch({ seed: 3 });
  await sending;
  assert.equal(game.gauntlet.leaderboard.sending, null);
});

test('the list is loaded when it is looked at, and stays if it can\'t be loaded again', async () => {
  let drawn = 0;
  const board = new Leaderboard(() => { drawn++; });
  const loading = board.load();
  void board.load(); // while that one is under way
  await loading;
  assert.deepEqual(asked.map((a) => a.url), [`${LEADERBOARD_URL}?season=${SEASON}`]);
  assert.deepEqual([board.runs, board.down, drawn], [[RUN], false, 2]);
  answer = new Error('offline');
  await board.load();
  assert.deepEqual([board.runs, board.down, board.loading], [[RUN], true, false]);
  answer = { body: { error: 'season' }, status: 400 };
  const downs: boolean[] = [], other = new Leaderboard(() => { downs.push(other.down); });
  await other.load();
  assert.deepEqual([other.runs, other.down], [null, true]);
  await other.load();
  answer = { body: { runs: [] } };
  await other.load();
  assert.deepEqual(downs, [false, true, true, true, true, false], '"Try again" stays, with the focus, until there is a list');
});

test('the menu shows the list, which entries are the player\'s own, and why there is none', async () => {
  const { game } = await openGame(), { SharedRuns } = await import('../src/gauntlet-ui.tsx');
  const html = () => htmlOf(SharedRuns, { g: game, className: '' }), board = game.gauntlet.leaderboard;
  assert.equal(words(html()), 'Loading…');
  board.down = true;
  assert.match(words(html()), /can't be reached right now\. Try again/);
  board.runs = [];
  assert.match(words(html()), /Nobody is on it yet/);
  const { id, name, ...own } = RUN;
  game.setMyName(name);
  game.gauntlet.bestRuns = [own];
  board.runs = [RUN, { ...RUN, id: 4, repairs: 0 }, { ...RUN, id: 5, name: 'Bob' }, { ...RUN, id: 6, ship: 'not_yet_made' }];
  const entries = [...html().matchAll(/<li.*?<\/li>/gs)].map(([li]) => ({ own: /aria-current/.test(li), says: words(li) }));
  assert.deepEqual(entries.map((e) => e.own), [true, false, false, false]);
  assert.match(entries[0].says, /Ann Talon Interceptor/);
  assert.match(entries[3].says, /Ann A ship you don't have/);
});

test('runs sent from this browser stay the player\'s own under an earlier name', async () => {
  const { game } = await openGame(), { SharedRuns } = await import('../src/gauntlet-ui.tsx');
  const owned = () => [...htmlOf(SharedRuns, { g: game, className: '' }).matchAll(/<li.*?<\/li>/gs)].map(([li]) => /aria-current/.test(li));
  const board = game.gauntlet.leaderboard, markOfRun = async (seed: number) => (await hashOf(board.sent.secretOf({ ship: RUN.ship, seed } as SentRun).secret)).slice(0, MARK_LENGTH);
  answer = { body: { runs: [{ ...RUN, name: 'Old name', mark: await markOfRun(1) }, { ...RUN, id: 4, mark: 'f'.repeat(MARK_LENGTH) }, { ...RUN, id: 5 }] } };
  game.setMyName('New name');
  await board.load();
  assert.deepEqual(owned(), [true, false, false]);
});

test('a page that has no means to work out marks, as one not served securely, still has the list', async () => {
  const board = new Leaderboard(() => {}), { subtle } = crypto;
  board.sent.secretOf({ ship: RUN.ship, seed: 1 } as SentRun);
  Object.defineProperty(crypto, 'subtle', { value: undefined, configurable: true });
  try { await board.load(); } finally { Object.defineProperty(crypto, 'subtle', { value: subtle, configurable: true }); }
  assert.deepEqual([board.runs, board.down, board.mine.size], [[RUN], false, 0]);
});

test('each run says which balance version it was flown on, and those on older ones are dimmed', async () => {
  const { game } = await openGame(), { SharedRuns } = await import('../src/gauntlet-ui.tsx');
  const html = () => htmlOf(SharedRuns, { g: game, className: '' }), board = game.gauntlet.leaderboard;
  const entries = () => [...html().matchAll(/<li.*?<\/li>/gs)].map(([li]) => [/ class="version[^>]*>(.*?)</.exec(li)?.[1] ?? null, / older /.test(li)]);
  board.runs = [RUN, { ...RUN, id: 4, balance: 4 }, { ...RUN, id: 5, balance: null }, { ...RUN, id: 6, balance: 5 }];
  board.balance = 4;
  assert.deepEqual(entries(), [['v3', true], ['v4', true], [null, false], ['v5', false]]);
  assert.match(words(html()), /^Balance is now v5Only v5 runs/, 'this copy of the game is behind');
  board.runs = board.runs.slice(0, 3);
  assert.deepEqual(entries(), [['v3', true], ['v4', false], [null, false]]);
  assert.match(words(html()), /^Balance is now v4Only v4 runs/);
  board.runs = board.runs.slice(1);
  assert.doesNotMatch(html(), /Only v4/, 'with nothing older there is nothing to leave out');
  board.balance = null; // a copy that can't tell its own
  assert.doesNotMatch(html(), /Balance is now| older /);
  board.runs = Array.from({ length: 150 }, (_, id) => ({ ...RUN, id }));
  assert.equal(entries().length, 100, 'the service sends more, for the newest version\'s own list');
});

test('entries that make no sense are left out of the list', () => {
  assert.deepEqual(shownRuns({ runs: [null, 4, { ...RUN, name: 5 }, { ...RUN, points: -1 }, { ...RUN, upgrades: [{}] }, { ...RUN, id: '3' }, RUN, { ...RUN, balance: 'x' }] }), [RUN, { ...RUN, balance: null }]);
  for (const junk of [null, 'x', {}, { runs: 5 }]) assert.throws(() => shownRuns(junk));
});
