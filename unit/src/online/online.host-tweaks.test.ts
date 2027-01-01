// The host's config tweaks in a room: who plays by them, what comes while they load or are edited, and in a match.
// Rooms as in unit/src/online/online.test.ts. (The host's config editor: integration/online/tweaks.test.ts.)
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, shipped, Room } from './room.ts';
import { PROTOCOL_VERSION, type Received } from '../../../src/online/protocol.ts';
import type { Channel } from '../../../src/online/net.ts';
import { TALON, assertSays, assertStarts, hostSaves, inStep, pickOf, readies, states, width } from './online-room.ts';

/** A host with a wider arena, a guest with a tweak of its own, and a spectator. */
async function underHostTweaks(): Promise<Room> {
  const r = await room({ host: width(3000), guest: { [TALON]: { crew: 1 } } });
  r.watch(await browser());
  r.settleTo(() => r.watchers[0].online!.settled, "the spectator has the host's config");
  return r;
}
/** ...who have played, and then the guest and the spectator have left. */
async function leftAfterPlaying(): Promise<Room> {
  const r = await underHostTweaks();
  r.ready();
  r.run(150);
  r.watchers[0].leaveOnline();
  r.guest.leaveOnline();
  return r;
}

test("the guest and spectators play by the host's tweaks", async () => {
  const r = await underHostTweaks();
  assert.deepEqual(
    r.all((g) => g.config.game.arena.width),
    [3000, 3000, 3000],
  );
});

test("a guest's own tweaks do not count under the host's", async () => {
  const r = await underHostTweaks();
  assert.equal(r.guest.ship('talon_interceptor').crew, r.host.ship('talon_interceptor').crew);
  assert.notEqual(r.host.ship('talon_interceptor').crew, 1);
});

test("a match under the host's tweaks stays in step", async () => {
  const r = await underHostTweaks();
  r.ready();
  r.run(150); // over two fingerprint checks
  inStep(r);
});

test('a guest and a spectator who leave get their own config back', async () => {
  const {
    guest,
    watchers: [watcher],
  } = await leftAfterPlaying();
  for (const g of [guest, watcher]) assert.equal(g.config.game.arena.width, shipped.game.arena.width);
  assert.equal(guest.ship('talon_interceptor').crew, 1);
});

test("a guest who joins again plays by the host's tweaks again, and the old connection closing late ends nothing", async () => {
  const r = await leftAfterPlaying(),
    { guest } = r;
  r.settle();
  assert.ok(r.host.online!.waiting);
  r.join(guest);
  r.settleTo(() => guest.online!.settled, "the guest has the host's config again");
  r.pass(1);
  assert.equal(guest.config.game.arena.width, 3000);
  r.ready();
  assert.deepEqual([r.host.state, guest.state], ['playing', 'playing']);
});

test('the host sends its tweaks once for each config, however often it is told of another', async () => {
  const r = await room({ host: { [TALON]: { crew: 21 } } });
  const o = r.host.online!,
    sent = { guest: 0, spectator: 0 };
  r.hostLink.loses = (m) => {
    if (m.type === 'tweaks') sent.guest++;
    return false;
  };
  // A spectator's end of a connection, talking for itself.
  const spec: Channel = {
    send: (m) => {
      if (m.type === 'tweaks') sent.spectator++;
    },
    close() {},
    onMessage() {},
    onClose() {},
  };
  o.addSpectator(spec);
  for (let i = 0; i < 20; i++) {
    o.receive({ type: 'hello', v: PROTOCOL_VERSION, config: `other ${i}` });
    spec.onMessage({ type: 'hello', v: PROTOCOL_VERSION, config: `other ${i}` });
  }
  assert.deepEqual(sent, { guest: 0, spectator: 1 }, 'the guest already has them; the spectator gets them once');
});

/** What a guest, or a spectator, is told as it leaves over these tweaks from the host. */
async function leftOver(watching: boolean, files: unknown, configVersion: unknown = 1) {
  const r = await room();
  if (watching) r.watch(await browser());
  r.settle();
  const g = watching ? r.watchers[0] : r.guest;
  g.online!.useHostTweaks({ type: 'tweaks', files, configVersion, config: 'not-this-one' });
  assert.equal(g.online, null);
  return g.left!;
}

