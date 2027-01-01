// The Play online dialog of the real Game (integration/support/bare-game.ts): what it says at each step of hosting and joining, and
// when either goes wrong; waiting for the next guest, or for a host who reloads; getting back into a fight after losing
// touch; and what of all that is counted and reported (unit/src/telemetry/fakes/reports.ts). The test plays the matchmaking server and
// whoever is at the other end, through the stand-in for PeerJS (unit/src/online/fakes/peerjs.ts). The connection by itself is in
// unit/src/online/net.*.test.ts; what needs a browser (typing, focus, reloading) is in e2e/online/join.spec.ts.
import { clearReports, counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Peer as PeerType } from 'peerjs';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { connection, wait, type RoomLink } from '../../unit/src/online/room.ts';
import { FakeConn, FakePeer } from '../../unit/src/online/fakes/peerjs.ts';
import { takeRoomToReopen, type RoomToReopen } from '../../src/match/choices.ts';
import { GOODBYE_MS, NO_GAME, NetLink } from '../../src/online/net.ts';
import { PROTOCOL_VERSION, type NetMessage, type StartInfo, SPECTATOR } from '../../src/online/protocol.ts';
import type { Game } from '../../src/app/main.ts';
import { newId } from '../../src/maths/util.ts';

NetLink.prototype.load = async function (this: NetLink) {
  this.onStage('library');
  return FakePeer as unknown as typeof PeerType;
};
let draws = 0;
mock.method(crypto, 'getRandomValues', (a: Uint32Array) => a.fill(++draws)); // each room code and seat token its own
mock.method(console, 'error', () => {}); // (a join that fails is written there too)
beforeEach(() => {
  FakePeer.made = [];
  clearReports();
});

/** What was set going gets done: the server answers, a join takes its next step. */
const settle = () => new Promise((r) => setImmediate(r));
/** This much time goes by. */
async function later(ms: number) {
  wait(ms);
  await settle();
}
/** The connection to the matchmaking server made last. */
const peer = () => FakePeer.made.at(-1)!;
/** This player's connection to the host, tried last. */
const conn = () => peer().conns[0];
const peerError = (type: string) => {
  peer().emit('error', { type, message: 'gone' });
  return settle();
};
const status = (p: BareGame) => p.text('online-status');
const isError = (p: BareGame) => p.html('id="online-status"').includes('text-error');
const address = () => location.pathname + location.search;
const goTo = (to: string) => history.replaceState(null, '', to);
const play = (p: BareGame, seconds: number) => p.tick(Math.round(seconds * 60));
const types = (c: { sent: unknown[] }) => (c.sent as NetMessage[]).map((m) => m.type);

/** The Join button, with this in the box. */
async function join(p: BareGame, code: string) {
  p.game.lobby.setJoinCode(code);
  p.game.lobby.submit();
  await settle();
}
/** A player with the dialog open who joins this code. */
async function joining(code = 'abcde') {
  const p = await openGame();
  p.game.lobby.open();
  await join(p, code);
  assert.equal(status(p), 'Connecting to the host...');
  return p;
}
/** A player whose room is open. */
async function hosting() {
  const p = await openGame();
  p.game.lobby.open();
  await host(p);
  assert.equal(status(p), 'Waiting for your opponent to join...');
  return p;
}
/** The Host a game button. */
async function host(p: BareGame) {
  void p.game.lobby.host();
  await settle();
}

test('leaving the page while a room waits for its first guest loses something', async () => {
  const p = await hosting();
  assert.equal(p.game.leavingLoses, true);
});

/** Someone joins this player's room. `token`: what they ask for the seat with. */
async function knock(token?: string): Promise<FakeConn> {
  const c = new FakeConn();
  peer().emit('connection', c);
  c.opens();
  c.emit('data', { type: 'ask', token });
  await settle();
  return c;
}
/** The host of the room answers, and lets this player in to play, or (`back`) to go on with their match. Returns what they asked with. */
async function letIn(p: BareGame, back = false) {
  conn().opens();
  await settle();
  const [ask] = conn().sent as { type: string; token?: string }[];
  assert.equal(ask.type, 'ask');
  conn().emit('data', { type: 'welcome', role: 'play', back });
  await settle();
  assert.ok(p.game.online);
  return ask.token;
}
const hello = (game: Game, more: object = {}) => ({
  type: 'hello',
  v: PROTOCOL_VERSION,
  config: game.online!.configHash,
  n: 0,
  ...more,
});

