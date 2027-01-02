import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { MAX_THINGS } from '../../../src/sim/world/world.ts';
import { KeyTiming, HostTicks, inputDelayFor } from '../../../src/online/host-ticks.ts';
import { packInput, unpackInput } from '../../../src/replay/packed-input.ts';
import { saveWorld, loadWorld, hashWorld } from '../../../src/sim/netstate.ts';
import { readJson, randomInputs, wire } from '../../support/helpers.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { headingOff, steerToward } from '../../../src/settings/touch.ts';
import { normAngle, turnIn } from '../../../src/maths/angles.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { NO_KEYS, keys, THRUST, LEFT, FIRE, PAUSE, RESUME, untilItWaits } from './host-ticks.set-up.ts';
import type { Input } from '../../../src/config/types.ts';
import {
  BOTH_PLAYERS,
  HOST,
  otherPlayer,
  PLAYER_1,
  PLAYER_2,
  type PlayerNumber,
  SPECTATOR,
} from '../../../src/config/players.ts';

const { game, ships } = loadConfig(readJson);

/** The world of the duel that these tests play. */
const duelWorld = (seed = 77) => new Fight(game, [ships[2], ships[5]], { seed });
/** One side of that duel on its own, who hears only what the test says. */
const alone = (
  me: PlayerNumber,
  { delayTicks = 4, send = (_m: NetMessage): void => {}, world = duelWorld() } = {},
): HostTicks => new HostTicks({ world, me, delayTicks, hashEvery: 60, send });
/** A guest plays its next tick, as if the host had just said that it played one with nothing pressed. */
function playTick(guest: HostTicks, held: Partial<Input> = {}): void {
  guest.takeTick(0, 0);
  assert.ok(guest.advance(keys(held)));
}
/** A floating-point difference on this browser: its fight goes another way from here. */
const drift = (hostTicks: HostTicks, ship: number, axis: 'x' | 'y' = 'x') => {
  hostTicks.world.ships[ship][axis] += 0.001;
};

test('input packing round-trips', () => {
  const next = randomInputs(1);
  for (let i = 0; i < 50; i++) {
    const inp = next();
    assert.deepEqual(unpackInput(packInput(inp)), inp);
  }
});

/** Puts a message among those on their way, in the order of arrival: one that left later but travels faster goes first. */
function putInOrder(queue: { at: number; m: NetMessage }[], message: { at: number; m: NetMessage }): void {
  let i = queue.length;
  while (i > 0 && queue[i - 1].at > message.at) i--;
  queue.splice(i, 0, message);
}

/**
 * Two HostTicks joined by a fake network that delivers each message `latency` frames later. Keys
 * ('in') and what the host made of them ('ticks') travel as on their own channel, which keeps no order and never resends: `lose` says
 * whether to lose the nth such message each way, and `jitter` adds up to that many frames more
 * to each (so they overtake each other).
 */
function pair({
  latency = 3,
  delayTicks = 12,
  hashEvery = 60,
  lose = (_n: number, _from: number): boolean => false,
  jitter = 0,
  maxThings = Infinity,
} = {}) {
  const queues: { at: number; m: NetMessage }[][] = [[], []];
  const keysSent = [0, 0];
  const rng = makeRng(99);
  let frame = 0;
  /** When a message that is sent now arrives, or null if it is lost. Only keys messages are lost or jitter. */
  const arrivalOf = (m: NetMessage, me: number): number | null => {
    const at = frame + latency;
    if (m.type !== 'in' && m.type !== 'ticks') return at;
    if (lose(keysSent[me]++, me)) return null;
    return at + Math.floor(rng() * (jitter + 1));
  };
  const mk = (me: PlayerNumber) => {
    const world = new Fight(game, [ships[2], ships[5]], { seed: 77, maxThings });
    return new HostTicks({
      world,
      me,
      delayTicks,
      hashEvery,
      send: (m: NetMessage) => {
        const at = arrivalOf(m, me);
        if (at !== null) putInOrder(queues[otherPlayer(me)], { at, m: wire(m) });
      },
    });
  };
  const sides = [mk(PLAYER_1), mk(PLAYER_2)];
  const inputs = [randomInputs(5), randomInputs(6)];
  /** Each side's input delay to retune toward every frame, as OnlineFight.step does for the guest (null: leave it). */
  const targets: (number | null)[] = [null, null];
  /** Frames in which each side had to wait before playing all its ticks: the guest for the host's word, the host for a guest gone silent. */
  const stalls = [0, 0];
  /** Sides whose match is over: they play no more, but still send what the other may lack (Game.frame). */
  const over = [false, false];
  /** One frame of this side: it hears what has arrived, plays and says what is new. */
  const sideFrame = (s: HostTicks, i: number, ticks: number) => {
    while (queues[i].length && queues[i][0].at <= frame) s.receive(queues[i].shift()!.m);
    if (over[i]) {
      s.flush();
      return;
    }
    if (targets[i] != null) s.retune(targets[i]!);
    let k = 0;
    for (; k < ticks; k++) if (!s.advance(inputs[i]())) break;
    if (k < ticks) stalls[i]++;
    s.flush();
  };
  const run = (frames: number, ticksPerFrame = 2) => {
    for (let f = 0; f < frames; f++, frame++) sides.forEach((s, i) => sideFrame(s, i, ticksPerFrame));
  };
  /** Deliver every message still on its way. */
  const land = () =>
    sides.forEach((s, i) => {
      while (queues[i].length) s.receive(queues[i].shift()!.m);
    });
  return { sides, run, targets, stalls, land, over, keysSent };
}

/** What the host has played reaches the guest, which plays it too. */
function catchUp(h: HostTicks, g: HostTicks) {
  const { send } = h;
  h.send = (m) => {
    if (m.type === 'ticks') g.receive(wire(m));
  };
  h.guests[0].owesAck = true;
  h.flush();
  h.send = send;
  while (g.tick < h.tick) {
    assert.ok(g.backlog > 0);
    g.stepOnce();
  }
}

test('both worlds stay identical despite latency', () => {
  const { sides, run } = pair({ latency: 5 });
  run(600);
  const [h, g] = sides;
  assert.ok(h.tick > 1000 && g.tick > 1000);
  catchUp(h, g);
  assert.equal(hashWorld(g.world), hashWorld(h.world));
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0, 'no drift, so no resync');
});

/** A match where the guest's delay has grown from 12 ticks to 30. */
function delayGrown() {
  const match = pair({ latency: 4 }),
    { run, targets } = match;
  run(100);
  targets[1] = 30;
  run(100);
  return match;
}
/** ...and then shrunk to 3. */
function delayShrunk() {
  const match = delayGrown(),
    { run, targets } = match;
  targets[1] = 3;
  run(220);
  return match;
}

