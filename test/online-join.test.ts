// Hosting and joining (NetLink): each way it can fail says which step failed and why,
// in words a player can act on. PeerJS is replaced by a stand-in the tests drive.
import './chance.ts';
import { beforeEach, afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NetLink, PeerChannel, JoinError, joinError, playersCanMend, linkCode, NO_GAME, KEYS_BUFFER_LIMIT, type BrokerState, type Channel, type JoinStage } from '../src/net.ts';
import type { NetConfig } from '../src/types.ts';
import { OnlineLobby } from '../src/online.ts';
import type { Game } from '../src/main.ts';
import { withoutInviteCode, withoutPrivateNames, setOwnShips } from '../src/telemetry.ts';
import type { Peer as PeerType } from 'peerjs';
import type { NetMessage } from '../src/protocol.ts';
import { FakeConn, FakePeer } from './fakes/peerjs.ts';


const NET: NetConfig = {
  peerjs: {}, roomPrefix: 'test-', roomCodeLength: 5, roomCodeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  inputDelayMs: 100, adaptiveDelay: true, minInputDelayMs: 50, maxInputDelayMs: 300, delayMarginMs: 30, delayWindowSeconds: 10,
  hashCheckSeconds: 1, waitingNoticeSeconds: 0.5, connectTimeoutSeconds: 60, pingSeconds: 1, awaySeconds: 60, rejoinSeconds: 30, maxSpectators: 8,
};
/** For a test that waits for the timeout. */
const IMPATIENT: NetConfig = { ...NET, connectTimeoutSeconds: 0.05 };

class TestLink extends NetLink {
  stages: JoinStage[] = [];
  constructor(net: NetConfig = NET) {
    super(net);
    this.onStage = (s) => this.stages.push(s);
  }
  override async load(): Promise<typeof PeerType> {
    this.onStage('library');
    return FakePeer as unknown as typeof PeerType;
  }
}

// Time passes only when a test says so.
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { setTimeout } = globalThis;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => setTimeout(fn, ms)) as typeof setTimeout; // (node's own never runs one without a time)
});
afterEach(() => { mock.timers.reset(); });
const sleep = async (ms: number) => { mock.timers.tick(ms); await new Promise(setImmediate); };
const tick = () => sleep(1); // (what a timer without a time takes)

/** Join, and give the test the guest's peer and connection once they exist. */
async function joining(link: TestLink, code = 'ABCDE') {
  FakePeer.made = [];
  const result = link.join(code);
  result.catch(() => {});
  await tick(); await tick();
  const peer = FakePeer.made.at(-1)!;
  return { result, peer, conn: peer.conns[0] };
}

const assertSays = (text: string, part: string) => assert.ok(text.includes(part), `"${part}" is not in: ${text}`);

async function failure(p: Promise<unknown>): Promise<JoinError> {
  const err = await p.then(() => assert.fail('should not have connected'), (e: unknown) => e);
  assert.ok(err instanceof JoinError, `a JoinError, not ${String(err)}`);
  return err;
}

/** ...once it has run out of time (IMPATIENT). */
async function timeout(p: Promise<unknown>): Promise<JoinError> {
  const failed = failure(p);
  await tick();
  await sleep(100);
  return failed;
}

test('a code nobody hosts: the broker says so, and so do we', async () => {
  const link = new TestLink();
  const { result, peer } = await joining(link);
  peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer test-ABCDE' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind, err.message], ['connect', 'peer-unavailable', NO_GAME]);
  assert.deepEqual(link.stages, ['library', 'server', 'connect']);
});

test('no route between the two networks fails at once, not after the timeout, and says why', async () => {
  const link = new TestLink();
  const { result, conn } = await joining(link);
  conn.emit('error', { type: 'negotiation-failed', message: 'Negotiation of connection to test-ABCDE failed.' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'negotiation-failed']);
  assertSays(err.message, 'direct connection');
});

test('a connection that closes before it opens is a connection that could not get through', async () => {
  const link = new TestLink();
  const { result, conn } = await joining(link);
  conn.emit('close');
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'closed']);
});

test('a connection that never opens times out at the connect step', async () => {
  const { result } = await joining(new TestLink(IMPATIENT));
  const err = await timeout(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'timeout']);
  assertSays(err.message, 'direct connection');
});

test('the matchmaking server: no answer, or an error, fail at the server step', async () => {
  FakePeer.server = () => {}; // never opens
  let err = await timeout(new TestLink(IMPATIENT).join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'timeout']);
  assert.ok(FakePeer.made.at(-1)!.destroyed);

  FakePeer.server = (peer) => peer.emit('error', { type: 'network', message: 'Lost connection to server.' });
  err = await failure(new TestLink().join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'network']);
  assertSays(err.message, 'internet connection');

  FakePeer.server = (peer) => peer.emit('error', { type: 'browser-incompatible', message: '' });
  err = await failure(new TestLink().join('ABCDE'));
  assertSays(err.message, 'This browser cannot');
  FakePeer.server = (peer) => peer.emit('open');
});