/** A match as the host starts it. */
function start({ config: { ships, net } }: Game): StartInfo {
  const [a, , c] = ships.map((s) => s.id),
    { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = net;
  return {
    seed: 1,
    mode: 'duel',
    ships: [a, c],
    teams: null,
    arena: { hazards: 'normal', rule: null },
    delayTicks: 6,
    hashEvery: 60,
    countdown: 0,
    tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
  };
}

/** This player in an online game (as 0 the host, 1 the guest, 2 a spectator), and the other end of the connection. */
function connected(p: BareGame, me: number, code = 'ABCDE') {
  const [link, other] = connection();
  p.game.connectOnline(link, me, code);
  return {
    link,
    says: (m: object) => {
      other.send(m as NetMessage);
      other.deliver();
    },
  };
}

test('an online message that comes out of turn is logged, once, with who got it and where their game stood', async () => {
  const p = await openGame(),
    { says } = connected(p, 1);
  for (let i = 0; i < 3; i++) says({ type: 'duel', k: 0, crew: [3, 0] });
  await settle();
  assert.deepEqual(logs, [
    {
      line: 'online message out of turn: duel',
      attributes: { message_type: 'duel', role: 'join', state: 'menu', mode: 'duel' },
    },
  ]);
});

const LOST = 'Lost the connection, so getting you back into the game.';
const THERE = '/?join=QWXYZ&notelemetry=1',
  GONE = '/?notelemetry=1';
/** A player who has followed an invite, and the game is trying its room. */
async function followedInvite() {
  const p = await openGame();
  goTo(THERE);
  p.game.lobby.open('QWXYZ');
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
  (await followedInvite()).game.leaveOnline();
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
  conn().emit('error', { type: 'negotiation-failed', message: '' });
  await settle();
  assert.ok(status(p).includes('direct connection'), status(p));
  assert.equal(address(), THERE);
});

