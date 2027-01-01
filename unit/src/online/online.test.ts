// The rules of an online game around its matches (OnlineSession in src/online/online.ts): the picker, starting, ending and rematches, and spectators.
// Two or more sessions talk to each other in one process (unit/src/online/room.ts). The rest of them: unit/src/online/online.*.test.ts.
// How a match ends is also modelled in tla/Match.tla. What shows on the screen is in integration/online/screens.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, browser, shipped, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { NetMessage, Received } from '../../../src/online/protocol.ts';
import type { Channel } from '../../../src/online/net.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { NORMAL_CUSTOM } from '../../../src/sim/custom-hazards.ts';
import { writeFight } from '../../../src/replay/fight-report.ts';
import { Replay } from '../../../src/replay/replay.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { checkStart } from '../../../src/online/received-checks.ts';
import {
  TALON,
  assertStarts,
  checksOff,
  crews,
  destroy,
  duelUnderway,
  endWithoutLastKeys,
  finish,
  inStep,
  pickOf,
  readies,
  shipIds,
  states,
} from './online-room.ts';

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
  const ch: Channel = { send() {}, close() {}, onMessage() {}, onClose() {} };
  assert.equal(r.host.online!.addSpectator(ch), false);
  r.watchers[0].leaveOnline();
  r.settle();
  assert.equal(r.host.online!.addSpectator(ch), true, 'once one leaves there is room');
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
  assert.deepEqual(
    [levels(), readies(host), readies(guest)],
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
  while (r.guestLink.deliver());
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

test("a click in the other player's column changes nothing", async () => {
  const r = await room(),
    ids = shipped.ships.map((s) => s.id);
  r.host.choose(0, ids[4]);
  r.guest.choose(1, ids[5]);
  r.settle();
  for (const [g, other] of [
    [r.host, 1],
    [r.guest, 0],
  ] as const) {
    g.online!.setReady();
    const theirs = structuredClone(g.picks[other]);
    g.choose(other, ids[6]);
    assert.deepEqual(g.picks[other], theirs);
    assert.equal(g.picks[1 - other].ready, true);
    g.choose(1 - other, ids[4 + 1 - other]); // (their own: not ready any more)
    r.settle();
  }
});

test('switches between duel and gauntlet that cross settle on one, for a spectator too', async () => {
  const r = await room();
  r.watch(await browser());
  r.settle();
  // The guest tries Gauntlet and goes back to Duel, while the host picks Gauntlet: each change
  // is on its way when the other is made.
  r.guest.setMode('gauntlet');
  r.guest.setMode('duel');
  r.host.setMode('gauntlet');
  while (r.hostLink.deliver());
  assert.equal(r.guest.mode, 'duel', 'its own latest, which the host has yet to hear of');
  r.settle();
  assert.deepEqual(
    r.all((g) => g.mode),
    ['duel', 'duel', 'duel'],
  );
  r.ready(); // both can play it
  assert.deepEqual(states(r), ['playing', 'playing', 'playing']);
});

test('the guest\'s latest mode and hazard level stand, and so does its "ready", however late the host hears of the ones before', async () => {
  for (const change of [
    (g: FakeGame, first: boolean) => g.setMode(first ? 'gauntlet' : 'duel'),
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

test("a change of mode or hazard level that reaches the host once the match has begun does not deafen the guest to the host's next", async () => {
  const r = await room();
  r.guest.online!.setReady();
  r.settle();
  r.host.online!.setReady(); // the match begins, and the guest changes its mind before it hears
  r.guest.setMode('gauntlet');
  r.guest.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([states(r), r.guest.mode, r.guest.arena.hazards], [['playing', 'playing'], 'duel', 'normal']);
  r.host.showMenu(); // (as after the match)
  r.guest.showMenu();
  r.settle();
  r.host.setMode('gauntlet');
  r.host.setArena({ hazards: 'high' });
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.arena.hazards], ['gauntlet', 'high']);
});

test('spectators see the picker as the players do, and what they send changes nothing', async () => {
  const r = await room();
  const theirs = r.watch(await browser());
  r.settle();
  const [watcher] = r.watchers;
  assert.deepEqual(
    [r.host, r.guest].map((g) => g.online!.watcherCount),
    [1, 1],
  );
  r.host.pick({ ship: 'random' });
  r.guest.pick({ ship: r.guest.config.ships[9].id });
  r.guest.setArena({ hazards: 'high' });
  r.settle(); // (the guest has to see the host's pick, or its "ready" is taken back)
  r.guest.online!.setReady();
  r.settle();
  const shown = (g: FakeGame) => [g.mode, g.arena.hazards, g.picks.map((p) => [p.ship, !!p.ready])];
  assert.deepEqual(shown(watcher), shown(r.host));
  assert.deepEqual(readies(watcher), [false, true]);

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

test("every screen compares fingerprints as often as the host's settings say, whatever its own", async () => {
  const every = (seconds: number): TweakFiles => ({ 'config/net.json': { hashCheckSeconds: seconds } });
  const r = await room({ host: every(0.5), guest: every(3) });
  r.ready();
  r.run(30);
  r.watch(await browser());
  r.settle();
  assert.deepEqual(
    r.all((g) => g.online!.hostTicks!.hashEvery),
    [60, 60, 60],
  );
  // Only a whole number of ticks is taken from the host...
  const o = r.guest.online!;
  assert.deepEqual(
    [0, -5, 1.5, 'x', null, 60].filter((hashEvery) => checkStart(o.game, { ...o.start!, type: 'start', hashEvery })),
    [60],
  );
  assert.deepEqual(
    [0, -5, 1.5, 'x', null, 360].filter((countdown) => checkStart(o.game, { ...o.start!, type: 'start', countdown })),
    [0, 360],
  );
  // ...and it never sends anything else, however long it asks for.
  r.host.showMenu();
  r.host.config.net = { ...r.host.config.net, hashCheckSeconds: 1e307 };
  r.settle();
  r.host.picks.forEach((p) => {
    p.ready = true;
  });
  r.host.online!.maybeStart();
  const start = r.hostLink.sending.map((m) => JSON.parse(m) as Received).find((m) => m.type === 'start');
  assert.ok(start && Number.isInteger(start.hashEvery));
});

test('a start that comes during a match is ignored, and the match goes on', async () => {
  const r = await room();
  let start: NetMessage | undefined;
  r.hostLink.loses = (m) => {
    if (m.type === 'start') start = m;
    return false;
  };
  r.ready();
  r.run(30);
  const session = r.guest.online!,
    { hostTicks } = session;
  session.receive({ ...start, seed: 7 } as Received);
  assert.deepEqual([session.hostTicks, [...session.odd]], [hostTicks, ['start']]);
  r.run(150);
  inStep(r);
});

test('a start under another config than the guest has is ignored', async () => {
  const r = await room(),
    session = r.guest.online!;
  let start: NetMessage | undefined;
  r.hostLink.loses = (m) => {
    if (m.type !== 'start') return false;
    start = m;
    return true;
  };
  r.ready();
  session.receive({ ...start, config: 'another' } as Received);
  assert.deepEqual([r.guest.state, [...session.odd]], ['menu', ['start']]);
  session.receive(start as Received);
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
  assert.deepEqual([late.hostTicks, r.watchers[0].state], [null, 'menu']);
  r.settle(); // the host's own
  r.run(60);
  assert.equal(r.watchers[0].state, 'playing');
  assert.ok(late.hostTicks!.tick > match.n);
});

test('someone who arrives while the match is paused is told who paused it', async () => {
  const r = await room();
  r.ready();
  r.run(30);
  r.guest.online!.hostTicks!.request = 'pause';
  r.run(20);
  r.watch(await browser());
  r.settle();
  const hostTicks = r.watchers[0].online!.hostTicks!;
  assert.deepEqual([hostTicks.paused, hostTicks.pausedBy], [true, 1]);
  // The host's answer to a spectator whose copy drifted says who paused too.
  hostTicks.pausedBy = 0;
  hostTicks.askForSnapshot();
  r.settle();
  assert.deepEqual([hostTicks.awaitingSnapshot, hostTicks.paused, hostTicks.pausedBy], [false, true, 1]);
});

// ---------------------------------------------------------------- how a match ends, and what comes after

test("a duel ends with the host's result on every screen, even when the others' worlds drifted at the end, or never end", async () => {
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
    [TALON]: crew,
    'config/ships/bastion_carrier.json': crew,
  } as unknown as TweakFiles;
  const r = await room({ host: tweaks });
  r.host.pick({ ship: 'talon_interceptor' });
  r.guest.pick({ ship: 'bastion_carrier' });
  r.watch(await browser());
  r.settleTo(() => r.watchers[0].online!.settled, "the spectator has the host's config");
  r.ready();
  r.host.held = { ...r.host.held, thrust: true, left: true };
  r.run(60);
  r.host.online!.hostTicks!.request = 'pause'; // paused steps are no part of the fight
  r.run(40);
  r.host.online!.hostTicks!.request = 'resume';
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

test("a guest that lost the host's last keys still takes a hazard level or a mode that comes with the match over", async () => {
  let r = await endWithoutLastKeys();
  // The guest changed the level just as the host started the match. That gets to the host only now, and it says it back.
  r.host.online!.receive({ type: 'arena', arena: { hazards: 'high', rule: null } });
  r.settle();
  assert.deepEqual([r.host.arena.hazards, r.guest.arena.hazards, r.guest.state], ['high', 'high', 'over']);
  assert.deepEqual(r.guest.endings, r.host.endings);
  r = await endWithoutLastKeys();
  r.host.setMode('gauntlet');
  r.settle();
  assert.deepEqual([r.guest.mode, r.guest.state], ['gauntlet', 'over']);
});

test("a guest that has to leave, as the host's ending cannot be loaded, takes nothing more from the host", async (t) => {
  t.mock.method(console, 'error', () => {}); // the ending is logged there
  const { ships } = await browser().then((g) => g.config);
  for (const next of [
    { type: 'mode', mode: 'gauntlet' },
    { type: 'arena', arena: { hazards: 'high', rule: null } },
    { type: 'pick', ship: ships[5].id, ready: true, round: 1, mode: 'duel', arena: { hazards: 'normal', rule: null } },
  ] as Received[]) {
    const r = await duelUnderway();
    const { guest } = r,
      session = guest.online!,
      before = guest.picks[0].ship;
    session.receive({ type: 'over', n: 1e6, s: {} });
    assert.equal(guest.online, session, 'the ending is for a tick still to come');
    session.receive(next);
    assertStarts(guest.left!.reason, 'Could not load the end of the match');
    assert.deepEqual(
      [guest.online, guest.mode, guest.arena.hazards, guest.picks[0].ship],
      [null, 'duel', 'normal', before],
      next.type,
    );
  }
});

test("a spectator who comes while the host watches a replay sees how the fight ended, not the replay's world", async () => {
  const r = await room();
  r.ready();
  finish(r);
  const ended = r.host.world!,
    replay = new Replay(r.host.recording!);
  replay.advance();
  r.host.resultWorld = ended; // as Rewatch.play swaps them
  r.host.world = replay.world;
  r.watch(await browser());
  r.settleTo(() => r.watchers[0].state === 'over', 'the spectator has the result');
  assert.deepEqual(
    crews(r.watchers[0]),
    ended.ships.map((s) => s.crew),
  );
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

test("the result of a gauntlet's fight means nothing in a duel, numbered or not", async () => {
  const r = await duelUnderway();
  for (const k of [0, undefined]) r.guest.online!.receive({ type: 'duel', k, crew: [3, 0] });
  assert.deepEqual([r.guest.state, r.guest.online!.hostTicks !== null, r.guest.online!.results], ['playing', true, []]);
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

test('each player knows on the result screen that the other went back to the picker, and whether a rematch would still be the same match', async () => {
  for (const change of [
    (g: FakeGame) => g.setMode('gauntlet'),
    (g: FakeGame) => g.pick({ ship: g.config.ships[7].id }),
    (g: FakeGame) => g.setArena({ hazards: 'high' }),
  ]) {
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

// ---------------------------------------------------------------- picking the arena

const ODD_ARENA = {
  hazards: { ...NORMAL_CUSTOM, centre: 'planet', asteroids: 'packed', platforms: 'two' } as const,
  rule: 'slippery',
};

test("hazards picked one by one and a special rule are both players', and go for the fight on both screens", async () => {
  const r = await room();
  r.guest.setArena(ODD_ARENA);
  r.settle();
  assert.deepEqual(
    r.all((g) => g.arena),
    [ODD_ARENA, ODD_ARENA],
  );
  r.ready();
  r.run(5);
  assert.deepEqual(
    r.all(({ world }) => [
      world!.platforms.length,
      world!.ships.map((s) => s.cfg.thrust / shipped.ships.find((o) => o.id === s.cfg.id)!.thrust),
    ]),
    Array(2).fill([2, [2, 2]]),
  );
  assert.equal(r.host.fightRule?.id, 'slippery');
  r.run(300);
  assert.deepEqual(
    r.all((g) => g.online!.hostTicks!.resyncs),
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
  const r = await room(),
    { host, guest } = r;
  guest.setArena(ODD_ARENA);
  r.settle();
  assert.deepEqual(host.arena, ODD_ARENA);
  guest.leaveOnline();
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
    game.connectOnline(nothing, 0, 'ABCDE');
  }, TypeError);
});
