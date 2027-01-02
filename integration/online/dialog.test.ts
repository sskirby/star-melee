// The Play online dialog of the real Game (integration/support/bare-game.ts): what it says at each step of hosting and
// joining, and when either goes wrong; and what an invite's link does with the address. The rest is in
// dialog.<subject>.test.ts beside this: the host's room, what is reported, reloads, and getting back into a fight. The
// connection by itself is in unit/src/online/net.*.test.ts; what needs a browser (typing, focus, reloading) is in
// e2e/online/join.spec.ts.
import { counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { connection, type RoomLink } from '../../unit/src/online/room.ts';
import { FakePeer } from '../../unit/src/online/fakes/peerjs.ts';
import { NO_GAME, NetLink } from '../../src/online/net.ts';
import {
  settle,
  later,
  peer,
  conn,
  peerError,
  status,
  isError,
  address,
  goTo,
  connects,
  hostSays,
  connectionFails,
  connectionDrops,
  join,
  joining,
  hosting,
  host,
  letIn,
  LOST,
} from './dialog.set-up.ts';
import { PLAYER_2 } from '../../src/config/players.ts';

test('leaving the page while a room waits for its first guest loses something', async () => {
  const p = await hosting();
  assert.equal(p.game.leavingLoses, true);
});

const THERE = '/?join=QWRXYZ&notelemetry=1',
  GONE = '/?notelemetry=1';

/** A player who has followed an invite, and the game is trying its room. */
async function followedInvite() {
  const p = await openGame();
  goTo(THERE);
  p.game.lobby.open('QWRXYZ');
  await settle();
  return p;
}

/** The same once the join got through. */
async function playingFromInvite() {
  const p = await followedInvite();
  await letIn(p);
  return p;
}

test("an invite link's code stays in the address while its room is tried", async () => {
  const p = await followedInvite();
  assert.equal(status(p), 'Connecting to the host...');
  assert.equal(address(), THERE);
});

test("Cancel takes an invite's code out of the address", async () => {
  (await followedInvite()).game.goingOnline.leave();
  assert.equal(address(), GONE);
});

test("an invite's code leaves the address once its room is gone", async () => {
  const p = await followedInvite();
  await peerError('peer-unavailable');
  assert.ok(status(p).includes('No game with that code'), status(p));
  assert.equal(address(), GONE);
});

// The room may still be there.
test("with no way through to an invite's room, its code stays in the address for a reload to try again", async () => {
  const p = await followedInvite();
  await connectionFails('negotiation-failed');
  assert.ok(status(p).includes('direct connection'), status(p));
  assert.equal(address(), THERE);
});

test("an invite's code stays while the same room is tried again, and leaves for another", async () => {
  const p = await followedInvite();
  await join(p, 'qwrxyz');
  assert.equal(address(), THERE);
  await join(p, 'ABCDEF');
  assert.equal(address(), GONE);
});

test("hosting instead takes an invite's code out of the address", async () => {
  const p = await followedInvite();
  await host(p);
  assert.equal(p.shows('room-code'), true);
  assert.equal(address(), GONE);
});

test("an invite's code stays for as long as the game that it led to", async () => {
  await playingFromInvite();
  assert.equal(address(), THERE);
});

test("an invite's code leaves the address once the other player has left the game", async () => {
  const p = await playingFromInvite();
  conn().emit('data', { type: 'bye' });
  p.assertSays('toast', 'Your opponent left the game.');
  assert.equal(address(), GONE);
});

/** The join gets through to the room of the invite, on a link that the test holds. */
function joinGetsThrough(p: BareGame): RoomLink {
  const [link] = connection();
  p.game.lobby.connected(link as unknown as NetLink, PLAYER_2, 'QWRXYZ');
  return link;
}

// The host's room stays open: a reload gets back in.
test("a guest who loses the connection in the picker keeps the invite's code in the address", async () => {
  const p = await followedInvite(),
    link = joinGetsThrough(p);
  link.onClose();
  assert.equal(p.text('toast'), 'Lost the connection to your opponent.');
  assert.equal(address(), THERE);
});

/** Someone who watches in room ABCDEF. */
async function watching() {
  const p = await joining();
  await connects();
  await hostSays({ type: 'welcome', role: 'watch' });
  assert.equal(p.game.online!.watching, true);
  return p;
}

/** The same once the connection is lost. */
async function lostHost() {
  const p = await watching();
  await connectionDrops();
  return p;
}

/** What was asked for on the connection tried last. */
async function asked() {
  await connects();
  return conn().sent[0] as { type: string; watch?: boolean };
}

test("a spectator has the room's code in the address, so that a reload leads back", async () => {
  await watching();
  assert.equal(address(), '/?join=ABCDEF');
});

test('a spectator who loses the connection tries to get back by themself', async () => {
  const p = await lostHost();
  assert.equal(status(p), `${LOST} Connecting to the host...`);
  assert.equal(address(), '/?join=ABCDEF');
});

test('a spectator who is on their way back asks only to watch', async () => {
  await lostHost();
  assert.equal((await asked()).watch, true);
});

test('a spectator who takes the seat asks to play', async () => {
  const p = await watching();
  p.game.online!.takeSeat();
  await settle();
  assert.equal((await asked()).watch, undefined);
});

test("a guest cut off in mid-fight keeps the invite's code, also after leaving the page and coming Back", async () => {
  const p = await followedInvite(),
    { game } = p,
    link = joinGetsThrough(p);
  game.state = 'playing';
  link.onClose();
  p.leave(true);
  assert.deepEqual([game.online, game.state], [null, 'menu']);
  assert.equal(address(), THERE);
});

/** A player whose join found no way through to the host. */
async function noWayThrough() {
  const p = await joining();
  await connectionFails('negotiation-failed', 'Negotiation failed.');
  return p;
}

test('a join with no way through to the host says what to try, as an error', async () => {
  const p = await noWayThrough(),
    said = status(p);
  assert.ok(said.includes('Could not open a direct connection') && said.includes('phone hotspot'), said);
  assert.equal(isError(p), true);
});

test('a failed join leaves the box and Host a game to try again', async () => {
  const p = await noWayThrough();
  assert.equal(p.shows('btn-host') && p.shows('join-code'), true);
});

test('a join with no way through is counted, and logged with the step it failed at', async () => {
  const p = await noWayThrough();
  assert.deepEqual(counted, ['online/failed/join/connect/negotiation-failed']);
  assert.deepEqual(
    logs.map(({ line, attributes }) => [line, attributes]),
    [[status(p), { where: 'online', role: 'join', stage: 'connect', kind: 'negotiation-failed' }]],
  );
  assert.deepEqual(errors, []);
});

// What players can mend themselves goes to the logs, in the words they were told.
test('a join of a room that is not there is logged as the player was told, and is no error', async () => {
  const p = await joining();
  await peerError('peer-unavailable');
  assert.deepEqual([logs.map((l) => l.line), errors.length], [[NO_GAME], 0]);
  assert.equal(status(p), NO_GAME);
});

test("a join that fails as players can't mend is an error, each time for its own kind", async () => {
  const p = await openGame();
  p.game.lobby.open();
  for (const type of ['webrtc', 'invalid-key', 'something-new']) {
    await join(p, 'abcdef');
    await peerError(type);
  }
  assert.deepEqual(
    [logs.length, errors.map(({ err, tags }) => [err.name, tags.stage, tags.kind])],
    [
      0,
      [
        ['JoinError', 'connect', 'webrtc'],
        ['JoinError', 'connect', 'invalid-key'],
        ['JoinError', 'connect', 'something-new'],
      ],
    ],
  );
});

/** A join, with the matchmaking server answering as `server` does, that has had all its time. */
async function timedOut(t: TestContext, server = FakePeer.server) {
  t.mock.method(FakePeer, 'server', server);
  const p = await openGame();
  p.game.lobby.open();
  await join(p, 'abcdef');
  await later(p.game.config.net.connectTimeoutSeconds * 1000);
  return p;
}

const stagesAndKinds = () => errors.map(({ tags }) => [tags.stage, tags.kind]);

test('a host that takes too long to reach is logged, and is no error', async (t) => {
  await timedOut(t);
  assert.deepEqual([logs.map((l) => l.attributes.stage), errors.length], [['connect'], 0]);
});

test('a matchmaking server that does not answer is said to be that, and is an error', async (t) => {
  const p = await timedOut(t, () => {});
  assert.ok(status(p).startsWith('The matchmaking server did not answer'), status(p));
  assert.deepEqual([logs.length, stagesAndKinds()], [0, [['server', 'timeout']]]);
});

test('a matchmaking server that refuses is an error', async (t) => {
  await timedOut(t, (peer) => peer.emit('error', { type: 'server-error', message: 'full' }));
  assert.deepEqual([logs.length, stagesAndKinds()], [0, [['server', 'server-error']]]);
});

test('reaching the host takes a while: the dialog says it is still trying', async () => {
  const p = await joining();
  await later(5000);
  assert.equal(status(p), 'Connecting to the host...');
  await later(2000);
  assert.ok(status(p).startsWith('Still trying to reach the host'), status(p));
});

/** A host whose room has lost the matchmaking server. */
async function serverLost() {
  const p = await hosting(),
    room = peer();
  room.drop();
  return { p, room };
}

/** The same after it got the server back, lost it once more, and found its code taken. */
async function codeGone() {
  const { p, room } = await serverLost();
  await later(1);
  room.emit('open');
  room.drop();
  await peerError('unavailable-id');
  return p;
}

test('a host that loses the matchmaking server says that nobody can join, as an error', async () => {
  const { p } = await serverLost();
  assert.ok(status(p).includes('nobody can join right now. Reconnecting'), status(p));
  assert.equal(isError(p), true);
});

test('a host gets the matchmaking server back, with the same room', async () => {
  const { p, room } = await serverLost();
  await later(1);
  assert.equal(room.reconnects, 1);
  room.emit('open');
  assert.equal(status(p), 'Waiting for your opponent to join...');
  assert.equal(room.destroyed, false);
});

test('a host whose code is gone when it is back with the server is told, and is free to host again', async () => {
  const p = await codeGone();
  assert.ok(status(p).includes('your room code stopped working'), status(p));
  assert.deepEqual([p.shows('room-code'), p.shows('btn-host')], [false, true]);
});

test('a room lost with its code is counted', async () => {
  await codeGone();
  assert.deepEqual(counted, ['online/hosting', 'online/failed/host/server/lost']);
});

/** How many of the connections to the matchmaking server went on to call a host. */
const peersWhoCalled = () => FakePeer.made.filter((made) => made.conns.length).length;

for (const [what, typed, says] of [
  ['no code', '', 'Type the room code'],
  ['a code of three letters', 'abc', 'A room code has 6 characters.'],
]) {
  test(`${what} is not looked up, and the dialog says what a code is`, async () => {
    const p = await openGame();
    p.game.lobby.open();
    await join(p, typed);
    if (typed) assert.equal(status(p), says);
    else assert.ok(status(p).startsWith(says), status(p));
    assert.equal(isError(p), true);
    assert.equal(peersWhoCalled(), 0, 'nobody was asked');
  });
}