test("an invite's code stays while the same room is tried again, and leaves for another", async () => {
  const p = await followedInvite();
  await join(p, 'qwxyz');
  assert.equal(address(), THERE);
  await join(p, 'ABCDE');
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

// The host's room stays open: a reload gets back in.
test("a guest who loses the connection in the picker keeps the invite's code in the address", async () => {
  const p = await followedInvite(),
    [link] = connection();
  p.game.lobby.connected(link as unknown as NetLink, 1, 'QWXYZ');
  link.onClose();
  assert.equal(p.text('toast'), 'Lost the connection to your opponent.');
  assert.equal(address(), THERE);
});

/** Someone who watches in room ABCDE. */
async function watching() {
  const p = await joining();
  conn().opens();
  await settle();
  conn().emit('data', { type: 'welcome', role: 'watch' });
  await settle();
  assert.equal(p.game.online!.watching, true);
  return p;
}
/** The same once the connection is lost. */
async function lostHost() {
  const p = await watching();
  conn().close();
  await settle();
  return p;
}
/** What was asked for on the connection tried last. */
async function asked() {
  conn().opens();
  await settle();
  return conn().sent[0] as { type: string; watch?: boolean };
}

test("a spectator has the room's code in the address, so that a reload leads back", async () => {
  await watching();
  assert.equal(address(), '/?join=ABCDE');
});

test('a spectator who loses the connection tries to get back by themself', async () => {
  const p = await lostHost();
  assert.equal(status(p), `${LOST} Connecting to the host...`);
  assert.equal(address(), '/?join=ABCDE');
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
    [link] = connection();
  game.lobby.connected(link as unknown as NetLink, 1, 'QWXYZ');
  game.state = 'playing';
  link.onClose();
  p.leave(true);
  assert.deepEqual([game.online, game.state], [null, 'menu']);
  assert.equal(address(), THERE);
});

/** A player whose join found no way through to the host. */
async function noWayThrough() {
  const p = await joining();
  conn().emit('error', { type: 'negotiation-failed', message: 'Negotiation failed.' });
  await settle();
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
    await join(p, 'abcde');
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
  const usual = FakePeer.server;
  t.after(() => {
    FakePeer.server = usual;
  });
  FakePeer.server = server;
  const p = await openGame();
  p.game.lobby.open();
  await join(p, 'abcde');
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

const onlineAs = ({ game }: BareGame) => game.online && (game.online.waiting ? 'waiting' : 'playing');
/** A host whose guest has just joined. `code` and `link`: what the room had. */
async function guestJoined() {
  const p = await hosting(),
    code = p.text('room-code'),
    link = p.html('id="invite-link"');
  const first = await knock();
  return { p, code, link, first };
}
/** The same with a spectator too, who plays by the host's config. */
async function alsoWatched() {
  const m = await guestJoined(),
    watcher = await knock();
  watcher.emit('data', hello(m.p.game));
  watcher.emit('data', { type: 'watch' });
  return { ...m, watcher };
}
/** The same once the guest, who had said ready, has left. */
async function guestLeft() {
  const m = await alsoWatched();
  m.p.game.picks[1].ready = true;
  m.first.emit('data', { type: 'bye' });
  return m;
}
/** The same after the next guest came, the matchmaking server was lost, and they left too. */
async function nextLeftWithoutServer() {
  const m = await guestLeft(),
    next = await knock();
  peer().drop();
  next.emit('data', { type: 'bye' });
  return m;
}
/** The same once the server came and went again, and the code was found taken. */
async function deadCode() {
  const m = await nextLeftWithoutServer();
  peer().emit('open');
  peer().drop();
  await peerError('unavailable-id');
  return m;
}

test('the invite link of a room has its code', async () => {
  const p = await hosting();
  assert.match(p.html('id="invite-link"'), new RegExp(`\\?join=${p.text('room-code')}"`));
});

test('the first to join a room plays, and the host is at the picker', async () => {
  const { p } = await guestJoined();
  assert.equal(onlineAs(p), 'playing');
  assert.equal(p.shows('menu'), true);
});

test('whoever joins a room that has its guest watches', async () => {
  assert.equal((await alsoWatched()).p.game.online!.watcherCount, 1);
});

test('when the guest leaves, the host waits in the dialog with the same code and link', async () => {
  const { p, code, link } = await guestLeft();
  assert.equal(onlineAs(p), 'waiting');
  assert.equal(
    status(p),
    'Your opponent left the game. Your room is still open: waiting for someone to join with the same code...',
  );
  assert.deepEqual([p.text('room-code'), p.html('id="invite-link"')], [code, link]);
  assert.equal(p.shows('net-info'), false);
});

test('a host who waits for the next guest is told who is still watching', async () => {
  const { p } = await guestLeft();
  assert.equal(p.text('room-watchers'), '1 person is still watching.');
  p.assertSays('announcer', '1 person is still watching.');
});

test('a spectator of a room that waits for its next guest sees nobody ready', async () => {
  const { watcher } = await guestLeft();
  const { type, waiting, picks } = watcher.sent.at(-1) as Extract<NetMessage, { type: 'view' }>;
  assert.deepEqual([type, waiting, picks.map((pick) => pick.ready)], ['view', true, [false, false]]);
});

test("whoever joins next gets the guest's seat, and plays", async () => {
  const { p } = await guestLeft(),
    next = await knock();
  assert.equal(onlineAs(p), 'playing');
  assert.equal(p.shows('menu'), true);
  assert.deepEqual(types(next).slice(0, 2), ['welcome', 'hello']);
});

test('a guest who leaves while the matchmaking server is gone leaves a host whom nobody can join until it is back', async () => {
  const { p } = await nextLeftWithoutServer();
  assert.ok(
    status(p).startsWith(
      'Your opponent left the game. Lost touch with the matchmaking server, so nobody can join right now',
    ),
    status(p),
  );
  peer().emit('open');
  assert.equal(status(p), 'Waiting for your opponent to join...');
});

test('a code that died while the host waited for the next guest is noticed, and the host is free to host again', async () => {
  const { p } = await deadCode();
  assert.ok(status(p).includes('your room code stopped working'), status(p));
  assert.equal(p.shows('btn-host'), true);
  assert.equal(onlineAs(p), null);
});

test('the spectator of a room whose code died is told goodbye', async () => {
  assert.equal(types((await deadCode()).watcher).at(-1), 'bye');
});

const copyButton = (p: BareGame) => p.html('id="btn-copy-link"');
/** A host who pressed Esc in the match as the guest left, in the same frame before, and again just after. */
async function escAsGuestLeft() {
  const p = await hosting(),
    guest = await knock();
  p.down('Escape');
  p.up('Escape');
  guest.emit('data', { type: 'bye' });
  play(p, 0.1);
  p.press('Escape');
  return p;
}

test('for a host who opened the room just now, Enter copies its link', async () => {
  assert.match(copyButton(await hosting()), /autofocus/i);
});

test('an Esc meant for the match as the guest leaves does nothing to the room, then or later', async () => {
  const p = await escAsGuestLeft();
  assert.equal(p.shows('room-code'), true);
  play(p, 1);
  assert.equal(p.shows('room-code'), true);
});

test('a room that comes up unasked, as the guest leaves, takes no Enter', async () => {
  assert.doesNotMatch(copyButton(await escAsGuestLeft()), /autofocus/i);
});

test('an Esc a moment after the guest has left closes the room', async () => {
  const p = await escAsGuestLeft();
  play(p, 1);
  p.press('Escape');
  assert.deepEqual([p.shows('menu'), p.game.online], [true, null]);
});

test('a spectator told that the seat is free joins again, with the same code', async () => {
  const p = await openGame(),
    { game } = p,
    [link, host] = connection();
  goTo('/?join=QWXYZ&notelemetry=1');
  host.send({ type: 'seat', free: true });
  host.deliver(); // already there as its session begins
  game.connectOnline(link, SPECTATOR, 'QWXYZ');
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual([game.lobby.joinCode, address()], ['QWXYZ', '/?join=QWXYZ&notelemetry=1']);
});

/** A spectator. `view`: the host's picker arrives, saying whether it waits for a player. */
async function spectating() {
  const p = await openGame(),
    { game } = p,
    { link, says } = connected(p, SPECTATOR, 'QWXYZ');
  const view = (waiting: boolean) => {
    says({
      type: 'view',
      mode: 'duel',
      arena: { hazards: 'normal', rule: null },
      menu: true,
      waiting,
      picks: game.picks.map(({ ship, budget, team }) => ({ ship, ready: false, budget, team })),
    });
    wait(100); // (it draws the host's picker only so often)
  };
  return { p, game, link, says, view };
}
const seatButton = (p: BareGame) => p.shows('btn-take-seat');
/** The same after they asked for the free seat and somebody else was quicker. */
async function tooSlow() {
  const m = await spectating();
  m.view(true);
  m.game.online!.askForSeat();
  m.says({ type: 'seat', free: false });
  return m;
}

test('a spectator has no button for a seat while there is none free', async () => {
  const { p, view } = await spectating();
  view(false);
  p.assertSays('announcer', 'when both players are ready');
  assert.equal(seatButton(p), false);
});

test('a spectator has a button for the seat once it is free', async () => {
  const { p, view } = await spectating();
  view(true);
  assert.equal(seatButton(p), true);
});

test('a spectator who was too slow for the free seat is told, and the button goes with the seat', async () => {
  const { p, view } = await tooSlow();
  assert.equal(p.text('toast'), 'Someone else is already taking that place.');
  view(false);
  assert.equal(seatButton(p), false);
});

test('a spectator can ask for a seat again, and joins as the player with the same code', async () => {
  const { p, game, link, says, view } = await tooSlow();
  view(false);
  view(true);
  game.online!.askForSeat();
  assert.equal(link.sending.filter((m) => m.includes('"sit"')).length, 2, 'both presses ask the host');
  says({ type: 'seat', free: true });
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.equal(game.lobby.joinCode, 'QWXYZ');
});

/** A host with a spectator, whose guest has left and who then pressed Cancel. `late`: someone who joined just then. */
async function cancelled() {
  const p = await hosting(),
    room = peer(),
    guest = await knock(),
    watcher = await knock();
  guest.emit('data', { type: 'bye' });
  assert.equal(p.shows('room-code'), true);
  p.game.leaveOnline();
  const stillOpen = !room.destroyed,
    late = await knock();
  return { p, room, watcher, late, stillOpen };
}

test('Cancel in a room that waits for its next guest says goodbye to the spectators, and goes to the menu', async () => {
  const { p, watcher } = await cancelled();
  assert.equal(types(watcher).at(-1), 'bye');
  assert.deepEqual([p.shows('menu'), p.game.online], [true, null]);
});

test('a cancelled room stays open until the goodbye has had time to arrive, and then closes', async () => {
  const { room, stillOpen } = await cancelled();
  assert.equal(stillOpen, true);
  await later(GOODBYE_MS);
  assert.equal(room.destroyed, true);
});

test('someone who joins just as the host cancels is not let in', async () => {
  const { p, late } = await cancelled();
  await later(GOODBYE_MS);
  assert.deepEqual([p.shows('menu'), p.game.online, late.open], [true, null, false]);
});

test('a host hears when someone could not get through, and keeps waiting (counted, not reported as an error)', async () => {
  const p = await hosting(),
    c = new FakeConn();
  peer().emit('connection', c);
  c.emit('error', { type: 'negotiation-failed', message: 'failed' }); // as when there is no route between the two networks
  await settle();
  assert.ok(
    status(p).includes('Someone tried to join, but their connection never opened') &&
      status(p).includes('Still waiting'),
    status(p),
  );
  assert.equal(p.shows('room-code'), true);
  // From the host's side a joiner who gave up looks the same as a blocked network: only counted.
  assert.deepEqual([counted, errors], [['online/hosting', 'online/knock-failed/negotiation-failed'], []]);
});

test('a second knock while the first has not opened takes the seat: the joiner who tried again is let in, not told "full"', async () => {
  const p = await hosting(),
    first = new FakeConn();
  peer().emit('connection', first); // never opens: they gave up
  const second = await knock();
  assert.ok(p.game.online);
  assert.deepEqual([first.sent, second.sent[0]], [[], { type: 'welcome', role: 'play' }]);
});

/** What this player tells the usage service of online games from here on. */
function stepsOf(p: BareGame): [string, string][] {
  const steps: [string, string][] = [];
  p.game.sendOnlineStep = (s) => {
    steps.push([s.step_name, s.step_reason]);
  };
  return steps;
}

test('a room that opens is told as a step', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  await host(p);
  assert.deepEqual(steps, [['room-opened', 'new']]);
});

test('a knock that never got through is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  const c = new FakeConn();
  peer().emit('connection', c);
  c.emit('error', { type: 'negotiation-failed', message: 'failed' });
  await settle();
  assert.deepEqual(steps, [['knock-failed', 'negotiation-failed']]);
});

test('a code that leads nowhere is told as a step', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await peerError('peer-unavailable');
  assert.deepEqual(steps, [['connecting-failed', 'connect-peer-unavailable']]);
});

