// The Play online dialog of the real Game (test/bare-game.ts): what it says at each step of hosting and joining, and
// when either goes wrong; waiting for the next guest, or for a host who reloads; getting back into a fight after losing
// touch; and what of all that is counted and reported (test/fakes/reports.ts). The test plays the matchmaking server and
// whoever is at the other end, through the stand-in for PeerJS (test/fakes/peerjs.ts). The connection by itself is in
// test/online-join.test.ts; what needs a browser (typing, focus, reloading) is in e2e/online-join.spec.ts.
import { clearReports, counted, errors, logs, sentry } from './fakes/reports.ts'; // (first: see there)
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Peer as PeerType } from 'peerjs';
import { openGame, type BareGame } from './bare-game.ts';
import { connection, wait, type RoomLink } from './room.ts';
import { FakeConn, FakePeer } from './fakes/peerjs.ts';
import { GOODBYE_MS, NO_GAME, NetLink, SPECTATOR } from '../src/net.ts';
import { PROTOCOL_VERSION, type NetMessage, type StartInfo } from '../src/protocol.ts';
import type { Game } from '../src/main.ts';

NetLink.prototype.load = async function (this: NetLink) { this.onStage('library'); return FakePeer as unknown as typeof PeerType; };
let draws = 0;
mock.method(crypto, 'getRandomValues', (a: Uint32Array) => a.fill(++draws)); // each room code and seat token its own
mock.method(console, 'error', () => {}); // (a join that fails is written there too)
beforeEach(() => { FakePeer.made = []; clearReports(); });

/** What was set going gets done: the server answers, a join takes its next step. */
const settle = () => new Promise((r) => setImmediate(r));
/** This much time goes by. */
async function later(ms: number) { wait(ms); await settle(); }
/** The connection to the matchmaking server made last. */
const peer = () => FakePeer.made.at(-1)!;
/** This player's connection to the host, tried last. */
const conn = () => peer().conns[0];
const peerError = (type: string) => { peer().emit('error', { type, message: 'gone' }); return settle(); };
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
async function host(p: BareGame) { void p.game.lobby.host(); await settle(); }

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
const hello = (game: Game, more: object = {}) => ({ type: 'hello', v: PROTOCOL_VERSION, config: game.online!.configHash, n: 0, ...more });

/** A match as the host starts it. */
function start({ config: { ships, net } }: Game, mode: 'duel' | 'team' = 'duel'): StartInfo {
  const [a, b, c, d] = ships.map((s) => s.id), { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds } = net;
  return {
    seed: 1, mode, ships: [a, c], teams: mode === 'team' ? [[a, b], [c, d]] : null, hazards: 'normal', delayTicks: 6, hashEvery: 60, countdown: 0,
    tune: { adaptiveDelay, minInputDelayMs, maxInputDelayMs, delayMarginMs, delayWindowSeconds },
  };
}

/** This player in an online game (as 0 the host, 1 the guest, 2 a spectator), and the other end of the connection. */
function connected(p: BareGame, me: number, code = 'ABCDE') {
  const [link, other] = connection();
  p.game.connectOnline(link, me, code);
  return { link, says: (m: object) => { other.send(m as NetMessage); other.deliver(); } };
}

test('an online message that comes out of turn is logged, once, also before Sentry has loaded, with who got it and where their game stood', async () => {
  const p = await openGame(), { says } = connected(p, 1);
  for (let i = 0; i < 3; i++) says({ type: 'duel', k: 0, crew: [3, 0] });
  assert.equal(sentry.loaded, false); // (so this test comes first)
  await settle();
  assert.deepEqual(logs, [{ line: 'online message out of turn: duel', attributes: { message_type: 'duel', role: 'join', state: 'menu', mode: 'duel' } }]);
});

