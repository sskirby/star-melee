// The rules of an online game around its matches (OnlineSession in src/online.ts): joining,
// picking, starting, ending and rematches, team battles, spectators, the host's tweaks, and
// losing the other side. Two or more sessions talk to each other in one process (test/room.ts).
// How a match ends is also modelled in tla/Match.tla. What shows on the screen is in test/online-screens.test.ts.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, shipped, sleepThrough, wait, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { GameState } from '../src/match-flow.ts';
import { PROTOCOL_VERSION, type NetMessage, type Received } from '../src/protocol.ts';
import type { Release } from '../src/release.ts';
import type { Channel } from '../src/net.ts';
import { hashWorld } from '../src/netstate.ts';
import { NORMAL_CUSTOM } from '../src/custom-hazards.ts';
import { Replay } from '../src/replay.ts';
import type { TweakFiles } from '../src/types.ts';
import { rampUp } from '../src/curves.ts';

const TALON = 'config/ships/talon_interceptor.json';
const width = (width: number): TweakFiles => ({ 'config/game.json': { arena: { width } } });

/** The pick `g`'s player would send, with these changes. */
const pickOf = (g: FakeGame, change: Partial<Extract<Received, { type: 'pick' }>> = {}): Received => {
  const { ship, budget, team } = g.picks[g.online!.me];
  return { type: 'pick', ship, ready: false, budget, team, round: g.online!.matches, mode: g.mode, arena: g.arena, ...change };
};
/** Fail unless `text` says each of these, in this order. */
function assertSays(text: string | null | undefined, ...parts: string[]) {
  let from = 0;
  for (const part of parts) {
    const at = (text ?? '').indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not${text?.includes(part) ? ' at that point' : ''} in: ${text}`);
    from = at + part.length;
  }
}
/** ...and starts with the first of them. */
function assertStarts(text: string | null | undefined, start: string, ...then: string[]) {
  assert.ok(text?.startsWith(start), `does not start "${start}": ${text}`);
  assertSays(text, start, ...then);
}
const states = (r: Room) => r.all((g) => g.state);
const readies = (g: FakeGame) => g.picks.map((p) => !!p.ready);
const shipIds = (g: FakeGame) => g.world?.ships.map((s) => s.cfg.id);
const crews = (g: FakeGame) => g.world!.ships.map((s) => s.crew);
/** Everyone is in the same match, in step, without having had to put any world right. */
function inStep(r: Room) {
  const lock = r.host.online!.lock!;
  for (const g of r.all((g) => g)) {
    assert.equal(g.state, 'playing');
    assert.deepEqual(shipIds(g), shipIds(r.host));
    assert.equal(g.online!.lock!.resyncs, 0);
    assert.ok(g.online!.lock!.tick > lock.tick - 30, `tick ${g.online!.lock!.tick}, the host's ${lock.tick}`);
  }
}

// ---------------------------------------------------------------- joining

/** A page loaded before (at 1) or after the update that release 'two' is. */
const TWO = { id: 'two', at: 2 };

/** Host and guest meet afresh, one of them with this release. */
async function metAgain(who: 'host' | 'guest', release: Release): Promise<Room> {
  const r = await room();
  r.guest.leaveOnline();
  r.settle();
  r[who].release = release;
  r.connect();
  r.settle();
  return r;
}
/** A room that someone with this release came to watch. */
async function watchedWith(release: Release) {
  const r = await room();
  const page = await browser();
  page.release = release;
  r.watch(page);
  r.settle();
  return { r, page };
}
/** The host hears from a guest with a newer release. */
const hearsOfTwo = (r: Room) => r.host.online!.receive({ type: 'hello', v: PROTOCOL_VERSION, release: TWO, config: 'x', n: 0 });

const OLD_COPY = 'Your copy of the game is older than', ASK_THEM = 'copy of the game is older than yours. Ask them to reload';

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
  const r = await room();
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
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
  const { page } = await watchedWith(TWO);
  assert.equal(page.left!.reason, "The host's copy of the game is older than yours. Ask them to reload the page, then join again.");
  assert.deepEqual([page.left!.keepInvite, page.left!.rejoin], [true, undefined]);
});

test('a spectator with another release than the host leaves the players as they were', async () => {
  const { r } = await watchedWith(TWO);
  assert.deepEqual([r.host.online!.watcherCount, r.host.left, r.guest.left], [0, null, null]);
});

test('a copy that does not know its release, as on a developer\'s own server, plays any with the same protocol', async () => {
  const r = await metAgain('guest', { id: 'dev', at: 3 });
  assert.deepEqual([r.host.left, r.guest.left], [null, null]);
});

/** A hello from an older protocol, and from a newer one. (A host from before version 44 can't open its room again.) */
const OLDER = { type: 'hello', v: 43, config: 'x' } as const, NEWER = { ...OLDER, v: PROTOCOL_VERSION + 1 };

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
  assert.equal(left.reason, "The host's copy of the game is older than yours. Ask them to reload the page and host again.");
  assert.deepEqual([left.reload, left.rejoin, left.keepInvite], [undefined, undefined, undefined]);
});

test('a guest with the older protocol is offered a reload, and told to join again', async () => {
  const left = await told('guest', NEWER);
  assertStarts(left.reason, "Your copy of the game is older than your opponent's. Reload the page ", ' then join again');
  assert.equal(left.reload, true);
});

test('a guest with the older protocol keeps the invite link', async () => {
  assert.equal((await told('guest', NEWER)).keepInvite, true);
});