test('a join that the player gave up is told as a step', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  p.game.leaveOnline();
  assert.deepEqual(steps, [['connecting-given-up', 'connect']]);
});

test('a host who gives up waiting is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  p.game.leaveOnline();
  assert.deepEqual(steps, [['connecting-given-up', 'waiting']]);
});

test('a host who leaves the room after a guest has gone is told once', async () => {
  const { p } = await guestLeft(),
    steps = stepsOf(p);
  p.game.leaveOnline();
  assert.deepEqual(steps, [['left', 'not-applicable']]);
});

test('a host whose page closes while they wait is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  p.leave();
  assert.deepEqual(steps, [['connecting-given-up', 'page-closed']]);
});

test('no code in the box is not told as a failure to connect', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  p.game.lobby.open();
  await join(p, '');
  assert.deepEqual(steps, []);
});

test('a guest who is let in is told as new', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await letIn(p);
  p.game.onlineLog.isIn(newId()); // (the host's hello says it)
  assert.deepEqual(steps, [['joined', 'new']]);
});

test('a guest whose page reloaded and who has their seat again is told as back', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await letIn(p, true);
  p.game.onlineLog.isIn(newId()); // (the host's hello says it)
  assert.deepEqual(steps, [['joined', 'came-back']]);
});

/** A guest who has lost touch, and is trying to get back in. */
async function returning(): Promise<BareGame> {
  const p = await openGame();
  p.game.lobby.comeBack('abcde');
  await settle();
  return p;
}