test('the host\'s answer: welcome, full, an older build, or silence', async () => {
  for (const [answer, expected] of [
    [{ type: 'welcome', role: 'watch' }, 'watch'],
    [{ type: 'full' }, 'full'],
    [{ type: 'hello', v: 1, config: 'x' }, 'version'],
    [null, 'timeout'],
  ] as const) {
    const link = new TestLink(answer ? NET : IMPATIENT);
    const { result, conn } = await joining(link);
    conn.opens();
    await tick();
    if (answer) conn.emit('data', answer);
    if (expected === 'watch') {
      assert.deepEqual(await result, { code: 'ABCDE', role: 'watch' });
      continue;
    }
    const err = await (answer ? failure : timeout)(result);
    assert.deepEqual([err.stage, err.kind], ['answer', expected]);
    assert.deepEqual(link.stages, ['library', 'server', 'connect', 'answer']);
  }
});

test('an empty code is turned down before anything is loaded', async () => {
  const link = new TestLink();
  const err = await failure(link.join(' - '));
  assert.deepEqual([err.kind, link.stages], ['empty-code', []]);
});

test('a room code can be typed in lower case, with spaces or dashes', async () => {
  for (const typed of ['abcde', ' ABC-de ', 'a b c d e']) {
    const { result, peer, conn } = await joining(new TestLink(), typed);
    assert.deepEqual(peer.called, ['test-ABCDE'], typed);
    conn.opens();
    conn.emit('data', { type: 'welcome', role: 'play' });
    assert.deepEqual(await result, { code: 'ABCDE', role: 'play' });
  }
});

test('a host whose room code someone else has draws another, and gives up if every one is taken', async (t) => {
  t.after(() => { FakePeer.server = (peer) => peer.emit('open'); });
  const taken = (peer: FakePeer) => peer.emit('error', { type: 'unavailable-id', message: 'ID is taken' });
  let tries = 0;
  FakePeer.server = (peer) => { if (++tries < 3) taken(peer); else peer.emit('open'); };
  FakePeer.made = [];
  const link = new TestLink(), codes = ['AAAAA', 'BBBBB', 'CCCCC'];
  link.newCode = () => codes.shift()!;
  assert.equal(await link.host(() => {}), 'CCCCC');
  assert.deepEqual(FakePeer.made.map((p) => [p.id, p.destroyed]), [['test-AAAAA', true], ['test-BBBBB', true], ['test-CCCCC', false]]);
  assert.equal(link.peer, FakePeer.made[2] as unknown);
  link.close();

  FakePeer.server = taken;
  FakePeer.made = [];
  const err = await failure(new TestLink().host(() => {}) as Promise<unknown>);
  assert.deepEqual([err.stage, FakePeer.made.length], ['server', 5]);
});

test('a host whose page reloaded gets its old room code back, once the matchmaking server has let go of it, or else a new one', async () => {
  let waits = 0; // of a second, between tries
  /** The server refuses `code` so many times. Returns the code the host gets. */
  const opens = async (refusals: number) => {
    FakePeer.server = (peer) => { if (peer.id === 'test-ABCDE' && refusals-- > 0) peer.emit('error', { type: 'unavailable-id', message: 'taken' }); else peer.emit('open'); };
    const link = new TestLink();
    link.newCode = () => 'FRESH';
    let code = '';
    waits = 0;
    void link.host(() => {}, { code: 'ABCDE' }).then((c) => { code = c; });
    for (let i = 0; i < 200 && !code; i++) { await Promise.resolve(); if (i % 20 === 19) { mock.timers.tick(1000); waits++; } }
    link.close();
    return code;
  };
  try {
    assert.deepEqual([await opens(0), waits], ['ABCDE', 0]);
    assert.deepEqual([await opens(3), waits], ['ABCDE', 3]);
    assert.deepEqual([await opens(99), waits], ['FRESH', 5]);
  } finally { FakePeer.server = (peer) => peer.emit('open'); }
});

test('a room opened again keeps the seat a while for the guest who had it: who watched before is turned away until then', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const open = async () => {
    FakePeer.made = [];
    const link = new TestLink();
    let joined = 0;
    await link.host(() => joined++, { code: 'ABCDE', token: 'guest' });
    const knock = async (token: string) => {
      const c = new FakeConn();
      FakePeer.made.at(-1)!.emit('connection', c);
      c.opens();
      c.emit('data', { type: 'ask', token });
      await tick();
      return [(c.sent[0] as { type: string }).type, joined];
    };
    return { link, knock };
  };
  let { link, knock } = await open();
  assert.equal(link.seatFree, false);
  assert.deepEqual(await knock('watcher'), ['full', 0]);
  assert.deepEqual(await knock('guest'), ['welcome', 1]);
  link.freeSeat(); // they came and left: anyone may play now
  assert.deepEqual(await knock('watcher'), ['welcome', 2]);
  link.close();
  ({ link, knock } = await open());
  assert.deepEqual(await knock('watcher'), ['full', 0]);
  now += 15_001; // the guest isn't coming
  assert.deepEqual(await knock('watcher'), ['welcome', 1]);
  link.close();
});

