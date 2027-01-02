// What the tests of the Play online dialog (dialog*.test.ts) begin with (not a test file itself). The test plays the
// matchmaking server and whoever is at the other end, through the stand-in for PeerJS (unit/src/online/fakes/peerjs.ts).
// Import this before anything of the game: it turns reporting on (unit/src/telemetry/fakes/reports.ts).
import { clearReports } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { Peer as PeerType } from 'peerjs';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { connection, wait } from '../../unit/src/online/room.ts';
import { FakeConn, FakePeer } from '../../unit/src/online/fakes/peerjs.ts';
import { takeRoomToReopen, type RoomToReopen } from '../../src/match/choices.ts';
import { NetLink } from '../../src/online/net.ts';
import { PROTOCOL_VERSION, type NetMessage, type StartInfo } from '../../src/online/protocol.ts';
import type { Game } from '../../src/app/main.ts';
import type { NotedStep } from '../../src/online/online-log.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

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
export const settle = () => new Promise((r) => setImmediate(r));

/** This much time goes by. */
export async function later(ms: number) {
  wait(ms);
  await settle();
}

/** The connection to the matchmaking server made last. */
export const peer = () => FakePeer.made.at(-1)!;

/** This player's connection to the host, tried last. */
export const conn = () => peer().conns[0];

export const peerError = (type: string) => {
  peer().emit('error', { type, message: 'gone' });
  return settle();
};

export const status = (p: BareGame) => p.text('online-status');
export const isError = (p: BareGame) => p.html('id="online-status"').includes('text-error');
export const address = () => location.pathname + location.search;
export const goTo = (to: string) => history.replaceState(null, '', to);
export const play = (p: BareGame, seconds: number) => p.tick(Math.round(seconds * 60));
export const types = (c: { sent: unknown[] }) => (c.sent as NetMessage[]).map((m) => m.type);

/** The connection tried last gets through. */
export async function connects() {
  conn().opens();
  await settle();
}

/** This arrives from the host on it. */
export async function hostSays(m: object) {
  conn().emit('data', m);
  await settle();
}

/** The connection tried last fails, as PeerJS tells it. */
export async function connectionFails(type: string, message = '') {
  conn().emit('error', { type, message });
  await settle();
}

/** It is gone, and this side hears of it. */
export async function connectionDrops() {
  conn().close();
  await settle();
}

/** The Join button, with this in the box. */
export async function join(p: BareGame, code: string) {
  p.game.lobby.setJoinCode(code);
  p.game.lobby.submit();
  await settle();
}

/** A player with the dialog open who joins this code. */
export async function joining(code = 'abcdef') {
  const p = await openGame();
  p.game.lobby.open();
  await join(p, code);
  assert.equal(status(p), 'Connecting to the host...');
  return p;
}

/** A player whose room is open. */
export async function hosting() {
  const p = await openGame();
  p.game.lobby.open();
  await host(p);
  assert.equal(status(p), 'Waiting for your opponent to join...');
  return p;
}

/** The Host a game button. */
export async function host(p: BareGame) {
  void p.game.lobby.host();
  await settle();
}

/** Someone joins this player's room. `token`: what they ask for the seat with. */
export async function knock(token?: string): Promise<FakeConn> {
  const c = knocks();
  c.opens();
  c.asks({ token });
  await settle();
  return c;
}

/** Someone's connection to this player's room begins, and has yet to open. */
export function knocks(): FakeConn {
  const c = new FakeConn();
  peer().emit('connection', c);
  return c;
}

/** Someone tries to join, and their connection never opens: as when there is no route between the two networks. */
export async function knockFails() {
  knocks().emit('error', { type: 'negotiation-failed', message: 'failed' });
  await settle();
}

/** The host of the room answers, and lets this player in to play, or (`back`) to go on with their match. Returns what they asked with. */
export async function letIn(p: BareGame, back = false) {
  await connects();
  const [ask] = conn().sent as { type: string; token?: string }[];
  assert.equal(ask.type, 'ask');
  await hostSays({ type: 'welcome', role: 'play', back });
  assert.ok(p.game.online);
  return ask.token;
}

export const hello = (game: Game, more: object = {}) => ({
  type: 'hello',
  v: PROTOCOL_VERSION,
  config: game.online!.sameGame.fingerprint,
  n: 0,
  ...more,
});

/** A match as the host starts it. */
export function start({ config: { ships, net } }: Game): StartInfo {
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

/** This player in an online game (as HOST, as PLAYER_2, who is the guest, or as SPECTATOR), and the other end of the connection. */
export function connected(p: BareGame, me: PlayerNumber, code = 'ABCDEF') {
  const [link, other] = connection();
  p.game.goingOnline.connect(link, me, code);
  return {
    link,
    says: (m: object) => {
      other.send(m as NetMessage);
      other.deliver();
    },
  };
}

export const LOST = 'Lost the connection, so getting you back into the game.';

/** What this player tells the usage service of online games from here on: of each step, what `of` reads. */
export function stepsOf<T = [string, string]>(
  p: BareGame,
  of = (s: NotedStep) => [s.step_name, s.step_reason] as T,
): T[] {
  const steps: T[] = [];
  p.game.sendOnlineStep = (s) => {
    steps.push(of(s));
  };
  return steps;
}

/** A host in a fight with a guest whose seat has the token 'secret'. */
export async function fighting() {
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

/** The page that opens this room again after a reload. `saved`: what the browser remembers. */
export async function reopened(room: RoomToReopen, saved: Record<string, string> = {}): Promise<BareGame> {
  const p = await openGame({ saved });
  p.game.lobby.open();
  void p.game.lobby.host(room);
  await settle();
  return p;
}

/** This page reloads, and the new one opens the room again. */
export function reloaded(p: BareGame): Promise<BareGame> {
  p.leave();
  return reopened(takeRoomToReopen()!);
}