test('a guest who gives up getting back in is told as a step', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  p.game.leaveOnline();
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who hosts instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await host(p);
  assert.deepEqual(steps, [
    ['not-back', 'given-up'],
    ['room-opened', 'new'],
  ]);
});

test('a guest who joins another room instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'fghjk');
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who types half a code instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'fgh');
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who presses Join for the room they are getting back into has not given up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'abcde');
  await letIn(p, true);
  p.game.onlineLog.isIn(newId()); // (the host's hello says it)
  assert.deepEqual(steps, [['joined', 'came-back']]);
});

test('a guest who presses Join to get back in, in vain, is told of under the id of the room', async () => {
  const p = await returning(),
    rooms: (string | null)[] = [],
    room = newId();
  p.game.onlineLog.isIn(room);
  p.game.sendOnlineStep = (s) => {
    rooms.push(s.shared_online_room_id);
  };
  await join(p, 'abcde');
  await peerError('peer-unavailable');
  assert.deepEqual(rooms, [room]);
});

test("a spectator who can't get back in is told as one", async () => {
  const p = await openGame(),
    roles: string[] = [];
  p.game.sendOnlineStep = (s) => {
    roles.push(s.browser_role);
  };
  p.game.lobby.watched = 'ABCDE';
  p.game.lobby.comeBack('abcde');
  await settle();
  p.game.leaveOnline();
  assert.deepEqual(roles, ['spectator']);
});

test('a guest who is back in, and leaves later, did not give up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await letIn(p, true);
  p.game.leaveOnline();
  assert.deepEqual(steps, [
    ['joined', 'came-back'],
    ['left', 'not-applicable'],
  ]);
});

test("a guest who can't get back in is told as a step", async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  p.game.lobby.comeBack('abcde', 0);
  await settle();
  await peerError('peer-unavailable');
  assert.deepEqual(steps, [['not-back', 'peer-unavailable']]);
});

test('a guest on the way to another room does not tell of it as the last one', async () => {
  const p = await openGame();
  p.game.onlineLog.isIn(newId());
  p.game.lobby.open();
  await join(p, 'abcde');
  assert.equal(p.game.onlineLog.room, null);
});

for (const me of [0, 1])
  test(`a page that the browser keeps for Back tells once that player ${me} left`, async () => {
    const p = await openGame(),
      steps = stepsOf(p);
    connected(p, me);
    p.leave(true);
    assert.deepEqual(steps, [['left', 'page-closed']]);
  });

test('a page that closes in an online game says so', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  connected(p, 0);
  p.leave();
  assert.deepEqual(steps, [['left', 'page-closed']]);
});

test("a room keeps its id over a reload of the host's page", async () => {
  const p = await hosting(),
    { room } = p.game.onlineLog;
  p.leave();
  const again = await reopened(takeRoomToReopen()!);
  assert.ok(room);
  assert.equal(again.game.onlineLog.room, room);
});

