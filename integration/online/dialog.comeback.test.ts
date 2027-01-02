// Getting back into a fight after losing touch (dialog.test.ts): a host who waits for a lost guest, a guest who tries to
// get back, and one whose host's page closes.
import { counted, errors } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { FakePeer, type FakeConn } from '../../unit/src/online/fakes/peerjs.ts';
import { type StartInfo } from '../../src/online/protocol.ts';
import {
  settle,
  later,
  peer,
  conn,
  peerError,
  status,
  address,
  play,
  types,
  connects,
  connectionDrops,
  hostSays,
  joining,
  knock,
  letIn,
  hello,
  start,
  LOST,
  fighting,
} from './dialog.set-up.ts';

/** This guest's page closes, and says that it may be back. */
const pageCloses = (guest: FakeConn) => guest.emit('data', { type: 'bye', closing: true });

/** The same two seconds after the guest was lost. */
async function lostGuest() {
  const m = await fighting();
  pageCloses(m.guest);
  await later(2000);
  play(m.p, 0.1);
  return m;
}

/** The same once they have taken their seat again. */
async function guestBack() {
  const m = await lostGuest(),
    again = await knock('secret');
  again.emit('data', hello(m.game));
  play(m.p, 0.1);
  return { ...m, again };
}

/** The same once they are lost again, while the match is still paused. */
async function lostWhilePaused() {
  const m = await guestBack();
  pageCloses(m.again);
  play(m.p, 0.1);
  return m;
}

test('a host whose guest is lost mid-match sees how long it waits, and can stop waiting', async () => {
  const { p, game } = await lostGuest();
  p.assertSays('net-wait', 'Your opponent lost connection. Waiting for them to come back...');
  assert.equal(p.text('net-wait-left'), `Ending the match in ${game.config.net.rejoinSeconds - 2}`);
  assert.equal(p.shows('btn-stop-waiting'), true);
});

test("while a guest's seat is kept, a stranger only gets to watch", async () => {
  const { online } = await lostGuest();
  assert.deepEqual((await knock('other')).sent[0], { type: 'welcome', role: 'watch' });
  assert.equal(online.lostGuest, 'lost');
});

test('a guest who comes back with their token gets their seat and the match', async () => {
  const { game, online } = await lostGuest();
  await knock('other');
  const again = await knock('secret');
  assert.equal(online.lostGuest, 'back');
  again.emit('data', hello(game));
  assert.deepEqual(types(again).slice(0, 4), ['welcome', 'hello', 'name', 'part']); // (the match, with the world in it)
});

test("once the guest is back, the host's match is paused, for either to resume", async () => {
  const { p } = await guestBack();
  assert.equal(p.shows('net-wait'), false);
  p.assertSays('pause', 'Your opponent is back. Either of you can resume.');
  assert.equal(p.disabled('id="btn-resume"'), false);
});

test('a guest lost again while the match is paused leaves Resume off until they are back', async () => {
  const { p } = await lostWhilePaused();
  assert.equal(p.disabled('id="btn-resume"'), true);
  p.assertSays('net-wait', 'Your opponent lost connection');
});

test('a host can stop waiting for a guest who is lost mid-match, and keeps the room', async () => {
  const { p, online } = await lostWhilePaused();
  online.stopWaiting();
  assert.ok(status(p).startsWith('You stopped waiting for your opponent. Your room is still open'), status(p));
});

/** A guest trying to get back into a fight in room ABCDEF, for this many seconds. */
async function comingBack(seconds: number) {
  const p = await openGame();
  p.game.config.net.rejoinSeconds = seconds;
  p.game.lobby.comeBack('ABCDEF');
  await settle();
  return p;
}

/** The same once the host has turned them away, not having noticed yet that their seat is free. */
async function turnedAway() {
  const p = await comingBack(3);
  await connects();
  await hostSays({ type: 'full' });
  return p;
}

/** The same once the next try, two seconds on, has found no game. */
async function hostGone() {
  const p = await turnedAway();
  await later(2000);
  await peerError('peer-unavailable');
  return p;
}

const NOT_BACK = "Could not get back into the game. The host's game is gone.";

test('a guest getting back into a fight reads that it connects, then that it waits for the host', async () => {
  const p = await comingBack(3);
  assert.ok(status(p).includes('Connecting to the host'), status(p));
  await connects();
  assert.ok(status(p).includes('Waiting for the host to answer'), status(p));
});

// It may be let in a moment later.
test('a guest turned away while getting back tries again', async () => {
  const p = await turnedAway();
  assert.ok(status(p).includes('trying again'), status(p));
});

test('a screen reader is not read every step of every try to get back', async () => {
  assert.equal((await turnedAway()).text('announcer'), 'Lost the connection, so getting you back into the game.');
});

test('the next try goes to the same room, whatever is in the box by then', async () => {
  const p = await turnedAway();
  p.game.lobby.setJoinCode('zzzzz');
  await later(2000);
  assert.ok(status(p).includes('Connecting to the host'), status(p));
  assert.match(peer().called[0], /ABCDEF$/);
});

test('a guest whose host is gone for good hears so in the end', async () => {
  const p = await hostGone();
  assert.equal(status(p), NOT_BACK);
  assert.equal(p.text('announcer'), NOT_BACK);
});

test('a guest who could not get back is counted, and nothing is reported', async () => {
  await hostGone();
  assert.deepEqual([counted, errors], [['online/not-back/join'], []]);
});