test('an invite link\'s code leaves the address once its room is gone or the player turned away from it, and not before', async () => {
  const p = await openGame(), { game } = p, there = '/?join=QWXYZ&notelemetry=1', gone = '/?notelemetry=1';
  const openInvite = async () => {
    goTo(there);
    game.lobby.open('QWXYZ');
    await settle();
    assert.equal(status(p), 'Connecting to the host...');
    assert.equal(address(), there, 'while it is trying');
  };

  await openInvite();
  game.leaveOnline(); // Cancel
  assert.equal(address(), gone, 'cancelled');

  await openInvite();
  await peerError('peer-unavailable');
  assert.match(status(p), /No game with that code/);
  assert.equal(address(), gone, 'the room is gone');

  // The room may still be there: a reload tries again.
  await openInvite();
  conn().emit('error', { type: 'negotiation-failed', message: '' });
  await settle();
  assert.match(status(p), /direct connection/);
  assert.equal(address(), there, 'no way through');

  await openInvite();
  await join(p, 'qwxyz');
  assert.equal(address(), there, 'the same room tried again');
  await join(p, 'ABCDE');
  assert.equal(address(), gone, 'another room tried instead');

  await openInvite();
  await host(p);
  assert.equal(p.shows('room-code'), true);
  assert.equal(address(), gone, 'hosting instead');

  // The join gets through: the code stays for as long as the game lasts.
  await openInvite();
  await letIn(p);
  assert.equal(address(), there, 'playing');
  conn().emit('data', { type: 'bye' });
  assert.match(p.text('toast'), /Your opponent left the game\./);
  assert.equal(address(), gone, 'the game is over');

  // A guest or a spectator who loses the connection gets back in by reloading: the host's room stays open.
  for (const [me, told] of [[1, 'Lost the connection to your opponent.'], [SPECTATOR, 'Lost the connection to the host.']] as const) {
    await openInvite();
    const [link] = connection();
    game.lobby.connected(link as unknown as NetLink, me, 'QWXYZ');
    link.onClose();
    assert.equal(p.text('toast'), told);
    assert.equal(address(), there, 'cut off');
  }
  // With the fight still on screen too, also if they leave the page from there and come Back.
  await openInvite();
  const [link] = connection();
  game.lobby.connected(link as unknown as NetLink, 1, 'QWXYZ');
  game.state = 'playing';
  link.onClose();
  p.leave(true);
  assert.deepEqual([game.online, game.state], [null, 'menu']);
  assert.equal(address(), there, 'cut off mid-fight');
});

test('a join that fails says what to try, is logged with the step it failed at, and leaves the box and Host a game to try again', async () => {
  const p = await joining();
  conn().emit('error', { type: 'negotiation-failed', message: 'Negotiation failed.' });
  await settle();
  assert.match(status(p), /Could not open a direct connection.*phone hotspot/);
  assert.equal(isError(p), true);
  assert.equal(p.shows('btn-host') && p.shows('join-code'), true);
  assert.deepEqual(counted, ['online/failed/join/connect/negotiation-failed']);
  assert.deepEqual(logs.map(({ line, attributes }) => [line, attributes]), [[status(p), { where: 'online', role: 'join', stage: 'connect', kind: 'negotiation-failed' }]]);
  assert.deepEqual(errors, []);
});

test('a failed join is an error only if players can\'t mend it themselves; the others are in the logs, in the words they were told', async () => {
  const p = await joining();
  await peerError('peer-unavailable');
  assert.deepEqual([logs.map((l) => l.line), errors.length], [[NO_GAME], 0]);
  assert.equal(status(p), NO_GAME);
  for (const type of ['webrtc', 'invalid-key', 'something-new']) {
    await join(p, 'abcde');
    await peerError(type);
  }
  assert.deepEqual([logs.length, errors.map(({ err, tags }) => [err.name, tags.stage, tags.kind])], [1, [
    ['JoinError', 'connect', 'webrtc'], ['JoinError', 'connect', 'invalid-key'], ['JoinError', 'connect', 'something-new'],
  ]]);
});

test('a host that takes too long to reach is logged; a matchmaking server that does is an error, as is one that refuses', async (t) => {
  const { server } = FakePeer;
  t.after(() => { FakePeer.server = server; });
  const p = await joining();
  await later(p.game.config.net.connectTimeoutSeconds * 1000);
  assert.deepEqual([logs.map((l) => l.attributes.stage), errors.length], [['connect'], 0]);
  FakePeer.server = () => {};
  await join(p, 'abcde');
  await later(p.game.config.net.connectTimeoutSeconds * 1000);
  assert.match(status(p), /^The matchmaking server did not answer/);
  FakePeer.server = (peer) => peer.emit('error', { type: 'server-error', message: 'full' });
  await join(p, 'abcde');
  assert.deepEqual([logs.length, errors.map(({ tags }) => [tags.stage, tags.kind])], [1, [['server', 'timeout'], ['server', 'server-error']]]);
});