test('a room that gets another code after a reload is another room', async (t) => {
  const p = await hosting(),
    { room } = p.game.onlineLog;
  p.leave();
  const kept = takeRoomToReopen() as RoomToReopen,
    again = await openGame(),
    steps = stepsOf(again);
  t.mock.method(FakePeer, 'server', (one: FakePeer) =>
    one.id!.toLowerCase().endsWith(kept.code.toLowerCase())
      ? one.emit('error', { type: 'unavailable-id', message: 'taken' })
      : one.emit('open'),
  );
  void again.game.lobby.host(kept);
  for (let i = 0; i < 40 && !steps.length; i++) await later(1000);
  assert.deepEqual(steps, [['room-opened', 'after-reload-new-code']]);
  assert.notEqual(again.game.onlineLog.room, room);
});

test('pressing Join again while a join is still trying is not giving up', async () => {
  const p = await joining();
  await join(p, 'abcde');
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual(counted, []);
});

test('Cancel while a join is still trying counts as giving up, once', async () => {
  const p = await joining();
  await join(p, 'abcde');
  p.game.leaveOnline();
  await later(30_000);
  assert.deepEqual(counted, ['online/gave-up/join/connect']);
});

for (const [what, typed, says] of [
  ['no code', '', 'Type the room code'],
  ['a code of three letters', 'abc', 'A room code has 5 letters and digits.'],
]) {
  test(`${what} is not looked up, and the dialog says what a code is`, async () => {
    const p = await openGame();
    p.game.lobby.open();
    await join(p, typed);
    if (typed) assert.equal(status(p), says);
    else assert.ok(status(p).startsWith(says), status(p));
    assert.equal(isError(p), true);
    assert.equal(FakePeer.made.filter((made) => made.conns.length).length, 0, 'nobody was asked');
  });
}

test('an error on a connection in use is reported, once for each kind, with who had it: a dropped connection in the logs', async () => {
  const p = await openGame(),
    { link } = connected(p, 0),
    [watcher] = connection();
  p.game.online!.addSpectator(watcher);
  const failing = (l: RoomLink, kind: string) => (l as RoomLink & { onError(kind: string): void }).onError(kind);
  for (let i = 0; i < 3; i++) failing(link, 'message-too-big');
  failing(watcher, 'message-too-big');
  failing(link, 'connection-closed');
  await settle();
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.name, tags.role, tags.to, tags.kind]),
    [
      ['LinkError', 'host', 'player', 'message-too-big'],
      ['LinkError', 'host', 'spectator', 'message-too-big'],
    ],
  );
  assert.deepEqual(logs, [
    {
      line: 'PeerJS error on the connection to the player: connection-closed',
      attributes: { where: 'online', role: 'host', to: 'player', kind: 'connection-closed' },
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify([logs, errors.map(({ err, tags }) => [err.message, tags])]),
    /ABCDE/,
    'the room code stays out of reports',
  );
});

test('a connection that closes after a goodbye is not counted', async () => {
  const p = await openGame(),
    { link, says } = connected(p, 1);
  says({ type: 'bye' });
  link.onClose();
  assert.equal(p.text('toast'), 'Your opponent left the game.');
  assert.deepEqual(counted, []);
});

test('a connection that closes with no goodbye is counted', async () => {
  const p = await openGame();
  connected(p, 1).link.onClose();
  assert.equal(p.text('toast'), 'Lost the connection to your opponent.');
  assert.deepEqual(counted, ['online/closed/join']);
});

test('two releases that meet are counted as a failed join and logged, no error, but not once the two have played', async () => {
  const p = await openGame(),
    { game } = p;
  const first = connected(p, 1);
  game.online!.mixed = { id: 'other', at: 0 }; // as after coming back to a match with another release
  first.says({ type: 'bye', outdated: true });
  assert.deepEqual(counted, ['online/outdated/join']);
  game.release = { id: 'this', at: 1 };
  connected(p, 1).says(hello(game, { release: { id: 'other', at: 2 }, config: 'x' }));
  connected(p, 1).says(hello(game, { release: { id: 'other', at: 0 }, config: 'x' }));
  assert.deepEqual(counted, [
    'online/outdated/join',
    'online/failed/join/hello/older',
    'online/failed/join/hello/newer',
  ]);
  await settle();
  assert.deepEqual([logs.map((l) => l.attributes.kind), errors], [['older', 'newer'], []]);
  const [older, newer] = logs.map((l) => l.line);
  assert.ok(older.startsWith("Your copy of the game is older than your opponent's. Reload"), older);
  assert.ok(newer.startsWith("The host's copy of the game is older than yours. Ask them to reload"), newer);
});

