// Players whose copies of the game differ, joining each other online. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, room, Room } from './room.ts';
import { PROTOCOL_VERSION, type Received } from '../../../src/online/protocol.ts';
import type { Release } from '../../../src/browser/release.ts';
import { TWO, updatedBrowser, watchedRoom } from './online-room.ts';
import { assertSays, assertStarts } from '../../support/says.ts';

/** Host and guest meet afresh, one of them with this release. */
async function metAgain(who: 'host' | 'guest', release: Release): Promise<Room> {
  const r = await room();
  r.guest.goingOnline.leave();
  r.settle();
  r[who].release = release;
  r.connect();
  r.settle();
  return r;
}
/** A room that someone with a newer release came to watch. */
async function watchedWithNewer() {
  const r = await room();
  const page = await updatedBrowser();
  r.watch(page);
  r.settle();
  return { r, page };
}
/** The host hears from a guest with a newer release. */
const hearsOfTwo = (r: Room) =>
  r.host.online!.receive({ type: 'hello', v: PROTOCOL_VERSION, release: TWO, config: 'x', n: 0 });

const OLD_COPY = 'Your copy of the game is older than',
  ASK_THEM = 'copy of the game is older than yours. Ask them to reload';

test('a guest with a copy from before an update is told to reload, which brings it back into the room', async () => {
  const r = await metAgain('host', TWO);
  assertStarts(r.guest.left!.reason, OLD_COPY);
  assert.deepEqual([r.guest.left!.reload, r.guest.left!.keepInvite], [true, true]);
});

test('a host whose guest has the older copy asks them to reload, and keeps the room open', async () => {
  const r = await metAgain('host', TWO);
  assertSays(r.host.awaiting!.reason, ASK_THEM);
  assert.ok(r.host.online!.waiting);
});

test('a guest whose host has the older copy is told to ask them to reload, and waits for the room to open again', async () => {
  const r = await metAgain('guest', TWO);
  assertSays(r.guest.left!.reason, ASK_THEM);
  assert.deepEqual([r.guest.left!.reload, r.guest.left!.rejoin, r.guest.left!.keepInvite], [undefined, 'TEST', true]);
});

test('a host with the older copy is offered a reload that opens its room again', async () => {
  const r = await metAgain('guest', TWO);
  assertStarts(r.host.left!.reason, OLD_COPY);
  assert.deepEqual([r.host.left!.reload, r.host.left!.reopen], [true, { code: 'TEST' }]);
});

test('a host with the older copy keeps the seat for its guest through the reload', async () => {
  const r = await room();
  r.hostLink.token = 'secret';
  hearsOfTwo(r);
  assert.deepEqual(r.host.left!.reopen, { code: 'TEST', token: 'secret' }, 'whoever else comes');
});

test('those who watched a host with the older copy are told that it has to reload, and wait for it', async () => {
  const r = await watchedRoom(),
    [watcher] = r.watchers;
  hearsOfTwo(r);
  r.settle();
  assert.equal(watcher.left!.reason, 'The host has to reload the page for the latest version of the game.');
  assert.deepEqual([watcher.left!.rejoin, watcher.left!.keepInvite], ['TEST', true]);
});

// Built at the same moment, or saying nonsense: nobody knows whose is older.
const BOTH_RELOAD = 'running different versions of the game. Both reload';

test('two releases built at the same moment: both players are told to reload', async () => {
  const r = await metAgain('guest', { id: 'two', at: 1 });
  for (const g of [r.host, r.guest]) assertSays(g.left!.reason, BOTH_RELOAD);
});

test('a host that hears nonsense of when the other release was built says to reload both', async () => {
  const r = await metAgain('guest', { id: 'two', at: '9' } as unknown as Release);
  assertSays(r.host.left!.reason, BOTH_RELOAD);
});

test('a host that cannot tell whose release is older is told to host again, not offered its room again', async () => {
  const r = await metAgain('guest', { id: 'two', at: 1 });
  assert.equal(r.host.left!.reopen, undefined);
});

test('talk of releases from a copy like ours is only a goodbye', async () => {
  const r = await room();
  r.host.online!.receive({ type: 'bye', outdated: true });
  assertStarts(r.host.awaiting!.reason, 'Your opponent left the game');
});

// (A spectator doesn't wait: nobody tells the host to reload for them, so they would join again and again.)
test('a spectator with a newer release than the host leaves, and is told to join again once the host has reloaded', async () => {
  const { page } = await watchedWithNewer();
  assert.equal(
    page.left!.reason,
    "The host's copy of the game is older than yours. Ask them to reload the page, then join again.",
  );
  assert.deepEqual([page.left!.keepInvite, page.left!.rejoin], [true, undefined]);
});