test('reaching the host takes a while: the dialog says it is still trying', async () => {
  const p = await joining();
  await later(5000);
  assert.equal(status(p), 'Connecting to the host...');
  await later(2000);
  assert.match(status(p), /^Still trying to reach the host/);
});

test('a host that loses the matchmaking server says nobody can join, then that it is back, or that its code is gone', async () => {
  const p = await hosting(), room = peer();
  room.drop();
  assert.match(status(p), /nobody can join right now. Reconnecting/);
  assert.equal(isError(p), true);
  await later(1);
  assert.equal(room.reconnects, 1);
  room.emit('open');
  assert.equal(status(p), 'Waiting for your opponent to join...');
  assert.equal(room.destroyed, false, 'still the same room');

  room.drop();
  await peerError('unavailable-id');
  assert.match(status(p), /your room code stopped working/);
  assert.deepEqual([p.shows('room-code'), p.shows('btn-host')], [false, true], 'free to host again');
  assert.deepEqual(counted, ['online/hosting', 'online/failed/host/server/lost']);
});

test('when the guest leaves, the host waits in the dialog with the same code, and whoever joins next plays; a dead code is noticed', async () => {
  const p = await hosting(), { game } = p;
  const code = p.text('room-code'), link = p.html('id="invite-link"');
  assert.match(link, new RegExp(`\\?join=${code}"`));
  const online = () => game.online && (game.online.waiting ? 'waiting' : 'playing');
  const first = await knock();
  assert.equal(online(), 'playing');
  assert.equal(p.shows('menu'), true);
  // A spectator too, playing by the host's config.
  const watcher = await knock();
  watcher.emit('data', hello(game));
  watcher.emit('data', { type: 'watch' });
  assert.equal(game.online!.watcherCount, 1);

  game.picks[1].ready = true;
  first.emit('data', { type: 'bye' });
  assert.equal(online(), 'waiting');
  assert.equal(status(p), 'Your opponent left the game. Your room is still open: waiting for someone to join with the same code...');
  assert.deepEqual([p.text('room-code'), p.html('id="invite-link"')], [code, link]);
  assert.equal(p.text('room-watchers'), '1 person is still watching.');
  assert.match(p.text('announcer'), /1 person is still watching\./);
  assert.equal(p.shows('net-info'), false);
  const { type, waiting, picks } = watcher.sent.at(-1) as Extract<NetMessage, { type: 'view' }>;
  assert.deepEqual([type, waiting, picks.map((pick) => pick.ready)], ['view', true, [false, false]], 'the spectator sees nobody ready');

  // The next guest gets the seat.
  const next = await knock();
  assert.equal(online(), 'playing');
  assert.equal(p.shows('menu'), true);
  assert.deepEqual(types(next).slice(0, 2), ['welcome', 'hello']);

  // The matchmaking server goes during the game, so nobody can join once this guest has left too.
  peer().drop();
  next.emit('data', { type: 'bye' });
  assert.match(status(p), /^Your opponent left the game\. Lost touch with the matchmaking server, so nobody can join right now/);
  peer().emit('open');
  assert.equal(status(p), 'Waiting for your opponent to join...');
  peer().drop();
  await peerError('unavailable-id');
  assert.match(status(p), /your room code stopped working/);
  assert.equal(p.shows('btn-host'), true, 'free to host again');
  assert.equal(online(), null);
  assert.equal(types(watcher).at(-1), 'bye', 'the spectator is told');
});

