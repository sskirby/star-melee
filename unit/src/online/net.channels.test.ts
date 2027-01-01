// The channels between two browsers once they are connected (NetLink, PeerChannel): how one that closes is
// heard of, and the one beside it for the keys. PeerJS is replaced by a stand-in the tests drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS_BUFFER_LIMIT, type Channel } from '../../../src/online/net.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { FakeConn, channelOn } from './fakes/peerjs.ts';
import { NET, tick, hosting, joined } from './net.set-up.ts';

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

/** `ch` sends, and its connection `conn` is only then found closed. Returns what happened, in order. */
async function sendIntoClosed(ch: Channel, conn: FakeConn): Promise<string[]> {
  const order: string[] = [];
  ch.onClose = () => order.push('closed');
  conn.send = () => conn.close(); // as PeerJS does when its data channel throws
  ch.send({ type: 'ping', ts: 1 });
  order.push('sent');
  await tick();
  return order;
}

test('a connection found closed during a send says so to a player once the sender is done', async () => {
  const { link, conn } = await joined();
  assert.deepEqual(await sendIntoClosed(link, conn), ['sent', 'closed']);
});

test("a connection found closed during a send says so to a spectator's host once the sender is done", async () => {
  const spectator = new FakeConn();
  const channel = channelOn(spectator);
  spectator.open = true;
  assert.deepEqual(await sendIntoClosed(channel, spectator), ['sent', 'closed']);
});

test("a spectator's link passes on that the seat is free", async () => {
  const { link, conn } = await joined();
  const got: string[] = [];
  link.onMessage = (m) => got.push(m.type);
  conn.emit('data', { type: 'seat', free: true });
  assert.deepEqual(got, ['seat']);
  link.close();
});

test("keys are not queued behind a choked link: the next frame's message says it all again", async () => {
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

/** A host with a guest, and a third who came after: `ch` is the host's channel to them, `keys` their keys channel. */
async function thirdCame() {
  const come: Channel[] = [];
  const { link, knocks } = await hosting(NET, {
    onJoin: (link) => {
      link.onSpectator = (ch) => {
        come.push(ch);
        return true;
      };
    },
  });
  await knocks();
  const third = await knocks();
  return { link, third, ch: come[0], keys: third.keys! };
}
const ticks: NetMessage = { type: 'ticks', w: 1, t: 0, b: [0, 0, 0], ack: 0, came: 0 };
/** Keys for tick `t`, as they travel. */
const keysAt = (t: number) => JSON.stringify({ type: 'in', w: 1, t, b: [1], at: 0, ack: 0 });

test('keys go out on their own channel to someone who came after the second player, too', async () => {
  const { link, third, ch, keys } = await thirdCame();
  const before = third.sent.length;
  ch.send(ticks);
  assert.deepEqual([keys.sent.length, third.sent.length], [1, before]);
  link.close();
});

test('keys for someone who came after the second player are not queued behind a choked link', async () => {
  const { link, ch, keys } = await thirdCame();
  ch.send(ticks);
  keys.bufferedAmount = KEYS_BUFFER_LIMIT + 1;
  ch.send(ticks);
  assert.equal(keys.sent.length, 1, 'not queued behind a choked link');
  link.close();
});

test('nothing but keys is taken from the keys channel of someone who came after the second player', async () => {
  const { link, ch, keys } = await thirdCame();
  const got: string[] = [];
  ch.onMessage = (m) => got.push(m.type);
  for (const data of [keysAt(0), 'not JSON', 5, JSON.stringify({ type: 'bye' })]) keys.hears(data);
  assert.deepEqual(got, ['in'], 'nothing but keys is taken from there');
  link.close();
});

test('no keys are taken from someone who came after the second player once their channel is closed', async () => {
  const { link, ch, keys } = await thirdCame();
  const got: string[] = [];
  ch.onMessage = (m) => got.push(m.type);
  keys.hears(keysAt(0));
  ch.close();
  keys.hears(keysAt(1));
  assert.deepEqual(got, ['in']);
  link.close();
});