test('a world from the host that cannot be loaded is reported, for a spectator arriving and at the end of a duel', async () => {
  const p = await openGame(),
    { game } = p,
    arriving = connected(p, SPECTATOR);
  const match = { type: 'match', start: start(game), duels: [], n: 0, p: false, by: -1, tally: [0, 0, 0] };
  arriving.says({ ...match, n: 5, s: {} });
  assert.equal(p.text('toast'), 'Could not load the match from the host.');
  const { says } = connected(p, SPECTATOR);
  says(match);
  says({ type: 'over', n: 0, s: {} });
  assert.equal(p.text('toast'), 'Could not load the end of the match from the host.');
  await settle();
  assert.deepEqual(
    errors.map(({ tags }) => [tags.kind, tags.role]),
    [
      ['load-match', 'watch'],
      ['load-ending', 'watch'],
    ],
  );
});

/** A host in a fight with a guest whose seat has the token 'secret'. */
async function fighting() {
  const p = await hosting(),
    { game } = p,
    guest = await knock('secret'),
    online = game.online!;
  guest.emit('data', hello(game));
  game.picks[1].ready = true;
  online.setReady();
  assert.deepEqual([game.state, game.overlay], ['playing', null]);
  play(p, 0.5);
  return { p, game, guest, online };
}
/** The same two seconds after the guest was lost. */
async function lostGuest() {
  const m = await fighting();
  m.guest.emit('data', { type: 'bye', closing: true });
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
  m.again.emit('data', { type: 'bye', closing: true });
  play(m.p, 0.1);
  return m;
}
const resumeOff = (p: BareGame) => p.html('id="btn-resume"').includes('disabled=""');

test('a host whose guest is lost mid-match sees how long it waits, and can stop waiting', async () => {
  const { p, game } = await lostGuest();
  p.assertSays('net-wait', 'Your opponent lost connection. Waiting for them to come back...');
  assert.equal(p.text('net-wait-left'), `Ending the match in ${game.config.net.rejoinSeconds - 2}`);
  assert.equal(p.shows('btn-stop-waiting'), true);
});

test("while a guest's seat is kept, a stranger only gets to watch", async () => {
  const { online } = await lostGuest();
  assert.deepEqual((await knock('other')).sent[0], { type: 'welcome', role: 'watch' });
  assert.equal(online.absence, 'gone');
});

test('a guest who comes back with their token gets their seat and the match', async () => {
  const { game, online } = await lostGuest();
  await knock('other');
  const again = await knock('secret');
  assert.equal(online.absence, 'back');
  again.emit('data', hello(game));
  assert.deepEqual(types(again).slice(0, 4), ['welcome', 'hello', 'name', 'part']); // (the match, with the world in it)
});

test("once the guest is back, the host's match is paused, for either to resume", async () => {
  const { p } = await guestBack();
  assert.equal(p.shows('net-wait'), false);
  p.assertSays('pause', 'Your opponent is back. Either of you can resume.');
  assert.equal(resumeOff(p), false);
});

test('a guest lost again while the match is paused leaves Resume off until they are back', async () => {
  const { p } = await lostWhilePaused();
  assert.equal(resumeOff(p), true);
  p.assertSays('net-wait', 'Your opponent lost connection');
});

test('a host can stop waiting for a guest who is lost mid-match, and keeps the room', async () => {
  const { p, online } = await lostWhilePaused();
  online.stopWaiting();
  assert.ok(status(p).startsWith('You stopped waiting for your opponent. Your room is still open'), status(p));
});

/** A guest trying to get back into a fight in room ABCDE, for this many seconds. */
async function comingBack(seconds: number) {
  const p = await openGame();
  p.game.config.net.rejoinSeconds = seconds;
  p.game.lobby.comeBack('ABCDE');
  await settle();
  return p;
}
/** The same once the host has turned them away, not having noticed yet that their seat is free. */
async function turnedAway() {
  const p = await comingBack(3);
  conn().opens();
  await settle();
  conn().emit('data', { type: 'full' });
  await settle();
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
  conn().opens();
  await settle();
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
  assert.match(peer().called[0], /ABCDE$/);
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
  p.game.leaveOnline();
  await later(10_000);
  assert.equal(FakePeer.made.length, tries);
});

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
  ['half a code', 'AB', 'A room code has 5'],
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
  void game.lobby.host({ code: 'QWXYZ', token: 'secret' });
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
  assert.match(keptRoom(p)!, /QWXYZ/);
});

test('hosting again goes for the old code, after the server could not be reached', async () => {
  const p = await openAgain();
  assert.equal(p.text('room-code'), 'QWXYZ');
  assert.ok(status(p).includes('Your room is open again, with the same code'), status(p));
});

test('once the old room is open again, the next reload opens it too', async () => {
  const p = await openAgain();
  p.leave();
  assert.match(keptRoom(p)!, /QWXYZ/);
});

/** The page that opens this room again after a reload. `saved`: what the browser remembers. */
async function reopened(room: RoomToReopen, saved: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved });
  p.game.lobby.open();
  void p.game.lobby.host(room);
  await settle();
  return p;
}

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
  for (const _ of ['once', 'twice']) {
    p.leave();
    p = await reopened(takeRoomToReopen()!);
  }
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