test('an Esc meant for the match as the guest leaves does nothing to the room, and no button is ready for an Enter; an Esc a moment later closes it', async () => {
  const p = await hosting(), { game } = p, copy = () => p.html('id="btn-copy-link"');
  assert.match(copy(), /autofocus/i, 'for one who opened the room just now, Enter copies its link');
  const guest = await knock();
  p.down('Escape'); // in the same frame, before...
  p.up('Escape');
  guest.emit('data', { type: 'bye' });
  play(p, 0.1);
  p.press('Escape'); // ...and just after
  assert.equal(p.shows('room-code'), true);
  assert.doesNotMatch(copy(), /autofocus/i, 'one that comes up unasked takes no Enter');
  play(p, 1);
  assert.equal(p.shows('room-code'), true, 'an Esc is not kept for later');
  p.press('Escape');
  assert.deepEqual([p.shows('menu'), game.online], [true, null]);
});

test('a spectator told that the seat is free joins again, with the same code', async () => {
  const p = await openGame(), { game } = p, [link, host] = connection();
  goTo('/?join=QWXYZ&notelemetry=1');
  host.send({ type: 'seat', free: true });
  host.deliver(); // already there as its session begins
  game.connectOnline(link, SPECTATOR, 'QWXYZ');
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual([game.lobby.joinCode, address()], ['QWXYZ', '/?join=QWXYZ&notelemetry=1']);
});

test('a spectator has a button for the free seat only while there is one, and pressing it joins again as the player', async () => {
  const p = await openGame(), { game } = p, { link, says } = connected(p, SPECTATOR, 'QWXYZ');
  const view = (waiting: boolean) => {
    says({ type: 'view', mode: 'duel', hazards: 'normal', menu: true, waiting, picks: game.picks.map(({ ship, budget, team }) => ({ ship, ready: false, budget, team })) });
    wait(100); // (it draws the host's picker only so often)
  };
  const button = () => p.shows('btn-take-seat'), asked = () => link.sending.filter((m) => m.includes('"sit"')).length;
  view(false);
  assert.match(p.text('menu'), /when both players are ready/);
  assert.equal(button(), false);
  view(true);
  assert.equal(button(), true);
  // Someone else was quicker: still watching.
  game.online!.askForSeat();
  says({ type: 'seat', free: false });
  assert.equal(p.text('toast'), 'Someone else is already taking that place.');
  view(false);
  assert.equal(button(), false);
  view(true);
  game.online!.askForSeat();
  assert.equal(asked(), 2, 'both presses ask the host');
  says({ type: 'seat', free: true });
  await settle();
  assert.equal(status(p), 'Connecting to the host...');
  assert.equal(game.lobby.joinCode, 'QWXYZ');
});

test('Cancel closes a room that was waiting for its next guest, saying goodbye to the spectators first', async () => {
  const p = await hosting(), room = peer(), guest = await knock(), watcher = await knock();
  guest.emit('data', { type: 'bye' });
  assert.equal(p.shows('room-code'), true);
  p.game.leaveOnline();
  assert.equal(room.destroyed, false, 'open until the goodbye has had time to arrive');
  const late = await knock(); // someone joins just as the host cancels
  assert.equal(types(watcher).at(-1), 'bye');
  assert.deepEqual([p.shows('menu'), p.game.online], [true, null]);
  await later(GOODBYE_MS);
  assert.equal(room.destroyed, true);
  assert.deepEqual([p.shows('menu'), p.game.online, late.open], [true, null, false]);
});

test('a host hears when someone could not get through, and keeps waiting (counted, not reported as an error)', async () => {
  const p = await hosting(), c = new FakeConn();
  peer().emit('connection', c);
  c.emit('error', { type: 'negotiation-failed', message: 'failed' }); // as when there is no route between the two networks
  await settle();
  assert.match(status(p), /Someone tried to join, but their connection never opened.*Still waiting/);
  assert.equal(p.shows('room-code'), true);
  // From the host's side a joiner who gave up looks the same as a blocked network: only counted.
  assert.deepEqual([counted, errors], [['online/hosting', 'online/knock-failed/negotiation-failed'], []]);
});

test('a second knock while the first has not opened takes the seat: the joiner who tried again is let in, not told "full"', async () => {
  const p = await hosting(), first = new FakeConn();
  peer().emit('connection', first); // never opens: they gave up
  const second = await knock();
  assert.ok(p.game.online);
  assert.deepEqual([first.sent, second.sent[0]], [[], { type: 'welcome', role: 'play' }]);
});