test('the host gets its room back after the matchmaking server drops, and says when it can\'t', async () => {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 0.2 });
  const states: BrokerState[] = [];
  link.onBroker = (s) => states.push(s);
  FakePeer.made = [];
  await link.host(() => {});
  const peer = FakePeer.made.at(-1)!;

  peer.drop();
  await tick();
  assert.equal(peer.reconnects, 1, 'tries to get the code back at once');
  peer.emit('open');
  assert.deepEqual(states, ['lost', 'back']);
  assert.equal(peer.destroyed, false, 'the connection to the other player would go with it');

  peer.drop();
  await tick();
  peer.drop(); // that try failed too
  await sleep(250);
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone']);

  link.close();
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone'], 'hanging up ourselves is not news');
});

test('a host whose code was taken while it was away hears that it is gone', async () => {
  const link = new TestLink();
  const states: BrokerState[] = [];
  link.onBroker = (s) => states.push(s);
  FakePeer.made = [];
  await link.host(() => {});
  const peer = FakePeer.made.at(-1)!;
  peer.drop();
  peer.emit('error', { type: 'unavailable-id', message: 'taken' });
  assert.deepEqual(states, ['lost', 'gone']);
  link.close();
});

test('the host hears about a caller who could not get through, and the seat stays free for the next', async () => {
  const link = new TestLink();
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  let joined = 0;
  FakePeer.made = [];
  await link.host(() => joined++);
  const peer = FakePeer.made.at(-1)!;

  const first = new FakeConn();
  peer.emit('connection', first);
  first.emit('error', { type: 'negotiation-failed', message: 'failed' });
  await tick();
  assert.deepEqual(failed.map((e) => [e.stage, e.kind]), [['connect', 'negotiation-failed']]);
  assert.equal(link.seatFree, true);

  const second = new FakeConn();
  peer.emit('connection', second);
  second.opens();
  second.emit('data', { type: 'ask' });
  await tick();
  assert.equal(joined, 1);
  assert.deepEqual(second.sent, [{ type: 'welcome', role: 'play' }]);
  link.close();
});

test('a joiner who tries again while their first knock is still opening gets the seat, not "full"', async () => {
  const link = new TestLink();
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  let joined = 0;
  FakePeer.made = [];
  await link.host(() => joined++);
  const peer = FakePeer.made.at(-1)!;
  const first = new FakeConn(), second = new FakeConn();
  peer.emit('connection', first);
  peer.emit('connection', second);
  second.opens();
  second.emit('data', { type: 'ask' });
  await tick();
  assert.deepEqual([joined, second.sent], [1, [{ type: 'welcome', role: 'play' }]]);
  first.opens(); // the abandoned try gets through after all: it doesn't take over
  first.emit('data', { type: 'ask' });
  await tick();
  assert.deepEqual([joined, first.sent, failed], [1, [{ type: 'full' }], []], 'as for anyone who comes later (and nobody may watch here)');
  assert.equal(link.conn, second as unknown);
  link.close();
});

test('two who join at the same moment both get in: the first to get through plays, the other watches', async () => {
  const link = new TestLink();
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  const spectators: Channel[] = [];
  let joined = 0;
  FakePeer.made = [];
  // (A session takes spectators only once it has begun.)
  await link.host(() => { joined++; link.onSpectator = (ch) => { spectators.push(ch); return true; }; });
  const peer = FakePeer.made.at(-1)!;
  const first = new FakeConn(), second = new FakeConn();
  peer.emit('connection', first);
  peer.emit('connection', second);
  // PeerJS's channel opens before the one for the keys, and the other joiner asks in between.
  for (const conn of [first, second]) {
    conn.open = true;
    conn.emit('open');
    conn.emit('data', { type: 'ask' });
  }
  assert.deepEqual([first.sent, second.sent], [[{ type: 'welcome', role: 'play' }], []]);
  first.keys!.opens();
  await tick();
  assert.deepEqual([joined, spectators.length, failed], [1, 1, []]);
  assert.equal(link.conn, first as unknown);
  spectators[0].send({ type: 'welcome', role: 'watch' });
  assert.deepEqual([second.open, second.sent], [true, [{ type: 'welcome', role: 'watch' }]]);
  link.close();
});

