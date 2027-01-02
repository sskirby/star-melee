// A page that reloads, in the Play online dialog (dialog.test.ts): a host whose copy of the game is outdated, a room that
// is opened again, and a guest who waits for an outdated host to reload.
import { counted, errors } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { FakePeer } from '../../unit/src/online/fakes/peerjs.ts';
import { takeRoomToReopen, type RoomToReopen } from '../../src/match/choices.ts';
import { NetLink } from '../../src/online/net.ts';
import {
  settle,
  later,
  conn,
  peerError,
  status,
  address,
  play,
  types,
  join,
  joining,
  hosting,
  host,
  knock,
  knocks,
  letIn,
  hello,
  fighting,
  reopened,
  reloaded,
} from './dialog.set-up.ts';

/** A host who learns from their guest that there is a newer release. */
async function outdatedHost() {
  const p = await hosting(),
    { game } = p,
    code = p.text('room-code'),
    guest = await knock();
  game.release = { id: 'old', at: 1 };
  guest.emit('data', hello(game, { release: { id: 'new', at: 2 }, config: 'x' }));
  return { p, code };
}

test('a host whose copy is outdated is asked to reload, with no Host a game to press', async () => {
  const { p } = await outdatedHost();
  assert.equal(
    status(p),
    "Your copy of the game is older than your opponent's. Reload the page for the latest version, which opens your room again with the same code.",
  );
  assert.equal(p.shows('btn-host'), false);
});

// An Enter meant for the picker must not reload the page.
test('the reload button, which came up unasked, takes no Enter', async () => {
  const { p } = await outdatedHost();
  assert.doesNotMatch(p.html('id="btn-lobby-reload"'), /autofocus/i);
});

for (const [what, typed, says] of [
  ['no code', '', 'Type the room code'],
  ['half a code', 'AB', 'A room code has 6'],
]) {
  test(`an outdated host who joins with ${what} by mistake still has the reload button`, async () => {
    const { p } = await outdatedHost();
    await join(p, typed);
    assert.ok(status(p).startsWith(says), status(p));
    assert.equal(p.shows('btn-lobby-reload'), true);
  });
}

test('the reload that an outdated host is asked for keeps the room, whatever they typed first', async () => {
  const { p, code } = await outdatedHost();
  for (const typed of ['', 'AB']) await join(p, typed);
  p.leave();
  assert.match(p.page.sessionStorage.getItem('starMelee.room')!, new RegExp(code));
});

/** A page that opens its old room again after a reload, with no answer yet from the matchmaking server. */
async function reopening() {
  const p = await openGame(),
    { game } = p;
  mock.method(FakePeer, 'server', () => {}, { times: 1 });
  game.lobby.open();
  void game.lobby.host({ code: 'QWRXYZ', token: 'secret' });
  await settle();
  return p;
}

/** The same once the server turned out to be out of reach, and Join was pressed with nothing, and half a code. */
async function serverUnreached() {
  const p = await reopening();
  await peerError('network');
  for (const typed of ['', 'AB']) await join(p, typed);
  return p;
}

/** The same once "Host a game" has got through, with nothing left of the room in the browser's memory. */
async function openAgain() {
  const p = await serverUnreached();
  p.leave();
  p.page.sessionStorage.removeItem('starMelee.room');
  await host(p);
  return p;
}

const keptRoom = (p: BareGame) => p.page.sessionStorage.getItem('starMelee.room');

test('while a room is opened again after a reload, there is nothing to press that would drop the old code', async () => {
  const p = await reopening();
  assert.equal(status(p), 'Contacting the matchmaking server...');
  assert.deepEqual([p.shows('btn-host'), p.shows('online-join')], [false, false]);
});

test("a room that can't be opened again for want of the server can be hosted once more", async () => {
  const p = await reopening();
  await peerError('network');
  assert.equal(p.shows('btn-host'), true);
});

test('another reload still goes for the old code, after the server could not be reached', async () => {
  const p = await serverUnreached();
  p.leave();
  assert.match(keptRoom(p)!, /QWRXYZ/);
});

test('hosting again goes for the old code, after the server could not be reached', async () => {
  const p = await openAgain();
  assert.equal(p.text('room-code'), 'QWRXYZ');
  assert.ok(status(p).includes('Your room is open again, with the same code'), status(p));
});

test('once the old room is open again, the next reload opens it too', async () => {
  const p = await openAgain();
  p.leave();
  assert.match(keptRoom(p)!, /QWRXYZ/);
});

/** Whoever hosts with this on the menu reloads before anybody has joined, and then a friend does. */
async function friendAfterReload(mode: 'melee' | 'gauntlet', kept = (room: RoomToReopen) => room) {
  const p = await openGame();
  p.game.setMode(mode);
  p.game.lobby.open();
  await host(p);
  p.leave();
  const again = await reopened(kept(takeRoomToReopen()!), p.page.localStorage.all());
  await later(16_000); // (nobody is expected any more)
  const guest = await knock();
  guest.emit('data', hello(again.game));
  return again;
}

