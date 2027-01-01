// A host's room and its code on the matchmaking server (NetLink.host): getting one, getting it back after a reload,
// and what becomes of it when the server drops. Who gets into the room: net.seat.test.ts.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrokerState } from '../../../src/match/online-room.ts';
import type { NetConfig } from '../../../src/config/types.ts';
import { FakePeer } from './fakes/peerjs.ts';
import { readJson } from '../../support/helpers.ts';
import { NET, TestLink, failure, sleep, tick, hosting } from './net.set-up.ts';

const taken = (peer: FakePeer) => peer.emit('error', { type: 'unavailable-id', message: 'ID is taken' });

test('a room code is six letters, without vowels or Y', () => {
  const link = new TestLink(readJson('config/net.json'));
  for (let i = 0; i < 100; i++) assert.match(link.newCode(), /^[B-DF-HJ-NP-TV-XZ]{6}$/);
});

test('a host whose room code someone else has draws another', async () => {
  let tries = 0;
  FakePeer.server = (peer) => {
    if (++tries < 3) taken(peer);
    else peer.emit('open');
  };
  const link = new TestLink(),
    codes = ['AAAAA', 'BBBBB', 'CCCCC'];
  link.newCode = () => codes.shift()!;
  assert.equal(await link.host(() => {}), 'CCCCC');
  assert.deepEqual(
    FakePeer.made.map((p) => [p.id, p.destroyed]),
    [
      ['test-AAAAA', true],
      ['test-BBBBB', true],
      ['test-CCCCC', false],
    ],
  );
  assert.equal(link.peer, FakePeer.made[2] as unknown);
  link.close();
});

test('a host gives up if every room code it draws is taken', async () => {
  FakePeer.server = taken;
  const err = await failure(new TestLink().host(() => {}) as Promise<unknown>);
  assert.deepEqual([err.stage, FakePeer.made.length], ['server', 5]);
});

/** Lets promises settle, and now and then a second pass, until `done` (or it is clear that it won't be). The seconds passed. */
async function waitOut(done: () => boolean): Promise<number> {
  let waits = 0;
  for (let i = 0; i < 200 && !done(); i++) {
    await Promise.resolve();
    if (i % 20 === 19) {
      mock.timers.tick(1000);
      waits++;
    }
  }
  return waits;
}

/**
 * A host whose page reloaded opens its room 'ABCDE' again, and the server refuses it that code `refusals` times.
 * Returns the code it gets, and how many waits of a second that took.
 */
async function reopening(refusals: number): Promise<[string, number]> {
  let left = refusals;
  FakePeer.server = (peer) => {
    if (peer.id === 'test-ABCDE' && left-- > 0) taken(peer);
    else peer.emit('open');
  };
  const link = new TestLink();
  link.newCode = () => 'FRESH';
  let code = '';
  void link
    .host(() => {}, { code: 'ABCDE' })
    .then((c) => {
      code = c;
    });
  const waits = await waitOut(() => !!code);
  link.close();
  return [code, waits];
}

for (const [when, refusals, code, waits] of [
  ['at once if the matchmaking server has let go of it', 0, 'ABCDE', 0],
  ['once the matchmaking server lets go of it', 3, 'ABCDE', 3],
  ['never, and gets a new one, if the matchmaking server holds on to it', 99, 'FRESH', 5],
] as const) {
  test(`a host whose page reloaded gets its old room code back ${when}`, async () => {
    assert.deepEqual(await reopening(refusals), [code, waits]);
  });
}

/** A host with its room open, and what it says of its link to the matchmaking server from now on. */
async function onTheServer(net: NetConfig = NET) {
  const host = await hosting(net);
  const states: BrokerState[] = [];
  host.link.onBroker = (s) => states.push(s);
  return { ...host, states };
}
/** ...which dropped once, and came back. */
async function droppedAndBack() {
  const host = await onTheServer({ ...NET, connectTimeoutSeconds: 0.2 });
  host.peer.drop();
  await tick();
  host.peer.emit('open');
  return host;
}
/** ...and dropped again, for good. */
async function gone() {
  const host = await droppedAndBack();
  host.peer.drop();
  await tick();
  host.peer.drop(); // that try failed too
  await sleep(250);
  return host;
}

test('the host gets its room back after the matchmaking server drops', async () => {
  const { peer, states } = await droppedAndBack();
  assert.equal(peer.reconnects, 1, 'tries to get the code back at once');
  assert.deepEqual(states, ['lost', 'back']);
  assert.equal(peer.destroyed, false, 'the connection to the other player would go with it');
});

test("the host says when it can't get its room back", async () => {
  const { states } = await gone();
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone']);
});

test('a host that hangs up itself tells nothing of its room', async () => {
  const { link, states } = await gone();
  link.close();
  assert.deepEqual(states, ['lost', 'back', 'lost', 'gone'], 'hanging up ourselves is not news');
});

test('a host whose code was taken while it was away hears that it is gone', async () => {
  const { link, peer, states } = await onTheServer();
  peer.drop();
  peer.emit('error', { type: 'unavailable-id', message: 'taken' });
  assert.deepEqual(states, ['lost', 'gone']);
  link.close();
});