test('a first try that never gets through does not keep the seat once its joiner, in on the second, has left', async () => {
  const link = new TestLink(IMPATIENT);
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  FakePeer.made = [];
  await link.host(() => {});
  const peer = FakePeer.made.at(-1)!;
  peer.emit('connection', new FakeConn());
  assert.equal(link.seatFree, false);
  const second = new FakeConn();
  peer.emit('connection', second);
  second.opens();
  second.emit('data', { type: 'ask' });
  await tick();
  link.freeSeat();
  assert.equal(link.seatFree, true);
  await sleep(100); // the first try runs out of time
  assert.deepEqual(failed, [], 'nobody new failed to get in');
  link.close();
});

test('someone who asked while another was taking the seat gets it if that one goes', async () => {
  const link = new TestLink();
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  let joined = 0;
  FakePeer.made = [];
  await link.host(() => joined++);
  const peer = FakePeer.made.at(-1)!;
  const first = new FakeConn(), second = new FakeConn();
  peer.emit('connection', first);
  peer.emit('connection', second);
  first.open = true;
  first.emit('open');
  first.emit('data', { type: 'ask' });
  second.opens();
  second.emit('data', { type: 'ask' });
  first.close(); // before its keys channel opened
  await tick();
  assert.deepEqual([joined, second.sent, failed], [1, [{ type: 'welcome', role: 'play' }], []]);
  assert.equal(link.conn, second as unknown);
  link.close();
});

// Chromium can lose what is said on a connection before the other side asks.
/** A host, and how many sessions it has begun. `connect`: someone's connection to it opens, and says nothing yet. */
async function hosting() {
  const link = new TestLink();
  const begun = { joins: 0 };
  FakePeer.made = [];
  await link.host(() => begun.joins++);
  const connect = async () => {
    const conn = new FakeConn();
    FakePeer.made.at(-1)!.emit('connection', conn);
    conn.opens();
    await sleep(20);
    return conn;
  };
  return { link, begun, connect };
}
/** ...whose guest has joined. */
async function hostingAGuest() {
  const host = await hosting();
  const guest = await host.connect();
  guest.emit('data', { type: 'ask' });
  await tick();
  return host;
}

test('a host says nothing to a joiner, and begins no session, until the joiner asks', async () => {
  const { link, begun, connect } = await hosting();
  const guest = await connect();
  assert.deepEqual([guest.sent, begun.joins], [[], 0]); // (nothing may come before the welcome)
  guest.close(); // (or the host would go on waiting for them to ask)
  link.close();
});

test('a host welcomes a player once they ask', async () => {
  const { link, begun, connect } = await hosting();
  const guest = await connect();
  guest.emit('data', { type: 'ask' });
  await tick();
  assert.deepEqual([guest.sent, begun.joins], [[{ type: 'welcome', role: 'play' }], 1]);
  link.close();
});

test('a host takes a spectator only once they ask', async () => {
  const { link, connect } = await hostingAGuest();
  const spectators: Channel[] = [];
  link.onSpectator = (ch) => { spectators.push(ch); return true; };
  const watcher = await connect();
  assert.equal(spectators.length, 0);
  watcher.emit('data', { type: 'ask' });
  assert.equal(spectators.length, 1);
  link.close();
});

test('a host turns someone away only once they ask', async () => {
  const { link, connect } = await hostingAGuest();
  link.onSpectator = () => false;
  const turnedAway = await connect();
  assert.deepEqual(turnedAway.sent, []);
  turnedAway.emit('data', { type: 'ask' });
  assert.deepEqual(turnedAway.sent, [{ type: 'full' }]);
  link.close();
});

/** A host whose guest has joined. `knock`: someone joins, and the host's session (if any) has yet to begin. */
async function hostWithGuest() {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const begun = { joins: 0 };
  FakePeer.made = [];
  await link.host(() => begun.joins++);
  const peer = FakePeer.made.at(-1)!;
  const knock = async () => {
    const conn = new FakeConn();
    peer.emit('connection', conn);
    conn.opens();
    link.send({ type: 'watchers', n: 1 }); // (the host's room has spectators): not before the welcome, which the joiner waits for
    conn.emit('data', { type: 'ask' });
    await tick();
    return conn;
  };
  /** What the host's sessions were passed. */
  const got: string[] = [];
  const listen = (who: string) => {
    link.onMessage = (m) => got.push(`${who} ${m.type}`);
    link.onClose = () => got.push(`${who} closed`);
  };
  const first = await knock();
  listen('first');
  return { link, peer, begun, knock, got, listen, first };
}
/** ...and the seat was freed with a message of theirs still on its way, and the next joined and said hello. */
async function seatPassedOn() {
  const host = await hostWithGuest(), { link, knock, first } = host;
  link.freeSeat();
  first.emit('data', { type: 'ping', ts: 1 });
  const second = await knock();
  second.emit('data', { type: 'hello', v: 1, config: '' });
  return { ...host, second };
}