test('a melee picked on the menu is still one after a reload in the room', async () => {
  assert.equal((await friendAfterReload('melee')).game.mode, 'melee');
});

test('a gauntlet for one on the menu is a duel with whoever joins, also after a reload in the room', async () => {
  assert.equal((await friendAfterReload('gauntlet')).game.mode, 'duel');
});

test('a melee picked on the menu is still one after the reload that an outdated copy needs', async () => {
  assert.equal((await friendAfterReload('melee', ({ code }) => ({ code, token: 'secret' }))).game.mode, 'melee');
});

test('after two reloads before the guest is back, the seat is still theirs', async () => {
  let p = await hosting();
  await knock('secret');
  for (const _ of ['once', 'twice']) p = await reloaded(p);
  assert.deepEqual((await knock('other')).sent[0], { type: 'welcome', role: 'watch' });
  assert.deepEqual((await knock('secret')).sent[0], { type: 'welcome', role: 'play' });
});

test('a fight stays with the old code: under a new one the host only has a room', async () => {
  const { p } = await fighting();
  p.leave();
  const room = takeRoomToReopen()!,
    again = await openGame();
  mock.method(NetLink.prototype, 'host', async () => 'FRESH', { times: 1 });
  await again.game.lobby.host(room);
  assert.deepEqual([again.game.state, again.game.lobby.code], ['menu', 'FRESH']);
});

/** The fight that the page kept for after its reload can't be loaded. */
function breakSavedFight(room: RoomToReopen): void {
  Object.assign((room.game as { match: object }).match, { n: 5, s: {} });
}

test("a host whose fight can't go on after the reload sees the room's code, and we hear of it", async () => {
  mock.method(console, 'error', () => {}, { times: 1 });
  const { p } = await fighting(),
    code = p.game.online!.code;
  p.leave();
  const room = takeRoomToReopen()!;
  breakSavedFight(room);
  const again = await reopened(room);
  assert.deepEqual([again.game.state, again.game.overlay, again.text('room-code')], ['menu', 'online', code]);
  assert.deepEqual(
    errors.map(({ tags }) => [tags.kind, tags.role]),
    [['load-match', 'host']],
  );
});

test('a host whose friend has yet to join has the same room after a reload', async () => {
  const p = await hosting(),
    code = p.text('room-code');
  p.leave();
  assert.deepEqual(takeRoomToReopen(), { code, id: p.game.onlineLog.room });
});

test('a host who has left their room has none after a reload', async () => {
  const p = await hosting();
  p.game.goingOnline.leave();
  p.leave();
  assert.equal(keptRoom(p), null);
});

test("a host's page kept for Back leaves for good", async () => {
  const { p, guest } = await fighting();
  p.leave(true);
  assert.equal(keptRoom(p), null);
  assert.deepEqual(guest.sent.at(-1), { type: 'bye' });
});

test('a host who closes the page tells the guest that they may be back', async () => {
  const { p, guest } = await fighting();
  p.leave();
  assert.deepEqual(guest.sent.at(-1), { type: 'bye', closing: true });
});

test('a host whose browser keeps nothing says goodbye for good', async () => {
  const { p, guest } = await fighting();
  mock.method(p.page.sessionStorage, 'setItem', () => {
    throw new Error('full');
  });
  p.leave();
  assert.deepEqual(guest.sent.at(-1), { type: 'bye' });
});

/** A host in a fight whose page has reloaded, and has its room again. */
async function reloadedHost() {
  const { p } = await fighting(),
    code = p.game.online!.code,
    { time } = p.game.world!;
  return { p: await reloaded(p), code, time };
}

test('a host who reloads mid-fight is back in it, waiting for the guest', async () => {
  const { p, code, time } = await reloadedHost();
  assert.deepEqual(
    [p.game.state, p.game.overlay, p.game.online!.code, p.game.world!.time],
    ['playing', null, code, time],
  );
  play(p, 0.1);
  p.assertSays('net-wait', 'Your opponent lost connection. Waiting for them to come back...');
});

test('only the guest who had the seat gets it from a host who has reloaded', async () => {
  const { p } = await reloadedHost();
  assert.deepEqual((await knock('other')).sent[0], { type: 'welcome', role: 'watch' });
  const guest = await knock('secret');
  assert.deepEqual(guest.sent[0], { type: 'welcome', role: 'play', back: true });
  guest.emit('data', hello(p.game));
  play(p, 0.1);
  p.assertSays('pause', 'Your opponent is back. Either of you can resume.');
});

