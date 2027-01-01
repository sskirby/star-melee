// Joining a room (NetLink.join): each way it can fail says which step failed and why,
// in words a player can act on. PeerJS is replaced by a stand-in the tests drive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_GAME } from '../../../src/online/net.ts';
import { FakePeer } from './fakes/peerjs.ts';
import { NET, IMPATIENT, TestLink, failure, timeout, tick, joining, newestPeer } from './net.set-up.ts';
import { assertSays } from '../../support/says.ts';

test('a code nobody hosts: the broker says so, and so do we', async () => {
  const { link, result, peer } = await joining();
  peer.emit('error', { type: 'peer-unavailable', message: 'Could not connect to peer test-ABCDE' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind, err.message], ['connect', 'peer-unavailable', NO_GAME]);
  assert.deepEqual(link.stages, ['library', 'server', 'connect']);
});

test('no route between the two networks fails at once, not after the timeout, and says why', async () => {
  const { result, conn } = await joining();
  conn.emit('error', { type: 'negotiation-failed', message: 'Negotiation of connection to test-ABCDE failed.' });
  const err = await failure(result);
  assert.deepEqual([err.stage, err.kind], ['connect', 'negotiation-failed']);
  assertSays(err.message, 'direct connection');
});

test('a connection that closes before it opens is a connection that could not get through', async () => {
  const { result, conn } = await joining();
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

test('a matchmaking server that does not answer fails at the server step', async () => {
  FakePeer.server = () => {}; // never opens
  const err = await timeout(new TestLink(IMPATIENT).join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'timeout']);
  assert.ok(newestPeer().destroyed);
});

test('an error from the matchmaking server fails at the server step, and says to check the connection', async () => {
  FakePeer.server = (peer) => peer.emit('error', { type: 'network', message: 'Lost connection to server.' });
  const err = await failure(new TestLink().join('ABCDE'));
  assert.deepEqual([err.stage, err.kind], ['server', 'network']);
  assertSays(err.message, 'internet connection');
});

test('a browser that cannot make peer-to-peer connections is told so', async () => {
  FakePeer.server = (peer) => peer.emit('error', { type: 'browser-incompatible', message: '' });
  const err = await failure(new TestLink().join('ABCDE'));
  assertSays(err.message, 'This browser cannot');
});

/** A guest whose connection to the host has opened, and who waits for its answer. */
async function connected(link = new TestLink()) {
  const guest = await joining(link);
  guest.conn.opens();
  await tick();
  return guest;
}

test('a host that welcomes a joiner to watch is heard', async () => {
  const { result, conn } = await connected();
  conn.emit('data', { type: 'welcome', role: 'watch' });
  assert.deepEqual(await result, { code: 'ABCDE', role: 'watch' });
});

for (const [what, answer, kind] of [
  ['that it is full', { type: 'full' }, 'full'],
  ['as an older build does', { type: 'hello', v: 1, config: 'x' }, 'version'],
  ['nothing', null, 'timeout'],
] as const) {
  test(`a host that answers ${what} fails the join at the answer step`, async () => {
    const { link, result, conn } = await connected(new TestLink(answer ? NET : IMPATIENT));
    if (answer) conn.emit('data', answer);
    const err = await (answer ? failure : timeout)(result);
    assert.deepEqual([err.stage, err.kind], ['answer', kind]);
    assert.deepEqual(link.stages, ['library', 'server', 'connect', 'answer']);
  });
}

test('an empty code is turned down before anything is loaded', async () => {
  const link = new TestLink();
  const err = await failure(link.join(' - '));
  assert.deepEqual([err.kind, link.stages], ['empty-code', []]);
});

for (const typed of ['abcde', ' ABC-de ', 'a b c d e']) {
  test(`a room code can be typed as "${typed}"`, async () => {
    const { result, peer, conn } = await joining(new TestLink(), typed);
    assert.deepEqual(peer.called, ['test-ABCDE'], typed);
    conn.opens();
    conn.emit('data', { type: 'welcome', role: 'play' });
    assert.deepEqual(await result, { code: 'ABCDE', role: 'play' });
  });
}

test('the joiner asks as soon as its connection opens', async () => {
  const { result, conn } = await joining();
  conn.opens();
  assert.deepEqual(conn.sent, [{ type: 'ask' }]);
  conn.emit('data', { type: 'welcome', role: 'play' });
  await result;
});

test('a joiner who only wants to watch says so', async () => {
  const { link, result, conn } = await joining(new TestLink(), 'ABCDE', 'mine', true);
  conn.opens();
  assert.deepEqual(conn.sent, [{ type: 'ask', token: 'mine', watch: true }]);
  conn.emit('data', { type: 'welcome', role: 'watch' });
  assert.equal((await result).role, 'watch');
  link.close();
});

for (const [what, go] of [
  ['joining', (l: TestLink) => l.join('ABCDE')],
  ['hosting', (l: TestLink) => l.host(() => {})],
] as const) {
  test(`a link closed while ${what}, before the matchmaking server answers, never calls the host or keeps a room`, async () => {
    FakePeer.server = () => {}; // the answer comes later
    const link = new TestLink();
    const result = go(link);
    result.catch(() => {});
    await tick();
    await tick();
    const peer = newestPeer();
    link.close();
    peer.emit('open');
    await failure(result);
    assert.ok(peer.destroyed);
    assert.deepEqual(peer.called, []);
  });
}

test('a link closed while PeerJS is still loading makes no peer at all', async () => {
  const link = new TestLink();
  const result = link.join('ABCDE');
  link.close();
  await failure(result);
  assert.equal(FakePeer.made.length, 0);
});