test('a spectator with another release than the host leaves the players as they were', async () => {
  const { r } = await watchedWithNewer();
  assert.deepEqual([r.host.online!.watcherCount, r.host.left, r.guest.left], [0, null, null]);
});

test("a copy that does not know its release, as on a developer's own server, plays any with the same protocol", async () => {
  const r = await metAgain('guest', { id: 'dev', at: 3 });
  assert.deepEqual([r.host.left, r.guest.left], [null, null]);
});

/** A hello from an older protocol, and from a newer one. (A host from before version 44 can't open its room again.) */
const OLDER = { type: 'hello', v: 43, config: 'x' } as const,
  NEWER = { ...OLDER, v: PROTOCOL_VERSION + 1 };

/**
 * What the host, the guest or a spectator is told on a hello like this from the other side. `open`: the host's room
 * stays open, and it is told why it waits. Anyone else has left the game.
 */
async function told(who: 'host' | 'guest' | 'watcher', hello: Received) {
  const r = await room();
  const watcherLink = r.watch(await browser());
  r.settle();
  r.hostLink.token = 'secret';
  const g = who === 'watcher' ? r.watchers[0] : r[who];
  g.online!.receive(hello);
  if (g.online) return { reason: g.awaiting!.reason, open: true };
  // The other side hangs up too: that must not replace what we were told.
  ({ host: r.hostLink, guest: r.guestLink, watcher: watcherLink })[who].onClose();
  return { ...g.left!, open: false };
}

// Reloading helps only the older side.
test('a guest of a host with an older protocol is told to ask the host to reload', async () => {
  const left = await told('guest', { ...OLDER, v: 44 });
  assert.equal(left.reason, "The host's copy of the game is older than yours. Ask them to reload the page.");
});

test('a guest of a host too old to open its room again is told that the host has to host again', async () => {
  const left = await told('guest', OLDER);
  assert.equal(
    left.reason,
    "The host's copy of the game is older than yours. Ask them to reload the page and host again.",
  );
  assert.deepEqual([left.reload, left.rejoin, left.keepInvite], [undefined, undefined, undefined]);
});

test('a guest with the older protocol is offered a reload, and told to join again', async () => {
  const left = await told('guest', NEWER);
  assertStarts(
    left.reason,
    "Your copy of the game is older than your opponent's. Reload the page ",
    ' then join again',
  );
  assert.equal(left.reload, true);
});

test('a guest with the older protocol keeps the invite link', async () => {
  assert.equal((await told('guest', NEWER)).keepInvite, true);
});

test('a host whose guest has the older protocol asks them to reload and join again, and keeps its room open', async () => {
  const left = await told('host', OLDER);
  assertStarts(
    left.reason,
    "Your opponent's copy of the game is older than yours. Ask them to reload the page and join again",
  );
  assert.equal(left.open, true);
});

test('a host with the older protocol is offered a reload that opens its room again', async () => {
  const left = await told('host', NEWER);
  assertSays(left.reason, 'Reload the page ', ' which opens your room again with the same code');
  assert.equal(left.reload, true);
});

test('the reload that a host with the older protocol needs closes the room, to open it for this guest first', async () => {
  const left = await told('host', NEWER);
  assert.equal(left.open, false);
  assert.deepEqual(left.reopen, { code: 'TEST', token: 'secret' });
});

test('a spectator with the older protocol is offered a reload, and told that it is the host who is ahead', async () => {
  const left = await told('watcher', NEWER); // (a spectator is talking to the host, not an opponent)
  assertStarts(left.reason, "Your copy of the game is older than the host's. ", ' then join again');
  assert.equal(left.reload, true);
});

test("a spectator with the older protocol keeps the invite link, as the host's room stays open", async () => {
  const left = await told('watcher', NEWER);
  assert.deepEqual([left.keepInvite, left.rejoin], [true, undefined]);
});

test('a spectator of a host with an older protocol loses the invite link', async () => {
  const left = await told('watcher', OLDER);
  assert.deepEqual([left.keepInvite, left.rejoin], [undefined, undefined]);
});

test('a hello with junk for a version tells the guest that the two differ', async () => {
  const left = await told('guest', { type: 'hello', v: 'junk', config: 'x' });
  assertStarts(left.reason, 'You and your opponent are running different versions');
});
