// The rules of an online game around its matches (OnlineSession in src/online/online.ts): the picker, starting, ending and rematches, and spectators.
// Two or more sessions talk to each other in one process (unit/src/online/room.ts). The rest of them: unit/src/online/online.*.test.ts.
// How a match ends is also modelled in tla/Match.tla. What shows on the screen is in integration/online/screens.*.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, muteChannel, shipped, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { NetMessage, Received } from '../../../src/online/protocol.ts';
import type { Channel } from '../../../src/online/net.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { NORMAL_CUSTOM } from '../../../src/sim/world/custom-hazards.ts';
import { writeFight } from '../../../src/replay/fight-report.ts';
import { Replay } from '../../../src/replay/replay.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { checkStart } from '../../../src/online/received-checks.ts';
import {
  TALON,
  backToPicker,
  checksOff,
  crews,
  destroy,
  duelUnderway,
  endWithoutLastKeys,
  finish,
  inStep,
  pause,
  pickOf,
  readies,
  resume,
  shipIds,
  startsAsIfReady,
  states,
  watchedRoom,
  addWatcher,
} from './online-room.ts';
import { assertStarts } from '../../support/says.ts';
import { ownSide } from '../../../src/sim/world/sides.ts';
import { HOST, PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';
import { matchMessage } from '../../../src/online/match-under-way.ts';

test("a spectator who heard the host's hello before its own session began still gets the view (as when its welcome was lost and came again)", async () => {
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
  const another = muteChannel();
  assert.equal(r.host.online!.spectators.add(another), false);
  r.watchers[0].goingOnline.leave();
  r.settle();
  assert.equal(r.host.online!.spectators.add(another), true, 'once one leaves there is room');
});

// ---------------------------------------------------------------- the picker

test('a ship that the guest changes once the host is ready has to be looked at first', async () => {
  const { host, guest } = await room(),
    { id } = host.config.ships[9];
  host.online!.setReady();
  host.online!.receive(pickOf(guest, { ship: id, ready: true }));
  assert.deepEqual([host.state, readies(host), host.picks[1].ship], ['menu', [false, true], id]);
  host.online!.setReady();
  assert.deepEqual([host.state, shipIds(host)![1]], ['playing', id]);
});

const levels = (r: Room) => r.all((g) => g.arena.hazards);

test('hazard level changes that cross settle on the one that reached the host last', async () => {
  const r = await room();
  const { host, guest } = r;
  // The guest picks Low and the host High at the same moment: each change is on its way when the other is made.
  guest.setArena({ hazards: 'low' });
  host.setArena({ hazards: 'high' });
  r.hostLink.deliverAll();
  assert.equal(guest.arena.hazards, 'low', 'its own, which the host has yet to hear of');
  r.settle();
  // Both end on the guest's Low, not one on each.
  assert.deepEqual(levels(r), ['low', 'low']);
});

test('a "ready" only counts for the hazard level it was given at', async () => {
  const r = await room();
  const { host, guest } = r;
  guest.setArena({ hazards: 'low' });
  r.settle();
  // A "ready" the guest gave at the level before doesn't count once the level has changed.
  host.online!.receive(pickOf(guest, { ready: true, arena: { hazards: 'high', rule: null } }));
  assert.equal(readies(host)[1], false);
  // The guest readies at Low; the host changes the level: the guest is no longer ready, on either screen.
  guest.online!.setReady();
  r.settle();
  assert.equal(readies(host)[1], true);
  host.setArena({ hazards: 'normal' });
  r.settle();
  assert.deepEqual(
    [levels(r), readies(host), readies(guest)],
    [
      ['normal', 'normal'],
      [false, false],
      [false, false],
    ],
  );
});

test('a "ready" that crosses the host switching to the gauntlet does not count', async () => {
  const r = await room();
  const { host, guest } = r;
  guest.online!.setReady(); // for a duel
  host.setMode('gauntlet');
  r.guestLink.deliverAll();
  assert.deepEqual(readies(host), [false, false], 'not even until the guest says it is no longer ready');
  r.settle();
  assert.deepEqual(
    [readies(host), readies(guest)],
    [
      [false, false],
      [false, false],
    ],
  );
  host.online!.setReady();
  r.run(5);
  assert.deepEqual(states(r), ['menu', 'menu']);
});

for (const [who, other] of [
  ['host', PLAYER_2],
  ['guest', HOST],
] as const) {
  test(`a click of the ${who}'s in the other player's column changes nothing`, async () => {
    const r = await room(),
      ids = shipped.ships.map((s) => s.id);
    r.host.choose(PLAYER_1, ids[4]);
    r.guest.choose(PLAYER_2, ids[5]);
    r.settle();
    const g = r[who];
    g.online!.setReady();
    const theirs = structuredClone(g.picks[other]);
    g.choose(other, ids[6]);
    assert.deepEqual(g.picks[other], theirs);
    assert.equal(g.picks[1 - other].ready, true);
  });
}

test('switches between duel and gauntlet that cross settle on one, for a spectator too', async () => {
  const r = await watchedRoom();
  // The guest tries Gauntlet and goes back to Duel, while the host picks Gauntlet: each change
  // is on its way when the other is made.
  r.guest.setMode('gauntlet');
  r.guest.setMode('duel');
  r.host.setMode('gauntlet');
  r.hostLink.deliverAll();
  assert.equal(r.guest.mode, 'duel', 'its own latest, which the host has yet to hear of');
  r.settle();
  assert.deepEqual(
    r.all((g) => g.mode),
    ['duel', 'duel', 'duel'],
  );
  r.ready(); // both can play it
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

/** What either player may change at the picker: `first` to something else, or back again. */
const CHANGES = [
  ['mode', (g: FakeGame, first: boolean) => g.setMode(first ? 'gauntlet' : 'duel')],
  ['hazard level', (g: FakeGame, first: boolean) => g.setArena({ hazards: first ? 'high' : 'normal' })],
] as const;

/** The guest has made a change, taken it back and readied, while the host has only heard of the change. */
async function guestChangedBack(change: (g: FakeGame, first: boolean) => void): Promise<Room> {
  const r = await room();
  r.settle();
  change(r.guest, true);
  r.guestLink.deliver(); // the host has the first change only, and whatever it says to that is on its way
  change(r.guest, false);
  r.guest.online!.setReady();
  return r;
}

for (const [what, change] of CHANGES) {
  test(`the guest's latest ${what} and its "ready" stand, however late the host hears of the ones before`, async () => {
    const r = await guestChangedBack(change);
    r.hostLink.deliverAll();
    assert.deepEqual([r.guest.mode, r.guest.arena.hazards, readies(r.guest)[1]], ['duel', 'normal', true]);
    r.settle();
    assert.deepEqual([r.host.mode, r.host.arena.hazards, readies(r.host)[1]], ['duel', 'normal', true]);
  });

  test(`after changes of ${what} have crossed, the host's next one is news to the guest again`, async () => {
    const r = await guestChangedBack(change);
    r.settle();
    change(r.host, true);
    r.settle();
    assert.deepEqual([r.guest.mode, r.guest.arena.hazards], [r.host.mode, r.host.arena.hazards]);
    assert.deepEqual(readies(r.guest), [false, false]);
  });
}

test("a change of mode or hazard level that reaches the host once the match has begun does not deafen the guest to the host's next", async () => {
  const r = await room();
  r.guest.online!.setReady();
  r.settle();
  r.host.online!.setReady(); // the match begins, and the guest changes its mind before it hears
  r.guest.setMode('gauntlet');
  r.guest.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([states(r), r.guest.mode, r.guest.arena.hazards], [['playing', 'playing'], 'duel', 'normal']);
  backToPicker(r); // (as after the match)
  r.host.setMode('gauntlet');
  r.host.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.arena.hazards], ['gauntlet', 'high']);
});

/** What a screen shows of the picker. */
const shown = (g: FakeGame) => [g.mode, g.arena.hazards, g.picks.map((p) => [p.ship, !!p.ready])];

/** A picker with a spectator: the host has taken Random, the guest a ship and High hazards, and is ready. */
async function watchedPicker() {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  r.host.pick({ ship: 'random' });
  r.guest.pick({ ship: r.guest.config.ships[9].id });
  r.guest.setArena({ hazards: 'high' });
  r.settle(); // (the guest has to see the host's pick, or its "ready" is taken back)
  r.guest.online!.setReady();
  r.settle();
  return { r, theirs, watcher: r.watchers[0] };
}

test('spectators see the picker as the players do', async () => {
  const { r, watcher } = await watchedPicker();
  assert.deepEqual(
    [r.host, r.guest].map((g) => g.online!.watcherCount),
    [1, 1],
  );
  assert.deepEqual(shown(watcher), shown(r.host));
  assert.deepEqual(readies(watcher), [false, true]);
});

test('what a spectator does or sends at the picker changes nothing', async () => {
  const { r, theirs, watcher } = await watchedPicker();
  const before = structuredClone(shown(r.host));
  watcher.online!.setReady();
  watcher.setMode('gauntlet');
  watcher.setArena({ hazards: 'low' });
  for (const m of [
    pickOf(r.guest, { ready: false, ship: r.guest.config.ships[3].id }),
    { type: 'mode', mode: 'gauntlet' },
    { type: 'arena', arena: { hazards: 'low', rule: null } },
  ])
    theirs.send(m as NetMessage);
  r.settle();
  assert.deepEqual(shown(r.host), before);
  assert.deepEqual(shown(r.guest), before);
});

// ---------------------------------------------------------------- starting a match

test("a match starts on both screens however odd the host's input delay settings", async () => {
  const r = await room({ host: { 'config/net.json': { delayMarginMs: 100_000, maxInputDelayMs: 100_000 } } });
  r.ready();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

/** A watched match whose host's settings say to compare fingerprints every half second, the guest's every three. */
async function atOwnIntervals(): Promise<Room> {
  const every = (seconds: number): TweakFiles => ({ 'config/net.json': { hashCheckSeconds: seconds } });
  const r = await room({ host: every(0.5), guest: every(3) });
  r.ready();
  r.run(30);
  await addWatcher(r);
  return r;
}

/** Which of these the guest would take for `field` of a start from the host. */
function taken(r: Room, field: 'hashEvery' | 'countdown', values: unknown[]): unknown[] {
  const o = r.guest.online!;
  return values.filter((value) => checkStart(o.game, { ...o.match!.start, type: 'start', [field]: value }));
}

test("every screen compares fingerprints as often as the host's settings say, whatever its own", async () => {
  const r = await atOwnIntervals();
  assert.deepEqual(
    r.all((g) => g.online!.fight.hostTicks!.hashEvery),
    [60, 60, 60],
  );
});

test('only a whole number of ticks is taken from the host, between fingerprints and for the countdown', async () => {
  const r = await atOwnIntervals();
  assert.deepEqual(taken(r, 'hashEvery', [0, -5, 1.5, 'x', null, 60]), [60]);
  assert.deepEqual(taken(r, 'countdown', [0, -5, 1.5, 'x', null, 360]), [0, 360]);
});

test('the host sends a whole number of ticks between fingerprints, however long its settings ask for', async () => {
  const r = await atOwnIntervals();
  r.host.showMenu();
  r.host.config.net = { ...r.host.config.net, hashCheckSeconds: 1e307 };
  r.settle();
  startsAsIfReady(r.host);
  const start = r.hostLink.sending.map((m) => JSON.parse(m) as Received).find((m) => m.type === 'start');
  assert.ok(start && Number.isInteger(start.hashEvery));
});

/** Keeps a copy of the start that the host sends from now on, which is lost on the way if `lost`. */
function catchStart(r: Room, { lost = false } = {}): () => Received {
  let start: NetMessage | undefined;
  r.hostLink.loses = (m) => {
    if (m.type !== 'start') return false;
    start = m;
    return lost;
  };
  return () => start as Received;
}

test('a start that comes during a match is ignored, and the match goes on', async () => {
  const r = await room();
  const start = catchStart(r);
  r.ready();
  r.run(30);
  const session = r.guest.online!,
    { hostTicks } = session.fight;
  session.receive({ ...start(), seed: 7 } as Received);
  assert.deepEqual([session.fight.hostTicks, [...session.odd]], [hostTicks, ['start']]);
  r.run(150);
  inStep(r);
});

test('a start under another config than the guest has is ignored', async () => {
  const r = await room(),
    session = r.guest.online!;
  const start = catchStart(r, { lost: true });
  r.ready();
  session.receive({ ...start(), config: 'another' } as Received);
  assert.deepEqual([r.guest.state, [...session.odd]], ['menu', ['start']]);
  session.receive(start());
  assert.equal(r.guest.state, 'playing');
});

// ---------------------------------------------------------------- watching a match

test('someone who arrives during a match watches it live from there, and the rematch from its start', async () => {
  const r = await room();
  r.host.pick({ ship: 'talon_interceptor' });
  r.settle();
  r.ready();
  r.host.held = { ...r.host.held, thrust: true, left: true };
  r.run(90);
  await addWatcher(r);
  assert.equal(r.watchers[0].state, 'playing');
  r.run(150); // over two fingerprint checks
  inStep(r);
  backToPicker(r);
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
  const { s, ...match } = matchMessage(r.host.online!, { withWorld: true }) as Extract<NetMessage, { type: 'match' }>;
  assert.ok(s && match.n > 0);
  late.receive(match);
  assert.deepEqual([late.fight.hostTicks, r.watchers[0].state], [null, 'menu']);
  r.settle(); // the host's own
  r.run(60);
  assert.equal(r.watchers[0].state, 'playing');
  assert.ok(late.fight.hostTicks!.tick > match.n);
});

/** A spectator who came once the guest had paused the match. */
async function watchingPaused(): Promise<Room> {
  const r = await room();
  r.ready();
  r.run(30);
  pause(r.guest);
  r.run(20);
  await addWatcher(r);
  return r;
}

test('someone who arrives while the match is paused is told who paused it', async () => {
  const r = await watchingPaused();
  const hostTicks = r.watchers[0].online!.fight.hostTicks!;
  assert.deepEqual([hostTicks.paused, hostTicks.pausedBy], [true, 1]);
});

test('the world sent to a spectator whose copy drifted says who paused the match', async () => {
  const r = await watchingPaused();
  const hostTicks = r.watchers[0].online!.fight.hostTicks!;
  hostTicks.pausedBy = HOST;
  hostTicks.askForSnapshot();
  r.settle();
  assert.deepEqual([hostTicks.awaitingSnapshot, hostTicks.paused, hostTicks.pausedBy], [false, true, 1]);
});

// ---------------------------------------------------------------- how a match ends, and what comes after

for (const [even, drift] of [
  ["when the others' worlds drifted at the end", (g: FakeGame) => destroy(g, 0)],
  ["when the others' worlds never end", () => {}],
] as const) {
  test(`a duel ends with the host's result on every screen, even ${even}`, async () => {
    const r = await watchedRoom();
    r.ready();
    r.run(30);
    checksOff(r);
    destroy(r.host, 1);
    drift(r.guest);
    drift(r.watchers[0]);
    r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over for everyone');
    assert.equal(r.host.endings[0].winner, ownSide(shipNumber(0)));
    for (const g of [r.guest, ...r.watchers]) assert.deepEqual(g.endings, r.host.endings);
  });
}

/**
 * A duel with a spectator, paused on the way, that the fight itself ended: fragile ships fall into the planet, so the
 * ending comes from the keys alone. `mishap`: the guest's copy drifts, with time to be put right or without.
 */
async function foughtToTheEnd(mishap: 'none' | 'drift' | 'drift at the end'): Promise<Room> {
  const crew = { crew: 1, crewMax: 1 };
  const tweaks = {
    'config/game.json': { match: { startOrbiting: false, endDelay: 0.5 }, asteroids: { count: [0, 0] } },
    [TALON]: crew,
    'config/ships/bastion_carrier.json': crew,
  } as unknown as TweakFiles;
  const r = await room({ host: tweaks });
  r.host.pick({ ship: 'talon_interceptor' });
  r.guest.pick({ ship: 'bastion_carrier' });
  r.watch(await browser());
  r.settleTo(() => r.watchers[0].online!.sameGame.settled, "the spectator has the host's config");
  r.ready();
  r.host.held = { ...r.host.held, thrust: true, left: true };
  r.run(60);
  pause(r.host); // paused steps are no part of the fight
  r.run(40);
  resume(r.host);
  r.run(40);
  if (mishap === 'drift at the end') checksOff(r);
  if (mishap !== 'none') r.guest.world!.ships[0].x += 1e-6;
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over for everyone');
  r.host.held = { ...r.host.held, thrust: false, left: false };
  return r;
}

/** Fail unless this screen's recording of the duel replays as the host's does, to the end the host saw. */
function assertReplaysAsHosts(g: FakeGame, host: FakeGame) {
  const own = g.recording!,
    recording = host.recording!;
  assert.equal(own.steps, recording.steps);
  const replays = [new Replay(own), new Replay(recording)];
  for (const p of replays)
    while (!p.over) {
      assert.equal(p.world.over, false, 'every step of the replay is one of the fight');
      p.advance();
    }
  assert.equal(hashWorld(replays[0].world), hashWorld(replays[1].world));
  assert.equal(replays[0].world.winner, host.world!.winner);
  assert.equal(replays[0].world.over, true);
}

test('every screen can replay a duel that stayed in step, to the same end', async () => {
  const r = await foughtToTheEnd('none');
  assert.deepEqual(
    r.all((g) => g.recording!.complete),
    [true, true, true],
  );
  for (const g of [r.guest, ...r.watchers]) assertReplaysAsHosts(g, r.host);
});

test("an error of a guest's after the duel brings its recording along", async () => {
  const { guest } = await foughtToTheEnd('none');
  assert.ok('text' in writeFight(guest.recording!, guest.config.ships));
});

for (const [when, mishap] of [
  ['during a duel', 'drift'],
  ['at the very end of a duel', 'drift at the end'],
] as const) {
  test(`a guest whose copy drifted ${when} cannot replay it, and the others can`, async () => {
    const r = await foughtToTheEnd(mishap);
    assert.deepEqual(
      r.all((g) => g.recording!.complete),
      [true, false, true],
    );
    assertReplaysAsHosts(r.watchers[0], r.host);
  });
}

test("a guest that lost the host's last keys sees the ending once the host leaves the result screen, and can play again", async () => {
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

test("a guest that lost the host's last keys still takes a hazard level that comes with the match over", async () => {
  const r = await endWithoutLastKeys();
  // The guest changed the level just as the host started the match. That gets to the host only now, and it says it back.
  r.host.online!.receive({ type: 'arena', arena: { hazards: 'high', rule: null } });
  r.settle();
  assert.deepEqual([r.host.arena.hazards, r.guest.arena.hazards, r.guest.state], ['high', 'high', 'over']);
  assert.deepEqual(r.guest.endings, r.host.endings);
});

test("a guest that lost the host's last keys still takes a mode that comes with the match over", async () => {
  const r = await endWithoutLastKeys();
  r.host.setMode('gauntlet');
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.state], ['gauntlet', 'over']);
});

for (const [what, next] of [
  ['mode', { type: 'mode', mode: 'gauntlet' }],
  ['hazard level', { type: 'arena', arena: { hazards: 'high', rule: null } }],
  [
    'pick',
    {
      type: 'pick',
      ship: shipped.ships[5].id,
      ready: true,
      round: 1,
      mode: 'duel',
      arena: { hazards: 'normal', rule: null },
    },
  ],
] as const) {
  test(`a guest that has to leave, as the host's ending cannot be loaded, takes no ${what} from the host`, async (t) => {
    t.mock.method(console, 'error', () => {}); // the ending is logged there
    const r = await duelUnderway();
    const { guest } = r,
      session = guest.online!,
      before = guest.picks[0].ship;
    session.receive({ type: 'over', n: 1e6, s: {} });
    assert.equal(guest.online, session, 'the ending is for a tick still to come');
    session.receive(next as Received);
    assertStarts(guest.left!.reason, 'Could not load the end of the match');
    assert.deepEqual(
      [guest.online, guest.mode, guest.arena.hazards, guest.picks[0].ship],
      [null, 'duel', 'normal', before],
    );
  });
}

/** The player watches their replay of the fight that is over. Returns the world the fight ended in. */
function watchesReplay(g: FakeGame): Fight {
  const ended = g.world!,
    replay = new Replay(g.recording!);
  replay.advance();
  g.resultWorld = ended; // as Rewatch.play swaps them
  g.world = replay.world;
  return ended;
}

test("a spectator who comes while the host watches a replay sees how the fight ended, not the replay's world", async () => {
  const r = await room();
  r.ready();
  finish(r);
  const ended = watchesReplay(r.host);
  r.watch(await browser());
  r.settleTo(() => r.watchers[0].state === 'over', 'the spectator has the result');
  assert.deepEqual(
    crews(r.watchers[0]),
    ended.ships.map((s) => s.crew),
  );
  assert.equal(r.watchers[0].world!.time, ended.time);
});

test('spectators follow the host back to the picker, though the guest is still looking at the result', async () => {
  const r = await watchedRoom();
  r.ready();
  finish(r);
  r.host.showMenu();
  r.settle();
  assert.deepEqual(states(r), ['menu', 'over', 'menu']);
});

test('a "ready" the guest sent before the match began does not start the rematch', async () => {
  const r = await duelUnderway();
  // The guest toggled ready off and on just as the host started: that pick arrives during the match.
  r.host.online!.receive(pickOf(r.guest, { ready: true, round: 0 }));
  finish(r);
  // The host asks for a rematch: it waits for the guest, who hasn't asked.
  r.host.online!.setReady();
  r.run(5);
  assert.deepEqual(states(r), ['over', 'over']);
  assert.deepEqual(readies(r.guest), [true, false], 'the guest is told');
  r.guest.online!.setReady();
  r.settle();
  assert.deepEqual(states(r), ['playing', 'playing']);
});

test("the result of a gauntlet's fight means nothing in a duel, numbered or not", async () => {
  const r = await duelUnderway();
  for (const k of [0, undefined]) r.guest.online!.receive({ type: 'duel', k, crew: [3, 0] });
  assert.deepEqual(
    [r.guest.state, r.guest.online!.fight.hostTicks !== null, r.guest.online!.match!.results],
    ['playing', true, []],
  );
});

test('someone who comes to watch once the players are back in the picker sees that', async () => {
  const r = await room();
  r.ready();
  destroy(r.host, 1);
  r.runUntil(() => r.guest.state === 'over', 'the duel is over');
  for (const g of [r.host, r.guest]) g.showMenu();
  r.settle();
  assert.equal((await addWatcher(r)).state, 'menu');
});

test('someone who comes to watch once a duel is over sees how it ended', async () => {
  const duel = await duelUnderway();
  finish(duel);
  duel.guest.hide();
  const after = await browser();
  duel.watch(after);
  duel.settle();
  assert.equal(after.tracked, 0, 'a match nobody saw here');
  assert.deepEqual(
    [after.state, after.world!.winner, after.online!.away],
    ['over', duel.host.world!.winner, [false, true]],
  );
  duel.guest.hide(false);
  duel.ready();
  duel.run(30);
  inStep(duel);
});

/** Both are on the result screen of a duel. */
async function duelOver(): Promise<Room> {
  const r = await duelUnderway();
  finish(r);
  return r;
}
/** What the guest knows of the host: whether they are back at the picker, and whether a rematch would be the same match. */
const guestSees = (r: Room) => [r.guest.online!.themInPicker, r.guest.online!.sameAgain];
/** The host has asked for a rematch, then gone back to the picker. */
function hostBacksOut(r: Room) {
  r.host.online!.setReady();
  r.settle();
  r.host.showMenu();
  r.settle();
}

test('a guest on the result screen knows that a rematch would be the same match, also once the host is ready', async () => {
  const r = await duelOver();
  assert.deepEqual(guestSees(r), [false, true]);
  r.host.online!.setReady();
  r.settle();
  assert.deepEqual(guestSees(r), [false, true], 'ready, on the result screen');
});

test('a guest knows on the result screen that the host went back to the picker', async () => {
  const r = await duelOver();
  hostBacksOut(r);
  assert.deepEqual(guestSees(r), [true, true]);
});

for (const [what, change] of [
  ['mode', (g: FakeGame) => g.setMode('gauntlet')],
  ['ship', (g: FakeGame) => g.pick({ ship: 'talon_interceptor' })],
  ['hazard level', (g: FakeGame) => g.setArena({ hazards: 'high' })],
] as const) {
  test(`a guest on the result screen knows that a rematch is another match once the host changes the ${what}`, async () => {
    const r = await duelOver();
    hostBacksOut(r);
    change(r.host);
    r.settle();
    assert.deepEqual(guestSees(r), [true, false]);
    assert.equal(r.guest.state, 'over');
  });
}

// ---------------------------------------------------------------- picking the arena

const ODD_ARENA = {
  hazards: { ...NORMAL_CUSTOM, centre: 'planet', asteroids: 'packed', platforms: 'two' } as const,
  rule: 'slippery',
};

/** The guest has picked the odd arena. */
async function oddArenaPicked(): Promise<Room> {
  const r = await room();
  r.guest.setArena(ODD_ARENA);
  r.settle();
  return r;
}
/** A fight in it has begun. */
async function oddArenaFight(): Promise<Room> {
  const r = await oddArenaPicked();
  r.ready();
  r.run(5);
  return r;
}
/** How many platforms there are in this screen's fight, and how many times its usual thrust each ship has. */
const platformsAndThrust = ({ world }: FakeGame) => [
  world!.platforms.length,
  world!.ships.map((s) => s.cfg.thrust / shipped.ships.find((o) => o.id === s.cfg.id)!.thrust),
];

test("hazards picked one by one and a special rule are both players'", async () => {
  const r = await oddArenaPicked();
  assert.deepEqual(
    r.all((g) => g.arena),
    [ODD_ARENA, ODD_ARENA],
  );
});

test('hazards picked one by one and a special rule go for the fight on both screens', async () => {
  const r = await oddArenaFight();
  assert.deepEqual(r.all(platformsAndThrust), Array(2).fill([2, [2, 2]]));
  assert.equal(r.host.fightRule?.id, 'slippery');
});

test('a fight with hazards picked one by one and a special rule does not drift apart', async () => {
  const r = await oddArenaFight();
  r.run(300);
  assert.deepEqual(
    r.all((g) => g.online!.fight.hostTicks!.resyncs),
    [0, 0],
    'the two fights drifted apart',
  ); // (they are compared every second)
});

test('a "ready" given for other custom hazards does not count', async () => {
  const r = await room(),
    { host, guest } = r;
  host.setArena(ODD_ARENA);
  r.settle();
  host.online!.receive(
    pickOf(guest, { ready: true, arena: { ...ODD_ARENA, hazards: { ...ODD_ARENA.hazards, platforms: 'one' } } }),
  );
  assert.equal(readies(host)[1], false);
  host.online!.receive(pickOf(guest, { ready: true }));
  assert.equal(readies(host)[1], true);
});

test('a host whose guest has left has its own arena again', async () => {
  const r = await oddArenaPicked(),
    { host, guest } = r;
  assert.deepEqual(host.arena, ODD_ARENA);
  guest.goingOnline.leave();
  r.settle();
  assert.deepEqual(host.arena, { hazards: 'normal', rule: null });
});

test('the panel for each hazard closes when the other player picks a level', async () => {
  const r = await room(),
    { host, guest } = r;
  guest.setArena(ODD_ARENA);
  guest.showOptions(true);
  guest.openSidePage('customHazards');
  r.settle();
  host.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([guest.sidePage, guest.optionsOpen], [null, true]);
});

test('the panel with the special rules closes when the other player picks a mode without one', async () => {
  const r = await room(),
    { host, guest } = r;
  guest.openSidePage('arena');
  host.setMode('gauntlet');
  r.settle();
  assert.deepEqual([guest.mode, guest.sidePage], ['gauntlet', null]);
});

test("what can't send a message is no connection", async () => {
  const game = await browser();
  const nothing = {} as Channel; // (a cast, as the type check would refuse it)
  assert.throws(() => {
    game.goingOnline.connect(nothing, HOST, 'ABCDE');
  }, TypeError);
});