for (const [what, files, version] of [
  ['with HTML for a number', { [TALON]: { score: '<img src=x onerror="window.__pwned=1">' } }],
  ['with a number for a whole section', { 'config/game.json': { render: 5 } }],
  ['of a file outside config/', { 'index.html': {} }],
  ['that are missing', undefined],
  ['in a format from a newer build', width(3100), 999],
  ['whose format is no number', width(3100), 'x'],
] as const) {
  test(`tweaks ${what} end the game, and offer no reload`, async (t) => {
    t.mock.method(console, 'error', () => {}); // each refused file is logged there
    const { reason, reload } = await leftOver(false, files, version);
    assertSays(reason, 'could not be used');
    assert.equal(reload, false);
  });
}

// Tweaks that load, but don't give the config the host says they make: different config files underneath.
for (const [who, watching, whom] of [
  ['guest', false, 'your opponent'],
  ['spectator', true, 'the host'],
] as const) {
  test(`tweaks that give the ${who} another config than the host's end the game, with a reload and the invite link`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { reason, reload, keepInvite } = await leftOver(watching, width(3100));
    assertStarts(reason, `You and ${whom} are running different versions of the game (or of its config files)`);
    assert.deepEqual([reload, keepInvite], [true, true]); // (the host's room stays open)
  });
}

test("a guest loading the host's tweaks keeps its own sound and connection settings, whatever the host's are", async (t) => {
  t.mock.method(console, 'error', () => {});
  const g = (await room()).guest;
  g.online!.useHostTweaks({
    type: 'tweaks',
    files: { ...width(3100), 'config/sound.json': { enabled: 'loud' }, 'config/net.json': { pingSeconds: 'often' } },
    configVersion: 1,
    config: 'not-this-one',
  });
  assertSays(g.left!.reason, 'different versions'); // everything loaded: only the made-up fingerprint is wrong
});

/** The host has saved a wider arena, which is still on its way to the guest, who was ready, and to a spectator. `arrive` brings it. */
async function tweaksOnTheirWay() {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  r.guest.online!.setReady();
  r.settle();
  const late = [r.hostLink, theirs.other].map((link) => ({ link, deliver: link.deliver }));
  for (const { link } of late) link.deliver = () => false;
  await hostSaves(r, width(3000));
  return {
    r,
    theirs,
    host: r.host,
    guest: r.guest,
    arrive() {
      for (const { link, deliver } of late) link.deliver = deliver;
      r.settle();
    },
  };
}

test('the host\'s new tweaks take back everyone\'s "ready", and the spectators, until they have them', async () => {
  const { host } = await tweaksOnTheirWay();
  assert.deepEqual([readies(host), host.online!.watcherCount], [[false, false], 0]);
});

test('a "ready" from before the host\'s latest tweaks does not count, though it arrives after they were sent', async () => {
  const { host, guest } = await tweaksOnTheirWay();
  host.online!.receive(pickOf(guest, { ready: true }));
  assert.deepEqual(readies(host), [false, false]);
});

test('a "watch" from before the host\'s latest tweaks does not count, though it arrives after they were sent', async () => {
  const { r, theirs, host } = await tweaksOnTheirWay();
  theirs.send({ type: 'watch' });
  r.settle();
  assert.equal(host.online!.watcherCount, 0);
});

test("no match starts on a guest without the host's latest tweaks, though the host believes it to be ready", async () => {
  const { host } = await tweaksOnTheirWay();
  for (const p of host.picks) p.ready = true;
  host.online!.maybeStart();
  assert.equal(host.state, 'menu');
});

