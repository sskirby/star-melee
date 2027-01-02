// Who gets into a host's room (NetLink): the seat of the other player, those who only get to watch, and the seat
// that is freed or kept for a guest who was lost. PeerJS is replaced by a stand-in the tests drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Channel } from '../../../src/online/net.ts';
import { IMPATIENT, NET, TestLink, sleep, tick, hosting } from './net.set-up.ts';

test('the host hears about a caller who could not get through', async () => {
  const { link, failed, arrives } = await hosting();
  arrives().emit('error', { type: 'negotiation-failed', message: 'failed' });
  await tick();
  assert.deepEqual(
    failed.map((e) => [e.stage, e.kind]),
    [['connect', 'negotiation-failed']],
  );
  link.close();
});

test('the seat stays free for the next after a caller who could not get through', async () => {
  const { link, begun, arrives, knocks } = await hosting();
  arrives().emit('error', { type: 'negotiation-failed', message: 'failed' });
  await tick();
  assert.equal(link.seatFree, true);
  const second = await knocks();
  assert.equal(begun.joins, 1);
  assert.deepEqual(second.sent, [{ type: 'welcome', role: 'play' }]);
  link.close();
});

/** A joiner's first try is still opening when their second gets through and asks. */
async function triedAgain() {
  const host = await hosting();
  const first = host.arrives(),
    second = host.arrives();
  second.opens();
  second.asks();
  await tick();
  return { ...host, first, second };
}

test('a joiner who tries again while their first knock is still opening gets the seat, not "full"', async () => {
  const { link, begun, second } = await triedAgain();
  assert.deepEqual([begun.joins, second.sent], [1, [{ type: 'welcome', role: 'play' }]]);
  link.close();
});

test("a joiner's abandoned first try that gets through after all does not take the seat over", async () => {
  const { link, begun, failed, first, second } = await triedAgain();
  first.opens();
  first.asks();
  await tick();
  assert.deepEqual(
    [begun.joins, first.sent, failed],
    [1, [{ type: 'full' }], []],
    'as for anyone who comes later (and nobody may watch here)',
  );
  assert.equal(link.conn, second as unknown);
  link.close();
});

/** What a session does as it begins, and not before: it takes spectators, and `come` gets each of them. */
const takesSpectators = (come: Channel[]) => (link: TestLink) => {
  link.onSpectator = (ch) => {
    come.push(ch);
    return true;
  };
};

test('two who join at the same moment both get in: the first to get through plays, the other watches', async () => {
  const spectators: Channel[] = [];
  const { link, begun, failed, arrives } = await hosting(NET, { onJoin: takesSpectators(spectators) });
  const first = arrives(),
    second = arrives();
  // PeerJS's channel opens before the one for the keys, and the other joiner asks in between.
  for (const conn of [first, second]) {
    conn.opensWithoutKeys();
    conn.asks();
  }
  assert.deepEqual([first.sent, second.sent], [[{ type: 'welcome', role: 'play' }], []]);
  first.keys!.opens();
  await tick();
  assert.deepEqual([begun.joins, spectators.length, failed], [1, 1, []]);
  assert.equal(link.conn, first as unknown);
  spectators[0].send({ type: 'welcome', role: 'watch' });
  assert.deepEqual([second.open, second.sent], [true, [{ type: 'welcome', role: 'watch' }]]);
  link.close();
});

test('a first try that never gets through does not keep the seat once its joiner, in on the second, has left', async () => {
  const { link, failed, arrives, knocks } = await hosting(IMPATIENT);
  arrives();
  assert.equal(link.seatFree, false);
  await knocks();
  link.freeSeat();
  assert.equal(link.seatFree, true);
  await sleep(100); // the first try runs out of time
  assert.deepEqual(failed, [], 'nobody new failed to get in');
  link.close();
});

test('someone who asked while another was taking the seat gets it if that one goes', async () => {
  const { link, begun, failed, arrives } = await hosting();
  const first = arrives(),
    second = arrives();
  first.opensWithoutKeys();
  first.asks();
  second.opens();
  second.asks();
  first.close(); // before its keys channel opened
  await tick();
  assert.deepEqual([begun.joins, second.sent, failed], [1, [{ type: 'welcome', role: 'play' }], []]);
  assert.equal(link.conn, second as unknown);
  link.close();
});

// Chromium can lose what is said on a connection before the other side asks.
/** A host. `connects`: someone's connection to it opens, and says nothing yet. */
async function silentHost() {
  const host = await hosting();
  const connects = async () => {
    const conn = host.arrives();
    conn.opens();
    await sleep(20);
    return conn;
  };
  return { ...host, connects };
}
/** ...whose guest has joined. */
async function hostingAGuest() {
  const host = await silentHost();
  const guest = await host.connects();
  guest.asks();
  await tick();
  return host;
}

test('a host says nothing to a joiner, and begins no session, until the joiner asks', async () => {
  const { link, begun, connects } = await silentHost();
  const guest = await connects();
  assert.deepEqual([guest.sent, begun.joins], [[], 0]); // (nothing may come before the welcome)
  guest.close(); // (or the host would go on waiting for them to ask)
  link.close();
});

test('a host welcomes a player once they ask', async () => {
  const { link, begun, connects } = await silentHost();
  const guest = await connects();
  guest.asks();
  await tick();
  assert.deepEqual([guest.sent, begun.joins], [[{ type: 'welcome', role: 'play' }], 1]);
  link.close();
});