test('closing the dialog ends the tries to get back', async () => {
  const p = await comingBack(30);
  await peerError('peer-unavailable');
  assert.ok(status(p).includes('trying again'), status(p));
  const tries = FakePeer.made.length;
  p.game.goingOnline.leave();
  await later(10_000);
  assert.equal(FakePeer.made.length, tries);
});

/** A guest in a fight. `token`: what they asked for their seat with. */
async function guestFighting() {
  const p = await joining(),
    { game } = p,
    token = await letIn(p),
    match = start(game);
  game.online!.sameGame.settled = true;
  conn().emit('data', { type: 'start', ...match, config: game.online!.sameGame.fingerprint });
  assert.deepEqual([game.state, game.overlay], ['playing', null]);
  play(p, 0.2);
  return { p, game, token: token!, match };
}

/** The same once the connection is gone, with keys still pressed that were meant for the fight. */
async function lostTouch() {
  const m = await guestFighting();
  await connectionDrops();
  m.p.press('Enter');
  m.p.press('Escape');
  play(m.p, 0.1);
  return m;
}

/** The match as the host sends it to a guest who is back: paused by them, at its start. */
const pausedMatch = (start: StartInfo) => ({
  type: 'match',
  start,
  duels: [],
  n: 0,
  p: true,
  by: 1,
  tally: [0, 0, 0],
  ended: false,
  round: 1,
  budgets: [100, 100],
});

/** The same after a first try to get back found no host, and a second got through. `again`: what that one asked with. */
async function gotBack() {
  const m = await lostTouch();
  await peerError('peer-unavailable');
  await later(2000);
  const again = await letIn(m.p, true);
  m.game.online!.sameGame.settled = true;
  conn().emit('data', pausedMatch(m.match));
  return { ...m, again };
}

test("a guest's page has a token for its seat, and the code in its address, so that a reload leads back", async () => {
  const { token } = await guestFighting();
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.equal(address(), '/?join=ABCDEF');
});

test("a guest who loses touch mid-match tries to get back by themself, and keys meant for the fight don't close the dialog", async () => {
  const { p, game } = await lostTouch();
  assert.equal(game.overlay, 'online');
  assert.equal(status(p), `${LOST} Connecting to the host...`);
});

test("a guest who can't reach the host yet is told, and tries again", async () => {
  const { p } = await lostTouch();
  await peerError('peer-unavailable');
  assert.equal(status(p), `${LOST} Could not reach the host yet, trying again...`);
  await later(2000);
  assert.ok(status(p).includes('Connecting to the host'), status(p));
});

test('a guest asks for their seat again with the same token', async () => {
  const { token, again } = await gotBack();
  assert.equal(again, token);
});

test('a guest who is back is in the fight, paused, for either to resume', async () => {
  const { p, game } = await gotBack();
  assert.deepEqual([game.state, game.overlay], ['playing', null]);
  play(p, 0.1);
  p.assertSays('pause', 'You are back in the fight. Either of you can resume.');
});

const CLOSED = "Your opponent's page closed. If that was a reload, you will rejoin automatically.";

/** The same guest once the host's page has closed. */
async function hostClosed() {
  const m = await guestFighting();
  await hostSays({ type: 'bye', closing: true });
  return m;
}

test("a guest whose host's page closes mid-fight is told that they may rejoin by themself", async () => {
  const { p } = await hostClosed();
  assert.equal(status(p), CLOSED);
  assert.equal(address(), '/?join=ABCDEF');
});

test("a guest whose host's page closed tries again with their token until the host is back", async () => {
  const { p, token } = await hostClosed();
  await later(2000);
  await peerError('peer-unavailable');
  assert.equal(status(p), CLOSED);
  await later(2000);
  assert.equal(await letIn(p, true), token);
});

/** Try after try finds no host, until this player's page gives up (15 at the most). */
async function triesInVain(p: BareGame) {
  for (let i = 0; i < 15 && p.game.lobby.back; i++) {
    await later(2000);
    await peerError('peer-unavailable');
  }
}

test("a guest whose host's page had closed for good hears so after the time that a seat is kept", async () => {
  const { p } = await hostClosed();
  await triesInVain(p);
  assert.equal(status(p), "Could not get back into the host's room. Ask them for a new code.");
});

test('a host whose page had closed for good is not counted as one who failed to reload', async () => {
  const { p } = await hostClosed();
  await triesInVain(p);
  assert.deepEqual(
    counted.filter((c) => /not-reloaded|host-closed/.test(c)),
    ['online/host-closed'],
  );
});

test("an Esc meant for the fight doesn't close what the host's closed page brings up", async () => {
  const { p } = await hostClosed();
  p.press('Escape');
  play(p, 0.1);
  assert.equal(status(p), CLOSED);
});

test("with no time to come back, a guest whose host's page closes is out of the match at once", async () => {
  const { game } = await guestFighting();
  game.config.net.rejoinSeconds = 0;
  await hostSays({ type: 'bye', closing: true });
  assert.equal(game.lobby.back, null);
  assert.ok(
    game.goingOnline.stranded!.reason.startsWith("Your opponent's page closed."),
    game.goingOnline.stranded!.reason,
  );
});

// The page closes, which may be a reload.
test('a guest who closes the page tells the host to keep the seat, and keeps the token for a reload', async () => {
  const { p, token } = await gotBack();
  p.leave();
  assert.deepEqual(conn().sent.at(-1), { type: 'bye', closing: true });
  assert.match(JSON.stringify(p.page.sessionStorage.all()), new RegExp(token));
});