test('a host whose guest has gone has the seat free for the next, on the same code', async () => {
  const { link } = await hostWithGuest();
  assert.equal(link.freeSeat(), 'back');
  assert.equal(link.seatFree, true);
  link.close();
});

test('the next to join takes the free seat', async () => {
  const { link, begun, second } = await seatPassedOn();
  assert.deepEqual([link.seatFree, begun.joins, second.sent], [false, 2, [{ type: 'welcome', role: 'play' }]]);
  link.close();
});

test('the guest who had the seat is hung up on, once what it was told had time to arrive', async () => {
  const { link, first, second } = await seatPassedOn();
  await sleep(250);
  assert.equal(first.open, false);
  assert.equal(link.conn, second as unknown);
  link.close();
});

test('nothing of the first guest is passed on to the next one\'s session, which gets what came before it began', async () => {
  const { link, got, listen } = await seatPassedOn();
  await sleep(250);
  assert.deepEqual(got, []);
  listen('second');
  assert.deepEqual(got, ['second hello']);
  link.close();
});

test('the next guest\'s connection closing is passed on to its session', async () => {
  const { link, got, listen, second } = await seatPassedOn();
  listen('second');
  got.length = 0;
  second.close();
  await tick();
  assert.deepEqual(got, ['second closed']);
  link.close();
});

test('a connection closing is passed on while the matchmaking server is lost', async () => {
  const { link, got, listen, peer, second } = await seatPassedOn();
  listen('second');
  got.length = 0;
  peer.drop();
  second.close();
  await tick();
  assert.deepEqual(got, ['second closed']);
  link.close();
});

test('a seat freed while the matchmaking server is lost is taken once the server is back', async () => {
  const { link, peer, begun, knock, first } = await hostWithGuest();
  peer.drop();
  first.close();
  await tick();
  assert.equal(link.freeSeat(), 'lost');
  peer.emit('open');
  assert.equal(link.broker, 'back');
  await knock();
  assert.equal(begun.joins, 2);
  link.close();
});

/** A host that takes spectators, whose guest joined with the token 'mine'. `knock`: someone joins with this one. */
async function guestWithToken() {
  const link = new TestLink({ ...NET, connectTimeoutSeconds: 60 });
  const begun = { joins: 0 };
  const watching: (string | undefined)[] = [];
  FakePeer.made = [];
  await link.host(() => { begun.joins++; });
  link.onSpectator = (ch) => { watching.push(ch.token); return true; };
  const knock = async (token?: unknown, watch?: boolean) => {
    const conn = new FakeConn();
    FakePeer.made.at(-1)!.emit('connection', conn);
    conn.opens();
    conn.emit('data', { type: 'ask', token, watch });
    await tick();
    return conn;
  };
  const first = await knock('mine');
  return { link, begun, watching, knock, first };
}
/** ...and was lost, with the seat kept, after another tab of theirs and a stranger came to watch. */
async function seatKept() {
  const host = await guestWithToken(), { link, knock } = host;
  await knock('mine');
  await knock('other');
  assert.equal(link.holdSeat(), 'back');
  return host;
}
/** ...and came back. */
async function tokenBrought() {
  const host = await seatKept();
  const back = await host.knock('mine');
  return { ...host, back };
}

test('the first to join gets the seat, and their token is remembered', async () => {
  const { link, begun, first } = await guestWithToken();
  assert.deepEqual([begun.joins, link.token, first.sent], [1, 'mine', [{ type: 'welcome', role: 'play' }]]);
  link.close();
});

// (The first of them is another tab of the same browser.)
test('while the guest is still there, whoever comes watches, also with the guest\'s token', async () => {
  const { link, begun, watching, knock } = await guestWithToken();
  await knock('mine');
  await knock('other');
  assert.deepEqual([begun.joins, watching], [1, ['mine', 'other']]);
  link.close();
});

test('a seat kept for a guest lost mid-match is not free', async () => {
  const { link } = await seatKept();
  assert.equal(link.seatFree, false);
  link.close();
});

test('a kept seat goes to nobody who brings no token, or another: they watch', async () => {
  const { link, begun, watching, knock } = await seatKept();
  for (const token of ['other', undefined, 5, '', 'x'.repeat(65)]) await knock(token);
  assert.deepEqual([begun.joins, watching.length], [1, 7]);
  link.close();
});

test('the guest who brings the token of a kept seat gets it back', async () => {
  const { link, begun, back } = await tokenBrought();
  assert.deepEqual([begun.joins, back.sent, link.conn, link.kept, link.seatFree], [2, [{ type: 'welcome', role: 'play', back: true }], back, false, false]);
  link.close();
});

test('the old connection of a guest who is back is hung up on, and the new one is not', async () => {
  const { link, first, back } = await tokenBrought();
  await sleep(250);
  assert.deepEqual([first.open, back.open], [false, true]);
  link.close();
});