test('a guest can lengthen its input delay mid-match', () => {
  assert.equal(delayGrown().sides[1].delayTicks, 30);
});

test("a guest's input delay shrinks by a tick a frame", () => {
  const {
    sides: [, g],
    run,
    targets,
  } = delayGrown();
  targets[1] = 3;
  run(20);
  assert.ok(g.delayTicks > 3 && g.delayTicks < 30, `${g.delayTicks}`);
});

test("retuning the guest leaves the host's delay as it was", () => {
  const {
    sides: [h, g],
  } = delayShrunk();
  assert.deepEqual([h.delayTicks, g.delayTicks], [12, 3]);
});

test('the guest retuning its input delay mid-match keeps both worlds identical, through a pause too', () => {
  const {
    sides: [h, g],
    run,
  } = delayShrunk();
  g.request = 'pause';
  run(30);
  assert.ok(h.paused && g.paused);
  h.request = 'resume';
  run(30);
  assert.ok(!h.paused && !g.paused);
  run(100);
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

/** Forgets the waits, and the ticks played without the guest's keys, that have been counted so far. */
function countAfresh(host: HostTicks, stalls: number[]): void {
  stalls.fill(0);
  host.guests[0].lateTicks = 0;
}

// 12 frames each way at 2 ticks a frame: a 400 ms round trip at 60 frames a second, 48 ticks and a frame.
test("the host never waits for the guest's keys, however late", () => {
  const { sides, run, stalls } = pair({ latency: 12, delayTicks: 12 });
  run(40);
  countAfresh(sides[0], stalls);
  run(600);
  assert.deepEqual(stalls, [0, 0]);
  assert.equal(sides[0].lateTicks, 1200, 'every key came too late for its tick');
});

test("with a long enough delay the guest's keys are all in time", () => {
  const { sides, run, stalls, targets } = pair({ latency: 12 });
  targets[1] = 50;
  run(100); // the first inputs were sent at the starting delay
  countAfresh(sides[0], stalls);
  run(500);
  assert.deepEqual(stalls, [0, 0]);
  assert.equal(sides[0].lateTicks, 0);
});

/** A host in a duel, `late` ticks past the guest's keys, and what it played as the guest's from then on. */
function hosting() {
  const h = alone(PLAYER_1);
  const hear = (...b: number[]) =>
    h.receive({ type: 'in', w: h.seed, t: h.guests[0].theirsTo, b, at: h.tick, ack: h.tick });
  const played: number[] = [];
  h.onTick = (_t, _p1, p2) => played.push(p2);
  return {
    h,
    hear,
    play: (n: number) => {
      played.length = 0;
      for (let i = 0; i < n; i++) assert.ok(h.advance(NO_KEYS));
      return played.slice();
    },
  };
}

test('a guest whose keys are late still holds what it held, and what it does next counts when it comes', () => {
  const { h, hear, play } = hosting();
  hear(THRUST, THRUST | LEFT);
  assert.deepEqual(play(5), [THRUST, THRUST | LEFT, THRUST | LEFT, THRUST | LEFT, THRUST | LEFT]);
  assert.equal(h.lateTicks, 3);
  // For ticks 2 to 5: the first three have been played.
  hear(THRUST | LEFT, THRUST, THRUST, THRUST);
  assert.deepEqual(play(3), [THRUST, THRUST, THRUST], 'the left it let go of is not played again');
  hear(0, 0); // for ticks 6 and 7: both played
  assert.deepEqual(play(2), [0, 0], 'letting go counts from the next tick, too');
});

test('a tap that came and went in keys that were too late still counts, once', () => {
  const { hear, play } = hosting();
  hear(THRUST);
  play(6);
  hear(THRUST, THRUST | FIRE, THRUST | FIRE, THRUST, THRUST);
  assert.deepEqual(play(3), [THRUST | FIRE, THRUST, THRUST]);
});

/** A host that a request to pause reached too late: it has paused with the next tick. */
function pausedLate() {
  const host = hosting(),
    { hear, play } = host;
  hear(0);
  play(4);
  hear(PAUSE, 0);
  play(1);
  return host;
}
/** ...and then, as late, a request to go on and after it one to pause, and later the same the other way round. */
function goneOnLate() {
  const host = pausedLate(),
    { hear, play } = host;
  play(3);
  hear(RESUME, PAUSE | THRUST, 0);
  play(1);
  hear(PAUSE, RESUME);
  play(1);
  return host;
}
/** Keys for every tick the host has played without them, and then these two: the last is for the next tick, so just in time. */
const lateThenInTime = ({ h, hear }: ReturnType<typeof hosting>, a: number, b: number) =>
  hear(...Array(h.tick - h.guests[0].theirsTo - 1).fill(0), a, b);
/** ...then a pause that is late and a request to go on that is just in time. */
function goneOnInTime() {
  const host = goneOnLate(),
    { hear, play } = host;
  hear(PAUSE);
  play(1);
  play(2);
  lateThenInTime(host, PAUSE, RESUME);
  play(3);
  return host;
}

test('a request to pause that came too late counts with the next tick', () => {
  const { h } = pausedLate();
  assert.deepEqual([h.paused, h.pausedBy], [true, 1]);
});

test('of a late request to go on and a later one to pause, the pause counts', () => {
  const { h, hear, play } = pausedLate();
  play(3);
  hear(RESUME, PAUSE | THRUST, 0);
  play(1);
  assert.ok(h.paused);
});

test('of a late request to pause and a later one to go on, going on counts', () => {
  const { h } = goneOnLate();
  assert.ok(!h.paused);
});

test('a request to go on that is just in time counts over a pause that was late', () => {
  const { h } = goneOnInTime();
  assert.ok(!h.paused);
});

test('nothing of a late request that did not count is played with the one that did', () => {
  const host = goneOnInTime(),
    { h, play } = host;
  lateThenInTime(host, PAUSE, RESUME);
  assert.deepEqual(play(1), [RESUME], 'or this would pause it');
  assert.ok(!h.paused);
});

test('a key let go of and pressed again in keys that were too late is let go of for a tick first', () => {
  const { hear, play } = hosting();
  hear(FIRE | THRUST);
  play(6);
  hear(FIRE | THRUST, THRUST, FIRE | THRUST, FIRE | THRUST);
  assert.deepEqual(play(4), [THRUST, FIRE | THRUST, FIRE | THRUST, FIRE | THRUST]);
  hear(...Array(5).fill(FIRE | THRUST), THRUST, FIRE | THRUST, FIRE | THRUST); // the last of these are in time
  assert.deepEqual(play(3), [THRUST, FIRE | THRUST, FIRE | THRUST]);
  hear(THRUST, FIRE | THRUST, THRUST); // only a tap
  assert.deepEqual(play(3), [THRUST, FIRE | THRUST, THRUST]);
});

test('what the guest asked for once is not asked for again while its keys are late', () => {
  const { h, hear, play } = hosting();
  hear(PAUSE);
  assert.deepEqual(play(3), [PAUSE, 0, 0], 'in time');
  hear(0, 0, RESUME | THRUST);
  assert.deepEqual(play(3), [RESUME | THRUST, THRUST, THRUST], 'too late');
  assert.ok(!h.paused);
});

test("ticks played while the match is paused do not count as flown, nor as played without the guest's keys", () => {
  const { h, hear, play } = hosting();
  hear(0, 0);
  play(5);
  assert.deepEqual([h.flownTicks, h.lateTicks], [5, 3]);
  h.pauseFor(PLAYER_2);
  play(20);
  assert.deepEqual([h.flownTicks, h.lateTicks], [5, 3]);
});

/** Watches what the host sends from now on: how many ticks the longest message of them had. */
function longestTicksSent(host: HostTicks): () => number {
  let longest = 0;
  host.send = (m) => {
    if (m.type === 'ticks') {
      longest = Math.max(longest, m.b.length / 2);
      assert.ok(m.b.every(Number.isInteger));
    }
  };
  return () => longest;
}
/** Plays these many frames, in each of which the guest sends four ticks of idle keys, and says that it has none of ours. */
function playUnacknowledged(host: HostTicks, frames: number): void {
  for (let i = 0; i < frames; i++) {
    host.receive({ type: 'in', w: host.seed, t: host.guests[0].theirsTo, b: [0, 0, 0, 0], at: 0, ack: 0 });
    host.advance(NO_KEYS);
    host.advance(NO_KEYS);
    host.flush();
  }
}

test('a guest that never says it has our ticks, however many keys it sends, stops the host before it lacks them itself', () => {
  const { h } = hosting();
  const longest = longestTicksSent(h);
  playUnacknowledged(h, 4000);
  assert.equal(h.tick, 1199);
  assert.equal(longest(), 1199);
});

test('starting again from a tick, a host knows nothing of what the guest held or asked for, and waits until it begins', () => {
  const { h, hear, play } = hosting();
  hear(FIRE);
  play(4);
  hear(FIRE, RESUME, FIRE);
  h.request = 'resume';
  h.startAt(h.tick, true, 0, 0);
  assert.equal(h.advance(NO_KEYS), false);
  hear();
  assert.deepEqual(play(3), [0, 0, 0]);
  assert.ok(h.paused);
});

test('nonsense about how far the other side is counts for nothing', () => {
  const { h, hear, play } = hosting();
  hear(0);
  play(3);
  h.receive({ type: 'in', w: h.seed, t: 1, b: [0], at: 1e6, ack: 2 });
  assert.deepEqual([h.guests[0].lastRemoteTick, h.guests[0].theirsTo], [0, 1]);
  const g = alone(PLAYER_2);
  g.receive({ type: 'ticks', w: g.seed, t: 0, b: Array(2 * 1201).fill(0), ack: 0, came: 0 });
  assert.equal(g.backlog, 0, 'more than we keep');
  g.receive({ type: 'ticks', w: g.seed, t: 0, b: [0, 0], ack: 0, came: 0 });
  assert.equal(g.backlog, 1);
  assert.ok(g.owesAck, 'and says so, or the host would send it for ever');
});

test('a host that pauses as its page goes out of sight does so once, and forgets that it was to wait with it', () => {
  const { h, hear, play } = hosting();
  hear(0, 0, 0, 0, 0, 0);
  play(1);
  h.pauseAgain();
  h.pauseNow();
  assert.deepEqual([h.paused, h.tick], [true, 2]);
  h.pauseNow();
  assert.equal(h.tick, 2);
});

test('neither side keeps more of its own keys than it may still need', () => {
  const { sides, run } = pair();
  run(1500);
  for (const s of sides) assert.ok(Math.max(...[...s.inputs, s.own, s.scheduledAt].map((m) => m.size)) <= 1300);
  assert.ok(sides[1].scheduledAt.size < 100);
});

test('the host begins once the guest has, and waits for one who says nothing for a second', () => {
  const sent: NetMessage[] = [];
  const h = alone(PLAYER_1, { send: (m) => sent.push(m) });
  assert.equal(h.advance(NO_KEYS), false, 'nobody there yet');
  h.flush();
  assert.deepEqual(sent, [{ type: 'ticks', w: h.seed, t: 0, b: [], ack: 0, came: 0 }], 'asks for a word');
  h.receive({ type: 'in', w: h.seed, t: 0, b: [0], at: 0, ack: 0 });
  assert.equal(untilItWaits(h), 120);
  h.receive({ type: 'in', w: h.seed, t: 1, b: [], at: 5, ack: 100 });
  assert.equal(untilItWaits(h), 5, 'as far ahead as before of the tick it says it is at');
});

test('what the host says was played is what the guest plays, whatever it asked for', () => {
  const g = alone(PLAYER_2, { delayTicks: 2 });
  const played: number[][] = [];
  g.onTick = (...a) => played.push(a);
  const thrusting = keys({ thrust: true });
  assert.equal(g.advance(thrusting), false, 'nothing without the host');
  g.receive({ type: 'ticks', w: g.seed, t: 0, b: [LEFT, 0, LEFT, FIRE], ack: 0, came: 0 });
  g.receive({ type: 'ticks', w: g.seed, t: 1, b: [0, 0, THRUST, 0], ack: 0, came: 0 }); // tick 1 again: we have it
  while (g.advance(thrusting));
  assert.deepEqual(played, [
    [0, LEFT, 0],
    [1, LEFT, FIRE],
    [2, THRUST, 0],
  ]);
  g.receive({ type: 'ticks', w: g.seed, t: 5, b: [0, 0], ack: 0, came: 0 });
  g.receive({ type: 'ticks', w: g.seed + 1, t: 3, b: [0, 0], ack: 0, came: 0 });
  g.receive({ type: 'ticks', w: g.seed, t: 3, b: [0, 0], ack: 1000, came: 0 });
  g.receive({ type: 'ticks', w: g.seed, t: 3, b: [0, 0, 0], ack: 0, came: 0 });
  assert.equal(g.backlog, 0, 'none after a gap, for another duel, that has keys we never sent, or in half');
});

/** A KeyTiming, and `second`: it measures a second of keys that took these many ticks, with `inHand` ticks of the host's word there to play. */
function timing() {
  const t = new KeyTiming();
  const second = (ticks: number[], inHand = 0) => {
    for (const n of ticks) t.add(n + inHand, inHand);
    t.secondOver(3);
  };
  return { t, second };
}
/** ...after one bad second, another, and then many good ones. */
function measured() {
  const timed = timing(),
    { second } = timed;
  for (const n of [8, 9, 30, 31]) second([n]);
  second([...Array(100).fill(7), 50, 50]);
  second([6]);
  second([6]);
  return timed;
}

test('no delay is measured as needed before a key has come', () => {
  assert.equal(new KeyTiming().needed, null);
});

test('with only a second or two measured, the delay needed is what would have brought the keys in time in the slowest', () => {
  const { t, second } = timing();
  second([8]);
  assert.equal(t.needed, 8);
  second([9]);
  assert.equal(t.needed, 9);
});

test('one bad second does not raise the delay a guest needs, and two do', () => {
  const { t, second } = timing();
  second([8]);
  second([9]);
  second([30]);
  assert.equal(t.needed, 9);
  second([31]);
  assert.equal(t.needed, 30);
});

test('a late message or two in a second is no reason for a longer delay', () => {
  const { t, second } = timing();
  second([...Array(100).fill(7), 50, 50]);
  assert.equal(t.needed, 7);
});

test('only the last seconds count towards the delay needed', () => {
  assert.equal(measured().t.needed, 6);
});

test('a guest that plays further behind the host needs that much more delay, as its keys go out later', () => {
  const { t, second } = measured();
  second(Array(30).fill(6), 3);
  assert.equal(t.needed, 9);
});

test('once the host has fallen behind a guest, nothing that this cost counts on', () => {
  const { t, second } = measured();
  second(Array(30).fill(6), 3);
  second(Array(30).fill(6), -2);
  assert.equal(t.needed, 4);
});

test("the host says how the guest's keys fare, and with the delay that calls for they are just in time", () => {
  for (const latency of [1, 5, 12]) {
    const { sides, run, targets } = pair({ latency });
    const [h, g] = sides;
    g.timing = new KeyTiming();
    run(200);
    g.timing.secondOver(1);
    const { needed } = g.timing;
    /** The ticks played without the guest's keys in a while of play, once its delay is this. */
    const lateWith = (delay: number | null) => {
      targets[1] = delay;
      run(100);
      h.guests[0].lateTicks = 0;
      run(200);
      return h.lateTicks;
    };
    assert.equal(lateWith(needed), 0, `${latency}: ${needed} ticks are enough`);
    assert.ok(lateWith(needed! - 1) > 0, `${latency}: one less is not`);
  }
});

test("a lost key message is made up for by the next frame's, so losing one in five never stalls the game", () => {
  const { sides, run, stalls } = pair({ latency: 3, delayTicks: 18, lose: (n) => n % 5 === 2 });
  run(20);
  stalls.fill(0);
  run(600);
  const [h, g] = sides;
  assert.ok(h.tick > 1000 && g.tick > 1000, `ticks played: ${h.tick}, ${g.tick}`);
  assert.ok(stalls[1] <= 1, `the guest falls a frame behind once, and then has what it takes: ${stalls}`);
  assert.equal(stalls[0], 0);
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
});

test('keys lost and overtaking each other at random still give both players the same fight', () => {
  const r = makeRng(5);
  const { sides, run, targets } = pair({ latency: 2, jitter: 5, lose: () => r() < 0.3 });
  run(300);
  targets[0] = 20;
  targets[1] = 4; // the delays change while it happens
  run(300);
  const [h, g] = sides;
  assert.ok(h.tick > 800 && g.tick > 800, `ticks played: ${h.tick}, ${g.tick}`);
  catchUp(h, g);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

test('keys the other side has are not sent again: each message stays short', () => {
  const sizes: number[] = [];
  const { sides, run } = pair({ latency: 3 });
  const send = sides[0].send;
  sides[0].send = (m) => {
    if (m.type === 'ticks') sizes.push(m.b.length / 2);
    send(m);
  };
  run(300);
  // A round trip is 6 frames: 12 ticks.
  assert.ok(Math.max(...sizes) <= 16, `longest: ${Math.max(...sizes)}`);
});

test('after the match ends, the last keys are sent until the other side has them, and then both go quiet', () => {
  let ended = Infinity;
  // The host's match ends, and its next five keys messages are lost: the guest still lacks its last keys.
  const { sides, run, over, keysSent } = pair({
    latency: 3,
    lose: (n, from) => from === 0 && n >= ended && n < ended + 5,
  });
  run(100);
  const [h, g] = sides;
  over[0] = true;
  ended = keysSent[0];
  run(30);
  assert.ok(keysSent[0] > ended + 5, 'the host kept sending');
  assert.ok(g.tick >= h.tick, `the guest played to the host's end (${g.tick} of ${h.tick})`);
  over[1] = true; // the guest reached it too
  run(20);
  const quiet = [...keysSent];
  run(30);
  assert.deepEqual(keysSent, quiet, "nothing more to say once each has the other's keys");
});

test('keys from another duel, or acknowledging keys never sent, are ignored', () => {
  const { sides, run } = pair();
  run(50);
  const [h] = sides;
  const heardOfGuest = () => ({ acked: h.guests[0].acked, theirsTo: h.guests[0].theirsTo, inputs: [...h.inputs[1]] });
  const before = heardOfGuest();
  /** The guest's next three ticks of keys arrive, all held down, but for what is `wrong` with the message. */
  const hearKeys = (wrong: { w?: number; ack?: number }) =>
    h.receive({
      type: 'in',
      w: h.seed,
      t: h.guests[0].theirsTo,
      b: [31, 31, 31],
      at: h.tick,
      ack: h.scheduledTo,
      ...wrong,
    });
  // The last duel started at tick 0 too, so its late keys look near enough to this one's.
  hearKeys({ w: (h.seed + 7919) >>> 0 });
  hearKeys({ ack: h.scheduledTo + 5 });
  assert.deepEqual(heardOfGuest(), before);
});

/** A guest that asked to pause while thrusting, then lengthened its delay from 4 ticks to 7 and turned left. `sent`: its key messages. */
function delayLengthened() {
  const sent: number[][] = [];
  const hostTicks = alone(PLAYER_2, {
    send: (m) => {
      if (m.type === 'in') sent.push(m.b);
    },
  });
  const play = (held: Partial<Input>) => playTick(hostTicks, held);
  hostTicks.request = 'pause';
  play({ thrust: true }); // tick 0 + 4: thrust, asking to pause; nothing before it
  hostTicks.retune(7);
  play({ left: true }); // tick 1 + 7 = 8; 5-7 carry on thrusting
  hostTicks.flush();
  return { hostTicks, sent, play };
}
/** ...and then began to shorten it to 2. */
function shortening() {
  const guest = delayLengthened(),
    { hostTicks } = guest;
  hostTicks.retune(2);
  return guest;
}
/** ...and played on until a tick was skipped, turning right, and the host had had the first keys. */
function tickSkipped() {
  const guest = shortening(),
    { hostTicks, play } = guest;
  play({ right: true }); // tick 2 + 6 = 8 is already scheduled: nothing new
  play({ right: true }); // tick 3 + 6 = 9
  hostTicks.receive({ type: 'ticks', w: hostTicks.seed, t: hostTicks.tick, b: [], ack: 9, came: 0 });
  hostTicks.flush();
  return guest;
}

test('a longer delay carries the held keys through the gap, without asking to pause again', () => {
  const { hostTicks, sent } = delayLengthened();
  assert.deepEqual(sent, [[0, 0, 0, 0, THRUST | PAUSE, THRUST, THRUST, THRUST, LEFT]]);
  assert.equal(hostTicks.scheduledTo, 9);
});

test('a shorter delay comes a tick at a time', () => {
  assert.equal(shortening().hostTicks.delayTicks, 6);
});

test('a delay shrinks no further before the tick it gave up has been skipped', () => {
  const { hostTicks } = shortening();
  hostTicks.retune(2);
  assert.equal(hostTicks.delayTicks, 6);
});

test('the frame that a shorter delay skips schedules no new tick', () => {
  const { hostTicks, play } = shortening();
  play({ right: true });
  assert.equal(hostTicks.scheduledTo, 9);
});

test('a shorter delay still sends the keys of the frames after the skipped one', () => {
  const { sent } = tickSkipped();
  assert.deepEqual(sent[1], [packInput(keys({ right: true }))]);
});

test('once a tick has been skipped, the delay can shrink again', () => {
  const { hostTicks } = tickSkipped();
  hostTicks.retune(2);
  assert.equal(hostTicks.delayTicks, 5);
});

test('a delay is never longer than the most', () => {
  const { hostTicks } = tickSkipped();
  hostTicks.retune(1000);
  assert.ok(hostTicks.delayTicks <= 600, `${hostTicks.delayTicks}`); // (MAX_DELAY_TICKS)
});

/**
 * A guest that plays one tick a frame, thrusting on every other one, and aims for this delay: the most frames in a row,
 * of these many, in which it had no new keys to send.
 */
function longestWithoutNewKeys(guest: HostTicks, delay: number, frames: number): number {
  let run = 0,
    longest = 0;
  for (let f = 0; f < frames; f++) {
    guest.retune(delay);
    const before = guest.scheduledTo;
    playTick(guest, { thrust: f % 2 === 0 });
    guest.flush();
    run = guest.scheduledTo === before ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

test('on a screen that plays one tick a frame, a shrinking delay still sends keys at least every other frame', () => {
  const hostTicks = alone(PLAYER_2, { delayTicks: 30 });
  const longest = longestWithoutNewKeys(hostTicks, 6, 200);
  assert.equal(hostTicks.delayTicks, 6);
  assert.equal(longest, 1, 'never two frames in a row without sending keys');
});

test('the input delay a guest starts with covers the round trip plus a margin, within limits', () => {
  const net = { minInputDelayMs: 50, maxInputDelayMs: 300, delayMarginMs: 30 };
  const dt = 1 / 120;
  assert.equal(inputDelayFor(86, net, dt), 14); // 86 + 30 = 116 ms
  assert.equal(inputDelayFor(10, net, dt), 6); // at least 50 ms
  assert.equal(inputDelayFor(5000, net, dt), 36); // at most 300 ms
  assert.equal(
    inputDelayFor(10, net, game.physics.timestep),
    6,
    'the limits to the nearest tick (the timestep is not exactly 1/120 s)',
  );
});

test('a loaded snapshot keeps -0 apart from 0, so both worlds hash the same', () => {
  // Without gravity some asteroids come to rest at -0, which JSON would make 0. The guest then asked for a snapshot at every check.
  const rules = { ...game, physics: { ...game.physics, gravitationalConstant: 0 } };
  const make = () =>
    new Fight(
      rules,
      ['tomb_scythe', 'hex_bloom'].map((id) => ships.find((s) => s.id === id)!),
      { seed: 27 },
    );
  const a = make(),
    b = make();
  for (let i = 0; i < 150; i++) a.step([{}, {}]);
  assert.ok(
    [...a.ships, ...a.asteroids].some((e) => Object.is(e.vx, -0) || Object.is(e.vy, -0)),
    'there is a -0 to keep',
  );
  loadWorld(b, wire(saveWorld(a)));
  assert.equal(hashWorld(b), hashWorld(a));
  // A config may say -0 for no gravity, and the pull of the central body is then -0 too.
  a.GM = -0;
  loadWorld(b, wire(saveWorld(a)));
  assert.ok(Object.is(b.GM, -0));
});

test('a guest that drifts is corrected from the host', () => {
  const { sides, run } = pair({ latency: 4 });
  run(200);
  drift(sides[1], 0);
  run(400);
  assert.equal(sides[1].resyncs, 1);
  const [h, g] = sides;
  catchUp(h, g);
  assert.equal(hashWorld(g.world), hashWorld(h.world));
});

/** The host's world as it is now, as it arrives when sent. */
const snapOf = (host: HostTicks) => ({ type: 'snap' as const, n: host.tick, s: wire(saveWorld(host.world)) });
/** This saved world as of tick `n`, of a match that is not paused. */
const snapAt = (n: number, s: object) => ({ type: 'snap' as const, n, s: s as ReturnType<typeof saveWorld>, p: false });

type Drive = (sides: HostTicks[], run: (frames: number) => void) => void;

/** A guest past the host's world from `n` (taken after `before`), which it has asked for and not had yet. */
function awaitingSnapshot({ before = () => {}, after = () => {} }: { before?: Drive; after?: Drive } = {}) {
  const { sides, run, land } = pair({ latency: 4 });
  run(200);
  before(sides, run);
  const [host, guest] = sides;
  const snap = { ...snapOf(host), p: host.paused, by: host.pausedBy };
  guest.awaitingSnapshot = true;
  after(sides, run);
  run(100);
  land();
  catchUp(host, guest);
  return { host, guest, snap };
}

/** A guest that was put right from the host's world, with something to hear and see in the ticks it played again. */
function replayed() {
  const { host, guest, snap } = awaitingSnapshot();
  const heard: unknown[] = [];
  const listen = (e: unknown) => {
    heard.push(e);
  };
  guest.world.onEvent = listen;
  guest.world.events.length = 0;
  guest.world.events.push({ type: 'over', winner: null }); // one not yet drawn
  // Something to hear and see in the replayed ticks, whatever the players did in them.
  snap.s.ships[0].crew = 0;
  guest.receive(snap);
  return { host, guest, heard, listen };
}

test("a guest put right takes the host's snapshot, and plays again up to where the host is", () => {
  const { host, guest } = replayed();
  assert.equal(guest.resyncs, 1);
  assert.equal(guest.tick, host.tick);
  assert.notEqual(hashWorld(guest.world), hashWorld(host.world), 'the snapshot was taken');
});

test('the moments a guest replays after a resync make no sound or explosions', () => {
  const { guest, heard } = replayed();
  assert.deepEqual(heard, []);
  assert.deepEqual(guest.world.events, [{ type: 'over', winner: null }]);
});

test('a guest that has replayed after a resync is listened to again', () => {
  const { guest, listen } = replayed();
  assert.equal(guest.world.onEvent, listen);
});

test('a pause pressed after the snapshot a guest is put right from survives it, and is not announced again', () => {
  const { host, guest, snap } = awaitingSnapshot({
    after: ([, g], run) => {
      g.request = 'pause';
      run(30);
    },
  });
  assert.deepEqual([snap.p, guest.paused], [false, true]);
  let told = 0;
  guest.onPause = () => {
    told++;
  };
  guest.receive(snap);
  assert.equal(guest.resyncs, 1);
  assert.deepEqual([guest.paused, guest.pausedBy, told], [true, 1, 0]);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
});

test('a guest put right while the match is paused stays paused, and the world still', () => {
  const { host, guest, snap } = awaitingSnapshot({
    before: ([h], run) => {
      h.request = 'pause';
      run(30);
    },
  });
  assert.ok(snap.p && guest.tick > snap.n, 'paused ticks to replay');
  guest.world.ships[0].x += 1;
  let told = 0;
  guest.onPause = () => {
    told++;
  };
  guest.receive(snap);
  assert.deepEqual([guest.resyncs, guest.paused, guest.pausedBy, told], [1, true, 0, 0]);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
  assert.deepEqual(wire(saveWorld(guest.world)), snap.s, 'nothing has moved since');
});

test('a snapshot is only taken by a guest that asked for one', () => {
  const { sides, run } = pair();
  run(100);
  const [h, g] = sides;
  const crews = (s: HostTicks) => s.world.ships.map((ship) => ship.crew);
  /** A snapshot of this side's world, but for a ship that has lost nearly all its crew. */
  const tampered = (from: HostTicks) => {
    const snap = snapOf(from);
    snap.s.ships[0].crew = 1;
    return snap;
  };
  const hostCrews = crews(h);
  h.receive(tampered(h));
  assert.deepEqual(crews(h), hostCrews, 'the host ignores snapshots');
  assert.equal(h.resyncs, 0);
  const guestCrews = crews(g);
  g.receive(tampered(g));
  assert.deepEqual(crews(g), guestCrews, 'the guest ignores a snapshot it did not ask for');
  g.awaitingSnapshot = true;
  g.receive({ ...tampered(g), n: -1e12 });
  g.receive({ ...tampered(g), n: g.tick + 1e9 });
  assert.equal(g.resyncs, 0, 'ticks far from ours are refused');
  assert.equal(g.pendingSnapshot, null);
});

test('a guest who has played on past the snapshot it asked for asks again, and takes the next', () => {
  const sent: string[] = [];
  const g = alone(PLAYER_2, { send: (m) => sent.push(m.type) });
  const host = duelWorld();
  const snap = (n: number) => snapAt(n, wire(saveWorld(host)));
  const play = (ticks: number) => {
    for (let i = 0; i < ticks; i++) playTick(g);
  };
  g.askForSnapshot();
  const asked = g.tick;
  // The host's answer is held up on its reliable channel while the keys keep coming on theirs.
  play(1300);
  sent.length = 0;
  g.receive(snap(asked));
  assert.deepEqual(sent, ['resync'], 'too old to replay from: it asks again');
  assert.ok(g.awaitingSnapshot);
  g.receive(snap(g.tick));
  assert.equal(g.resyncs, 1, 'and takes the newer one');
  assert.ok(!g.awaitingSnapshot);
});

test('a snapshot cannot reach object prototypes', () => {
  const a = duelWorld(3);
  for (let t = 0; t < 30; t++) a.step([{}, {}]);
  const s = wire(saveWorld(a));
  s.ships[0].cd = { $cfg: '__proto__' };
  s.ships[1].cd = JSON.parse('{"__proto__": {"polluted": 1}, "primary": 0, "secondary": 0}');
  loadWorld(a, s);
  assert.notEqual(a.ships[0].cd, Object.prototype);
  assert.equal(a.ships[0].cd, undefined);
  assert.equal(({} as { polluted?: number }).polluted, undefined);
});

test('inputs and fingerprints far from the current tick are dropped', () => {
  const { sides, run } = pair();
  run(50);
  const [h, g] = sides;
  const before = h.inputs[1].size;
  h.receive({ type: 'in', w: h.seed, t: 1e6, b: new Array(1000).fill(0), at: 0, ack: h.guests[0].acked });
  h.receive({ type: 'in', w: h.seed, t: 0, b: new Array(100000).fill(0), at: 0, ack: h.guests[0].acked });
  assert.equal(h.inputs[1].size, before);
  h.receive({ type: 'hash', t: h.tick + 60, h: 1 });
  assert.equal(h.hostHashes.size, 0, 'the host takes no fingerprints');
  g.receive({ type: 'hash', t: 1e9, h: 1 });
  assert.ok(!g.hostHashes.has(1e9));
});

/** A match that the guest paused. `pauses`: how often either side was told of a pause or of going on. */
function guestPaused() {
  const match = pair({ latency: 4 }),
    { sides, run } = match;
  const pauses = { count: 0 };
  for (const s of sides) s.onPause = () => pauses.count++;
  run(100);
  sides[1].request = 'pause';
  run(30);
  return { ...match, pauses };
}
/** ...and that stood still for a while, until both asked at once to go on. `frozen`: the world as it stood. */
function bothGoneOn() {
  const match = guestPaused(),
    {
      sides: [h, g],
      run,
    } = match;
  catchUp(h, g);
  const frozen = saveWorld(h.world);
  run(100);
  h.request = 'resume';
  g.request = 'resume';
  run(30);
  return { ...match, frozen };
}

test("a guest's pause stops both sides, and both know who paused", () => {
  const {
    sides: [h, g],
  } = guestPaused();
  assert.ok(h.paused && g.paused);
  assert.equal(h.pausedBy, 1);
});

test('nothing moves while a match is paused', () => {
  const {
    sides: [h, g],
    run,
  } = guestPaused();
  catchUp(h, g);
  const frozen = saveWorld(h.world);
  run(100);
  assert.ok(h.paused && g.paused);
  assert.deepEqual(saveWorld(h.world), frozen);
});

test('both players asking to go on at once is one resume', () => {
  const {
    sides: [h, g],
    pauses,
  } = bothGoneOn();
  assert.ok(!h.paused && !g.paused);
  assert.equal(pauses.count, 4, 'each side saw one pause and one resume');
});

test('after a pause and a resume both worlds go on as one', () => {
  const {
    sides: [h, g],
    run,
    frozen,
  } = bothGoneOn();
  run(100);
  catchUp(h, g);
  assert.notDeepEqual(saveWorld(h.world), frozen);
  assert.deepEqual(saveWorld(g.world), saveWorld(h.world));
  assert.equal(g.resyncs, 0);
});

/** A guest 50 ticks into a duel, both worlds with the limits of an online match, that has asked for the host's world, and that world. */
function awaiting() {
  const { sides, run } = pair({ maxThings: MAX_THINGS });
  run(25);
  const [host, guest] = sides;
  catchUp(host, guest);
  guest.askForSnapshot();
  return { host, guest, saved: wire(saveWorld(host.world)) };
}

test('a saved world that is broken, or has far too much in it, is refused as it arrives', () => {
  const bad: Record<string, (s: ReturnType<typeof saveWorld>) => object> = {
    'an empty one': () => ({}),
    'one with nothing in its lists': (s) => ({ ...s, asteroids: [null] }),
    'too many bodies': (s) => ({ ...s, orphans: Array.from({ length: 20_000 }, (_, i) => ({ id: 1000 + i })) }),
    'too many rocks about to come': (s) => ({ ...s, asteroidRespawnTimers: Array(20_000).fill(0) }),
    'a winner from nowhere': (s) => ({ ...s, over: true, winner: 7 }),
    'more ships than the match has': (s) => ({ ...s, ships: [...s.ships, { ...s.ships[0], id: 999 }] }),
    'a ship with an endless list': (s) => ({
      ...s,
      ships: [{ ...s.ships[0], dots: Array(100_000).fill(1) }, s.ships[1]],
    }),
    'a ship with an endless set': (s) => ({
      ...s,
      ships: [{ ...s.ships[0], dots: { $set: Array(100_000).fill(1) } }, s.ships[1]],
    }),
  };
  for (const [what, change] of Object.entries(bad)) {
    const { host, guest, saved } = awaiting();
    assert.throws(() => guest.receive(snapAt(host.tick, change(saved))), /saved world|null/, what);
  }
});

test('a saved world cannot change what a ship is', () => {
  const { host, guest, saved } = awaiting();
  const cfg = guest.world.ships[1].cfg;
  guest.receive(
    snapAt(host.tick, { ...saved, ships: [saved.ships[0], { ...saved.ships[1], cfg: { ...cfg, crew: 1e9 } }] }),
  );
  assert.equal(guest.world.ships[1].cfg, cfg);
});

test('a ship that can rewind five minutes still has its world saved and loaded', () => {
  const { host, guest } = awaiting();
  host.world.ships[0].trail = Array.from(
    { length: 6000 },
    () => ({ x: 0, y: 0, vx: 0, vy: 0, angle: host.world.ships[0].angle, crew: 1 }) as never,
  );
  guest.receive(snapAt(host.tick, wire(saveWorld(host.world))));
  assert.equal(guest.world.ships[0].trail!.length, 6000);
});

test('worlds that take too long to catch up from are given up on, together as well as each', (t) => {
  const { host, guest, saved } = awaiting();
  let clock = 0,
    perTick = 100;
  t.mock.method(performance, 'now', () => (clock += perTick));
  const take = () => {
    guest.awaitingSnapshot = true;
    guest.receive(snapAt(host.tick - 5, saved));
  };
  assert.doesNotThrow(take, 'under a second');
  assert.throws(() => {
    for (let i = 0; i < 5; i++) take();
  }, /too long/);
  perTick = 0.01;
  guest.replaying = false;
  clock += 60_000;
  assert.doesNotThrow(() => {
    for (let i = 0; i < 100; i++) take();
  }, 'ordinary ones, a minute later');
});

/**
 * A spectator joining a running match: the host's world as it is now, then both
 * players' inputs as the host plays them, and the host's fingerprints, all
 * `latency` frames late. Its resync requests are answered the way Spectators.receive does.
 */
function watch(host: HostTicks, at: () => number, latency: number) {
  const inbox: { at: number; m: NetMessage }[] = [];
  const deliver = (m: NetMessage) => inbox.push({ at: at() + latency, m: wire(m) });
  const world = duelWorld();
  loadWorld(world, wire(saveWorld(host.world)));
  const spectator = new HostTicks({
    world,
    me: SPECTATOR,
    delayTicks: host.delayTicks,
    hashEvery: host.hashEvery,
    send: (m) => {
      if (m.type === 'resync')
        deliver({
          type: 'snap',
          n: host.tick,
          s: saveWorld(host.world),
          p: host.paused,
          by: host.pausedBy,
          goes: host.goesAt,
        });
    },
  });
  spectator.startAt(host.tick, host.paused, host.pausedBy, host.goesAt);
  host.onTick = (t, a, b) => deliver({ type: 'feed', t, b: [a, b] });
  const send = host.send;
  host.send = (m) => {
    send(m);
    if (m.type === 'hash') deliver(m);
  };
  /** One frame: take what has arrived, then play up to `ticks` ticks (none while its tab is hidden). */
  const step = (ticks = Infinity) => {
    while (inbox.length && inbox[0].at <= at()) spectator.receive(inbox.shift()!.m);
    for (let k = 0; k < ticks; k++)
      if (!spectator.advance({ thrust: true, left: true, right: false, primary: true, secondary: true })) break; // its own keys never count
  };
  return { spectator, step };
}

/** A spectator joining a match that the players are `before` frames into. `go`: play on. */
function spectated(before: number) {
  let frame = 0;
  const { sides, run } = pair({ latency: 3 });
  run(before);
  frame = before;
  const [h, g] = sides;
  const { spectator, step } = watch(h, () => frame, 4);
  /** `ticks`: the most that the spectator plays in a frame. */
  const go = (frames: number, ticks?: number) => {
    for (let f = 0; f < frames; f++, frame++) {
      run(1);
      step(ticks);
    }
  };
  /** Let everything sent arrive, and be played. */
  const land = () => {
    catchUp(h, g);
    frame += 100;
    step();
  };
  return { h, spectator, go, land };
}

/** A spectator who joined a match under way, and has watched it for a while. */
function watching() {
  const joined = spectated(150);
  joined.go(300);
  return joined;
}

test('a spectator who joins mid-match keeps up with the host', () => {
  const { h, spectator } = watching();
  assert.ok(spectator.tick > h.tick - 30, `tick ${spectator.tick}, the host's ${h.tick}`);
  assert.equal(spectator.resyncs, 0);
});

test('a spectator whose world drifts is corrected, and sees the same fight as the host', () => {
  const { h, spectator, go, land } = watching();
  drift(spectator, 1, 'y');
  go(300);
  assert.equal(spectator.resyncs, 1);
  land();
  assert.equal(spectator.tick, h.tick);
  assert.equal(hashWorld(spectator.world), hashWorld(h.world));
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a snapshot tells a spectator who missed the pause who paused', () => {
  const { sides, run } = pair({ latency: 3 });
  run(100);
  const { spectator, step } = watch(sides[0], () => 0, 0);
  sides[1].request = 'pause';
  run(30);
  assert.ok(sides[0].paused);
  spectator.askForSnapshot();
  step(0);
  assert.deepEqual([spectator.paused, spectator.pausedBy], [true, 1]);
  // Told again when only who paused has changed: it missed the resume and the other's pause.
  let told = 0;
  spectator.onPause = () => {
    told++;
  };
  spectator.pausedBy = HOST;
  spectator.askForSnapshot();
  step(0);
  assert.deepEqual([spectator.pausedBy, told], [1, 1]);
  spectator.startAt(sides[0].tick, true, 7, 0);
  assert.equal(spectator.pausedBy, -1, 'only a player can have paused');
});

// Found by the TLA+ model (tla/HostTicks.tla): what a spectator is fed while it is too far behind is dropped, and what comes later is not.
test('a spectator does not play past ticks it was not told of', () => {
  const s = alone(SPECTATOR, { delayTicks: 12 });
  s.receive({ type: 'feed', t: 0, b: [0, 0] });
  s.receive({ type: 'feed', t: 3, b: [0, 0] });
  assert.equal(s.advance(NO_KEYS), true);
  assert.equal(s.advance(NO_KEYS), false);
  assert.equal(s.tick, 1);
});

// Found by the TLA+ model (tla/HostTicks.tla): a hidden tab stops playing but keeps receiving.
test('a spectator whose tab was hidden for a long time jumps back to the match', () => {
  const { h, spectator, go, land } = spectated(50);
  go(50, 30);
  go(2600, 0); // hidden for 5,200 ticks: more than the feed it keeps ahead (4 x 1,200)
  go(200, 30); // back, playing up to 30 ticks a frame like OnlineFight.step
  assert.equal(spectator.resyncs, 1, "took the host's world instead of waiting forever for dropped inputs");
  assert.ok(spectator.tick > h.tick - 30, 'keeps up with the host again');
  land();
  assert.equal(spectator.tick, h.tick);
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a spectator far behind still takes the snapshot it asked for', () => {
  const { h, spectator, go, land } = spectated(50);
  go(50, 30);
  drift(spectator, 1, 'y'); // drifts...
  go(900, 0); // ...while hidden for 1,800 ticks: more than its input history (1,200)
  go(300, 30); // back: the first fingerprint it checks asks for a snapshot from far ahead
  assert.equal(spectator.resyncs, 1);
  assert.equal(spectator.awaitingSnapshot, false);
  land();
  assert.equal(spectator.tick, h.tick);
  assert.deepEqual(saveWorld(spectator.world), saveWorld(h.world));
});

test('a spectator ignores player inputs, and takes no feed when it is a player', () => {
  const { sides, run } = pair();
  run(50);
  const [h] = sides;
  const crews = h.world.ships.map((s) => s.crew);
  const before = h.inputs[1].size;
  h.receive({ type: 'feed', t: h.tick, b: [31, 31] });
  assert.equal(h.inputs[1].size, before, 'a player ignores a feed');
  const s = alone(SPECTATOR, { delayTicks: 12 });
  s.receive({ type: 'in', w: s.seed, t: 0, b: [31, 31, 31], at: 3, ack: 0 });
  assert.equal(
    s.advance({ thrust: true, left: false, right: false, primary: true, secondary: false }),
    false,
    'waits for the host, whatever its own keys',
  );
  assert.equal(s.tick, 0);
  s.receive({ type: 'feed', t: 0, b: [1, 0, 1] }); // odd length: not pairs
  assert.equal(s.fed, 0);
  assert.deepEqual(
    h.world.ships.map((x) => x.crew),
    crews,
  );
});

for (const me of BOTH_PLAYERS)
  test(`HostTicks.queuedTurns counts the turns that player ${me + 1} has asked for and not had played here yet`, () => {
    const hostTicks = alone(me);
    if (me === HOST) hostTicks.receive({ type: 'in', w: hostTicks.seed, t: 0, b: [], at: 0, ack: 0 });
    // Each advance schedules our input for 4 ticks ahead, then plays the current tick.
    const queued = (k: Partial<Input>) => {
      if (me === PLAYER_2) playTick(hostTicks, k);
      else assert.ok(hostTicks.advance(keys(k)));
      return hostTicks.queuedTurns();
    };
    assert.equal(hostTicks.queuedTurns(), 0);
    assert.deepEqual(
      [
        queued({ left: true }), // plays tick 0; ticks 1-4 still to play: -, -, -, left
        queued({ left: true }), // plays 1; 2-5: -, -, left, left
        queued({ right: true, thrust: true }), // plays 2; 3-6: -, left, left, right
        queued({}), // plays 3; 4-7: left, left, right, -
        queued({}), // plays 4: that left is spent; 5-8: left, right, -, -
      ],
      [1, 2, 1, 1, 0],
    );
  });

/**
 * Fly ship 0 toward a heading 2.5 radians away for 400 ticks, 12 ticks of input delay (100 ms), and give how far off
 * the heading it is at worst over the last 100. `countQueued`: steer from where the turns still queued will leave it.
 */
function fly(countQueued: boolean) {
  const world = duelWorld();
  const hostTicks = alone(PLAYER_1, { delayTicks: 12, world });
  hostTicks.receive({ type: 'in', w: hostTicks.seed, t: 0, b: Array(400).fill(0), at: 0, ack: 0 }); // the other player does nothing
  const ship = world.ships[0],
    step = turnIn(ship.cfg.turnRate, world.dt);
  const aim = normAngle(ship.angle + 2.5);
  let worst = 0;
  for (let t = 0; t < 400; t++) {
    hostTicks.receive({ type: 'in', w: hostTicks.seed, t: 0, b: [], at: hostTicks.tick, ack: hostTicks.tick });
    const off = headingOff(aim, ship.angle, step, countQueued ? hostTicks.queuedTurns() : 0); // as Game.touchAim
    assert.ok(hostTicks.advance({ thrust: false, primary: false, secondary: false, ...steerToward(off, step) }));
    if (t >= 300) worst = Math.max(worst, Math.abs(normAngle(aim - ship.angle)));
  }
  return { worst, step };
}

test("steering from where queued turns leave the ship settles on the stick's heading online", () => {
  const { worst, step } = fly(true);
  assert.ok(worst <= step / 2 + 1e-9, `settles within half a tick's turn (off by ${worst})`);
});

test('steering that ignores the turns queued online keeps swinging past the heading', () => {
  const { worst, step } = fly(false);
  assert.ok(worst > 5 * step, `off by ${worst}`);
});