test('Cancel while a join is still trying counts as giving up; pressing Join again does not', async () => {
  const p = await joining();
  await join(p, 'abcde');
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual(counted, []);
  p.game.leaveOnline();
  await later(30_000);
  assert.deepEqual(counted, ['online/gave-up/join/connect']);
});

test('a code of the wrong length is not looked up', async () => {
  const p = await openGame();
  p.game.lobby.open();
  for (const [typed, says] of [['', /^Type the room code/], ['abc', /^A room code has 5 letters and digits\.$/]] as const) {
    await join(p, typed);
    assert.match(status(p), says);
    assert.equal(isError(p), true);
  }
  assert.equal(FakePeer.made.filter((made) => made.conns.length).length, 0, 'nobody was asked');
});

test('an error on a connection in use is reported, once for each kind, with who had it: a dropped connection in the logs', async () => {
  const p = await openGame(), { link } = connected(p, 0), [watcher] = connection();
  p.game.online!.addSpectator(watcher);
  const failing = (l: RoomLink, kind: string) => (l as RoomLink & { onError(kind: string): void }).onError(kind);
  for (let i = 0; i < 3; i++) failing(link, 'message-too-big');
  failing(watcher, 'message-too-big');
  failing(link, 'connection-closed');
  await settle();
  assert.deepEqual(errors.map(({ err, tags }) => [err.name, tags.role, tags.to, tags.kind]), [
    ['LinkError', 'host', 'player', 'message-too-big'], ['LinkError', 'host', 'spectator', 'message-too-big'],
  ]);
  assert.deepEqual(logs, [{ line: 'PeerJS error on the connection to the player: connection-closed', attributes: { where: 'online', role: 'host', to: 'player', kind: 'connection-closed' } }]);
  assert.doesNotMatch(JSON.stringify([logs, errors.map(({ err, tags }) => [err.message, tags])]), /ABCDE/, 'the room code stays out of reports');
});

test('a connection that closes with no goodbye is counted; one after a goodbye is not', async () => {
  const p = await openGame(), { link, says } = connected(p, 1);
  says({ type: 'bye' });
  link.onClose();
  assert.equal(p.text('toast'), 'Your opponent left the game.');
  connected(p, 1).link.onClose();
  assert.equal(p.text('toast'), 'Lost the connection to your opponent.');
  assert.deepEqual(counted, ['online/closed/join']);
});