test('a guest lost without the host noticing gets the seat as it knocks', async () => {
  const { link, begun, knock } = await guestWithToken();
  link.onReturn = () => { link.holdSeat(); return true; };
  await knock('mine');
  assert.equal(begun.joins, 2);
  link.close();
});

test('someone who only wants to watch does, also with the seat free', async () => {
  const { link, begun, watching, knock } = await guestWithToken();
  link.freeSeat();
  await knock('other', true);
  assert.deepEqual([begun.joins, watching, link.seatFree], [1, ['other'], true]);
  link.close();
});

test('a host whose page reloaded in a match keeps the seat for the guest who had it before', async () => {
  const link = new TestLink();
  let joins = 0;
  FakePeer.made = [];
  await link.host(() => { joins++; }, { code: 'ABCDE', token: 'mine' });
  link.holdSeat('mine');
  const guest = new FakeConn();
  FakePeer.made.at(-1)!.emit('connection', guest);
  guest.opens();
  guest.emit('data', { type: 'ask', token: 'mine' });
  await tick();
  assert.deepEqual([joins, guest.sent], [1, [{ type: 'welcome', role: 'play', back: true }]]);
  link.close();
});

test('a seat given up on is anyone\'s, though strangers knocked meanwhile, and the token is worth nothing more', async () => {
  const { link, begun, knock } = await seatKept();
  await knock('other');
  link.freeSeat();
  assert.deepEqual([link.seatFree, link.token], [true, '']);
  await knock();
  assert.equal(begun.joins, 2);
  link.close();
});

test('a joiner who leaves while the host waits for them to ask frees the seat at once, and says they left', async () => {
  const link = new TestLink();
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  FakePeer.made = [];
  await link.host(() => {});
  const guest = new FakeConn();
  FakePeer.made.at(-1)!.emit('connection', guest);
  guest.opens();
  guest.close();
  await tick();
  assert.deepEqual([failed.map((e) => [e.stage, e.kind]), link.seatFree], [[['connect', 'closed']], true]);
  link.close();
});

test('the joiner asks as soon as its connection opens', async () => {
  const { result, conn } = await joining(new TestLink());
  conn.opens();
  assert.deepEqual(conn.sent, [{ type: 'ask' }]);
  conn.emit('data', { type: 'welcome', role: 'play' });
  await result;
});

test('a joiner who only wants to watch says so', async () => {
  const link = new TestLink();
  FakePeer.made = [];
  const result = link.join('ABCDE', 'mine', true);
  await tick();
  await tick();
  const conn = FakePeer.made[0].conns[0];
  conn.opens();
  assert.deepEqual(conn.sent, [{ type: 'ask', token: 'mine', watch: true }]);
  conn.emit('data', { type: 'welcome', role: 'watch' });
  assert.equal((await result).role, 'watch');
  link.close();
});

/** A guest that has joined a game as a player. */
async function joined() {
  const link = new TestLink();
  const { result, conn } = await joining(link);
  conn.opens();
  await tick();
  conn.emit('data', { type: 'welcome', role: 'play' });
  await result;
  return { link, conn, keys: conn.keys! };
}

test('the keys channel closing ends the link, as the connection closing does', async () => {
  const { link, conn, keys } = await joined();
  let closed = 0;
  link.onClose = () => closed++;
  keys.closes();
  await tick();
  assert.equal(closed, 1);
  assert.equal(link.conn, null);
  assert.equal(conn.open, false, 'the connection beside it is closed too');
});

test('a connection found closed during a send says so once the sender is done, to a player and to a spectator\'s host', async () => {
  const { link, conn } = await joined();
  const spectator = new FakeConn();
  const channel = new PeerChannel(spectator as never);
  spectator.open = true;
  for (const [ch, c] of [[link, conn], [channel, spectator]] as const) {
    const order: string[] = [];
    ch.onClose = () => order.push('closed');
    c.send = () => c.close(); // as PeerJS does when its data channel throws
    ch.send({ type: 'ping', ts: 1 });
    order.push('sent');
    await tick();
    assert.deepEqual(order, ['sent', 'closed']);
  }
});

test('a spectator\'s link passes on that the seat is free', async () => {
  const { link, conn } = await joined();
  const got: string[] = [];
  link.onMessage = (m) => got.push(m.type);
  conn.emit('data', { type: 'seat', free: true });
  assert.deepEqual(got, ['seat']);
  link.close();
});

test('keys are not queued behind a choked link: the next frame\'s message says it all again', async () => {
  const { link, keys } = await joined();
  const msg: NetMessage = { type: 'in', w: 1, t: 12, b: [1], at: 0, ack: 12 };
  keys.bufferedAmount = KEYS_BUFFER_LIMIT + 1;
  link.send(msg);
  assert.equal(keys.sent.length, 0);
  keys.bufferedAmount = KEYS_BUFFER_LIMIT;
  link.send(msg);
  assert.equal(keys.sent.length, 1);
  link.close();
});