test('a spectator is let into a room that is open again before the guest is, and does not get the seat', async () => {
  const p = await openAgain(),
    c = knocks();
  c.opens();
  c.asks({ watch: true });
  await settle();
  assert.deepEqual(c.sent[0], { type: 'welcome', role: 'watch' });
  assert.equal(types(c).includes('seat'), false);
  assert.equal(p.game.online!.waiting, true);
});

const OLDER_HOST =
  "The host's copy of the game is older than yours. Ask them to reload the page. You will rejoin automatically.";

/** The host says which release it has, which is older than this one. */
function olderHost({ game }: BareGame): void {
  game.release = { id: 'new', at: 2 };
  conn().emit('data', hello(game, { release: { id: 'old', at: 1 }, config: 'x' }));
}

const tries = () => FakePeer.made.length;
const patience = (p: BareGame) => p.game.lobby.pending!.net.connectTimeoutSeconds;

/** A guest who has joined a host with an outdated copy. */
async function outdatedRoom() {
  const p = await joining();
  await letIn(p);
  olderHost(p);
  return p;
}

/** The same after a first new try, while the host was not there. */
async function notThereYet() {
  const p = await outdatedRoom();
  await later(2000);
  await peerError('peer-unavailable');
  return p;
}

/** The same after a try that ran out of time, and as the next one begins. */
async function afterSlowTry() {
  const p = await notThereYet();
  await join(p, 'abcdef');
  await later(8000);
  assert.equal(p.game.lobby.pending, null);
  await later(2000);
  return p;
}

/** The same once let in again, by a host who turns out not to have updated after all. */
async function outdatedAgain() {
  const p = await afterSlowTry();
  await letIn(p);
  olderHost(p);
  return p;
}

test('a guest whose host is outdated is told that they will rejoin by themself, and keeps the code in the address', async () => {
  const p = await outdatedRoom();
  assert.equal(status(p), OLDER_HOST);
  assert.equal(p.shows('btn-host'), false);
  assert.equal(address(), '/?join=ABCDEF');
});

test("a guest tries an outdated host's room again after a moment, and soon gives up a try that hangs", async () => {
  const p = await outdatedRoom();
  assert.equal(tries(), 1);
  await later(2000);
  assert.equal(tries(), 2);
  assert.equal(patience(p), 8);
});

test('a room that is not there yet leaves the wait for the host to reload as it was', async () => {
  assert.equal(status(await notThereYet()), OLDER_HOST);
});

test('half a code leaves the wait for the host alone', async () => {
  const p = await notThereYet();
  await join(p, 'AB');
  assert.equal(status(p), `A room code has 6 characters. ${OLDER_HOST}`);
});

test('Join with the code that is waited for tries at once', async () => {
  const p = await notThereYet();
  await join(p, 'AB');
  await join(p, 'abcdef');
  assert.equal(status(p), OLDER_HOST);
  assert.equal(tries(), 3);
});

// The connection may just be a slow one.
test('after a try that ran out of time, the next one gets as long as any', async () => {
  const p = await afterSlowTry();
  assert.equal(tries(), 4);
  assert.equal(patience(p), p.game.config.net.connectTimeoutSeconds);
});

test('a guest gets back in once the host has reloaded', async () => {
  const p = await afterSlowTry();
  await letIn(p);
  assert.equal(p.shows('menu'), true);
});

test('a host who was not updated after all is waited for again', async () => {
  const p = await outdatedAgain();
  assert.equal(status(p), OLDER_HOST);
  await later(2000);
  assert.equal(tries(), 5);
});

test('Cancel ends the wait for a host to reload', async () => {
  const p = await outdatedAgain();
  await later(2000);
  p.game.goingOnline.leave();
  await later(10_000);
  assert.equal(tries(), 5);
});

/** The same once that wait was called off, and another one ran out. */
async function waitRanOut() {
  const p = await outdatedAgain(),
    { game } = p;
  await later(2000);
  game.goingOnline.leave();
  await later(10_000);
  game.goingOnline.leave({ reason: 'Older.', rejoin: 'ABCDEF' });
  game.lobby.back!.until = 0;
  await later(2000);
  await peerError('peer-unavailable');
  return p;
}

test('a wait for a host that runs out says so, and leaves the player free to host', async () => {
  const p = await waitRanOut();
  assert.ok(status(p).startsWith("Could not get back into the host's room"), status(p));
  assert.equal(p.shows('btn-host'), true);
});

test('a wait that runs out is counted, but calling one off is no join given up', async () => {
  await waitRanOut();
  assert.deepEqual(
    counted.filter((c) => !c.startsWith('online/connected')),
    ['online/failed/join/hello/newer', 'online/failed/join/hello/newer', 'online/not-reloaded'],
  );
});