test("a host whose fight can't go on after the reload sees the room's code, and we hear of it", async () => {
  mock.method(console, 'error', () => {}, { times: 1 });
  const { p } = await fighting(),
    code = p.game.online!.code;
  p.leave();
  const room = takeRoomToReopen()!;
  Object.assign((room.game as { match: object }).match, { n: 5, s: {} });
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
  p.game.leaveOnline();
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
  p.leave();
  return { p: await reopened(takeRoomToReopen()!), code, time };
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
    c = new FakeConn();
  peer().emit('connection', c);
  c.opens();
  c.emit('data', { type: 'ask', watch: true });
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
  await join(p, 'abcde');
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
  assert.equal(address(), '/?join=ABCDE');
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
  assert.equal(status(p), `A room code has 5 letters and digits. ${OLDER_HOST}`);
});

test('Join with the code that is waited for tries at once', async () => {
  const p = await notThereYet();
  await join(p, 'AB');
  await join(p, 'abcde');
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
  p.game.leaveOnline();
  await later(10_000);
  assert.equal(tries(), 5);
});

/** The same once that wait was called off, and another one ran out. */
async function waitRanOut() {
  const p = await outdatedAgain(),
    { game } = p;
  await later(2000);
  game.leaveOnline();
  await later(10_000);
  game.leaveOnline({ reason: 'Older.', rejoin: 'ABCDE' });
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

/** A guest in a fight. `token`: what they asked for their seat with. */
async function guestFighting() {
  const p = await joining(),
    { game } = p,
    token = await letIn(p),
    match = start(game);
  game.online!.settled = true;
  conn().emit('data', { type: 'start', ...match, config: game.online!.configHash });
  assert.deepEqual([game.state, game.overlay], ['playing', null]);
  play(p, 0.2);
  return { p, game, token: token!, match };
}
/** The same once the connection is gone, with keys still pressed that were meant for the fight. */
async function lostTouch() {
  const m = await guestFighting();
  conn().close();
  await settle();
  m.p.press('Enter');
  m.p.press('Escape');
  play(m.p, 0.1);
  return m;
}
/** The same after a first try to get back found no host, and a second got through. `again`: what that one asked with. */
async function gotBack() {
  const m = await lostTouch();
  await peerError('peer-unavailable');
  await later(2000);
  const again = await letIn(m.p, true);
  m.game.online!.settled = true;
  conn().emit('data', {
    type: 'match',
    start: m.match,
    duels: [],
    n: 0,
    p: true,
    by: 1,
    tally: [0, 0, 0],
    ended: false,
    round: 1,
    budgets: [100, 100],
  });
  return { ...m, again };
}

test("a guest's page has a token for its seat, and the code in its address, so that a reload leads back", async () => {
  const { token } = await guestFighting();
  assert.match(token, /^[0-9a-f]{32}$/);
  assert.equal(address(), '/?join=ABCDE');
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
  conn().emit('data', { type: 'bye', closing: true });
  await settle();
  return m;
}

test("a guest whose host's page closes mid-fight is told that they may rejoin by themself", async () => {
  const { p } = await hostClosed();
  assert.equal(status(p), CLOSED);
  assert.equal(address(), '/?join=ABCDE');
});

test("a guest whose host's page closed tries again with their token until the host is back", async () => {
  const { p, token } = await hostClosed();
  await later(2000);
  await peerError('peer-unavailable');
  assert.equal(status(p), CLOSED);
  await later(2000);
  assert.equal(await letIn(p, true), token);
});

test("a guest whose host's page had closed for good hears so after the time that a seat is kept", async () => {
  const { p } = await hostClosed();
  for (let i = 0; i < 15 && p.game.lobby.back; i++) {
    await later(2000);
    await peerError('peer-unavailable');
  }
  assert.equal(status(p), "Could not get back into the host's room. Ask them for a new code.");
});

test('a host whose page had closed for good is not counted as one who failed to reload', async () => {
  const { p } = await hostClosed();
  for (let i = 0; i < 15 && p.game.lobby.back; i++) {
    await later(2000);
    await peerError('peer-unavailable');
  }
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
  conn().emit('data', { type: 'bye', closing: true });
  await settle();
  assert.equal(game.lobby.back, null);
  assert.ok(game.parted!.reason.startsWith("Your opponent's page closed."), game.parted!.reason);
});

// The page closes, which may be a reload.
test('a guest who closes the page tells the host to keep the seat, and keeps the token for a reload', async () => {
  const { p, token } = await gotBack();
  p.leave();
  assert.deepEqual(conn().sent.at(-1), { type: 'bye', closing: true });
  assert.match(JSON.stringify(p.page.sessionStorage.all()), new RegExp(token));
});