test('a host whose guest has the older protocol asks them to reload and join again, and keeps its room open', async () => {
  const left = await told('host', OLDER);
  assertStarts(left.reason, "Your opponent's copy of the game is older than yours. Ask them to reload the page and join again");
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

test('a spectator with the older protocol keeps the invite link, as the host\'s room stays open', async () => {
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

test('a spectator who heard the host\'s hello before its own session began still gets the view (as when its welcome was lost and came again)', async () => {
  const r = await room();
  r.host.pick({ ship: r.host.config.ships[7].id });
  r.watch(await browser(), { heardFirst: true });
  r.settle();
  assert.equal(r.host.online!.watcherCount, 1);
  assert.equal(r.watchers[0].picks[0].ship, r.host.config.ships[7].id);
});

test('a room takes no more spectators than its settings allow', async () => {
  const r = await room({ host: { 'config/net.json': { maxSpectators: 1 } } });
  r.watch(await browser());
  const ch: Channel = { send() {}, close() {}, onMessage() {}, onClose() {} };
  assert.equal(r.host.online!.addSpectator(ch), false);
  r.watchers[0].leaveOnline();
  r.settle();
  assert.equal(r.host.online!.addSpectator(ch), true, 'once one leaves there is room');
});

// ---------------------------------------------------------------- the host's tweaks

/** A host with a wider arena, a guest with a tweak of its own, and a spectator. */
async function underHostTweaks(): Promise<Room> {
  const r = await room({ host: width(3000), guest: { [TALON]: { crew: 1 } } });
  r.watch(await browser());
  await r.until(() => r.watchers[0].online!.settled, 'the spectator has the host\'s config');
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

test('the guest and spectators play by the host\'s tweaks', async () => {
  const r = await underHostTweaks();
  assert.deepEqual(r.all((g) => g.config.game.arena.width), [3000, 3000, 3000]);
});

test('a guest\'s own tweaks do not count under the host\'s', async () => {
  const r = await underHostTweaks();
  assert.equal(r.guest.ship('talon_interceptor').crew, r.host.ship('talon_interceptor').crew);
  assert.notEqual(r.host.ship('talon_interceptor').crew, 1);
});

test('a match under the host\'s tweaks stays in step', async () => {
  const r = await underHostTweaks();
  r.ready();
  r.run(150); // over two fingerprint checks
  inStep(r);
});

test('a guest and a spectator who leave get their own config back', async () => {
  const { guest, watchers: [watcher] } = await leftAfterPlaying();
  for (const g of [guest, watcher]) assert.equal(g.config.game.arena.width, shipped.game.arena.width);
  assert.equal(guest.ship('talon_interceptor').crew, 1);
});

test('a guest who joins again plays by the host\'s tweaks again, and the old connection closing late ends nothing', async () => {
  const r = await leftAfterPlaying(), { guest } = r;
  r.settle();
  assert.ok(r.host.online!.waiting);
  r.join(guest);
  await r.until(() => guest.online!.settled, 'the guest has the host\'s config again');
  r.pass(1);
  assert.equal(guest.config.game.arena.width, 3000);
  r.ready();
  assert.deepEqual([r.host.state, guest.state], ['playing', 'playing']);
});

test('the host sends its tweaks once for each config, however often it is told of another', async () => {
  const r = await room({ host: { [TALON]: { crew: 21 } } });
  const o = r.host.online!, sent = { guest: 0, spectator: 0 };
  r.hostLink.loses = (m) => { if (m.type === 'tweaks') sent.guest++; return false; };
  // A spectator's end of a connection, talking for itself.
  const spec: Channel = { send: (m) => { if (m.type === 'tweaks') sent.spectator++; }, close() {}, onMessage() {}, onClose() {} };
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
  await g.online!.useHostTweaks({ type: 'tweaks', files, configVersion, config: 'not-this-one' });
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
for (const [who, watching, whom] of [['guest', false, 'your opponent'], ['spectator', true, 'the host']] as const) {
  test(`tweaks that give the ${who} another config than the host's end the game, with a reload and the invite link`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { reason, reload, keepInvite } = await leftOver(watching, width(3100));
    assertStarts(reason, `You and ${whom} are running different versions of the game (or of its config files)`);
    assert.deepEqual([reload, keepInvite], [true, true]); // (the host's room stays open)
  });
}

test('a guest loading the host\'s tweaks does without files it keeps its own of, and is told if another does not arrive', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'setTimeout', (run: () => void) => { queueMicrotask(run); }); // no waits between tries
  const real = globalThis.fetch;
  const failing = (file: string) => { globalThis.fetch = (async (path: string, init) => (path === file ? new Response('', { status: 503 }) : real(path, init))) as typeof fetch; };
  try {
    const r = await room();
    failing('config/sound.json');
    const g = r.guest;
    await g.online!.useHostTweaks({ type: 'tweaks', files: width(3100), configVersion: 1, config: 'not-this-one' });
    assertSays(g.left!.reason, 'different versions'); // everything loaded: only the made-up fingerprint is wrong
    const other = (await room()).guest;
    failing('config/teams.json');
    await other.online!.useHostTweaks({ type: 'tweaks', files: width(3100), configVersion: 1, config: 'not-this-one' });
    assertStarts(other.left!.reason, 'Could not download config/teams.json (503), so you left the game.');
    assert.deepEqual([other.left!.reload, other.left!.keepInvite], [true, true]);
  } finally { globalThis.fetch = real; }
});

test('a guest stays ready when the host changes its tweaks and puts them back before the guest has loaded them', async () => {
  const r = await room();
  r.guest.online!.setReady();
  r.settle();
  assert.equal(readies(r.host)[1], true);
  // The guest only ever loads the last of the two: the config it has already.
  r.host.online!.configHash = 'other tweaks';
  r.host.online!.configChanged();
  assert.equal(readies(r.host)[1], false, 'until the guest says it has the tweaks');
  await r.until(() => readies(r.host)[1], 'the guest is ready again');
  assert.equal(readies(r.guest)[1], true);
  r.host.online!.setReady();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

/** The host saves these tweaks in the picker. The others have yet to load them. */
async function hostSaves(r: Room, files: TweakFiles) {
  const { config, tweaks } = await browser(files);
  r.host.tweaks = tweaks;
  r.host.useGameConfig(config);
  r.host.online!.configChanged();
  r.settle();
}

test('a "ready" or a "watch" from before the host\'s latest tweaks does not count until they have loaded', async () => {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  r.guest.online!.setReady();
  r.settle();
  await hostSaves(r, width(3000));
  const { host, guest } = r, o = host.online!;
  assert.deepEqual([readies(host), o.watcherCount], [[false, false], 0]);
  // Sent before the tweaks got there, but arriving after they were sent.
  o.receive(pickOf(guest, { ready: true }));
  theirs.send({ type: 'watch' });
  r.settle();
  assert.deepEqual([readies(host), o.watcherCount], [[false, false], 0]);
  // Nor does a match start on a guest the host only believes to be ready.
  for (const p of host.picks) p.ready = true;
  o.maybeStart();
  assert.equal(host.state, 'menu');
  host.picks[0].ready = false;
  await r.until(() => guest.config.game.arena.width === 3000 && o.watcherCount === 1, 'both have them');
  assert.deepEqual([guest.toastText, readies(host), readies(guest)], ['The host changed the config tweaks.', [false, false], [false, false]]);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a spectator still loading tweaks the host changed and put back sees the match that begins meanwhile, under them', async () => {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  // The spectator loads these, but its hello is still on its way when the host saves others, and then these again.
  const { deliver } = theirs, hold = () => false;
  theirs.deliver = hold;
  for (const w of [3000, 3200]) {
    await hostSaves(r, width(w));
    await r.until(() => watcher.config.game.arena.width === w, 'the spectator has them');
  }
  theirs.other.deliver = hold;
  await hostSaves(r, width(3000));
  theirs.deliver = deliver;
  await r.until(() => r.guest.config.game.arena.width === 3000 && r.host.online!.guestConfig === r.host.online!.configHash, 'the guest has them');
  r.ready();
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  theirs.other.deliver = deliver;
  r.settle();
  assert.equal(watcher.state, 'menu', 'still loading them');
  await r.until(() => watcher.state === 'playing', 'the spectator sees the match');
  assert.equal(watcher.world!.game.arena.width, 3000);
  r.run(150);
  inStep(r);
  assert.deepEqual([...watcher.online!.odd], []);
});

test('a guest shows the host\'s own team once it has tweaks that allow it', async () => {
  const r = await room({ host: { 'config/teams.json': { maxBudget: 500, defaultBudget: 500 } } }); // more than the guest's config allows
  r.settle();
  assert.deepEqual(r.guest.picks.map((p) => p.budget), [500, 100]);
  assert.deepEqual(r.guest.picks[0].team, r.host.picks[0].team);
});

test('a start that comes while the host\'s tweaks for it are loading waits for them', async () => {
  const r = await room();
  const { host, guest } = r;
  await hostSaves(r, width(3000));
  // (The guest's hello, which the host waits for before it starts, comes only once they are loaded: a start sooner than that is sent by hand.)
  host.online!.guestConfig = host.online!.configHash;
  for (const p of host.picks) p.ready = true;
  host.online!.maybeStart();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'menu']);
  await r.until(() => guest.state === 'playing', 'the match starts for the guest');
  assert.equal(guest.world!.game.arena.width, 3000);
  r.run(150);
  inStep(r);
});

// ---------------------------------------------------------------- the picker

test('the host refuses a guest team over its budget, and unreadies when the guest changes team', async () => {
  const r = await room();
  const { host, guest } = r;
  host.setMode('team');
  r.settle();
  assert.equal(guest.mode, 'team');
  const theirs = host.picks[1].team;
  assert.deepEqual(theirs, guest.picks[1].team);

  // A modified guest claims the whole roster on its budget and says it's ready: refused.
  host.online!.setReady();
  host.online!.receive(pickOf(guest, { team: host.config.ships.map((s) => s.id), ready: true }));
  assert.deepEqual([host.state, readies(host), host.picks[1].team], ['menu', [true, false], theirs]);

  // An honest new team after the host readied: the host has to look at it and ready again.
  const cheapest = host.config.ships.reduce((a, b) => (b.score < a.score ? b : a)).id;
  host.online!.receive(pickOf(guest, { team: [cheapest], ready: true }));
  assert.deepEqual([host.state, readies(host), host.picks[1].team], ['menu', [false, true], [cheapest]]);
  host.online!.setReady();
  assert.deepEqual([host.state, host.teamBattle.match?.teams[1].map((s) => s.id)], ['playing', [cheapest]]);
});

test('hazard level changes that cross settle on one level, and a "ready" given at another level does not count', async () => {
  const r = await room();
  const { host, guest } = r;
  const levels = () => r.all((g) => g.arena.hazards);
  // The guest picks Low and the host High at the same moment: each change is on its way when the other is made.
  guest.setArena({ hazards: 'low' });
  host.setArena({ hazards: 'high' });
  while (r.hostLink.deliver());
  assert.equal(guest.arena.hazards, 'low', 'its own, which the host has yet to hear of');
  r.settle();
  // Both end on the guest's Low, which reached the host last, not one on each.
  assert.deepEqual(levels(), ['low', 'low']);

  // A "ready" the guest gave at the level before doesn't count once the level has changed.
  host.online!.receive(pickOf(guest, { ready: true, arena: { hazards: 'high', rule: null } }));
  assert.equal(readies(host)[1], false);
  // The guest readies at Low; the host changes the level: the guest is no longer ready, on either screen.
  guest.online!.setReady();
  r.settle();
  assert.equal(readies(host)[1], true);
  host.setArena({ hazards: 'normal' });
  r.settle();
  assert.deepEqual([levels(), readies(host), readies(guest)], [['normal', 'normal'], [false, false], [false, false]]);
});

test('a "ready" that crosses the host switching to team battles does not count', async () => {
  const r = await room();
  const { host, guest } = r;
  guest.online!.setReady(); // for a duel
  host.setMode('team');
  while (r.guestLink.deliver());
  assert.deepEqual(readies(host), [false, false], 'not even until the guest says it is no longer ready');
  r.settle();
  assert.deepEqual([readies(host), readies(guest)], [[false, false], [false, false]]);
  host.online!.setReady();
  r.run(5);
  assert.deepEqual(states(r), ['menu', 'menu']);
});

test('a click in the other player\'s column changes nothing', async () => {
  const r = await room(), ids = shipped.ships.map((s) => s.id);
  r.host.choose(0, ids[4]);
  r.guest.choose(1, ids[5]);
  r.settle();
  for (const [g, other] of [[r.host, 1], [r.guest, 0]] as const) {
    g.online!.setReady();
    const theirs = structuredClone(g.picks[other]);
    for (const click of [() => g.choose(other, ids[6]), () => g.reroll(other), () => g.stepBudget(other, -1)]) {
      click();
      assert.deepEqual(g.picks[other], theirs, `${click}`);
    }
    assert.equal(g.picks[1 - other].ready, true);
    g.choose(1 - other, ids[4 + 1 - other]); // (their own: not ready any more)
    r.settle();
  }
});

test('switches between duel and team battle that cross settle on one, for a spectator too', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  // The guest tries Team battle and goes back to Duel, while the host picks Team battle: each change
  // is on its way when the other is made.
  r.guest.setMode('team');
  r.guest.setMode('duel');
  r.host.setMode('team');
  while (r.hostLink.deliver());
  assert.equal(r.guest.mode, 'duel', 'its own latest, which the host has yet to hear of');
  r.settle();
  assert.deepEqual(r.all((g) => g.mode), ['duel', 'duel', 'duel']);
  r.ready(); // both can play it
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('the guest\'s latest mode and hazard level stand, and so does its "ready", however late the host hears of the ones before', async () => {
  for (const change of [
    (g: FakeGame, first: boolean) => g.setMode(first ? 'team' : 'duel'),
    (g: FakeGame, first: boolean) => g.setArena({ hazards: first ? 'high' : 'normal' }),
  ]) {
    const r = await room();
    r.settle();
    change(r.guest, true);
    r.guestLink.deliver(); // the host has the first change only, and whatever it says to that is on its way
    change(r.guest, false);
    r.guest.online!.setReady();
    while (r.hostLink.deliver());
    assert.deepEqual([r.guest.mode, r.guest.arena.hazards, readies(r.guest)[1]], ['duel', 'normal', true]);
    r.settle();
    assert.deepEqual([r.host.mode, r.host.arena.hazards, readies(r.host)[1]], ['duel', 'normal', true]);
    // The host's next change is news again.
    change(r.host, true);
    r.settle();
    assert.deepEqual([r.guest.mode, r.guest.arena.hazards], [r.host.mode, r.host.arena.hazards]);
    assert.deepEqual(readies(r.guest), [false, false]);
  }
});

test('a change of mode or hazard level that reaches the host once the match has begun does not deafen the guest to the host\'s next', async () => {
  const r = await room();
  r.guest.online!.setReady();
  r.settle();
  r.host.online!.setReady(); // the match begins, and the guest changes its mind before it hears
  r.guest.setMode('team');
  r.guest.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([states(r), r.guest.mode, r.guest.arena.hazards], [['playing', 'playing'], 'duel', 'normal']);
  r.host.showMenu(); // (as after the match)
  r.guest.showMenu();
  r.settle();
  r.host.setMode('team');
  r.host.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.arena.hazards], ['team', 'high']);
});

test('spectators see the picker as the players do, and what they send changes nothing', async () => {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  assert.deepEqual([r.host, r.guest].map((g) => g.online!.watcherCount), [1, 1]);
  r.host.pick({ ship: 'random' });
  r.guest.pick({ ship: r.guest.config.ships[9].id });
  r.guest.setArena({ hazards: 'high' });
  r.settle(); // (the guest has to see the host's pick, or its "ready" is taken back)
  r.guest.online!.setReady();
  r.settle();
  const shown = (g: FakeGame) => [g.mode, g.arena.hazards, g.picks.map((p) => [p.ship, !!p.ready, p.budget, p.team])];
  assert.deepEqual(shown(watcher), shown(r.host));
  assert.deepEqual(readies(watcher), [false, true]);

  const before = structuredClone(shown(r.host));
  watcher.online!.setReady();
  watcher.setMode('team');
  watcher.setArena({ hazards: 'low' });
  for (const m of [pickOf(r.guest, { ready: false, ship: r.guest.config.ships[3].id }), { type: 'mode', mode: 'team' }, { type: 'arena', arena: { hazards: 'low', rule: null } }]) theirs.send(m as NetMessage);
  r.settle();
  assert.deepEqual(shown(r.host), before);
  assert.deepEqual(shown(r.guest), before);
});

// ---------------------------------------------------------------- starting a match

test('a match starts on both screens however odd the host\'s input delay settings', async () => {
  const r = await room({ host: { 'config/net.json': { delayMarginMs: 100_000, maxInputDelayMs: 100_000 } } });
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

test('every screen compares fingerprints as often as the host\'s settings say, whatever its own', async () => {
  const every = (seconds: number): TweakFiles => ({ 'config/net.json': { hashCheckSeconds: seconds } });
  const r = await room({ host: every(0.5), guest: every(3) });
  r.ready();
  r.run(30);
  r.watch(await browser());
  r.settle();
  assert.deepEqual(r.all((g) => g.online!.lock!.hashEvery), [60, 60, 60]);
  // Only a whole number of ticks is taken from the host...
  const o = r.guest.online!;
  assert.deepEqual([0, -5, 1.5, 'x', null, 60].filter((hashEvery) => o.checkStart({ ...o.start!, type: 'start', hashEvery })), [60]);
  assert.deepEqual([0, -5, 1.5, 'x', null, 360].filter((countdown) => o.checkStart({ ...o.start!, type: 'start', countdown })), [0, 360]);
  // ...and it never sends anything else, however long it asks for.
  r.host.showMenu();
  r.host.config.net = { ...r.host.config.net, hashCheckSeconds: 1e307 };
  r.settle();
  r.host.picks.forEach((p) => { p.ready = true; });
  r.host.online!.maybeStart();
  const start = r.hostLink.sending.map((m) => JSON.parse(m) as Received).find((m) => m.type === 'start');
  assert.ok(start && Number.isInteger(start.hashEvery));
});

test('a start that comes during a match is ignored, and the match goes on', async () => {
  const r = await room();
  let start: NetMessage | undefined;
  r.hostLink.loses = (m) => { if (m.type === 'start') start = m; return false; };
  r.ready();
  r.run(30);
  const session = r.guest.online!, { lock } = session;
  session.receive({ ...start, seed: 7 } as Received);
  session.receive({ ...start, config: 'one still to load' } as Received);
  assert.deepEqual([session.lock, session.waitingStart, [...session.odd]], [lock, null, ['start']]);
  r.run(150);
  inStep(r);
});

test('tweaks that come, or have loaded, during a match are left alone, and so is a start that waited for them', async () => {
  // What the host sends when it saves these.
  const [other] = [await room({ host: width(3000) })].map((r) => ({ type: 'tweaks', files: width(3000), config: r.host.online!.configHash }) as Received);
  for (const when of ['during', 'before', 'before, with a start'] as const) {
    const r = await room(), session = r.guest.online!;
    let start: NetMessage | undefined;
    r.hostLink.loses = (m) => { if (m.type === 'start') start = m; return false; };
    const applied = mock.method(r.guest, 'useGameConfig');
    if (when !== 'during') session.receive(other); // still loading when the match begins
    if (when.endsWith('start')) session.waitingStart = { start: { ...r.host.online!.start!, seed: 7 }, config: (other as { config: string }).config };
    r.ready();
    const { lock } = session;
    assert.ok(start && lock, when);
    if (when === 'during') session.receive(other);
    await r.until(() => session.odd.has('tweaks'), 'they are noted');
    r.run(150);
    assert.deepEqual([session.lock === lock, session.waitingStart, applied.mock.callCount()], [true, null, 0], when);
    inStep(r);
  }
});

test('a match that begins while the guest loads the tweaks it has once more goes on, with nothing to note', async () => {
  const r = await room({ host: width(3000) }), session = r.guest.online!;
  const said: string[] = [];
  r.guestLink.loses = (m) => { said.push(m.type); return false; };
  session.receive({ type: 'tweaks', files: width(3000), config: session.configHash });
  r.ready();
  const { lock } = session;
  assert.ok(lock);
  await r.until(() => said.includes('hello'), 'they have loaded');
  r.run(150);
  assert.deepEqual([session.lock === lock, [...session.odd]], [true, []]);
  inStep(r);
});

test('tweaks that reach a spectator during a match are not loaded', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.ready();
  const session = r.watchers[0].online!, seen = session.tweaksSeen;
  session.receive({ type: 'tweaks', files: width(3000), config: 'theirs' });
  assert.deepEqual([session.tweaksSeen, [...session.odd]], [seen, ['tweaks']]);
  r.run(150);
  inStep(r);
});

test('only an answer to a ping of ours counts as a round trip, and only once', async () => {
  const r = await room();
  r.pass(1);
  const session = r.guest.online!;
  session.rtts = [];
  r.hostLink.loses = (m) => m.type === 'pong'; // this test answers
  wait(1000);
  const [ts] = session.pings;
  wait(50);
  for (const t of [ts + 1e6, -5, 0, ts, ts]) session.receive({ type: 'pong', ts: t });
  assert.deepEqual(session.rtts, [50]);
});

test('the host starts no match while it edits its tweaks, or while they load', async () => {
  const r = await room();
  r.host.overlay = 'tweaks';
  r.ready();
  assert.deepEqual(states(r), ['menu', 'menu']);
  r.host.overlay = 'menu';
  r.host.editor.saving = true;
  r.host.online!.maybeStart();
  assert.equal(r.host.state, 'menu');
  r.host.editor.saving = false;
  r.host.online!.maybeStart();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

// ---------------------------------------------------------------- watching a match

test('someone who arrives during a match watches it live from there, and the rematch from its start', async () => {
  const r = await room();
  r.host.pick({ ship: 'talon_interceptor' });
  r.settle();
  r.ready();
  r.host.held = { ...r.host.held, thrust: true, left: true };
  r.run(90);
  r.watch(await browser());
  r.settle();
  assert.equal(r.watchers[0].state, 'playing');
  r.run(150); // over two fingerprint checks
  inStep(r);
  r.host.showMenu();
  r.guest.showMenu();
  r.settle();
  assert.deepEqual(states(r), ['menu', 'menu', 'menu']);
  r.guest.setArena({ hazards: 'high' });
  r.settle();
  r.ready();
  r.run(90);
  inStep(r);
  assert.equal(new Set(r.all((g) => g.world!.game.asteroids.respawnDelay)).size, 1, 'the same hazards');
});

test('a match sent to a spectator without the world it has reached is not begun', async () => {
  const r = await duelUnderway();
  r.watch(await browser());
  const late = r.watchers[0].online!;
  const { s, ...match } = r.host.online!.matchMessage(true) as Extract<NetMessage, { type: 'match' }>;
  assert.ok(s && match.n > 0);
  late.receive(match);
  assert.deepEqual([late.lock, r.watchers[0].state], [null, 'menu']);
  r.settle(); // the host's own
  r.run(60);
  assert.equal(r.watchers[0].state, 'playing');
  assert.ok(late.lock!.tick > match.n);
});

test('someone who arrives while the match is paused is told who paused it', async () => {
  const r = await room();
  r.ready();
  r.run(30);
  r.guest.online!.lock!.request = 'pause';
  r.run(20);
  r.watch(await browser());
  r.settle();
  const lock = r.watchers[0].online!.lock!;
  assert.deepEqual([lock.paused, lock.pausedBy], [true, 1]);
  // The host's answer to a spectator whose copy drifted says who paused too.
  lock.pausedBy = 0;
  lock.askForSnapshot();
  r.settle();
  assert.deepEqual([lock.awaitingSnapshot, lock.paused, lock.pausedBy], [false, true, 1]);
});

// ---------------------------------------------------------------- how a match ends

/** A duel that has just begun, with fingerprint checks off: a drift now is never put right. */
async function duelUnderway(): Promise<Room> {
  const r = await room();
  r.ready();
  r.run(30);
  checksOff(r);
  return r;
}
const checksOff = (r: Room) => { r.all((g) => { g.online!.lock!.hashEvery = 1e9; }); };

/** Destroy ship `i` in this browser's copy of the match, which then ends after `ticks` more, not the usual wait. */
function destroy(g: FakeGame, i: number, ticks = 1) {
  g.world!.ships[i].alive = false;
  g.world!.endTimer = (ticks - 0.5) * g.world!.dt; // half a tick short, so rounding can't add one
}

test('a duel ends with the host\'s result on every screen, even when the others\' worlds drifted at the end, or never end', async () => {
  for (const drift of [(g: FakeGame) => destroy(g, 0), () => {}]) {
    const r = await room();
    r.watch(await browser());
    r.settle();
    r.ready();
    r.run(30);
    checksOff(r);
    destroy(r.host, 1);
    drift(r.guest);
    drift(r.watchers[0]);
    r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over for everyone');
    assert.equal(r.host.endings[0].winner, 0);
    for (const g of [r.guest, ...r.watchers]) assert.deepEqual(g.endings, r.host.endings);
  }
});

/**
 * A duel with a spectator, paused on the way, that the fight itself ended: fragile ships fall into the planet, so the
 * ending comes from the keys alone. `mishap`: the guest's copy drifts, with time to be put right or without.
 */
async function foughtToTheEnd(mishap: 'none' | 'drift' | 'drift at the end'): Promise<Room> {
  const crew = { crew: 1, crewMax: 1 };
  const tweaks = {
    'config/game.json': { match: { startOrbiting: false, endDelay: 0.5 }, asteroids: { count: [0, 0] } },
    [TALON]: crew, 'config/ships/bastion_carrier.json': crew,
  } as unknown as TweakFiles;
  const r = await room({ host: tweaks });
  r.host.pick({ ship: 'talon_interceptor' });
  r.guest.pick({ ship: 'bastion_carrier' });
  r.watch(await browser());
  await r.until(() => r.watchers[0].online!.settled, 'the spectator has the host\'s config');
  r.ready();
  r.host.held = { ...r.host.held, thrust: true, left: true };
  r.run(60);
  r.host.online!.lock!.request = 'pause'; // paused steps are no part of the fight
  r.run(40);
  r.host.online!.lock!.request = 'resume';
  r.run(40);
  if (mishap === 'drift at the end') checksOff(r);
  if (mishap !== 'none') r.guest.world!.ships[0].x += 1e-6;
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over for everyone');
  r.host.held = { ...r.host.held, thrust: false, left: false };
  return r;
}

/** Fail unless this screen's recording of the duel replays as the host's does, to the end the host saw. */
function assertReplaysAsHosts(g: FakeGame, host: FakeGame) {
  const own = g.recording!, recording = host.recording!;
  assert.equal(own.steps, recording.steps);
  const replays = [new Replay(own), new Replay(recording)];
  for (const p of replays) while (!p.over) {
    assert.equal(p.world.over, false, 'every step of the replay is one of the fight');
    p.advance();
  }
  assert.equal(hashWorld(replays[0].world), hashWorld(replays[1].world));
  assert.equal(replays[0].world.winner, host.world!.winner);
  assert.equal(replays[0].world.over, true);
}

test('every screen can replay a duel that stayed in step, to the same end', async () => {
  const r = await foughtToTheEnd('none');
  assert.deepEqual(r.all((g) => g.recording!.complete), [true, true, true]);
  for (const g of [r.guest, ...r.watchers]) assertReplaysAsHosts(g, r.host);
});

for (const [when, mishap] of [['during a duel', 'drift'], ['at the very end of a duel', 'drift at the end']] as const) {
  test(`a guest whose copy drifted ${when} cannot replay it, and the others can`, async () => {
    const r = await foughtToTheEnd(mishap);
    assert.deepEqual(r.all((g) => g.recording!.complete), [true, false, true]);
    assertReplaysAsHosts(r.watchers[0], r.host);
  });
}

test('a team battle\'s last duel can only be replayed where it went as the host says, and to its end', async () => {
  const battle = async () => {
    const r = await teamBattle(1);
    checksOff(r);
    return r;
  };
  let r = await battle();
  for (const g of r.all((g) => g)) destroy(g, 1, 10);
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the battle is over for everyone');
  assert.deepEqual(r.all((g) => !!g.recording?.complete), [true, true, true]);

  // The others' copies drifted: there the other ship died.
  r = await battle();
  destroy(r.host, 1, 10);
  for (const g of [r.guest, ...r.watchers]) destroy(g, 0, 10);
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the battle is over for everyone');
  assert.deepEqual(r.all((g) => !!g.recording?.complete), [true, false, false]);

  // They had yet to see it end. A ship that dies behind the result screen makes no fight of it.
  r = await battle();
  destroy(r.host, 1, 10);
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the battle is over for everyone');
  for (const g of [r.guest, ...r.watchers]) {
    destroy(g, 1, 10);
    assert.equal(!!g.recording?.complete, false);
  }
});

/** End the host's match with its last keys lost on the way: the guest has its ending, but is held up short of it. */
async function endWithoutLastKeys(): Promise<Room> {
  const r = await duelUnderway();
  // What the host plays stops getting through. The guest can play up to the last tick it was told of, then waits.
  r.hostLink.loses = (m) => m.type === 'ticks';
  const { tick } = r.host.online!.lock!;
  destroy(r.host, 1, 6);
  r.runUntil(() => r.host.state === 'over', 'the host\'s match is over');
  r.run(20);
  assert.deepEqual([r.guest.state, r.guest.online!.lock!.tick], ['playing', tick], 'the guest waits for ticks that were lost');
  return r;
}

test('a guest that lost the host\'s last keys sees the ending once the host leaves the result screen, and can play again', async () => {
  const r = await endWithoutLastKeys();
  // Back at the picker the host no longer sends its keys again, so the guest can never play to the end.
  r.host.showMenu();
  r.settle();
  assert.equal(r.guest.state, 'over');
  assert.deepEqual(r.guest.endings, r.host.endings);
  r.hostLink.loses = () => false;
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

test('a guest that lost the host\'s last keys still takes a hazard level or a mode that comes with the match over', async () => {
  let r = await endWithoutLastKeys();
  // The guest changed the level just as the host started the match. That gets to the host only now, and it says it back.
  r.host.online!.receive({ type: 'arena', arena: { hazards: 'high', rule: null } });
  r.settle();
  assert.deepEqual([r.host.arena.hazards, r.guest.arena.hazards, r.guest.state], ['high', 'high', 'over']);
  assert.deepEqual(r.guest.endings, r.host.endings);
  r = await endWithoutLastKeys();
  r.host.setMode('team');
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.state], ['team', 'over']);
});

test('a guest that has to leave, as the host\'s ending cannot be loaded, takes nothing more from the host', async (t) => {
  t.mock.method(console, 'error', () => {}); // the ending is logged there
  const { ships } = await browser().then((g) => g.config);
  for (const next of [
    { type: 'mode', mode: 'team' }, { type: 'arena', arena: { hazards: 'high', rule: null } },
    { type: 'pick', ship: ships[5].id, ready: true, budget: 100, team: [ships[5].id], round: 1, mode: 'duel', arena: { hazards: 'normal', rule: null } },
  ] as Received[]) {
    const r = await duelUnderway();
    const { guest } = r, session = guest.online!, before = guest.picks[0].ship;
    session.receive({ type: 'over', n: 1e6, s: {} });
    assert.equal(guest.online, session, 'the ending is for a tick still to come');
    session.receive(next);
    assertStarts(guest.left!.reason, 'Could not load the end of the match');
    assert.deepEqual([guest.online, guest.mode, guest.arena.hazards, guest.picks[0].ship], [null, 'duel', 'normal', before], next.type);
  }
});

test('a spectator who comes while the host watches a replay sees how the fight ended, not the replay\'s world', async () => {
  const r = await room();
  r.ready();
  finish(r);
  const ended = r.host.world!, replay = new Replay(r.host.recording!);
  replay.advance();
  r.host.resultWorld = ended; // as Game.playReplay swaps them
  r.host.world = replay.world;
  r.watch(await browser());
  await r.until(() => r.watchers[0].state === 'over', 'the spectator has the result');
  assert.deepEqual(crews(r.watchers[0]), ended.ships.map((s) => s.crew));
  assert.equal(r.watchers[0].world!.time, ended.time);
});

test('spectators follow the host back to the picker, though the guest is still looking at the result', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.ready();
  destroy(r.host, 1);
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over');
  r.host.showMenu();
  r.settle();
  assert.deepEqual(states(r), ['menu', 'over', 'menu']);
});

test('a "ready" the guest sent before the match began does not start the rematch', async () => {
  const r = await duelUnderway();
  // The guest toggled ready off and on just as the host started: that pick arrives during the match.
  r.host.online!.receive(pickOf(r.guest, { ready: true, round: 0 }));
  destroy(r.host, 1);
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over');
  // The host asks for a rematch: it waits for the guest, who hasn't asked.
  r.host.online!.setReady();
  r.run(5);
  assert.deepEqual(states(r), ['over', 'over']);
  assert.deepEqual(readies(r.guest), [true, false], 'the guest is told');
  r.guest.online!.setReady();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

// ---------------------------------------------------------------- team battles

/** A team battle with two ships on each side, its first duel under way, and someone watching. */
async function teamBattle(size = 2): Promise<Room> {
  const r = await room();
  r.watch(await browser());
  r.host.setMode('team');
  r.settle();
  const ids = r.host.config.ships.slice().sort((a, b) => a.score - b.score).map((s) => s.id);
  r.host.pick({ team: ids.slice(0, size) });
  r.guest.pick({ team: ids.slice(2, 2 + size) });
  r.settle();
  r.ready();
  r.run(30);
  return r;
}

/** Player `loser` loses this duel, the other ship keeping `crew`, in every copy of it alike. */
function finishDuel(r: Room, loser: number, crew: number) {
  checksOff(r); // (the copies are changed at slightly different ticks)
  r.all((g) => { g.world!.ships[1 - loser].crew = crew; destroy(g, loser, 20); });
  r.runUntil(() => states(r).every((s) => s !== 'playing'), 'the duel is over for everyone');
}

/** A team battle whose first duel the host won with 3 crew left. `first` fought it for the host, `lost` for the guest, whose `second` is next. */
async function firstDuelWon() {
  const r = await teamBattle();
  const [[first], [lost, second]] = r.host.picks.map((p) => p.team);
  finishDuel(r, 1, 3);
  return { r, first, lost, second };
}
/** ...and both were ready for the second, which has begun. */
async function secondDuel() {
  const battle = await firstDuelWon(), { r } = battle;
  for (const g of [r.host, r.guest]) g.online!.sendNextReady();
  r.settle();
  return battle;
}
/** ...which the host won too, and so the battle. */
async function battleWon() {
  const battle = await secondDuel();
  finishDuel(battle.r, 1, 2);
  return battle;
}

test('a team battle begins with the first ship of each team, on every screen', async () => {
  const r = await teamBattle();
  const [[first], [lost]] = r.host.picks.map((p) => p.team);
  for (const g of r.all((g) => g)) assert.deepEqual(shipIds(g), [first, lost]);
});

test('a duel won in a team battle leaves every screen between duels, with the same standings', async () => {
  const { r } = await firstDuelWon();
  assert.deepEqual(states(r), ['between', 'between', 'between']);
  for (const g of r.all((g) => g)) assert.deepEqual(g.teamBattle.match!.duels.map((d) => [d.winner, d.crew]), [[0, [3, 0]]]);
});

test('one player ready is not enough for the next duel', async () => {
  const { r } = await firstDuelWon();
  r.host.online!.sendNextReady();
  r.run(5);
  assert.deepEqual(states(r), ['between', 'between', 'between']);
});

test('each player sees which of the two is ready for the next duel', async () => {
  const { r } = await firstDuelWon();
  r.host.online!.sendNextReady();
  r.run(5);
  assert.deepEqual([r.host.online!.next, r.guest.online!.next], [{ me: true, them: false }, { me: false, them: true }]);
});

test('a spectator cannot say that they are ready for the next duel', async () => {
  const { r } = await firstDuelWon();
  r.host.online!.sendNextReady();
  r.run(5);
  r.watchers[0].online!.sendNextReady();
  r.run(5);
  assert.equal(r.host.state, 'between');
});

test('the next duel begins once both are ready, with the winner\'s damage carried on every screen', async () => {
  const { r, first, second } = await secondDuel();
  for (const g of r.all((g) => g)) {
    assert.deepEqual([g.state, shipIds(g)], ['playing', [first, second]]);
    assert.deepEqual(crews(g), [3, g.ship(second).crew]);
  }
});

test('the first duel\'s result, sent again during the second, changes nothing', async () => {
  const { r } = await secondDuel();
  r.guest.online!.receive({ type: 'duel', k: 0, crew: [3, 0], energy: [0, 0] });
  r.run(150); // over two fingerprint checks
  inStep(r);
});

test('the last ship lost ends a team battle, with the same standings on every screen', async () => {
  const { r } = await battleWon();
  assert.deepEqual(states(r), ['over', 'over', 'over']);
  for (const g of r.all((g) => g)) assert.deepEqual([g.teamBattle.match!.winner, g.teamBattle.match!.duels], [0, r.host.teamBattle.match!.duels]);
});

test('after a team battle both players are offered the same battle again', async () => {
  const { r } = await battleWon();
  assert.ok(r.host.online!.sameAgain && r.guest.online!.sameAgain);
});

test('a rematch of a team battle starts it over, on every screen', async () => {
  const { r, first, lost } = await battleWon();
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  for (const g of r.all((g) => g)) assert.deepEqual([shipIds(g), g.teamBattle.match!.duels], [[first, lost], []]);
});

/** The guest and the spectator hear of the result of duel `k`. */
const hearOfDuel = (r: Room, k: number) => { for (const g of [r.guest, r.watchers[0]]) g.online!.receive({ type: 'duel', k, crew: [3, 0], energy: [0, 0] }); };

test('a duel\'s result that comes between two duels is ignored, and noted', async () => {
  const { r } = await firstDuelWon();
  hearOfDuel(r, 1);
  assert.deepEqual(states(r), ['between', 'between', 'between']);
  for (const g of r.all((g) => g)) assert.equal(g.teamBattle.match!.duels.length, 1);
  assert.deepEqual([...r.guest.online!.odd], ['duel']);
});

/** A duel\'s result came between the two duels, and the second was fought after it. */
async function foughtAfterStray() {
  const battle = await firstDuelWon(), { r } = battle;
  hearOfDuel(r, 1);
  for (const g of [r.host, r.guest]) g.online!.sendNextReady();
  r.settle();
  finishDuel(r, 1, 2);
  return battle;
}

test('after a duel\'s result came between two duels, the next one is fought and its result counts', async () => {
  const { r } = await foughtAfterStray();
  assert.deepEqual(states(r), ['over', 'over', 'over']);
  for (const g of r.all((g) => g)) assert.equal(g.teamBattle.match!.duels.length, 2);
});

test('a battle with a stray result between its duels can be played again', async () => {
  const { r } = await foughtAfterStray();
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a duel\'s result that comes once the battle is over is ignored, and noted', async () => {
  const { r } = await battleWon();
  hearOfDuel(r, 2);
  assert.deepEqual(states(r), ['over', 'over', 'over']);
  for (const g of r.all((g) => g)) assert.deepEqual([!!g.online, g.teamBattle.match!.duels.length], [true, 2]);
  assert.deepEqual([...r.guest.online!.odd], ['duel']);
});

test('a stray duel result does not stop the rematch', async () => {
  const { r } = await battleWon();
  hearOfDuel(r, 2);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a "ready" for the next duel counts only between duels, and for that duel', async () => {
  const r = await teamBattle();
  const say = (k: number) => { for (const g of [r.host, r.guest]) g.online!.receive({ type: 'next', k }); };
  say(1); // during the first duel
  finishDuel(r, 1, 3);
  say(2);
  r.host.online!.sendNextReady();
  r.settle();
  assert.deepEqual(states(r), ['between', 'between', 'between'], 'the guest has yet to say so');
  assert.deepEqual([...r.host.online!.odd], ['next'], 'noted');
  r.guest.online!.sendNextReady();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a team battle\'s duel result means nothing in a duel match, numbered or not', async () => {
  const r = await duelUnderway();
  for (const k of [0, undefined]) r.guest.online!.receive({ type: 'duel', k, crew: [3, 0], energy: [0, 0] });
  assert.deepEqual([r.guest.state, r.guest.online!.lock !== null, r.guest.online!.results], ['playing', true, []]);
});

test('a duel of a team battle ends as the host says, though the guest\'s copy drifted', async () => {
  const r = await teamBattle();
  checksOff(r);
  destroy(r.host, 0, 20); // only there
  r.runUntil(() => states(r).every((s) => s === 'between'), 'the duel is over for everyone');
  assert.equal(r.host.teamBattle.match!.duels[0].winner, 1);
  for (const g of r.all((g) => g)) assert.deepEqual(g.teamBattle.match!.duels, r.host.teamBattle.match!.duels);
});

test('someone who arrives in the second duel of a team battle gets its standings and carried crew', async () => {
  const r = await teamBattle();
  finishDuel(r, 0, 2);
  for (const g of [r.host, r.guest]) g.online!.sendNextReady();
  r.settle();
  r.run(30);
  r.watch(await browser());
  r.settle();
  const late = r.watchers[1];
  assert.deepEqual([late.state, shipIds(late), late.teamBattle.match!.duels], ['playing', shipIds(r.host), r.host.teamBattle.match!.duels]);
  r.run(150);
  inStep(r);
  assert.deepEqual(crews(late), crews(r.host));
});

// ---------------------------------------------------------------- a guest lost in the middle of a match, and back

/** A match under way with a guest who has a token, so that it can come back, and a spectator. */
async function withToken(begin: () => Promise<Room> = duelUnderway): Promise<Room> {
  const r = await begin();
  r.hostLink.token = r.guestLink.token = 'secret';
  if (!r.watchers.length) {
    r.watch(await browser());
    // Under a host with tweaks it has to load them first, which settle() does not wait for.
    await r.until(() => r.watchers[0].state === r.host.state, 'the spectator has the match');
  }
  return r;
}
/** The guest is back, from a page of its own, and has what the host sent it. */
async function backAgain(r: Room, files: TweakFiles = {}, name = ''): Promise<FakeGame> {
  const guest = await browser(files);
  guest.myName = name;
  r.rejoin(guest);
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  return guest;
}
/** What everyone shows of the fight. */
const worlds = (r: Room) => r.all((g) => [g.online!.lock!.tick, g.world!.time, crews(g), g.world!.ships.map((s) => [s.x, s.y, s.energy])]);

/** A match in which the guest's ship is down to 3 crew, and whose guest's page then closed. */
async function pageClosed(): Promise<Room> {
  const r = await withToken();
  r.host.world!.ships[1].crew = r.guest.world!.ships[1].crew = r.watchers[0].world!.ships[1].crew = 3;
  r.run(30);
  r.guest.online!.close(true); // the page is closing
  r.settle();
  return r;
}
/** ...and is back, from a page of its own. `time`: how far the fight had got when it left. */
async function reloaded() {
  const r = await pageClosed(), { time } = r.host.world!;
  const back = await backAgain(r);
  return { r, back, time };
}
/** ...and has resumed it, thrusting, for four seconds. */
async function goingOn() {
  const match = await reloaded(), { r, back } = match;
  back.online!.lock!.request = 'resume';
  back.held = { ...back.held, thrust: true };
  r.run(240);
  return match;
}

test('a host whose guest\'s page closes mid-match waits for them, and says for how long', async () => {
  const r = await pageClosed(), host = r.host.online!;
  assert.deepEqual([r.host.state, host.absence, host.givesUpIn, host.mayStopWaiting], ['playing', 'gone', 30, true]);
});

test('the seat of a guest whose page closed mid-match is not free', async () => {
  const r = await pageClosed();
  assert.equal(r.hostLink.seatFree, false);
});

test('spectators hear that the guest\'s page closed', async () => {
  const r = await pageClosed();
  assert.equal(r.watchers[0].online!.absent, true);
});

test('the match stands still while the guest is away', async () => {
  const r = await pageClosed(), { time } = r.host.world!;
  for (let i = 0; i < 60; i++) { r.host.tick(1 / 60); r.settle(); }
  assert.equal(r.host.world!.time, time);
});

test('the wait for a lost guest counts down, with nobody taken to have gone quiet meanwhile', async () => {
  const r = await pageClosed(), host = r.host.online!;
  r.pass(20);
  assert.equal(host.givesUpIn, 10);
  assert.equal(r.host.online, host);
});

test('a guest back from a page of its own gets the match where it stood', async () => {
  const { r, back, time } = await reloaded(), host = r.host.online!;
  assert.deepEqual([back.state, back.online!.matches, back.tracked, back.online!.resumed, host.resumed, r.watchers[0].online!.absent], ['playing', 1, 0, true, true, false]);
  assert.equal(back.world!.time, time);
});

test('a match that a guest came back to is paused on every screen', async () => {
  const { r, time } = await reloaded();
  r.run(30);
  assert.ok(r.all((g) => g.online!.lock!.paused).every(Boolean));
  assert.equal(r.host.world!.time, time);
});

test('a guest who came back resumes the fight, which goes on in step', async () => {
  const { r, time } = await goingOn();
  assert.ok(r.host.world!.time > time + 3);
  assert.equal(r.host.online!.resumed, false);
  inStep(r);
});

test('after a guest\'s return every screen shows the same fight', async () => {
  const { r, back } = await goingOn();
  r.host.online!.lock!.request = 'pause';
  back.held = { ...back.held, thrust: false };
  r.runUntil(() => r.all((g) => g.online!.lock!.paused).every(Boolean), 'all paused');
  r.run(30);
  const [a, b, c] = worlds(r).map((w) => JSON.stringify(w.slice(1)));
  assert.deepEqual([b, c], [a, a]);
});

// (Both count the same matches.)
test('a match that a guest came back to ends, and a rematch begins', async () => {
  const { r } = await goingOn();
  finish(r);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  r.run(60);
  inStep(r);
});

test('a guest whose own config differs gets back into the match under the host\'s, though it says ready in the picker meanwhile', async () => {
  const r = await withToken(async () => { const r = await room({ host: width(3000) }); r.ready(); r.run(30); return r; });
  r.hostLink.drop();
  assert.equal(r.host.online!.absence, 'gone');
  const guest = await browser();
  r.rejoin(guest);
  guest.online!.setReady();
  guest.setArena({ hazards: 'low' });
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  assert.deepEqual([guest.state, guest.config.game.arena.width, guest.arena.hazards], ['playing', 3000, 'normal']);
  guest.online!.lock!.request = 'resume';
  r.run(120);
  inStep(r);
});

/** The guest is back with a newer release, and the match has been played to its end. `files`: tweaks of its own. */
async function playedOutWithNewer(files: TweakFiles) {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  const guest = await browser(files); // (with tweaks of its own, it says hello twice)
  guest.release = TWO;
  r.rejoin(guest);
  if (Object.keys(files).length) { r.settle(); guest.online!.setReady(); } // too early: it is loading the host's config, and has yet to get the match
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  guest.online!.lock!.request = 'resume';
  r.run(60);
  inStep(r);
  finish(r);
  return { r, guest };
}

for (const [how, files] of [['', {}], [' and tweaks of its own', width(3100)]] as const) {
  test(`a guest who comes back with a newer release${how} plays the match to its end, and the result stays up`, async () => {
    const { r, guest } = await playedOutWithNewer(files);
    assert.deepEqual([r.host.state, guest.state], ['over', 'over']);
    assert.deepEqual([r.host.left, guest.left], [null, null]);
  });

  for (const first of ['host', 'guest'] as const) {
    /** ...and then this player says ready for the next. */
    const readyForNext = async () => {
      const match = await playedOutWithNewer(files);
      match.r[first].online!.setReady();
      match.r.settle();
      return match;
    };
    const then = `after a match with a newer guest${how}, a ready from the ${first}`;

    test(`${then} leaves whoever still looks at the result to it`, async () => {
      const { r, guest } = await readyForNext();
      assert.deepEqual([r.host.state, guest.state, r.host.left, guest.left], ['over', 'over', null, null]);
    });

    test(`${then} offers the host a reload that opens its room again`, async () => {
      const { r } = await readyForNext();
      assertStarts(r.host.parted!.reason, "Your copy of the game is older than your opponent's. Reload the page ", ' which opens your room again');
      assert.deepEqual([r.host.parted!.reload, r.host.parted!.reopen], [true, { code: 'TEST', token: 'secret' }]);
    });

    test(`${then} tells the guest to ask the host to reload, and to wait for it`, async () => {
      const { guest } = await readyForNext();
      assert.equal(guest.parted!.reason, "The host's copy of the game is older than yours. Ask them to reload the page.");
      assert.deepEqual([guest.parted!.reload, guest.parted!.rejoin], [undefined, 'TEST']);
    });
  }
}

test('with two releases in the room after a match, the host can still save tweaks, and a guest who is back with the host\'s release can play on', async () => {
  const r = await withToken();
  const comeBack = async (release: Release) => {
    r.guest.online!.close(true);
    r.settle();
    const guest = await browser();
    guest.release = release;
    r.rejoin(guest);
    await r.until(() => r.host.online!.absence === null, 'the guest has the match');
    r.settle();
    guest.online!.lock!.request = 'resume';
    r.run(60);
  };
  await comeBack(TWO);
  await comeBack(r.host.release); // from another tab, say
  finish(r);
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  r.run(30);

  await comeBack(TWO);
  finish(r);
  r.all((g) => g.showMenu());
  r.settle();
  await hostSaves(r, width(3000));
  await r.until(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the guest has the tweaks');
  assert.deepEqual([r.host.left, r.guest.left], [null, null]);
});

test('a guest who comes back with a release whose config files changed is told whose copy is older', async () => {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  // Its own files give another config than the host's, with the host's tweaks too.
  const guest = await browser(width(3100));
  guest.release = TWO;
  const real = globalThis.fetch;
  globalThis.fetch = (async (path: string) => {
    const res = await real(path);
    return String(path).endsWith('config/game.json') ? Response.json({ ...await res.json(), arena: { width: 3100, height: 2700 } }) : res;
  }) as typeof fetch;
  try {
    r.rejoin(guest);
    await r.until(() => guest.left !== null, 'the guest gave up');
  } finally { globalThis.fetch = real; }
  assertStarts(guest.left!.reason, "The host's copy of the game is older than yours");
  r.settle();
  assert.equal(r.host.state, 'stopped');
  assertStarts(r.host.parted!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(r.host.parted!.reload, true);
});

test('a guest who comes back with another release and then can\'t download the config is told of that', async () => {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  const guest = await browser(width(3100));
  guest.release = TWO;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch;
  try {
    r.rejoin(guest);
    await r.until(() => { wait(500); return guest.left !== null; }, 'the guest gave up'); // (it tries a few times)
  } finally { globalThis.fetch = real; }
  assertSays(guest.left!.reason, 'Check your internet connection, then reload the page');
  assert.equal(guest.left!.reload, true);
});

test('between matches, even the guest\'s own browser can\'t watch with another release', async () => {
  const r = await withToken();
  finish(r);
  const tab = await browser();
  tab.release = TWO;
  r.watch(tab, { token: 'secret' });
  r.settle();
  assertStarts(tab.left!.reason, "The host's copy of the game is older");
});

test('a guest who comes back with an older release that can\'t read the host\'s tweaks is offered a reload', async () => {
  const r = await withToken();
  r.guest.online!.close(true);
  r.settle();
  const guest = await browser(width(3100));
  guest.release = { id: 'zero', at: 0 };
  r.rejoin(guest);
  guest.online!.receive({ type: 'hello', v: PROTOCOL_VERSION, release: r.host.release, config: 'x' });
  guest.online!.receive({ type: 'tweaks', files: {}, configVersion: 999, config: 'x', n: 1 });
  await r.until(() => guest.left !== null, 'the guest gave up');
  assertStarts(guest.left!.reason, "Your copy of the game is older than your opponent's");
  assert.equal(guest.left!.reload, true);
});

test('a guest lost several times, or at the very start of a match, or while it is paused, still gets it back', async () => {
  const r = await withToken(async () => { const r = await room(); r.ready(); return r; });
  assert.equal(r.host.online!.lock!.tick, 0);
  r.hostLink.drop();
  await backAgain(r);
  r.run(20);
  assert.equal(r.host.online!.lock!.paused, true);
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half); // and lost again before it has the match
  assert.equal(r.host.online!.absence, 'back');
  r.hostLink.drop();
  assert.equal(r.host.online!.absence, 'gone');
  const back = await backAgain(r);
  r.run(20);
  assert.ok(r.all((g) => g.online!.lock!.paused).every(Boolean));
  back.online!.lock!.request = 'resume';
  r.run(120);
  inStep(r);
});

test('a page out of sight as its player comes back, or as the other\'s is lost, keeps the match paused until both are there', async () => {
  const r = await withToken();
  r.host.hide();
  r.settle();
  r.hostLink.drop();
  const guest = await browser();
  guest.hidden = true;
  r.rejoin(guest);
  await r.until(() => r.host.online!.absence === null, 'the guest has the match');
  assert.deepEqual([r.host.online!.away, guest.online!.away], [[true, true], [true, true]]);
  assert.deepEqual(r.host.notices.at(-1), 'Your opponent is back');
  r.host.hide(false);
  guest.hide(false);
  r.run(60);
  assert.deepEqual([r.host.online!.away, guest.online!.away], [[false, false], [false, false]]);
  assert.ok(r.all((g) => g.online!.lock!.paused).every(Boolean));
  r.host.online!.lock!.request = 'resume';
  r.run(60);
  inStep(r);
});

test('a guest lost between two duels of a team battle gets the standings back, and hears that the host is ready for the next', async () => {
  const r = await withToken(teamBattle);
  finishDuel(r, 1, 2);
  r.guest.online!.sendNextReady();
  r.settle();
  assert.equal(r.host.online!.next!.them, true);
  r.hostLink.drop();
  assert.deepEqual([r.host.state, r.host.online!.absence, r.host.online!.next!.them], ['between', 'gone', false], 'its ready went with it');
  r.host.online!.sendNextReady();
  assert.equal(r.host.state, 'between');
  const back = await backAgain(r);
  assert.deepEqual([back.state, back.teamBattle.match!.duels, back.online!.next], ['between', r.host.teamBattle.match!.duels, { me: false, them: true }]);
  back.online!.sendNextReady();
  r.settle();
  r.run(60);
  inStep(r);
  // And in the middle of the second.
  r.hostLink.drop();
  const again = await backAgain(r);
  assert.deepEqual([again.teamBattle.match!.duels, crews(again)], [r.host.teamBattle.match!.duels, crews(r.host)]);
  again.online!.lock!.request = 'resume';
  r.run(60);
  inStep(r);
});

const GIVEN_UP = 'Your opponent lost the connection and did not come back.';

/** A guest lost mid-match, and waited for until the host gave up. */
async function givenUp(): Promise<Room> {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(30);
  return r;
}

test('a guest who does not come back within half a minute is given up on, and the room is open again', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(29);
  assert.equal(r.host.online!.absence, 'gone');
  r.pass(1);
  standsStill(r.host, GIVEN_UP, { waiting: true });
});

test('spectators go back to the picker when the guest is given up on', async () => {
  const [watcher] = (await givenUp()).watchers;
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.online!.absent], ['menu', true, false]);
});

test('a guest who leaves mid-match is not waited for', async () => {
  const r = await withToken();
  r.guest.leaveOnline();
  r.settle();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('a host that stops waiting for a lost guest has its room open again', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.host.online!.stopWaiting();
  waitsForGuest(r.host, 'You stopped waiting for your opponent.');
});

test('a guest lost in the picker is not waited for, as there is nothing to come back to', async () => {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.hostLink.drop();
  waitsForGuest(r.host, 'Your opponent left the game.');
  assert.equal(r.guest.joining, null);
});

test('a player who had switched away when the connection was lost is waited for as long as one who is still there', async () => {
  const r = await withToken();
  r.guest.hide();
  r.settle();
  r.hostLink.drop();
  assert.equal(r.host.online!.givesUpIn, r.host.config.net.awaySeconds);
});

test('a guest who loses touch in the middle of a match joins again by itself, unless the host\'s ending is here already', async () => {
  const r = await withToken();
  r.guestLink.loses = r.hostLink.loses = () => true; // (either way, and nobody is told)
  r.pass(11);
  assert.deepEqual([r.guest.joining, r.guest.left, r.host.online!.absence], ['TEST', { keepInvite: true }, 'gone']);

  const q = await withToken(endWithoutLastKeys);
  q.guestLink.drop();
  assert.deepEqual([q.guest.joining, q.guest.state, q.guest.parted!.keepInvite], [null, 'over', true]);
});

/** A match whose guest has just gone silent, too recently for the host to have noticed. */
async function justSilent(): Promise<Room> {
  const r = await withToken();
  r.guestLink.loses = () => true;
  wait(500);
  return r;
}

test('the guest\'s seat is not given to another tab of its browser while the guest is still there', async () => {
  const r = await withToken();
  assert.equal(r.hostLink.onReturn(), false);
});

test('a guest gone silent gets its seat back before the host has noticed', async () => {
  const r = await withToken();
  r.guestLink.loses = () => true;
  r.pass(3);
  assert.equal(r.host.online!.absence, null);
  const back = await backAgain(r);
  assert.equal(back.state, 'playing');
});

test('a guest let in to watch a moment too soon is sent to its seat once the host has noticed', async () => {
  const r = await justSilent();
  const early = await browser();
  r.watch(early, { token: 'secret' });
  r.pass(11);
  assert.deepEqual([r.host.online!.absence, early.joining, r.watchers[0].joining], ['gone', 'TEST', null]);
});

/** ...and it is back to watch with a newer release by then, as is someone else. */
async function backNewer() {
  const r = await justSilent();
  const [updated, other] = [await browser(), await browser()];
  updated.release = other.release = TWO;
  r.watch(updated, { token: 'secret' });
  r.watch(other, { token: 'another' });
  r.pass(11);
  return { r, updated, other };
}

test('a guest back a moment too soon with a newer release is sent to its seat too', async () => {
  const { r, updated } = await backNewer();
  assert.deepEqual([r.host.online!.absence, updated.joining, updated.left?.reason], ['gone', 'TEST', undefined]);
});

test('someone else with a newer release is told that the host\'s is older, and not sent to the seat', async () => {
  const { other } = await backNewer();
  assert.equal(other.joining, null);
  assertStarts(other.left!.reason, "The host's copy of the game is older");
});

test('a match sent to a guest who has begun one, or without saying how many had begun, is not taken', async () => {
  const r = await withToken();
  const { lock } = r.guest.online!;
  r.guest.online!.receive(JSON.parse(JSON.stringify(r.host.online!.matchMessage(true))) as Received);
  assert.equal(r.guest.online!.lock, lock);
  const s = await room();
  const match = (change: object = {}) => s.guest.online!.receive({ ...JSON.parse(JSON.stringify(r.host.online!.matchMessage(true))) as Received, ...change } as Received);
  match();
  assert.equal(s.guest.state, 'menu', 'it was lost from none');
  s.guestLink.back = true;
  for (const odd of [{ round: 'x' }, { round: 0 }, { budgets: undefined }, { budgets: [100] }, { budgets: [100, '100'] }, { tally: undefined }, { tally: [1, 0, -1] }]) match(odd);
  assert.equal(s.guest.state, 'menu');
  match();
  assert.equal(s.guest.state, 'playing');
});

test('a guest back in a team battle takes both budgets from the host, so that a rematch with the same teams can begin', async () => {
  const r = await withToken(async () => {
    const r = await room();
    r.host.setMode('team');
    r.settle();
    // More than a page asks for at first.
    const team: string[] = [];
    let budget = 0;
    for (const s of r.guest.config.ships) if (budget <= r.guest.config.teams.defaultBudget) { team.push(s.id); budget += s.score; }
    for (const g of [r.host, r.guest]) g.pick({ budget, team });
    r.settle();
    r.ready();
    return r;
  });
  assert.equal(r.host.state, 'playing');
  const { budget } = r.host.picks[1];
  r.hostLink.drop();
  const back = await backAgain(r);
  assert.deepEqual(back.picks.map((p) => p.budget), [budget, budget]);
  back.online!.lock!.request = 'resume';
  while (states(r)[0] !== 'over') {
    finishDuel(r, 1, 2);
    if (states(r)[0] === 'between') for (const g of [r.host, back]) g.online!.sendNextReady();
    r.settle();
  }
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('a guest who reloads again, or loses touch again, before it has the match is still waited for', async () => {
  const r = await withToken();
  r.hostLink.drop();
  const half = await browser();
  r.rejoin(half);
  assert.equal(half.online!.inMatch, true); // so its page says goodbye as one that may be back (test/online-dialog.test.ts)
  r.guestLink.drop();
  assert.deepEqual([half.joining, half.left, r.host.online!.absence], ['TEST', { keepInvite: true }, 'gone']);
  assert.equal((await backAgain(r)).state, 'playing');

  // One who has only just joined has nothing to come back to.
  const s = await room();
  assert.equal(s.guest.online!.inMatch, false);
});

test('between two duels the host can stop waiting for a guest who was lost', async () => {
  const r = await withToken(teamBattle);
  finishDuel(r, 1, 2);
  assert.equal(r.host.online!.mayStopWaiting, false);
  r.hostLink.drop();
  assert.equal(r.host.online!.mayStopWaiting, true);
  r.host.online!.stopWaiting();
  waitsForGuest(r.host, 'You stopped waiting for your opponent.');
});

test('the duel after a return counts as any other: a pause in it is nobody\'s return', async () => {
  const r = await withToken(teamBattle);
  finishDuel(r, 1, 2);
  r.hostLink.drop();
  const back = await backAgain(r);
  assert.deepEqual(r.all((g) => g.online!.resumed), [false, false, false], 'there is nothing to resume between duels');
  for (const g of [r.host, back]) g.online!.sendNextReady();
  r.settle();
  r.host.online!.lock!.request = 'pause';
  r.runUntil(() => r.all((g) => g.online!.lock!.paused).every(Boolean), 'all paused');
  assert.deepEqual(r.all((g) => g.online!.resumed), [false, false, false]);
});

test('the seat of a guest who is given up on is offered to nobody who came to watch meanwhile', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(1);
  const stranger = await browser();
  r.watch(stranger, { token: 'other' });
  r.settle();
  r.host.online!.stopWaiting();
  r.settle();
  waitsForGuest(r.host, 'You stopped waiting for your opponent.');
  assert.deepEqual([stranger.joining, stranger.online!.watching], [null, true]);
});

test('the host\'s recording runs through a guest\'s return, so its replay shows the whole fight', async () => {
  const r = await withToken();
  r.run(30);
  r.hostLink.drop();
  const back = await backAgain(r);
  r.run(20);
  back.online!.lock!.request = 'resume';
  back.held = { ...back.held, thrust: true };
  r.run(120);
  const replay = new Replay(r.host.recording!), { world } = r.host;
  while (!replay.over) replay.advance();
  assert.equal(replay.world.time, world!.time);
  assert.deepEqual(replay.world.ships.map((s) => [s.x, s.y, s.angle, s.energy]), world!.ships.map((s) => [s.x, s.y, s.angle, s.energy]));
});

test('a host page that was asleep waits for a lost guest for as long as was left when it fell asleep', async () => {
  const r = await withToken();
  r.hostLink.drop();
  r.pass(10);
  // (Asleep, its timers don't run: the next is this much late.)
  sleepThrough(60_000);
  r.pass(1);
  assert.equal(r.host.online!.absence, 'gone');
  assert.ok(r.host.online!.givesUpIn! >= 19, `${r.host.online!.givesUpIn} s left`);
  r.pass(21);
  assert.equal(r.host.online!.waiting, true);

  // Lost while it slept, but heard of only as it woke: the wait begins then.
  const s = await withToken();
  sleepThrough(60_000);
  s.hostLink.drop();
  s.pass(1);
  assert.equal(s.host.online!.givesUpIn, 30);
  // A tab that gets to look only once a minute still gives up.
  for (let i = 0; i < 3; i++) { sleepThrough(60_000); s.pass(1); }
  assert.equal(s.host.online!.waiting, true);
});

test('spectators hear that the guest is lost, also those who come during the wait, and that it is back', async () => {
  const r = await withToken();
  r.hostLink.drop();
  const late = await browser();
  r.watch(late);
  r.settle();
  assert.deepEqual(r.watchers.map((w) => w.online!.absent), [true, true]);
  await backAgain(r);
  r.run(20);
  r.watch(await browser()); // and one who comes only now
  r.settle();
  assert.deepEqual(r.watchers.map((w) => [w.online!.absent, w.online!.resumed, w.online!.lock!.paused]), Array(3).fill([false, true, true]));
  r.host.online!.lock!.request = 'resume';
  r.run(30);
  assert.deepEqual(r.watchers.map((w) => w.online!.resumed), [false, false, false]);
});

test('a guest who comes back once the connection has slowed down starts with an input delay for that', async () => {
  const r = await withToken();
  const host = r.host.online!, first = host.start!.delayTicks;
  r.hostLink.drop();
  const back = await browser();
  r.rejoin(back);
  for (let i = 0; i < 2; i++) host.measured(165); // (as the pings that came before the guest had our config)
  await r.until(() => !!back.online!.lock, 'the guest is back in the match');
  assert.equal(first, 12);
  assert.equal(back.online!.start!.delayTicks, 24, '165 + 30 ms');
  back.online!.lock!.request = 'resume';
  r.run(120);
  assert.ok(host.lock!.tick > 48);
  inStep(r);
});

// ---------------------------------------------------------------- losing the other side

/** The host's room is open, waiting for another player, for this reason. */
function waitsForGuest(host: FakeGame, reason: string) {
  assert.deepEqual([host.online?.waiting, host.state, host.overlay, host.left, host.awaiting], [true, 'menu', 'online', null, { reason, broker: 'back' }]);
}

/** This player's game is over, for this reason, but the fight stays on screen, standing still. The host's room is open again (`waiting`). */
function standsStill(g: FakeGame, reason: string, { waiting = false, keepInvite }: { waiting?: boolean; keepInvite?: boolean } = {}) {
  assert.deepEqual([g.state, g.parted, g.left, g.online!.waiting, g.online!.closed], ['stopped', { reason, keepInvite }, null, waiting, !waiting]);
  assert.ok(g.world, 'the fight is still there');
}

/** Play the duel under way to its end: the guest's ship is destroyed. */
function finish(r: Room, state: GameState = 'over') {
  destroy(r.host, 1);
  r.runUntil(() => states(r).every((s) => s === state), `the duel is over on every screen (${state})`);
}

/** A duel whose connection has closed. */
async function connectionClosed(): Promise<Room> {
  const r = await duelUnderway();
  r.hostLink.drop();
  return r;
}

test('the connection closing mid-match ends the host\'s game, says so, and keeps the room open for another player', async () => {
  const r = await connectionClosed();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('the connection closing mid-match ends the guest\'s game, says so, and the guest may come back', async () => {
  const r = await connectionClosed();
  standsStill(r.guest, 'Lost the connection to your opponent.', { keepInvite: true });
});

test('a match that the connection closing ended stays standing still', async () => {
  const r = await connectionClosed(), at = r.host.world!.time;
  r.run(30);
  assert.equal(r.host.world!.time, at);
});

test('a host that goes on from there waits for another player', async () => {
  const r = await connectionClosed();
  r.host.waitForNext();
  waitsForGuest(r.host, 'Your opponent left the game.');
});

test('the other player gone silent mid-match ends the game once it has lasted past the limit, and says so', async () => {
  const r = await duelUnderway();
  const limit = r.host.config.net.connectTimeoutSeconds / 2;
  r.pass(3 * limit);
  assert.deepEqual(states(r), ['playing', 'playing'], 'pings are enough to stay');
  // The guest's browser has stopped: nothing comes from it, and nothing says it has gone.
  r.guestLink.loses = () => true;
  r.pass(limit);
  assert.equal(r.host.state, 'playing');
  r.pass(1);
  standsStill(r.host, 'Lost the connection to your opponent.', { waiting: true });
  r.pass(1);
  standsStill(r.guest, 'Lost the connection to your opponent.', { keepInvite: true }); // hung up on, but it may come back
  const waiting = r.host.online!;
  r.hostLink.seatFree = false; // someone is on their way to it, so whoever comes now watches
  r.watch(await browser());
  r.settle();
  const theirs = r.watch(await browser());
  r.settle();
  assert.equal(waiting.watcherCount, 2);
  theirs.loses = () => true;
  r.pass(3 * limit);
  assert.equal(r.host.online, waiting, 'nobody to have gone quiet while it waits');
  assert.equal(waiting.watcherCount, 1, 'but the spectator who has is dropped');
});

test('a spectator whose host is gone is told, whether the connection closed or went silent, and the match goes on without them', async () => {
  for (const silent of [false, true]) {
    const r = await room();
    const theirs = r.watch(await browser());
    r.settle();
    r.ready();
    r.run(30);
    const [watcher] = r.watchers;
    assert.equal(watcher.state, 'playing');
    if (silent) {
      theirs.loses = theirs.other.loses = () => true;
      r.pass(r.host.config.net.connectTimeoutSeconds / 2 + 1);
    } else theirs.drop();
    r.settle();
    standsStill(watcher, 'Lost the connection to the host.', { keepInvite: true });
    assert.deepEqual([r.host, r.guest].map((g) => [g.state, g.online!.watcherCount]), [['playing', 0], ['playing', 0]]);
  }
});

test('a spectator or a guest whose game breaks can use the invite link again', async (t) => {
  t.mock.method(console, 'error', () => {}); // what broke is logged there
  const r = await room();
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  for (const g of [watcher, r.guest]) g.online!.playable(() => { throw new Error('a broken world'); });
  const reason = 'Something went wrong in the online game, so it ended.';
  assert.deepEqual([watcher.left, r.guest.left], [{ reason, keepInvite: true }, { reason, keepInvite: true }]);
});

test('when the host leaves, the guest and the spectators are told, and the connection closing after that changes nothing', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.ready();
  r.host.leaveOnline();
  r.settle();
  assert.ok(r.links.every((l) => !l.closed), 'open until the goodbye has had time to arrive');
  assert.deepEqual(r.host.left, {}, 'nothing to tell who left');
  standsStill(r.guest, 'Your opponent left the game.');
  standsStill(r.watchers[0], 'The host left, so the game is over.');
  for (const g of [r.guest, r.watchers[0]]) g.leaveOnline();
  // Those who left play on their own when the connection, kept open for the goodbye, closes.
  r.all((g) => { g.left = null; g.state = 'playing'; });
  r.pass(1);
  assert.ok(r.links.every((l) => l.closed));
  assert.deepEqual(r.all((g) => [g.left, g.state]), r.all(() => [null, 'playing']));
});

/**
 * A match with a spectator that the guest then left. The first guest has other config than the host, the next has not:
 * nothing of one is taken for the other's.
 */
async function guestLeft() {
  const r = await room({ host: width(3000), guest: {} });
  r.watch(await browser());
  await r.until(() => r.host.online!.watcherCount === 1, 'the spectator watches');
  const first = r.guest;
  r.ready();
  r.run(30);
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
  first.leaveOnline();
  r.settle();
  return { r, first, watcher: r.watchers[0] };
}
/** ...and the host has gone on to wait for another, long enough for the old connection to close. */
async function hostWaiting() {
  const left = await guestLeft(), { r } = left;
  r.host.waitForNext();
  r.pass(r.host.config.net.connectTimeoutSeconds); // the spectator's pings are answered meanwhile
  return left;
}
/** ...and someone else came to watch while the next guest was on their way to the seat. */
async function nextOnTheWay() {
  const waiting = await hostWaiting(), { r } = waiting;
  r.hostLink.seatFree = false;
  r.watch(await browser());
  await r.until(() => r.host.online!.watcherCount === 2, 'the second spectator watches');
  return waiting;
}
/** ...who has joined. */
async function nextJoined() {
  const waiting = await nextOnTheWay(), { r } = waiting;
  const next = await browser();
  r.join(next);
  await r.until(() => next.online?.settled === true && r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest has the host\'s config');
  return { ...waiting, next };
}
/** ...and played. */
async function nextPlaying() {
  const joined = await nextJoined(), { r } = joined;
  r.host.pick({ ship: r.host.config.ships[4].id });
  r.settle();
  r.ready();
  r.run(60);
  return joined;
}

test('a guest who leaves mid-match is out of the game', async () => {
  const { first } = await guestLeft();
  assert.deepEqual([first.online, first.left], [null, {}]);
});

test('a host whose guest leaves mid-match keeps its room open', async () => {
  const { r } = await guestLeft();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('spectators watch on from the picker when the guest leaves mid-match, and are told', async () => {
  const { r, watcher } = await guestLeft();
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.online!.lock, r.host.online!.watcherCount], ['menu', true, null, 1]);
  assertSays(watcher.toastText, 'The other player left');
});

test('a host waiting for another player cannot start a match', async () => {
  const { r } = await guestLeft();
  r.host.waitForNext();
  waitsForGuest(r.host, 'Your opponent left the game.');
  r.host.online!.setReady(); // (it can't from the dialog)
  assert.equal(r.host.state, 'menu');
});

test('spectators stay with a host who waits, however long', async () => {
  const { r, watcher } = await hostWaiting();
  assert.deepEqual([r.host.online!.waiting, watcher.online!.waiting], [true, true]);
});

test('a spectator who comes while the next guest is on their way hears that the room waits', async () => {
  const { r } = await nextOnTheWay();
  assert.ok(r.watchers[1].online!.waiting);
});

test('the next to join gets the seat, under the host\'s tweaks', async () => {
  const { r, next } = await nextJoined();
  assert.equal(next.config.game.arena.width, 3000);
  assert.deepEqual(r.all((g) => g.online!.waiting), [false, false, false, false]);
});

test('everyone is in the picker, with both spectators counted, once the next guest joins', async () => {
  const { r } = await nextJoined();
  assert.deepEqual(r.all((g) => g.online!.watcherCount), [2, 2, 2, 2]);
  assert.deepEqual(r.all((g) => g.state), ['menu', 'menu', 'menu', 'menu']);
});

test('a match with the next guest stays in step, and the first is not in it', async () => {
  const { r, first } = await nextPlaying();
  inStep(r);
  assert.equal(first.online, null);
});

// And again: the room outlasts any number of guests.
test('a second guest leaving mid-match leaves the room open too', async () => {
  const { r, next } = await nextPlaying();
  next.leaveOnline();
  r.settle();
  standsStill(r.host, 'Your opponent left the game.', { waiting: true });
});

test('spectators are told when the host leaves the room it kept open', async () => {
  const { r, next } = await nextPlaying();
  next.leaveOnline();
  r.settle();
  r.host.leaveOnline();
  r.settle();
  assert.deepEqual(r.watchers.map((w) => w.left), Array(2).fill({ reason: 'The host left, so the game is over.' }));
});

/** A guest's browser crashed, and they are back before the host has noticed, after a first try that crashed too. */
async function crashedAndBack() {
  const r = await duelUnderway();
  const fan = await browser(), dead = await browser(), back = await browser();
  r.watch(fan);
  r.settle();
  r.pass(2);
  r.guestLink.loses = () => true; // nothing comes from the crashed browser, and nothing says it has gone
  r.pass(2);
  r.watch(dead);
  r.pass(1);
  r.watch(back); // the old connection still holds the seat
  r.pass(3);
  return { r, fan, dead, back };
}
/** ...and then the host noticed. */
async function crashNoticed() {
  const crash = await crashedAndBack();
  crash.r.pass(crash.r.host.config.net.connectTimeoutSeconds / 2);
  return crash;
}

test('a guest back before the host has noticed the crash watches meanwhile', async () => {
  const { back } = await crashedAndBack();
  assert.equal(back.online!.watching, true);
});

test('once the host has noticed the crash, the returned guest joins the free seat by itself', async () => {
  const { r, back } = await crashNoticed();
  assert.ok(r.host.online!.waiting);
  assert.deepEqual([back.online, back.joining, back.left], [null, 'TEST', { keepInvite: true }]);
  assertSays(back.toastText, 'you are joining to play');
});

test('once the host has noticed a crash, whoever came to watch stays', async () => {
  const { fan } = await crashNoticed();
  assert.deepEqual([fan.online!.waiting, fan.joining], [true, null]);
});

// (Two at once would throw each other out.)
test('only the latest try from a crashed browser is sent to the seat', async () => {
  const { dead } = await crashNoticed();
  assert.equal(dead.joining, null);
});

test('someone who knocked before the guest left, and gets in after, is sent to the free seat', async () => {
  const r = await room();
  const late = await browser(), watcher = await browser();
  r.guest.leaveOnline();
  r.settle();
  r.watch(late); // (as NetLink does with a caller who knocked while the seat was taken)
  r.settle();
  assert.deepEqual([late.online, late.joining], [null, 'TEST']);
  // However many are watching: this one is only passing through.
  r.host.config = { ...r.host.config, net: { ...r.host.config.net, maxSpectators: 0 } };
  const another = await browser();
  r.pass(6); // (the seat is no longer kept for the first)
  r.watch(another);
  r.settle();
  assert.equal(another.joining, 'TEST');
  r.host.config = shipped;
  // While the next guest is still connecting, whoever comes watches.
  r.hostLink.seatFree = false;
  r.watch(watcher);
  r.settle();
  assert.deepEqual([watcher.online!.waiting, watcher.joining], [true, null]);
});

const TAKEN = 'already taking that place';

/** A room with two spectators, the first of whom asked for a seat that the guest had, and then the guest left. */
async function seatFreed() {
  const r = await room();
  const [first, second, late] = [await browser(), await browser(), await browser()];
  r.watch(first);
  r.watch(second);
  r.settle();
  first.online!.askForSeat();
  r.settle();
  r.guest.leaveOnline();
  r.settle();
  return { r, first, second, late };
}
/** ...and both asked for the free seat, the second twice. */
async function bothAsked() {
  const freed = await seatFreed(), { r, first, second } = freed;
  first.online!.askForSeat();
  second.online!.askForSeat();
  second.online!.askForSeat(); // (a double press)
  r.settle();
  return freed;
}

test('a spectator who asks for a seat that a player has goes on watching, and is told', async () => {
  const r = await room();
  const fan = await browser();
  r.watch(fan);
  r.settle();
  fan.online!.askForSeat();
  r.settle();
  assert.deepEqual([fan.online!.watching, fan.joining], [true, null]);
  assertSays(fan.toastText, TAKEN);
});

test('a spectator who asks for the free seat gets it', async () => {
  const { first } = await bothAsked();
  assert.deepEqual([first.online, first.joining, first.left], [null, 'TEST', { keepInvite: true }]);
});

// (They asked, so they know.)
test('a spectator who gets the seat they asked for is not told that they are joining', async () => {
  const { first } = await bothAsked();
  assert.ok(!first.toastText?.includes('you are joining'), first.toastText!);
});

test('one who asks for the seat a moment after another goes on watching, however often they press', async () => {
  const { second } = await bothAsked();
  assert.deepEqual([second.online!.waiting, second.joining, [...second.online!.odd]], [true, null, []]);
  assertSays(second.toastText, TAKEN);
});

test('a newcomer who knocked before the guest left is not sent to a seat that a spectator asked for', async () => {
  const { r, late } = await bothAsked();
  r.watch(late);
  r.settle();
  assert.deepEqual([late.online!.waiting, late.joining], [true, null]);
});

/** ...but the first never gets there (their network failed, say), and the second asks again. */
async function askedAgain() {
  const asked = await bothAsked(), { r, second, late } = asked;
  r.watch(late);
  r.settle();
  r.pass(6);
  second.online!.askForSeat();
  r.settle();
  return asked;
}

test('a seat asked for and never taken is free again', async () => {
  const { second } = await askedAgain();
  assert.equal(second.joining, 'TEST');
});

test('a spectator who took the seat plays, and the others watch', async () => {
  const { r, second, late } = await askedAgain();
  r.join(second);
  r.settle();
  r.ready();
  assert.deepEqual([r.host.state, second.state, late.state], ['playing', 'playing', 'playing']);
});

/** A duel whose guest has just gone silent. */
async function guestSilent() {
  const r = await duelUnderway();
  const s = r.host.online!;
  r.pass(3);
  s.pace.stalled = 0;
  r.guestLink.loses = () => true;
  return { r, s };
}
/** ...for long enough that the match has stood still, and the guest is back, on another page, let in to watch. */
async function stoodStill() {
  const silent = await guestSilent(), { r } = silent;
  r.pass(4);
  const back = await browser();
  r.watch(back);
  r.settle();
  for (let i = 0; i < 8; i++) r.host.tick(0.5); // (it plays on for a second, and then waits)
  return { ...silent, back };
}

test('a host counts down nothing for a guest that it still hears from', async () => {
  const r = await duelUnderway();
  r.pass(3);
  assert.equal(r.host.online!.givesUpIn, null);
});

test('a host cannot stop waiting while the match still runs', async () => {
  const { r, s } = await guestSilent();
  s.stopWaiting();
  assert.equal(r.host.online, s);
});

test('a host whose guest has gone silent mid-match sees how long is left', async () => {
  const { r, s } = await guestSilent();
  r.pass(3);
  const left = s.givesUpIn!;
  assert.ok(left > 0 && left < s.patience / 1000, `${left}`);
  r.pass(1);
  assert.equal(s.givesUpIn, left - 1);
});

test('only the host may stop waiting, as only it has a room to go back to', async () => {
  const { r, s } = await stoodStill();
  assert.ok(s.mayStopWaiting);
  r.guest.online!.pace.stalled = s.pace.stalled;
  assert.equal(r.guest.online!.mayStopWaiting, false);
});

test('a host that stops waiting for a silent guest has its room open again', async () => {
  const { r, s } = await stoodStill();
  s.stopWaiting();
  assert.deepEqual([r.host.online!.waiting, r.host.awaiting], [true, { reason: 'You stopped waiting for your opponent.', broker: 'back' }]);
});

test('a guest already back gets the seat as soon as the host stops waiting', async () => {
  const { r, s, back } = await stoodStill();
  s.stopWaiting();
  r.settle();
  assert.equal(back.joining, 'TEST');
});

test('an opponent whose page runs only once a second is one long wait, which ends once play has run on for a while', async () => {
  const r = await duelUnderway();
  const s = r.host.online!;
  const shown: boolean[] = [];
  const second = (slow: boolean) => {
    for (let i = 0; i < 60; i++) {
      r.host.tick(1 / 60);
      if (!slow || i === 0) r.guest.tick(slow ? 1 : 1 / 60);
      r.settle();
      shown.push(s.pace.waitShown > 0);
    }
  };
  second(false);
  assert.ok(!shown.includes(true), 'none while both run');
  second(true);
  second(true);
  shown.length = 0;
  for (let i = 0; i < 5; i++) second(true);
  assert.ok(!shown.includes(false), 'without a break');
  shown.length = 0;
  second(false);
  assert.deepEqual([shown[10], shown.at(-1)], [true, false]);
});

test('a guest who was still there after all hears that the host stopped waiting, and that the code still works', async () => {
  const r = await duelUnderway();
  r.guestLink.loses = (m) => m.type === 'in' || m.type === 'ping';
  for (let i = 0; i < 300 && !r.host.online!.mayStopWaiting; i++) r.host.tick(1 / 60);
  r.host.online!.stopWaiting();
  r.settle();
  assertStarts(r.guest.parted!.reason, 'The host stopped waiting for you. Join again with the same code');
  assert.equal(r.guest.parted!.keepInvite, true);
});

/** A duel with a spectator is over, and the guest has left. */
async function leftAtResult() {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  finish(r);
  const first = r.guest;
  first.leaveOnline();
  r.settle();
  return { r, watcher: r.watchers[0] };
}
/** ...and someone else joined while the host still reads the result. */
async function joinedAtResult() {
  const left = await leftAtResult(), { r } = left;
  const next = await browser();
  r.join(next);
  await r.until(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
  return { ...left, next };
}
/** ...and they played a duel, whose result was up when the host left. `host`: its session. */
async function hostLeftAtResult() {
  const joined = await joinedAtResult(), { r } = joined;
  r.host.showMenu();
  r.settle();
  r.ready();
  finish(r);
  const host = r.host.online!;
  r.host.leaveOnline();
  r.settle();
  return { ...joined, host };
}
const LEFT_GAME = 'Your opponent left the game.';

test('a result stays on screen when the other player leaves, and the host\'s room is open again', async () => {
  const { r } = await leftAtResult();
  assert.deepEqual([r.host.state, r.host.parted, r.host.online!.waiting], ['over', { reason: LEFT_GAME, keepInvite: undefined }, true]);
});

// (They can take the seat from there.)
test('a spectator reads the result on too when a player leaves, without a word over it', async () => {
  const { watcher } = await leftAtResult();
  assert.deepEqual([watcher.state, watcher.online!.waiting, watcher.toastText], ['over', true, null]);
});

test('a host still reading a result when someone joins goes on reading', async () => {
  const { r, next, watcher } = await joinedAtResult();
  assert.deepEqual([r.host.state, r.host.parted, next.state], ['over', null, 'menu']);
  assert.equal(watcher.online!.waiting, false);
});

test('there is no rematch with someone who joined after the match', async () => {
  const { r } = await joinedAtResult();
  assert.deepEqual([r.host.online!.themInPicker, r.host.online!.sameAgain], [true, false]);
});

test('a host and the next guest play once the host is back in the picker', async () => {
  const { r } = await joinedAtResult();
  r.host.showMenu();
  r.settle();
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('the guest and spectators read the result on when the host leaves', async () => {
  const { next, watcher, host } = await hostLeftAtResult();
  assert.deepEqual([next.state, next.parted], ['over', { reason: LEFT_GAME, keepInvite: undefined }]);
  assert.equal(watcher.state, 'over');
  assert.ok(host.closed);
});

test('nothing that still arrives changes a result that the host left', async () => {
  const { r, next, watcher } = await hostLeftAtResult();
  next.online!.receive({ type: 'mode', mode: 'team' });
  watcher.online!.receive({ type: 'view', mode: 'team', arena: { hazards: 'low', rule: null }, menu: true, waiting: false, picks: [{}, {}] });
  r.pass(2);
  assert.deepEqual([next.state, next.mode, watcher.state, watcher.mode], ['over', 'duel', 'over', 'duel']);
});

test('a team battle the other player leaves between duels stays on its standings', async () => {
  const r = await room();
  r.host.setMode('team');
  r.settle();
  r.ready();
  finish(r, 'between');
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual([r.host.state, r.host.parted?.reason, r.host.teamBattle.match!.duels.length], ['between', 'Your opponent left the game.', 1]);
  const { betweenTimer } = r.host;
  r.run(60);
  assert.equal(r.host.betweenTimer, betweenTimer, 'no next duel is on its way');
});

for (const who of ['host', 'guest'] as const) {
  /** A duel with a spectator, a second after the page of the player named `gone` went out of sight. `at`: where the fight stopped. */
  const outOfSight = async () => {
    const r = await duelUnderway();
    r.watch(await browser());
    r.settle();
    const gone = r[who], stays = who === 'host' ? r.guest : r.host, me = gone.online!.me as 0 | 1;
    gone.hide();
    r.run(60);
    return { r, gone, stays, me, at: stays.world!.time };
  };
  /** ...and then back. */
  const backInSight = async () => {
    const away = await outOfSight();
    away.gone.hide(false);
    away.r.run(60);
    return away;
  };

  test(`a ${who} whose page goes out of sight pauses the match, and everyone knows who`, async () => {
    const { r, stays, me } = await outOfSight();
    assert.deepEqual([stays.online!.lock!.paused, stays.online!.lock!.pausedBy, stays.online!.theirAway], [true, me, true]);
    assert.equal(r.watchers[0].online!.away[me], true);
  });

  test(`a ${who} out of sight is waited for long past the time a silent player gets, as its page still answers`, async () => {
    const { r, stays, at } = await outOfSight();
    r.pass(r.host.config.net.awaySeconds * 2);
    r.run(30);
    assert.equal(stays.world!.time, at);
  });

  test(`the match is still paused once the ${who} is back, and both know that they were away`, async () => {
    const { r, gone, stays, me, at } = await backInSight();
    assert.ok(r.all((g) => g).every((g) => g.online!.lock!.paused));
    assert.deepEqual([stays.online!.theirAway, stays.online!.wentAway[me], gone.online!.wentAway[me]], [false, true, true]);
    assert.equal(gone.world!.time, at);
  });

  test(`the match goes on in step once someone resumes it after the ${who} came back`, async () => {
    const { r, stays, me, at } = await backInSight();
    stays.online!.lock!.request = 'resume';
    r.run(60);
    assert.ok(r.all((g) => g).every((g) => !g.online!.lock!.paused && !g.online!.wentAway[me]));
    assert.ok(stays.world!.time > at);
    inStep(r);
  });
}

test('the pause of a page that went out of sight gets through though its first keys were lost', async () => {
  const r = await duelUnderway();
  r.guestLink.loses = (m) => m.type === 'in';
  r.guest.hide();
  r.settle();
  // The word that they are away comes on the channel that loses nothing, and pauses the match by itself.
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.online!.lock!.paused, r.host.online!.lock!.pausedBy], [true, 1]);
  r.guestLink.loses = () => false;
  r.pass(1);
  r.run(30);
  assert.equal(r.host.online!.lock!.paused, true);
  r.guest.hide(false);
  r.run(10);
  r.host.online!.lock!.request = 'resume';
  r.run(30);
  assert.ok(!r.host.online!.lock!.paused && !r.guest.online!.lock!.paused, 'and is no reason to pause again');
  inStep(r);
});

const bothPaused = (r: Room) => [r.host, r.guest].map((g) => g.online!.lock!.paused);

/** A duel that the guest has played a second ahead of hearing from the host. */
async function guestAhead(): Promise<Room> {
  const r = await duelUnderway();
  for (let i = 0; i < 60; i++) r.guest.tick(1 / 60);
  return r;
}
/** ...then looked away and back, over and over, and once for a moment. */
async function lookedAway(): Promise<Room> {
  const r = await guestAhead();
  for (let i = 0; i < 5; i++) for (const hidden of [true, false]) r.guest.hide(hidden);
  r.guest.hide();
  r.run(5);
  r.guest.hide(false);
  r.run(60);
  return r;
}
/** ...then looked away at the moment the host went on. */
async function lookedAwayAsHostWentOn(): Promise<Room> {
  const r = await lookedAway();
  r.host.online!.lock!.request = 'resume';
  r.host.tick(1 / 60);
  r.guest.hide();
  r.run(60);
  r.guest.hide(false);
  r.run(60);
  return r;
}
/** The guest's own pause comes while the match still stands: it has yet to play the host's going on as it comes back. */
async function hostWentOnUnseen(): Promise<Room> {
  const r = await lookedAwayAsHostWentOn();
  for (let i = 0; i < 8; i++) r.host.tick(1 / 60);
  r.host.online!.lock!.request = 'resume';
  r.host.tick(1 / 60);
  r.guest.hide();
  r.run(20);
  return r;
}

test('looking away again and again takes a player no further ahead of the other', async () => {
  const r = await guestAhead();
  const lock = r.guest.online!.lock!, sent = lock.scheduledTo;
  for (let i = 0; i < 5; i++) for (const hidden of [true, false]) r.guest.hide(hidden);
  assert.equal(lock.scheduledTo, sent + 1);
});

test('a player who looked away for a moment finds the match paused', async () => {
  const r = await lookedAway();
  assert.deepEqual(bothPaused(r), [true, true]);
});

test('looking away as the other player goes on still ends in a pause', async () => {
  const r = await lookedAwayAsHostWentOn();
  assert.deepEqual(bothPaused(r), [true, true]);
});

test('a guest who looks away before it has played the host\'s going on still pauses the match', async () => {
  const r = await hostWentOnUnseen();
  assert.equal(r.guest.online!.lock!.paused, true);
  r.guest.hide(false);
  const at = r.guest.world!.time;
  r.run(120);
  assert.deepEqual(bothPaused(r), [true, true]);
  assert.ok(r.guest.world!.time - at < 0.5, `${r.guest.world!.time - at}`);
});

test('a host out of sight as its guest leaves is known to be away, and to be back', async () => {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  const watcher = r.watchers[0].online!;
  r.guest.hide();
  r.host.hide();
  r.settle();
  assert.deepEqual(watcher.away, [true, true]);
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual([watcher.away, r.host.online!.away], [[true, false], [true, false]], 'and the guest is nobody now');
  r.host.hide(false);
  r.settle();
  assert.deepEqual([watcher.away, r.host.online!.away], [[false, false], [false, false]]);
});

test('a spectator loading tweaks as a player comes back is told once it has them', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.guest.hide();
  r.settle();
  const [watcher] = r.watchers, sp = r.host.online!.spectators[0];
  assert.deepEqual(watcher.online!.away, [false, true]);
  sp.ready = false; // as when the host saves its tweaks
  r.guest.hide(false);
  r.settle();
  assert.deepEqual(watcher.online!.away, [false, true]);
  watcher.online!.link.send({ type: 'watch' });
  r.settle();
  assert.deepEqual(watcher.online!.away, [false, false]);
});

test('a pause by a player who looked away before the match, or in the last one, is not put down to that', async () => {
  const r = await room();
  r.guest.hide();
  r.settle();
  r.guest.hide(false);
  r.ready();
  r.run(30);
  r.guest.online!.lock!.request = 'pause';
  r.run(30);
  assert.deepEqual([r.host.online!.lock!.pausedBy, r.host.online!.wentAway], [1, [false, false]]);
});

test('a duel decided before the host left shows its result, though this screen has not played up to it', async () => {
  for (const hangUp of [(r: Room) => r.host.leaveOnline(), (r: Room) => r.hostLink.drop()]) {
    const r = await duelUnderway();
    destroy(r.host, 1);
    for (let i = 0; i < 60 && r.host.state === 'playing'; i++) r.host.tick(1 / 60);
    assert.equal(r.host.state, 'over');
    r.guest.hide(); // plays no more
    r.settle();
    assert.equal(r.guest.state, 'playing');
    hangUp(r);
    r.settle();
    assert.deepEqual([r.guest.state, r.guest.endings.map((e) => e.winner)], ['over', [0]]);
    assert.ok(r.guest.parted);
  }
});

/** The host looks elsewhere, and the guest is ready in the picker. */
async function readyUnseen(): Promise<Room> {
  const q = await room();
  q.host.hide();
  q.guest.online!.setReady();
  q.settle();
  return q;
}
/** The host has looked elsewhere since a guest left, and another came. */
async function cameUnseen() {
  const q = await room();
  q.host.hide();
  q.guest.leaveOnline();
  q.settle();
  const next = await browser();
  q.join(next);
  await q.until(() => q.host.online!.guestConfig === q.host.online!.configHash, 'the next guest is in');
  return { q, next };
}
/** The guest is ready, which the host's tab says, and then changes this. */
function readyAndThen(q: Room, next: FakeGame, change: () => void) {
  next.online!.setReady();
  q.settle();
  assert.equal(q.host.notices.at(-1), 'Opponent is ready');
  change();
  q.settle();
}

test('the tab of a player who looks elsewhere says that the other is ready for the next duel', async () => {
  const r = await teamBattle();
  finishDuel(r, 1, 3);
  r.guest.hide();
  r.host.online!.sendNextReady();
  r.settle();
  assert.deepEqual(r.guest.notices, ['Opponent is ready']);
});

test('the tab of a player who looks elsewhere says that the other is ready in the picker', async () => {
  const q = await readyUnseen();
  assert.deepEqual(q.host.notices, ['Opponent is ready']);
});

test('the tab takes it back when the other changes ship', async () => {
  const q = await readyUnseen();
  q.guest.pick({ ship: q.guest.config.ships[7].id });
  q.settle();
  assert.deepEqual(q.host.notices, []);
});

test('the tab takes it back when the other, ready, leaves', async () => {
  const q = await readyUnseen();
  q.guest.leaveOnline();
  q.settle();
  assert.deepEqual(q.host.notices, []);
});

// One who came meanwhile is still news, until the host has looked.
for (const [what, change] of [
  ['changes ship', (g: FakeGame) => g.pick({ ship: g.config.ships[7].id })],
  ['changes the mode', (g: FakeGame) => g.setMode('team')],
  ['changes the hazards', (g: FakeGame) => g.setArena({ hazards: 'high' })],
] as const) {
  test(`a tab not looked at since a guest came says again that they came when they are ready no more, as one ${what}`, async () => {
    const { q, next } = await cameUnseen();
    readyAndThen(q, next, () => change(next));
    assert.equal(q.host.notices.at(-1), 'Opponent joined!');
  });
}

test('a tab looked at since a guest came says nothing once they are ready no more', async () => {
  const { q, next } = await cameUnseen();
  next.setMode('team');
  q.settle();
  q.host.hide(false);
  q.host.hide();
  readyAndThen(q, next, () => next.setMode('duel'));
  assert.deepEqual(q.host.notices, []);
});

test('a host waiting for a player who is away gives a silent spectator no longer than usual, and one that slept drops none', async () => {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  const host = r.host.online!;
  r.guest.hide();
  r.settle();
  // The host's page slept, longer than any silence is put up with.
  const asleep = r.host.config.net.awaySeconds * 2000;
  for (const from of [host, ...host.spectators]) from.heard -= asleep;
  host.lastBeat -= asleep;
  wait(1000);
  assert.deepEqual([host.spectators.length, r.host.state], [1, 'playing']);
  r.settle();
  clearInterval(r.watchers[0].online!.pingTimer); // says nothing more, and doesn't hang up either
  r.pass(r.host.config.net.connectTimeoutSeconds);
  assert.deepEqual([host.spectators.length, r.host.state], [0, 'playing']);
});

/** ...and that guest and the host are ready, so the match begins. */
async function begunUnseen() {
  const { q, next } = await cameUnseen();
  q.host.online!.setReady();
  next.online!.setReady();
  q.settle();
  return { q, next };
}

test('a guest is told as it joins that the host looks elsewhere', async () => {
  const { next } = await cameUnseen();
  assert.equal(next.online!.theirAway, true);
});

test('the tab of a host who looks elsewhere says that an opponent came, and then that they are ready', async () => {
  const { q } = await begunUnseen();
  assert.deepEqual(q.host.notices, ['Opponent joined!', 'Opponent is ready']);
});

test('a match that begins while a player looks elsewhere is paused from the start', async () => {
  const { q, next } = await begunUnseen();
  q.run(60);
  assert.deepEqual([next.state, next.online!.lock!.paused], ['playing', true]);
  assert.ok(next.world!.time < 0.5);
});

test('a sleeping phone is waited for longer than a silent player, though not for ever, and does not take the others for gone when it wakes', async () => {
  const r = await duelUnderway();
  const { awaySeconds, connectTimeoutSeconds } = r.host.config.net;
  const asleep = (on: boolean) => { r.guestLink.loses = () => on; };
  r.guest.hide();
  r.settle();
  asleep(true);
  r.pass(connectTimeoutSeconds);
  assert.ok(!r.host.parted);
  assert.ok(r.host.online!.givesUpIn! > awaySeconds - connectTimeoutSeconds - 2, `${r.host.online!.givesUpIn}`);
  // It wakes: its own clock jumped, and its timer runs before anything that came meanwhile is read.
  const { guest } = r;
  guest.online!.heard -= connectTimeoutSeconds * 1000;
  guest.online!.lastBeat -= connectTimeoutSeconds * 1000;
  wait(1000);
  assert.ok(!guest.parted);
  asleep(false);
  guest.hide(false);
  r.pass(2);
  assert.deepEqual(states(r), ['playing', 'playing']);
  assert.equal(r.host.online!.patience, connectTimeoutSeconds * 500, 'back to the usual');

  r.guest.hide();
  r.settle();
  asleep(true);
  r.pass(awaySeconds + 1);
  standsStill(r.host, 'Lost the connection to your opponent.', { waiting: true });
});

test('only a player says that they looked away, or the host for both to a spectator', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.host.online!.receive({ type: 'away', who: 0, away: true });
  r.guest.online!.receive({ type: 'away', who: 1, away: true });
  r.guest.online!.receive({ type: 'away', who: 0, away: 'yes' });
  r.watchers[0].online!.receive({ type: 'away', who: 2, away: true });
  for (const g of r.all((g) => g)) assert.deepEqual([g.online!.away, [...g.online!.odd]], [[false, false], ['away']]);
});

test('each player knows on the result screen that the other went back to the picker, and whether a rematch would still be the same match', async () => {
  for (const change of [(g: FakeGame) => g.setMode('team'), (g: FakeGame) => g.pick({ ship: g.config.ships[7].id }), (g: FakeGame) => g.setArena({ hazards: 'high' })]) {
    const r = await duelUnderway();
    finish(r);
    const seen = () => [r.guest.online!.themInPicker, r.guest.online!.sameAgain];
    assert.deepEqual(seen(), [false, true]);
    r.host.online!.setReady();
    r.settle();
    assert.deepEqual(seen(), [false, true], 'ready, on the result screen');
    r.host.showMenu();
    r.settle();
    assert.deepEqual(seen(), [true, true]);
    change(r.host);
    r.settle();
    assert.deepEqual(seen(), [true, false]);
    assert.equal(r.guest.state, 'over');
  }
});

test('the running score is the same on every screen: also for whoever came late, or was lost and is back', async () => {
  const r = await withToken();
  const score = () => r.all((g) => [...g.tally.wins, g.tally.draws]);
  finish(r);
  r.ready();
  r.run(30);
  assert.deepEqual(score(), [[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
  // Someone comes to watch, and the guest's page reloads.
  r.watch(await browser());
  r.guest.online!.close(true);
  r.settle();
  const back = await backAgain(r);
  assert.deepEqual(score(), Array(4).fill([1, 0, 0]));
  back.online!.lock!.request = 'resume';
  r.run(30);
  finish(r);
  assert.deepEqual(score(), Array(4).fill([2, 0, 0]));
  // On the result screen, the match they missed counts once too.
  r.watch(await browser());
  r.settle();
  assert.deepEqual(score(), Array(5).fill([2, 0, 0]));
});

test('the running score starts again with another opponent, though the result stays up with it until then', async () => {
  const r = await duelUnderway();
  r.watch(await browser());
  r.settle();
  r.run(30);
  finish(r);
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual(states(r), ['over', 'menu', 'over']);
  assert.deepEqual(r.all((g) => g.tally.wins), [[1, 0], [0, 0], [1, 0]]);
  r.join(await browser());
  r.settle();
  assert.equal(r.watchers[0].state, 'over', 'still reading the result');
  assert.deepEqual(r.all((g) => g.tally.wins), [[0, 0], [0, 0], [0, 0]]);
});

test('someone who comes to watch between two duels, or once it is all over, sees how it stands', async () => {
  const r = await room();
  r.host.setMode('team');
  r.settle();
  r.ready();
  finish(r, 'between');
  const late = await browser();
  r.watch(late);
  r.settle();
  assert.deepEqual([late.state, late.teamBattle.match!.duels], ['between', r.host.teamBattle.match!.duels]);
  assert.deepEqual(shipIds(late), shipIds(r.host));
  for (const g of [r.host, r.guest]) g.online!.sendNextReady();
  r.settle();
  r.run(60);
  inStep(r);

  const duel = await duelUnderway();
  finish(duel);
  duel.guest.hide();
  const after = await browser();
  duel.watch(after);
  duel.settle();
  assert.equal(after.tracked, 0, 'a match nobody saw here');
  assert.deepEqual([after.state, after.world!.winner, after.online!.away], ['over', duel.host.world!.winner, [false, true]]);
  duel.guest.hide(false);
  duel.ready();
  duel.run(30);
  inStep(duel);
});

test('only an answer to a question says that the seat is taken: any other is out of turn', async () => {
  const r = await room();
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  watcher.online!.take({ type: 'seat', free: false });
  assert.deepEqual([watcher.toastText, [...watcher.online!.odd]], [null, ['seat']]);
  r.guest.online!.take({ type: 'seat', free: true });
  assert.deepEqual([r.guest.joining, [...r.guest.online!.odd]], [null, ['seat']]);
});

test('a guest who was ready in the picker as it left is not shown as ready while the host waits', async () => {
  const r = await room();
  r.watch(await browser());
  r.guest.online!.setReady();
  r.settle();
  assert.deepEqual(readies(r.watchers[0]), [false, true]);
  r.guest.leaveOnline();
  r.settle();
  assert.deepEqual(readies(r.watchers[0]), [false, false]);
});

test('a guest whose goodbye came before the host\'s session with it began leaves the room waiting for the next', async () => {
  const r = await room();
  r.guest.leaveOnline();
  r.settle();
  const next = new Room(await browser(), await browser()); // (only for its guest's end of a connection)
  next.guest.leaveOnline();
  const link = r.hostLink;
  link.other = next.guestLink;
  next.guestLink.other = link;
  link.closed = link.seatFree = false;
  next.settle();
  r.host.connectOnline(link, 0, 'TEST');
  waitsForGuest(r.host, 'Your opponent left the game.');
  assert.equal(link.onSpectator!({ send() {}, close() {}, onMessage() {}, onClose() {} }), true, 'the room still takes spectators');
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
  await r.until(() => r.host.online!.watcherCount === 1, 'the spectator has the tweaks');
  assert.equal(r.watchers[0].config.game.arena.width, 3000);
  const next = await browser();
  r.join(next);
  await r.until(() => next.config.game.arena.width === 3000 && next.online!.settled, 'the next guest has them');
});

test('a spectator still loading the host\'s tweaks as the guest leaves gets to watch', async () => {
  const r = await room({ host: width(3000) });
  r.watch(await browser());
  r.guest.leaveOnline();
  await r.until(() => r.host.online!.watcherCount === 1, 'the spectator watches');
  assert.ok(r.watchers[0].online!.waiting);
});

test('a host whose room code has stopped working by the time the guest leaves is told to host again, and everyone leaves', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  r.hostLink.broker = 'gone';
  r.guest.leaveOnline();
  r.settle();
  assert.equal(r.host.online, null);
  assertStarts(r.host.left!.reason, 'Your opponent left the game. Your room code has stopped working too, so host again');
  assertSays(r.watchers[0].left!.reason, 'The host left');
});

test('a big message still arriving counts as hearing from the other side, however slow the link', async () => {
  const r = await room();
  const o = r.host.online!, limit = r.host.config.net.connectTimeoutSeconds / 2;
  const spec: Channel = { send() {}, close() {}, onMessage() {}, onClose() {} }; // a spectator's end, saying nothing
  o.addSpectator(spec);
  r.guestLink.loses = () => true;
  for (let i = 0; i < 2 * limit; i++) {
    r.hostLink.onPart!();
    spec.onPart!();
    r.pass(1);
  }
  assert.deepEqual([r.host.online, o.spectators.length], [o, 1]);
  for (let i = 0; i <= limit; i++) { r.hostLink.onPart!(); r.pass(1); }
  assert.deepEqual([r.host.online, o.spectators.length], [o, 0], 'the spectator has gone quiet');
  r.pass(limit + 1);
  waitsForGuest(r.host, 'Lost the connection to your opponent.');
});

/** From now on this browser has to leave as the picker comes up, as when its demo fight cannot be played. */
function leavesAtPicker(g: FakeGame) {
  const showMenu = g.showMenu;
  g.showMenu = () => { g.showMenu = showMenu; g.leaveOnline({ reason: 'too much' }); };
}
/** A spectator with a result up, who will have to leave at the picker. */
async function watchingToLeave() {
  const r = await room();
  r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  watcher.state = 'over';
  leavesAtPicker(watcher);
  return { watcher, session: watcher.online! };
}

test('a guest that has to leave as the picker comes up with new tweaks takes them no further', async () => {
  const r = await room();
  leavesAtPicker(r.guest);
  r.guest.online!.playWith({ ...shipped }, 'x', width(3000), true);
  assert.equal(r.guest.online, null);
  assert.notEqual(r.guest.toastText, 'The host changed the config tweaks.');
});

test('a view of the picker without both picks does nothing', async () => {
  const { watcher } = await watchingToLeave();
  watcher.online!.showView({ type: 'view', mode: 'team', arena: { hazards: 'high', rule: null }, menu: true, picks: [] } as never);
  assert.ok(watcher.online);
});

test('a spectator that has to leave as a view brings up the picker takes nothing more of the view', async () => {
  const { watcher } = await watchingToLeave();
  watcher.online!.showView({ type: 'view', mode: 'team', arena: { hazards: 'high', rule: null }, menu: true, picks: [{}, {}] } as never);
  assert.deepEqual([watcher.online, watcher.mode, watcher.arena.hazards], [null, 'duel', 'normal']);
});

test('a spectator that has to leave as a waiting picker is drawn is told why, not that the players left', async () => {
  const { watcher, session } = await watchingToLeave();
  session.newestView = { type: 'view', mode: 'duel', arena: { hazards: 'normal', rule: null }, menu: true, picks: [{}, {}] } as never;
  session.take({ type: 'bye' });
  assert.equal(watcher.online, null);
  assert.equal(watcher.left!.reason, 'too much');
});

test('ships move evenly on both screens of a match with lag, or after a hiccup, however fast the screens', async () => {
  const hiccup = (at: number) => (at > 3 && at < 3.3 ? 3.31 - at : 0.01); // everything sent in those 0.3 s comes at their end
  for (const rate of [60, 90, 144]) for (const [name, lag] of [['30 ms', 0.03], ['40 ms', 0.04], ['45 ms', 0.045], ['50 ms', 0.05], ['70 ms', 0.07], ['100 ms', 0.1], ['a hiccup', hiccup]] as const) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const drawn = [0, 0], uneven = [0, 0], perFrame = 1 / rate / shipped.game.physics.timestep;
    let frames = 0;
    r.play(16, rate, lag, () => {
      const games = [r.host, r.guest];
      if (!games.every((g) => g.online!.lock)) return;
      const settled = r.host.online!.lock!.tick > 13 / shipped.game.physics.timestep;
      if (settled) frames++;
      games.forEach((g, i) => {
        // The moment a frame shows, in steps: between the last two, by what is left over (Game.stepShare).
        const at = g.online!.lock!.tick + rampUp(g.acc, g.world!.dt);
        if (settled && Math.abs(at - drawn[i] - perFrame) > 0.1) uneven[i]++;
        drawn[i] = at;
      });
    });
    assert.ok(frames > 2 * rate, `${rate} Hz, ${name}: ${frames} frames`);
    assert.ok(uneven.every((n) => n <= frames * 0.02), `${rate} Hz, ${name}: ${uneven} of ${frames} frames (host, guest) moved ships unevenly`);
  }
});

test('the guest\'s input delay follows the lag, and the host\'s stays short', async () => {
  const r = await room();
  r.host.online!.rtts = [];
  r.host.online!.measured(10);
  r.ready();
  // 10 + 30 ms is under net.minInputDelayMs: 50 ms, 6 ticks (12 = net.inputDelayMs, before anything is measured).
  const delays = () => [r.host, r.guest].map((g) => g.online!.lock!.delayTicks);
  assert.deepEqual([r.host.online!.start!.delayTicks, r.guest.online!.start!.delayTicks, ...delays()], [6, 6, 6, 6]);
  const between = (least: number, most: number, why: string) => {
    const [host, guest] = delays();
    assert.equal(host, 6);
    assert.ok(guest >= least && guest <= most, `${why}: ${guest} ticks`);
  };
  r.play(5, 60, 0.005);
  between(6, 10, 'a quick link');
  // One slow second could be a hiccup.
  r.play(0.3, 60, 0.1);
  r.play(0.5, 60, 0.005);
  between(6, 10, 'after a hiccup');
  r.play(14, 60, 0.075);
  between(18, 28, '150 ms there and back, and the frames between');
  const { lateTicks } = r.host.online!.lock!;
  r.play(5, 60, 0.075);
  assert.equal(r.host.online!.lock!.lateTicks, lateTicks, 'enough for every key to be in time');
  r.play(30, 60, 0.005);
  between(6, 10, 'a quick link again');
  assert.ok(r.guest.online!.lock!.backlog <= 4, 'and it shows the fight as soon as it may');
  r.run(2);
  inStep(r);
});

test('after either page stands still for a moment, the guest\'s input delay is soon as before, and its keys in time', async () => {
  for (const who of [0, 1]) for (const long of [0.3, 0.8]) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    r.play(15, 60, 0.02);
    const lock = r.guest.online!.lock!, before = lock.delayTicks, name = `${who ? 'the guest' : 'the host'} for ${long} s`;
    r.play(long + 1.5, 60, 0.02, () => {}, 1, 1, (at, p) => p === who && at < long);
    const host = r.host.online!.lock!, { lateTicks } = host;
    r.play(4, 60, 0.02, () => assert.ok(lock.delayTicks <= before + 3, `${name}: ${before} ticks before, then ${lock.delayTicks}`));
    assert.ok(host.lateTicks - lateTicks < 40, `${name}: ${host.lateTicks - lateTicks} ticks of 480 without its keys`);
    assert.ok(lock.backlog <= 4, `${name}: the guest is ${lock.backlog} ticks behind the host's word`);
  }
});

test('after no word has come for a moment, the guest is soon as close behind the host as before', async () => {
  for (const [quiet, way] of [[0.4, 0.03], [0.8, 0.03], [1, 0.1]] as const) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    r.play(15, 60, way);
    const lock = r.guest.online!.lock!, before = lock.delayTicks;
    let frames = 0;
    // (In one go: whatever is on its way when a play() ends comes at once.)
    r.play(quiet + 8, 60, (at) => (at < quiet ? quiet + way - at : way), () => {
      if (++frames / 60 < quiet + 3) return;
      assert.ok(lock.delayTicks <= before + 4 && lock.backlog <= 6, `${quiet} s: ${before} ticks before, then ${lock.delayTicks}, and ${lock.backlog} in hand`);
    });
  }
});

test('on a network with many short gaps, the guest keeps the ticks in hand that carry it over them', async () => {
  const gap = 0.1;
  const r = await room();
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(10, 60, 0.03);
  const gaps: number[] = [];
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0; t < 40; t += gap) gaps.push(t += 0.1 + random() * 1.9);
  // Nothing gets through a gap: it all comes at its end.
  const lag = (at: number) => {
    const start = gaps.find((from) => at >= from && at < from + gap);
    return start === undefined ? 0.03 : start + gap - at + 0.03;
  };
  const lock = r.guest.online!.lock!;
  let frames = 0, still = 0, last = lock.tick;
  r.play(40, 60, lag, () => {
    if (++frames > 600 && lock.tick === last) still++; // (it has ten seconds to get used to them)
    last = lock.tick;
  });
  assert.ok(still <= 20, `the guest's fight stood still for ${still} of ${frames - 600} frames`);
});

test('a host whose page stands still again and again costs the guest\'s keys no more time', async () => {
  const r = await room();
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(10, 60, 0.015);
  const before = r.guest.online!.lock!.delayTicks;
  let longest = 0;
  r.play(25, 60, 0.015, () => { longest = Math.max(longest, r.guest.online!.lock!.delayTicks); }, 1, 1, (at, p) => p === 0 && at % 3 < 0.2);
  assert.ok(longest <= before + 4, `${before} ticks before, then up to ${longest}`);
});

test('few of the guest\'s keys are late as a match begins, whatever the lag', async () => {
  for (const lag of [0.03, 0.05, 0.1]) {
    const r = await room();
    r.play(3, 60, lag); // (a few pings)
    r.host.online!.setReady();
    r.guest.online!.setReady();
    r.play(10, 60, lag);
    const { lateTicks } = r.host.online!.lock!;
    assert.ok(lateTicks < 60, `a lag of ${lag} s: ${lateTicks} ticks without them`);
  }
});

test('a guest who looked away is soon as close behind the host as before', async () => {
  const r = await room();
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(15, 60, 0.015);
  const lock = r.guest.online!.lock!, before = lock.delayTicks;
  r.guest.hide();
  r.play(5, 60, 0.015, () => {}, 1, 1, (at, p) => p === 1 && at < 4);
  r.guest.hide(false);
  r.play(1, 60, 0.015);
  r.host.online!.lock!.request = 'resume';
  r.play(9, 60, 0.015);
  assert.ok(!lock.paused);
  assert.ok(lock.delayTicks <= before + 3 && lock.backlog <= 4, `${before} ticks before, then ${lock.delayTicks}, and ${lock.backlog} in hand`);
});

test('with adaptiveDelay off, both players\' delays are the one in the settings, whatever the lag', async () => {
  const r = await room({ host: { 'config/net.json': { adaptiveDelay: false, inputDelayMs: 150 } } });
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(6, 60, 0.02);
  assert.deepEqual([r.host, r.guest].map((g) => g.online!.lock!.delayTicks), [18, 18]);
});

test('the guest\'s keys are in time on screens of any two speeds, and when its page stood still twice in a row', async () => {
  for (const [rate, guestFrames, hostFrames] of [[60, 1, 1], [120, 2, 1], [120, 1, 2], [60, 2, 1], [144, 3, 1]] as const) {
    const r = await room(), name = `host ${rate / hostFrames}, guest ${rate / guestFrames} frames a second`;
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const play = (seconds: number, seen?: () => void, stands?: (at: number, p: number) => boolean) => r.play(seconds, rate, 0.04, seen, guestFrames, hostFrames, stands);
    play(12);
    const host = r.host.online!.lock!, guest = r.guest.online!.lock!, { lateTicks } = host, before = guest.delayTicks;
    play(10);
    assert.ok(host.lateTicks - lateTicks <= 12, `${name}: ${host.lateTicks - lateTicks} of 1200 ticks without them`);
    play(3, undefined, (at, p) => p === 1 && at < 0.5);
    play(3, undefined, (at, p) => p === 1 && at < 0.5);
    play(5, () => assert.ok(guest.delayTicks <= before + 4, `${name}: ${before} ticks before, then ${guest.delayTicks}`));
  }
});

test('a guest whose page stands still again and again, or has under 10 frames a second, keeps up with the host', async () => {
  for (const [name, slow, stands] of [['0.2 s every 3 s', 1, (at: number, p: number) => p === 1 && at % 3 < 0.2], ['7.5 frames a second', 8, () => false], ['5 frames a second', 12, () => false]] as const) {
    const slowed = slow > 1 ? Math.round(120 / (60 / slow)) : 0; // ticks in one of its frames
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const behind: number[] = [];
    r.play(30, 60, 0.015, () => { if (r.guest.online!.lock) behind.push(r.host.online!.lock!.tick - r.guest.online!.lock.tick); }, slow, 1, stands);
    const usual = behind.slice(behind.length / 2).sort((a, b) => a - b)[Math.floor(behind.length / 4)];
    assert.ok(usual <= 20 + slowed / 2, `${name}: usually ${usual} ticks behind the host`);
    assert.ok(r.guest.online!.lock!.delayTicks <= 16 + slowed, `${name}: a delay of ${r.guest.online!.lock!.delayTicks} ticks`);
    const { lateTicks } = r.host.online!.lock!;
    r.play(10, 60, 0.015, () => {}, slow);
    assert.ok(r.host.online!.lock!.lateTicks - lateTicks < 24, `${name}: ${r.host.online!.lock!.lateTicks - lateTicks} of 1200 ticks without its keys`);
  }
});

test('the next duel of a team battle starts with the input delay the last one needed', async () => {
  const r = await teamBattle(3), lag = 0.05;
  checksOff(r);
  r.play(16, 60, lag);
  const settled = r.guest.online!.lock!.delayTicks;
  for (let duel = 1; duel < 3; duel++) {
    const was = r.guest.online!.lock;
    r.all((g) => { g.world!.ships[0].crew = g.world!.ships[0].crewMax; destroy(g, 1, 20); });
    r.play(2, 60, lag);
    assert.deepEqual([r.host.state, r.guest.state], ['between', 'between']);
    for (const g of [r.host, r.guest]) g.online!.sendNextReady();
    r.play(0.5, 60, lag);
    assert.notEqual(r.guest.online!.lock, was);
    let longest = 0;
    r.play(8, 60, lag, () => { longest = Math.max(longest, r.guest.online!.lock!.delayTicks); });
    assert.ok(longest <= settled + 4, `${settled} ticks, then up to ${longest}`);
  }
});

test('a tap counts at any moment, also as a match with a long lag begins or while no word comes', async () => {
  for (const [lag, quiet] of [[0.2, 0], [0.03, 0.9]] as const) for (let tap = 0.05; tap < 1.3; tap += 0.09) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const start = quiet ? 4 : 0, taps: number[] = [];
    if (start) r.play(start, 60, lag);
    let began = -1, at = 0, held = 0;
    r.hostLink.loses = (m) => m.type === 'ticks' && at >= start && at < start + quiet;
    r.play(3.5, 60, lag, () => {
      at = start + (at < start ? 0 : at - start + 1 / 60);
      const { lock } = r.host.online!;
      if (lock && !taps.length) { taps.push(0); const was = lock.onTick; lock.onTick = (t, a, b) => { was?.(t, a, b); const fire = b & 8; if (fire && !held) taps[0]++; held = fire; }; }
      if (r.guest.online!.lock && began < 0) began = at;
      r.guest.held = { ...r.guest.held, primary: began >= 0 && at >= began + tap && at < began + tap + 0.08 };
    });
    assert.deepEqual(taps, [1], `a lag of ${lag} s, no word for ${quiet} s, a tap at ${tap.toFixed(2)} s`);
  }
});

test('a match goes on at full speed though one player\'s screen is slow, or the link keeps stalling', async () => {
  const stalls = (at: number) => (at % 1.3 < 0.12 ? 0.15 - at % 1.3 : 0.03); // nothing comes for 0.12 s, every 1.3 s
  let sent = 0;
  const jitter = () => 0.03 + (sent++ % 7) / 700; // (up to 10 ms more)
  for (const [name, slow, lag, slowHost = 1] of [['12 frames a second', 5, jitter], ['15 frames a second', 4, jitter], ['stalls', 1, stalls],
    ['a host with 12 frames a second', 1, 0.03, 5], ['a host with 15 frames a second', 1, jitter, 4]] as const) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const ticks: number[] = [], guestTicks: number[] = [];
    r.play(20, 60, lag, () => { ticks.push(r.host.online!.lock?.tick ?? 0); guestTicks.push(r.guest.online!.lock?.tick ?? 0); }, slow, slowHost);
    const played = (ticks.at(-1)! - ticks[ticks.length / 2]) * shipped.game.physics.timestep;
    if (slow === 1 && name !== 'stalls') {
      const still = guestTicks.filter((t, i) => i > guestTicks.length / 2 && t === guestTicks[i - 1]).length;
      assert.ok(still < 12, `${name}: ${still} of 600 frames of the guest's stood still`);
    }
    assert.ok(played > 9.85, `${name}: ${played.toFixed(2)} s of the match in 10 s`);
  }
});

const names = (r: Room) => r.all((g) => g.online!.names);

test('the players\' names reach each other and the spectators, whenever they come and whenever they change', async () => {
  const r = await room();
  assert.deepEqual(names(r), [['', ''], ['', '']]);
  r.host.myName = 'Ann';
  r.host.online!.sayName();
  r.settle();
  assert.deepEqual(names(r), [['Ann', ''], ['Ann', '']]);
  r.watch(await browser());
  r.settle();
  r.guest.myName = 'Bob';
  r.guest.online!.sayName();
  r.settle();
  assert.deepEqual(names(r), Array(3).fill(['Ann', 'Bob']));
  r.ready();
  r.run(30);
  r.watch(await browser()); // in the middle of the match
  r.settle();
  assert.deepEqual(r.all((g) => g.fightNames), Array(4).fill(['Ann', 'Bob']));
  // A player who was still typing as the match began.
  r.guest.myName = 'Bobby';
  r.guest.online!.sayName();
  r.settle();
  assert.deepEqual(r.all((g) => g.fightNames), Array(4).fill(['Ann', 'Bobby']));
});

/** A host, a guest and a spectator, none of whom has given a name. */
async function watchedRoom(): Promise<Room> {
  const r = await room();
  r.watch(await browser());
  r.settle();
  return r;
}
/** What the host and the spectator call the guest. */
const guestNamed = (r: Room) => [r.host, r.watchers[0]].map((g) => g.online!.names[1]);
/** The host hears this as the guest's name. */
function hostHears(r: Room, name: unknown) {
  r.host.online!.receive({ type: 'name', who: 1, name } as Received);
  r.settle();
}

test('only a player gives their name, or the host both to a spectator', async () => {
  const r = await watchedRoom();
  r.host.online!.receive({ type: 'name', who: 0, name: 'Mallory' });
  r.guest.online!.receive({ type: 'name', who: 1, name: 'Mallory' });
  r.watchers[0].online!.receive({ type: 'name', who: 2, name: 'Mallory' });
  for (const g of r.all((g) => g)) assert.deepEqual([g.online!.names, [...g.online!.odd]], [['', ''], ['name']]);
});

test('a name is cleaned as it comes in', async () => {
  const r = await watchedRoom();
  hostHears(r, ' \u202eBob\n');
  assert.deepEqual(guestNamed(r), ['Bob', 'Bob']);
});

test('what is no name counts as no name', async () => {
  const r = await watchedRoom();
  hostHears(r, 'Bob');
  hostHears(r, { length: 3 });
  assert.deepEqual(guestNamed(r), ['', '']);
});

test('the next guest doesn\'t get the name of the last, whose result keeps it', async () => {
  const r = await duelUnderway();
  const first = r.guest;
  first.myName = 'Bob';
  first.online!.sayName();
  r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  finish(r);
  first.leaveOnline();
  r.settle();
  assert.equal(r.host.parted!.reason, 'Bob left the game.');
  assert.deepEqual([r.host, watcher].map((g) => g.online!.names[1]), ['', '']);
  const next = await browser();
  next.myName = 'Cleo';
  r.join(next);
  await r.until(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
  assert.deepEqual([r.host, watcher].map((g) => [g.online!.names[1], g.fightNames[1]]), [['Cleo', 'Bob'], ['Cleo', 'Bob']]);
});

test('a guest who comes back to a match knows the host\'s name again, and brings its own', async () => {
  const r = await withToken(duelUnderway);
  r.host.myName = 'Ann';
  r.host.online!.sayName();
  r.settle();
  r.hostLink.drop();
  const back = await backAgain(r, {}, 'Bob');
  assert.deepEqual([r.host.fightNames, back.fightNames], [['Ann', 'Bob'], ['Ann', 'Bob']]);
});

test('spectators know the host by the name it has now, whatever it does while its room waits for the next guest', async () => {
  for (const [now, change] of [
    ['', (g: FakeGame) => { g.myName = ''; g.online!.sayName(); }],
    ['Annie', (g: FakeGame) => { g.myName = 'Annie'; }], // still in the box as the next guest joins
    ['Ann', () => {}],
  ] as const) {
    const r = await room();
    r.host.myName = 'Ann';
    r.host.online!.sayName();
    r.watch(await browser());
    r.settle();
    r.guest.leaveOnline();
    r.watch(await browser()); // it has yet to say that it watches
    r.settle();
    change(r.host);
    r.join(await browser());
    await r.until(() => r.host.online!.guestConfig === r.host.online!.configHash, 'the next guest is in');
    assert.deepEqual(r.watchers.filter((w) => w.online).map((w) => w.online!.names[0]), r.watchers.filter((w) => w.online).map(() => now));
    assert.equal(r.guest.online!.names[0], now);
  }
});

const ODD_ARENA = { hazards: { ...NORMAL_CUSTOM, centre: 'planet', asteroids: 'packed', platforms: 'two' } as const, rule: 'slippery' };

test('hazards picked one by one and a special rule are both players\', and go for the fight on both screens', async () => {
  const r = await room();
  r.guest.setArena(ODD_ARENA);
  r.settle();
  assert.deepEqual(r.all((g) => g.arena), [ODD_ARENA, ODD_ARENA]);
  r.ready();
  r.run(5);
  assert.deepEqual(r.all(({ world }) => [world!.platforms.length, world!.ships.map((s) => s.cfg.thrust / shipped.ships.find((o) => o.id === s.cfg.id)!.thrust)]), Array(2).fill([2, [2, 2]]));
  assert.equal(r.host.fightRule?.id, 'slippery');
  r.run(300);
  assert.deepEqual(r.all((g) => g.online!.lock!.resyncs), [0, 0], 'the two fights drifted apart'); // (they are compared every second)
});

test('a "ready" given for other custom hazards does not count', async () => {
  const r = await room(), { host, guest } = r;
  host.setArena(ODD_ARENA);
  r.settle();
  host.online!.receive(pickOf(guest, { ready: true, arena: { ...ODD_ARENA, hazards: { ...ODD_ARENA.hazards, platforms: 'one' } } }));
  assert.equal(readies(host)[1], false);
  host.online!.receive(pickOf(guest, { ready: true }));
  assert.equal(readies(host)[1], true);
});

test('a host whose guest has left has its own arena again', async () => {
  const r = await room(), { host, guest } = r;
  guest.setArena(ODD_ARENA);
  r.settle();
  assert.deepEqual(host.arena, ODD_ARENA);
  guest.leaveOnline();
  r.settle();
  assert.deepEqual(host.arena, { hazards: 'normal', rule: null });
});

test('the panel for each hazard gives way to the Arena panel when the other player picks a level', async () => {
  const r = await room(), { host, guest } = r;
  guest.setArena(ODD_ARENA);
  guest.openSidePage('customHazards');
  r.settle();
  host.setArena({ hazards: 'high' });
  r.settle();
  assert.equal(guest.sidePage, 'arena');
});

test('the Arena panel closes when the other player picks a mode without one', async () => {
  const r = await room(), { host, guest } = r;
  guest.openSidePage('arena');
  host.setMode('gauntlet');
  r.settle();
  assert.deepEqual([guest.mode, guest.sidePage], ['gauntlet', null]);
});

test('the host drops the ping of a guest whose seat is held for them', async () => {
  const r = await duelUnderway();
  r.guestLink.token = r.hostLink.token = 'token';
  r.host.online!.measured(300);
  r.guestLink.drop();
  r.settle();
  assert.deepEqual([r.host.online!.absence, r.host.online!.rtt], ['gone', null]);
});