test("once the host's new tweaks arrive, the guest is told of them, and all play by them", async () => {
  const { r, host, guest, arrive } = await tweaksOnTheirWay();
  arrive();
  assert.deepEqual([guest.config.game.arena.width, host.online!.watcherCount], [3000, 1]);
  assert.deepEqual(
    [guest.toastText, readies(host), readies(guest)],
    ['The host changed the config tweaks.', [false, false], [false, false]],
  );
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a spectator who hears late that the host changed its tweaks and put them back sees the match that has begun, under them', async () => {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  // The spectator has these, but its hello is still on its way when the host saves others, and then these again.
  const { deliver } = theirs,
    hold = () => false;
  theirs.deliver = hold;
  for (const w of [3000, 3200]) {
    await hostSaves(r, width(w));
    r.settleTo(() => watcher.config.game.arena.width === w, 'the spectator has them');
  }
  theirs.other.deliver = hold;
  await hostSaves(r, width(3000));
  theirs.deliver = deliver;
  r.settleTo(
    () => r.guest.config.game.arena.width === 3000 && r.host.online!.guestConfig === r.host.online!.configHash,
    'the guest has them',
  );
  r.ready();
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  theirs.other.deliver = deliver;
  r.settle();
  assert.equal(watcher.state, 'playing');
  assert.equal(watcher.world!.game.arena.width, 3000);
  r.run(150);
  inStep(r);
  assert.deepEqual([...watcher.online!.odd], []);
});

test('a spectator with tweaks on their way as a player comes back is told once it has them', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.guest.hide();
  r.settle();
  const [watcher] = r.watchers,
    sp = r.host.online!.spectators[0];
  assert.deepEqual(watcher.online!.away, [false, true]);
  sp.ready = false; // as when the host saves its tweaks
  r.guest.hide(false);
  r.settle();
  assert.deepEqual(watcher.online!.away, [false, true]);
  watcher.online!.link.send({ type: 'watch' });
  r.settle();
  assert.deepEqual(watcher.online!.away, [false, false]);
});

test('tweaks the host saves while it waits for another player reach the spectators at once, and the next guest', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.guest.leaveOnline();
  r.settle();
  r.host.tweaks = { files: width(3000) };
  r.host.useGameConfig((await browser(width(3000))).config);
  r.host.online!.configChanged();
  r.settleTo(() => r.host.online!.watcherCount === 1, 'the spectator has the tweaks');
  assert.equal(r.watchers[0].config.game.arena.width, 3000);
  const next = await browser();
  r.join(next);
  r.settleTo(() => next.config.game.arena.width === 3000 && next.online!.settled, 'the next guest has them');
});

test('a spectator who comes to a host with tweaks just as the guest leaves gets to watch', async () => {
  const r = await room({ host: width(3000) });
  r.watch(await browser());
  r.guest.leaveOnline();
  r.settleTo(() => r.host.online!.watcherCount === 1, 'the spectator watches');
  assert.ok(r.watchers[0].online!.waiting);
});

test('tweaks that come during a match are left alone', async () => {
  // What the host sends when it saves these.
  const { host } = await room({ host: width(3000) }),
    other = { type: 'tweaks', files: width(3000), config: host.online!.configHash } as Received;
  const r = await room(),
    session = r.guest.online!,
    applied = mock.method(r.guest, 'useGameConfig');
  r.ready();
  const { hostTicks } = session;
  assert.ok(hostTicks);
  session.receive(other);
  r.run(150);
  assert.deepEqual(
    [session.hostTicks === hostTicks, applied.mock.callCount(), [...session.odd]],
    [true, 0, ['tweaks']],
  );
  inStep(r);
});

test('tweaks that reach a spectator during a match are not loaded', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.ready();
  const session = r.watchers[0].online!,
    applied = mock.method(r.watchers[0], 'useGameConfig');
  session.receive({ type: 'tweaks', files: width(3000), config: 'theirs' });
  assert.deepEqual([applied.mock.callCount(), [...session.odd]], [0, ['tweaks']]);
  r.run(150);
  inStep(r);
});

test('the host starts no match while it edits its tweaks', async () => {
  const r = await room();
  r.host.overlay = 'tweaks';
  r.ready();
  assert.deepEqual(states(r), ['menu', 'menu']);
  r.host.overlay = 'menu';
  r.host.online!.maybeStart();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing']);
});