test('a host takes a spectator only once they ask', async () => {
  const { link, connects } = await hostingAGuest();
  const spectators: Channel[] = [];
  takesSpectators(spectators)(link);
  const watcher = await connects();
  assert.equal(spectators.length, 0);
  watcher.asks();
  assert.equal(spectators.length, 1);
  link.close();
});

test('a host turns someone away only once they ask', async () => {
  const { link, connects } = await hostingAGuest();
  link.onSpectator = () => false;
  const turnedAway = await connects();
  assert.deepEqual(turnedAway.sent, []);
  turnedAway.asks();
  assert.deepEqual(turnedAway.sent, [{ type: 'full' }]);
  link.close();
});

/** A host whose guest has joined. `knock`: someone joins, and the host's session (if any) has yet to begin. */
async function hostWithGuest() {
  const host = await hosting(),
    { link } = host;
  const knock = async () => {
    const conn = host.arrives();
    conn.opens();
    link.send({ type: 'watchers', n: 1 }); // (the host's room has spectators): not before the welcome, which the joiner waits for
    conn.asks();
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
  return { ...host, knock, got, listen, first };
}
/** ...and the seat was freed with a message of theirs still on its way, and the next joined and said hello. */
async function seatPassedOn() {
  const host = await hostWithGuest(),
    { link, knock, first } = host;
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

test("nothing of the first guest is passed on to the next one's session, which gets what came before it began", async () => {
  const { link, got, listen } = await seatPassedOn();
  await sleep(250);
  assert.deepEqual(got, []);
  listen('second');
  assert.deepEqual(got, ['second hello']);
  link.close();
});

/** ...whose session has begun. */
async function secondSession() {
  const host = await seatPassedOn();
  host.listen('second');
  host.got.length = 0;
  return host;
}

test("the next guest's connection closing is passed on to its session", async () => {
  const { link, got, second } = await secondSession();
  second.close();
  await tick();
  assert.deepEqual(got, ['second closed']);
  link.close();
});

test('a connection closing is passed on while the matchmaking server is lost', async () => {
  const { link, got, peer, second } = await secondSession();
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
  const host = await hosting(),
    { link, knocks } = host;
  const watching: (string | undefined)[] = [];
  link.onSpectator = (ch) => {
    watching.push(ch.token);
    return true;
  };
  const knock = (token?: unknown, watch?: boolean) => knocks({ token, watch });
  const first = await knock('mine');
  return { ...host, watching, knock, first };
}
/** ...and was lost, with the seat kept, after another tab of theirs and a stranger came to watch. */
async function seatKept() {
  const host = await guestWithToken(),
    { link, knock } = host;
  await knock('mine');
  await knock('other');
  assert.equal(link.keepSeat(), 'back');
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
test("while the guest is still there, whoever comes watches, also with the guest's token", async () => {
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
  assert.deepEqual(
    [begun.joins, back.sent, link.conn, link.kept, link.seatFree],
    [2, [{ type: 'welcome', role: 'play', back: true }], back, false, false],
  );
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
  link.onReturn = () => {
    link.keepSeat();
    return true;
  };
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
  const { link, begun, knocks } = await hosting(NET, { again: { code: 'ABCDE', token: 'mine' } });
  link.keepSeat('mine');
  const guest = await knocks({ token: 'mine' });
  assert.deepEqual([begun.joins, guest.sent], [1, [{ type: 'welcome', role: 'play', back: true }]]);
  link.close();
});

test("a seat given up on is anyone's, though strangers knocked meanwhile, and the token is worth nothing more", async () => {
  const { link, begun, knock } = await seatKept();
  await knock('other');
  link.freeSeat();
  assert.deepEqual([link.seatFree, link.token], [true, '']);
  await knock();
  assert.equal(begun.joins, 2);
  link.close();
});

/** A host that has opened its room again, for the guest with the token 'guest'. */
async function reopened() {
  const host = await hosting(NET, { again: { code: 'ABCDE', token: 'guest' } });
  /** Someone knocks with this token. Returns what the host answers, and how many sessions it has begun. */
  const knock = async (token: string) => {
    const conn = await host.knocks({ token });
    return [(conn.sent[0] as { type: string }).type, host.begun.joins];
  };
  return { ...host, knock };
}

test('a room opened again turns away who watched before, as its seat is not free yet', async () => {
  const { link, knock } = await reopened();
  assert.equal(link.seatFree, false);
  assert.deepEqual(await knock('watcher'), ['full', 0]);
  link.close();
});

test('a room opened again gives the seat to the guest who had it, though who watched asked first', async () => {
  const { link, knock } = await reopened();
  await knock('watcher');
  assert.deepEqual(await knock('guest'), ['welcome', 1]);
  link.close();
});

test('once the guest of a room opened again has come and gone, anyone may have the seat', async () => {
  const { link, knock } = await reopened();
  await knock('guest');
  link.freeSeat();
  assert.deepEqual(await knock('watcher'), ['welcome', 2]);
  link.close();
});

test('a room opened again waits no longer than 15 seconds for a guest who is not coming', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { link, knock } = await reopened();
  assert.deepEqual(await knock('watcher'), ['full', 0]);
  now += 15_001;
  assert.deepEqual(await knock('watcher'), ['welcome', 1]);
  link.close();
});

test('a joiner who leaves while the host waits for them to ask frees the seat at once, and says they left', async () => {
  const { link, failed, arrives } = await hosting();
  const guest = arrives();
  guest.opens();
  guest.close();
  await tick();
  assert.deepEqual([failed.map((e) => [e.stage, e.kind]), link.seatFree], [[['connect', 'closed']], true]);
  link.close();
});