test('keys go both ways on their own channel with someone who came after the second player, too', async () => {
  const link = new TestLink(), come: Channel[] = [], got: string[] = [];
  FakePeer.made = [];
  await link.host(() => { link.onSpectator = (ch) => { come.push(ch); ch.onMessage = (m) => got.push(m.type); return true; }; });
  const peer = FakePeer.made.at(-1)!, second = new FakeConn(), third = new FakeConn();
  for (const conn of [second, third]) {
    peer.emit('connection', conn);
    conn.opens();
    conn.emit('data', { type: 'ask' });
    await tick();
  }
  const [ch] = come, keys = third.keys!, before = third.sent.length;
  const say = (data: unknown) => { const e = new Event('message'); Object.assign(e, { data }); keys.dispatchEvent(e); };
  ch.send({ type: 'ticks', w: 1, t: 0, b: [0, 0, 0], ack: 0, came: 0 });
  assert.deepEqual([keys.sent.length, third.sent.length], [1, before]);
  keys.bufferedAmount = KEYS_BUFFER_LIMIT + 1;
  ch.send({ type: 'ticks', w: 1, t: 0, b: [0, 0, 0], ack: 0, came: 0 });
  assert.equal(keys.sent.length, 1, 'not queued behind a choked link');
  for (const data of [JSON.stringify({ type: 'in', w: 1, t: 0, b: [1], at: 0, ack: 0 }), 'not JSON', 5, JSON.stringify({ type: 'bye' })]) say(data);
  assert.deepEqual(got, ['in'], 'nothing but keys is taken from there');
  ch.close();
  say(JSON.stringify({ type: 'in', w: 1, t: 1, b: [1], at: 0, ack: 0 }));
  assert.deepEqual(got, ['in']);
  link.close();
});

test('anything else PeerJS throws keeps its own words', () => {
  const e = joinError('server', { type: 'invalid-key', message: 'API KEY "x" is invalid' });
  assert.deepEqual([e.stage, e.kind], ['server', 'invalid-key']);
  assertSays(e.message, 'API KEY');
  assert.equal(joinError('connect', new Error('boom')).kind, 'error');
});

test('what players can mend themselves, such as a wrong code or an old copy, is told apart from errors', () => {
  const theirs = ['peer-unavailable', 'full', 'timeout', 'older', 'newer', 'version', 'load', 'download', 'lost', 'network', 'socket-closed', 'disconnected', 'closed', 'negotiation-failed', 'connection-closed', 'browser-incompatible'];
  const ours = ['server-error', 'socket-error', 'codes-taken', 'config', 'tweaks', 'webrtc', 'message-too-big', 'not-open-yet', 'invalid-key', 'error'];
  assert.deepEqual([...theirs, ...ours].filter((kind) => playersCanMend(kind)), theirs);
});

// Until the matchmaking server is reached, it may be down. After that, it is the connection that dropped.
for (const kind of ['timeout', 'network', 'socket-closed', 'disconnected']) {
  test(`${kind}: an error while reaching the matchmaking server, and the player's to mend once it has been reached`, () => {
    assert.deepEqual(['server', 'connect', 'answer'].map((stage) => playersCanMend(kind, stage)), [false, true, true]);
  });
}

test('a host that loses a matchmaking server it had reached can mend that itself', () => {
  assert.equal(playersCanMend('lost', 'server'), true);
});

for (const [what, sent, kept] of [
  ['an address', 'https://x/kirby-melee/?join=ABCDE', 'https://x/kirby-melee/'],
  ['the first of two settings', 'https://x/?join=ABCDE&telemetry', 'https://x/?telemetry'],
  ['a setting among others, with a fragment', 'https://x/?a=1&join=AB&b=2#h', 'https://x/?a=1&b=2#h'],
  ['an address without one', 'https://x/?quality=low', 'https://x/?quality=low'],
  ['two codes', 'https://x/?join=AB&join=CD&b=2', 'https://x/?b=2'],
  ['an error\'s text, where what follows the address stays', 'Failed https://x/?a=1&join=ABCDE\n  at f (a.js:1)', 'Failed https://x/?a=1&\n  at f (a.js:1)'],
] as const) {
  test(`invite codes stay out of reports: ${what}`, () => {
    assert.equal(withoutInviteCode(sent), kept);
  });
}

for (const prefix of ['star-melee-', 'kirby-melee-']) {
  test(`a room's name at the broker, ${prefix} and its code, stays out of reports`, () => {
    assert.equal(withoutPrivateNames(`Could not connect to peer ${prefix}ABCDE`), `Could not connect to peer ${prefix}(room)`);
  });
}