test('two releases that meet are counted as a failed join and logged, no error, but not once the two have played', async () => {
  const p = await openGame(), { game } = p;
  const first = connected(p, 1);
  game.online!.mixed = { id: 'other', at: 0 }; // as after coming back to a match with another release
  first.says({ type: 'bye', outdated: true });
  assert.deepEqual(counted, ['online/outdated/join']);
  game.release = { id: 'this', at: 1 };
  connected(p, 1).says(hello(game, { release: { id: 'other', at: 2 }, config: 'x' }));
  connected(p, 1).says(hello(game, { release: { id: 'other', at: 0 }, config: 'x' }));
  assert.deepEqual(counted, ['online/outdated/join', 'online/failed/join/hello/older', 'online/failed/join/hello/newer']);
  await settle();
  assert.deepEqual([logs.map((l) => l.attributes.kind), errors], [['older', 'newer'], []]);
  assert.match(logs[0].line, /^Your copy of the game is older than your opponent's\. Reload/);
  assert.match(logs[1].line, /^The host's copy of the game is older than yours\. Ask them to reload/);
});

test('a world from the host that cannot be loaded is reported, for a spectator arriving and at the end of a duel', async () => {
  const p = await openGame(), { game } = p, arriving = connected(p, SPECTATOR);
  const match = { type: 'match', start: start(game), duels: [], n: 0, p: false, by: -1, tally: [0, 0, 0] };
  arriving.says({ ...match, n: 5, s: {} });
  assert.equal(p.text('toast'), 'Could not load the match from the host.');
  const { says } = connected(p, SPECTATOR);
  says(match);
  says({ type: 'over', n: 0, s: {} });
  assert.equal(p.text('toast'), 'Could not load the end of the match from the host.');
  await settle();
  assert.deepEqual(errors.map(({ tags }) => [tags.kind, tags.role]), [['load-match', 'watch'], ['load-ending', 'watch']]);
});

test('a host whose guest is lost mid-match sees how long it waits, and goes on, paused, once they are back', async () => {
  const p = await hosting(), { game } = p, guest = await knock('secret');
  const online = game.online!, overlay = () => [game.state, game.overlay];
  guest.emit('data', hello(game));
  game.picks[1].ready = true;
  online.setReady();
  assert.deepEqual(overlay(), ['playing', null]);
  play(p, 0.5);

  guest.emit('data', { type: 'bye', closing: true });
  await later(2000);
  play(p, 0.1);
  assert.match(p.text('net-wait'), /Your opponent lost connection\. Waiting for them to come back\.\.\./);
  assert.equal(p.text('net-wait-left'), `Ending the match in ${game.config.net.rejoinSeconds - 2}`);
  assert.equal(p.shows('btn-stop-waiting'), true);
  // A stranger only gets to watch.
  assert.deepEqual((await knock('other')).sent[0], { type: 'welcome', role: 'watch' });
  assert.equal(online.absence, 'gone');

  const again = await knock('secret');
  assert.equal(online.absence, 'back');
  again.emit('data', hello(game));
  assert.deepEqual(types(again).slice(0, 4), ['welcome', 'hello', 'name', 'part']); // (the match, with the world in it)
  play(p, 0.1);
  assert.equal(p.shows('net-wait'), false);
  assert.match(p.text('pause'), /Your opponent is back\. Either of you can resume\./);
  const resume = () => p.html('id="btn-resume"').includes('disabled=""');
  assert.equal(resume(), false);

  // Lost again while it is paused: Resume does nothing until they are back, and the host can stop waiting.
  again.emit('data', { type: 'bye', closing: true });
  play(p, 0.1);
  assert.equal(resume(), true);
  assert.match(p.text('net-wait'), /Your opponent lost connection/);
  online.stopWaiting();
  assert.match(status(p), /^You stopped waiting for your opponent\. Your room is still open/);
});

for (const how of ['by button', 'by holding Esc']) test(`between two duels a host whose guest is lost can stop waiting, ${how}, and keeps the room`, async () => {
  const p = await openGame(), { game } = p, { link, says } = connected(p, 0), online = game.online!;
  link.token = 'secret';
  online.beginMatch(start(game, 'team'));
  online.duelOver({ winner: 0, crew: [5, 0], energy: [5, 0] } as Parameters<typeof online.duelOver>[0]);
  play(p, 0.1);
  assert.deepEqual([game.state, game.overlay, p.shows('btn-stop-waiting')], ['between', 'between', false]);
  says({ type: 'bye', closing: true });
  play(p, 0.1);
  assert.match(p.text('between'), /Your opponent lost connection\. Waiting for them to come back\.\.\./);
  assert.match(p.text('btn-stop-waiting'), /\(hold Esc\)/);
  assert.equal(p.text('btn-between-quit'), 'Leave online game (hold)');
  if (how === 'by button') {
    game.holdButton('stopWaiting');
    play(p, 0.5);
    game.releaseButton('stopWaiting'); // too early
    play(p, 1.5);
    assert.deepEqual([game.state, game.overlay], ['between', 'between']);
    game.holdButton('stopWaiting');
    play(p, 1.1);
  } else {
    p.press('Escape'); // a tap does nothing
    play(p, 0.1);
    assert.deepEqual([game.state, game.overlay], ['between', 'between']);
    assert.doesNotMatch(p.text('between'), /Hold Esc to leave/);
    p.down('Escape');
    play(p, 0.5);
    assert.match(p.html('id="btn-stop-waiting"'), / (49|50|51)[.\d]*%/); // fills up
    play(p, 0.6);
    p.up('Escape');
  }
  assert.match(status(p), /^You stopped waiting for your opponent\. Your room is still open/);
  assert.equal(game.online!.waiting, true);
});

test('a guest whose host is gone for good hears so in the end, and only a count of it is reported', async () => {
  const p = await openGame(), { game } = p, { lobby } = game;
  const comeBack = async (seconds: number) => { game.config.net.rejoinSeconds = seconds; lobby.comeBack('ABCDE'); await settle(); };
  await comeBack(3);
  // Turned away as the host has yet to notice that our seat is free: it may be let in a moment later.
  assert.match(status(p), /Connecting to the host/);
  conn().opens();
  await settle();
  assert.match(status(p), /Waiting for the host to answer/);
  conn().emit('data', { type: 'full' });
  await settle();
  assert.match(status(p), /trying again/);
  assert.equal(p.text('announcer'), 'Lost the connection, so getting you back into the fight.', 'a screen reader is not read every step of every try');
  // The next try goes to the same room, whatever is in the box by then.
  lobby.setJoinCode('zzzzz');
  await later(2000);
  assert.match(status(p), /Connecting to the host/);
  assert.match(peer().called[0], /ABCDE$/);
  await peerError('peer-unavailable');
  assert.equal(status(p), 'Could not get back into the fight. The host\'s game is gone.');
  assert.equal(p.text('announcer'), 'Could not get back into the fight. The host\'s game is gone.');
  assert.deepEqual([counted, errors], [['online/not-back/join'], []]);

  // Closing the dialog ends the tries.
  await comeBack(30);
  await peerError('peer-unavailable');
  assert.match(status(p), /trying again/);
  const tries = FakePeer.made.length;
  game.leaveOnline();
  await later(10_000);
  assert.equal(FakePeer.made.length, tries);
});

test('a host whose copy is outdated is asked to reload, which keeps its room, and nothing it types by mistake takes that away', async () => {
  const p = await hosting(), { game } = p, code = p.text('room-code'), guest = await knock();
  game.release = { id: 'old', at: 1 };
  guest.emit('data', hello(game, { release: { id: 'new', at: 2 }, config: 'x' }));
  const WHY = 'Your copy of the game is older than your opponent\'s. Reload the page for the latest version, which opens your room again with the same code.';
  assert.equal(status(p), WHY);
  assert.equal(p.shows('btn-host'), false);
  assert.doesNotMatch(p.html('id="btn-lobby-reload"'), /autofocus/i, 'it came up unasked: an Enter meant for the picker must not reload the page');
  for (const [typed, says] of [['', /^Type the room code/], ['AB', /^A room code has 5/]] as const) {
    await join(p, typed);
    assert.match(status(p), says);
    assert.equal(p.shows('btn-lobby-reload'), true);
  }
  p.leave();
  assert.match(p.page.sessionStorage.getItem('kirbyMelee.room')!, new RegExp(code));
});

test('a room opened again after a reload: the server can\'t be reached at first, and hosting again, or another reload, still goes for the old code', async () => {
  const p = await openGame(), { game } = p, kept = () => p.page.sessionStorage.getItem('kirbyMelee.room');
  mock.method(FakePeer, 'server', () => {}, { times: 1 }); // no answer yet
  game.lobby.open();
  void game.lobby.host({ code: 'QWXYZ', token: 'secret' });
  await settle();
  assert.equal(status(p), 'Contacting the matchmaking server...');
  assert.deepEqual([p.shows('btn-host'), p.shows('online-join')], [false, false], 'nothing to press that drops the old code');
  await peerError('network');
  assert.equal(p.shows('btn-host'), true);
  for (const typed of ['', 'AB']) await join(p, typed);
  p.leave();
  assert.match(kept()!, /QWXYZ/);
  p.page.sessionStorage.removeItem('kirbyMelee.room');
  await host(p);
  assert.equal(p.text('room-code'), 'QWXYZ');
  assert.match(status(p), /Your room is open again, with the same code/);
  p.leave();
  assert.equal(kept(), null, 'the next reload opens the menu');
});

test('a guest waits for an outdated host to reload, trying again until the room is there, and can call it off', async () => {
  const p = await joining(), { game } = p, { lobby } = game, made = () => FakePeer.made.length;
  const WHY = 'The host\'s copy of the game is older than yours. Ask them to reload the page. You will rejoin automatically.';
  const olderHost = () => {
    game.release = { id: 'new', at: 2 };
    conn().emit('data', hello(game, { release: { id: 'old', at: 1 }, config: 'x' }));
  };
  const patience = () => lobby.pending!.net.connectTimeoutSeconds;
  await letIn(p);
  olderHost();
  assert.equal(status(p), WHY);
  assert.equal(p.shows('btn-host'), false);
  assert.equal(address(), '/?join=ABCDE');
  // Not there yet.
  assert.equal(made(), 1);
  await later(2000);
  assert.equal(made(), 2);
  assert.equal(patience(), 8, 'a try that hangs is soon given up');
  await peerError('peer-unavailable');
  assert.equal(status(p), WHY);
  // Half a code leaves the wait alone, and Join with the one waited for tries at once.
  await join(p, 'AB');
  assert.equal(status(p), `A room code has 5 letters and digits. ${WHY}`);
  await join(p, 'abcde');
  assert.equal(status(p), WHY);
  assert.equal(made(), 3);
  // It ran out of time: the connection may be a slow one, so the next gets as long as any.
  await later(8000);
  assert.equal(lobby.pending, null);
  await later(2000);
  assert.equal(made(), 4);
  assert.equal(patience(), game.config.net.connectTimeoutSeconds);
  await letIn(p);
  assert.equal(p.shows('menu'), true);
  // It was not updated after all. Cancel ends the wait, and is no join given up.
  olderHost();
  assert.equal(status(p), WHY);
  await later(2000);
  assert.equal(made(), 5);
  game.leaveOnline();
  await later(10_000);
  assert.equal(made(), 5);
  // Nor is a wait that runs out. Then they can host, say.
  game.leaveOnline({ reason: 'Older.', rejoin: 'ABCDE' });
  lobby.back!.until = 0;
  await later(2000);
  await peerError('peer-unavailable');
  assert.match(status(p), /^Could not get back into the host's room/);
  assert.equal(p.shows('btn-host'), true);
  assert.deepEqual(counted.filter((c) => !c.startsWith('online/connected')), ['online/failed/join/hello/newer', 'online/failed/join/hello/newer', 'online/not-reloaded']);
});

test('a guest who loses touch mid-match gets back into the fight by itself, trying again if need be, and can after a reload too', async () => {
  const p = await joining(), { game } = p, overlay = () => [game.state, game.overlay];
  const says = (m: object) => conn().emit('data', m);
  const token = await letIn(p);
  assert.match(token!, /^[0-9a-f]{32}$/);
  assert.equal(address(), '/?join=ABCDE', 'a reload leads back here');
  const match = start(game);
  game.online!.settled = true;
  says({ type: 'start', ...match, config: game.online!.configHash });
  assert.deepEqual(overlay(), ['playing', null]);
  play(p, 0.2);

  conn().close();
  await settle();
  // Keys meant for the fight don't reach the dialog.
  p.press('Enter');
  p.press('Escape');
  play(p, 0.1);
  assert.equal(overlay()[1], 'online');
  assert.equal(status(p), 'Lost the connection, so getting you back into the fight. Connecting to the host...');
  await peerError('peer-unavailable');
  assert.equal(status(p), 'Lost the connection, so getting you back into the fight. Could not reach the host yet, trying again...');
  await later(2000);
  assert.match(status(p), /Connecting to the host/);
  assert.equal(await letIn(p, true), token);
  game.online!.settled = true;
  says({ type: 'match', start: match, duels: [], n: 0, p: true, by: 1, tally: [0, 0, 0], ended: false, round: 1, budgets: [100, 100] });
  assert.deepEqual(overlay(), ['playing', null]);
  play(p, 0.1);
  assert.match(p.text('pause'), /You are back in the fight\. Either of you can resume\./);

  // The page closes, which may be a reload: the host is told to keep the seat.
  p.leave();
  assert.deepEqual(conn().sent.at(-1), { type: 'bye', closing: true });
  assert.match(JSON.stringify(p.page.sessionStorage.all()), new RegExp(token!), 'and a reload can ask for it');
});