test('the shipped room prefix is one that reports leave the code out of', () => {
  const net = JSON.parse(readFileSync(new URL('../config/net.json', import.meta.url), 'utf8')) as NetConfig;
  assert.equal(withoutPrivateNames(`${net.roomPrefix}ABCDE`), `${net.roomPrefix}(room)`);
});

test('invite codes stay out of everything else in a report, however deep', () => {
  const span = { name: '/', attributes: { 'url.full': { value: 'https://x/?join=ABCDE' } }, breadcrumbs: [{ message: 'Could not connect to peer kirby-melee-ABCDE' }], release: 'kirby-melee-tweaks' };
  setOwnShips(['iron_swarm']);
  assert.deepEqual(withoutPrivateNames({ a: 'GET https://x/config/ships/my_ship.json (404)', b: ['config/ships/iron_swarm.json: crew', 'config/ships/index.json'] }),
    { a: 'GET https://x/config/ships/custom.json (404)', b: ['config/ships/iron_swarm.json: crew', 'config/ships/index.json'] });
  assert.deepEqual(withoutPrivateNames(span), { name: '/', attributes: { 'url.full': { value: 'https://x/' } }, breadcrumbs: [{ message: 'Could not connect to peer kirby-melee-(room)' }], release: 'kirby-melee-tweaks' });
});

test('an invite link gives its code, and nothing that follows it', () => {
  assert.equal(linkCode('https://x.io/kirby-melee/?join=QWXYZ'), 'QWXYZ');
  assert.equal(linkCode('Join me: http://localhost:8000/?quality=low&Join=qwxyz&telemetry#top now'), 'QWXYZ');
  for (const after of ['.', ', come', '](https://x.io/?join=QWXYZ)', '">play</a>']) assert.equal(linkCode(`https://x.io/?join=QWXYZ${after}`), 'QWXYZ', after);
  assert.equal(linkCode('qw-xyz'), null);
  assert.equal(linkCode('https://x.io/?join='), null);
});

/** The dialog's state alone: `asked` has the codes it goes to look up. */
function codeBox() {
  const lobby = new OnlineLobby({ config: { net: NET }, render() {}, setOverlay() {} } as unknown as Game);
  const asked: string[] = [];
  lobby.join = async (code) => { asked.push(code); };
  const submit = (typed?: string) => {
    if (typed !== undefined) lobby.setJoinCode(typed);
    lobby.submit();
  };
  return { lobby, asked, submit };
}

test('a typed code is looked up by its letters and digits, and only at the right length', () => {
  const { lobby, asked, submit } = codeBox();
  lobby.setJoinCode('ab-c d');
  assert.equal(lobby.joinCode, 'ab-c d', 'left as typed until Join');
  for (const typed of ['ab-cd', 'abcdef']) {
    submit(typed);
    assert.deepEqual([lobby.status, lobby.error], ['A room code has 5 letters and digits.', true], typed);
  }
  assert.deepEqual(asked, []);
  submit(' ab-cd e');
  assert.deepEqual([asked, lobby.joinCode], [['ABCDE'], 'ABCDE']);
});

test('a code from an invite link is looked up at any length, pasted or followed, and again on Join', () => {
  const { lobby, asked, submit } = codeBox();
  submit('https://x.io/?join=abcdefgh');
  lobby.open('ABCDEFG'); // followed: the host's codes are longer than ours
  submit();
  lobby.open('QWXYZ.'); // a full stop that came along
  submit();
  assert.deepEqual(asked, ['ABCDEFGH', 'ABCDEFG', 'ABCDEFG', 'QWXYZ.', 'QWXYZ']);
});

test('Join on a code of the wrong length drops the connection still being made', () => {
  const { lobby, submit } = codeBox();
  let closed = false;
  lobby.pending = { close: () => { closed = true; } } as unknown as NetLink;
  submit('abc');
  assert.deepEqual([closed, lobby.pending], [true, null]);
});

test('a link closed while the matchmaking server has yet to answer never calls the host or keeps a room', async () => {
  for (const go of [(l: TestLink) => l.join('ABCDE'), (l: TestLink) => l.host(() => {})]) {
    FakePeer.made = [];
    FakePeer.server = () => {}; // the answer comes later
    const link = new TestLink();
    const result = go(link);
    result.catch(() => {});
    await tick(); await tick();
    const peer = FakePeer.made.at(-1)!;
    link.close();
    peer.emit('open');
    await failure(result);
    assert.ok(peer.destroyed);
    assert.deepEqual(peer.called, []);
  }
  FakePeer.server = (peer) => peer.emit('open');
});

test('a link closed while PeerJS is still loading makes no peer at all', async () => {
  FakePeer.made = [];
  const link = new TestLink();
  const result = link.join('ABCDE');
  link.close();
  await failure(result);
  assert.equal(FakePeer.made.length, 0);
});
