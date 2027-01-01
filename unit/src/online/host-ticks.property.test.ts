// The host's ticks (src/online/host-ticks.ts) over a bad network, as one property: whatever is
// lost, late or out of order, whoever stalls, pauses, changes delay or drifts, all players (two to four) end in
// the same fight. The TLA+ models (tla/) check the design in every order of events, for matches of
// a few ticks; this runs the code itself, resends and real worlds included, on a sample of longer ones. (Not long enough for
// the guest to run out of the keys it keeps: unit/src/online/host-ticks.test.ts covers that.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check, seldom } from '../../support/property.ts';
import { calm, ships } from '../sim/arena.ts';
import { World } from '../../../src/sim/sim.ts';
import { HostTicks } from '../../../src/online/host-ticks.ts';
import { unpackInput } from '../../../src/replay/packed-input.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { isReceived, type NetMessage } from '../../../src/online/protocol.ts';
import { clamp } from '../../../src/maths/util.ts';

/** One frame on one side, and what the network does with the keys it sends. */
interface Frame {
  who: number;
  /** Ticks it tries to play (0: a hidden tab, or a slow frame). */
  ticks: number;
  /** Held keys, packed. */
  keys: number;
  /** Its keys message (the guest's keys, or the host's word on what was played) is lost. */
  lose: boolean;
  /** Frames its keys message takes beyond the usual, so that later ones can overtake it. */
  late: number;
  /** What this side sends on the ordered channel (fingerprints, resyncs, snapshots) is held up from now on, or let through again. */
  hold?: boolean;
  ask?: 'pause' | 'resume';
  /** A new input delay to aim for (the guest's, in the game). */
  retune?: number;
  /** The guest's world drifts by a hair. (Nothing if this is the host's frame.) */
  drift?: boolean;
}
interface Match {
  players: number;
  delay: number;
  hashEvery: number;
  countdown: number;
  frames: Frame[];
}

const frame: fc.Arbitrary<Frame> = fc.record({
  who: fc.nat(3), // (of as many as play)
  ticks: fc.oneof({ weight: 6, arbitrary: fc.integer({ min: 0, max: 3 }) }, { weight: 1, arbitrary: fc.constant(30) }),
  keys: fc.nat(31),
  lose: fc.boolean(),
  late: fc.nat(8),
  hold: seldom(fc.boolean(), 12),
  ask: seldom(fc.constantFrom('pause' as const, 'resume' as const), 25),
  retune: seldom(fc.integer({ min: 1, max: 30 }), 10),
  drift: seldom(fc.constant(true), 30),
});
const frames = (whole: Omit<fc.ArrayConstraints, 'size'>) => fc.array(frame, { ...whole, size: 'max' });
/** Ticks counted down at the start, and after each pause. */
const countdown = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 60 }));
const match: fc.Arbitrary<Match> = fc.record({
  players: fc.constantFrom(2, 2, 3, 4),
  delay: fc.integer({ min: 1, max: 14 }),
  hashEvery: fc.integer({ min: 1, max: 40 }),
  countdown,
  frames: frames({ minLength: 1, maxLength: 150 }),
});

/** Frames a keys message takes at best. */
const LATENCY = 2;
/** A message as the other side reads it: only what JSON keeps. */
const wire = <T>(m: T): T => JSON.parse(JSON.stringify(m)) as T;

/** Plays it all, and returns how often a guest was left behind and came back. */
function play({ players, delay, hashEvery, countdown, frames }: Match): number {
  const everyone = Array.from({ length: players }, (_, i) => i),
    others = everyone.slice(1);
  let now = 0;
  let current = frames[0];
  /** On the way to a guest from the host, and back: keys messages, and the ordered channel, which `held` stops. */
  const line = () => ({ keys: [] as { at: number; m: NetMessage }[], ordered: [] as NetMessage[], held: false });
  const down = everyone.map(line),
    up = everyone.map(line);
  let drifts = 0,
    returns = 0;
  /** Every player's keys at each tick, as each side played them. (A guest who was left behind lacks some.) */
  const played: number[][][] = everyone.map(() => []);
  /** Ticks found the same on each side so far. */
  const compared = everyone.map(() => 0);

  const mk = (me: number) => {
    const world = new World(
      calm,
      [2, 5, 7, 11].slice(0, players).map((i) => ships[i]),
      { seed: 7 },
    );
    const hostTicks = new HostTicks({
      world,
      me,
      delayTicks: delay,
      hashEvery,
      countdown,
      send: (m, to) => {
        for (const { keys, ordered } of me ? [up[me]] : (to ? [to] : others).map((p) => down[p])) {
          if (m.type !== 'in' && m.type !== 'ticks') ordered.push(wire(m));
          else if (!current.lose) keys.push({ at: now + LATENCY + current.late, m: wire(m) });
        }
      },
    });
    hostTicks.onTick = (t, ...keys) => {
      assert.equal(t, me ? sides[me].tick : played[0].length, 'a tick played twice, or passed over');
      assert.equal(played[me][t], undefined, 'a tick played twice');
      played[me][t] = keys;
    };
    return hostTicks;
  };
  const sides = everyone.map(mk),
    [host] = sides;
  host.onLeftBehind = (p) => {
    // it joins again: a new connection, and the world as it is now
    returns++;
    down[p] = line();
    up[p] = line();
    sides[p] = mk(p);
    loadWorld(sides[p].world, wire(saveWorld(host.world)));
    sides[p].startAt(host.tick, host.paused, host.pausedBy, host.goesAt);
    played[p] = [];
    played[p].length = host.tick;
    compared[p] = host.tick;
    host.rejoin(p);
  };

  const step = (f: Frame) => {
    current = f;
    now++;
    const me = f.who % players;
    const lines = me ? [down[me]] : others.map((p) => up[p]);
    if (f.hold !== undefined) for (const l of lines) l.held = f.hold;
    lines.forEach((l, i) => {
      const due = l.keys
        .filter((q) => q.at <= now)
        .sort((a, b) => a.at - b.at)
        .map((q) => q.m);
      l.keys = l.keys.filter((q) => q.at > now);
      for (const m of [...(l.held ? [] : l.ordered.splice(0)), ...due]) {
        assert.ok(isReceived(m));
        sides[me].receive(m, i + 1);
      }
    });
    const side = sides[me];
    if (f.ask) side.request = f.ask;
    if (f.retune) side.retune(f.retune);
    if (f.drift && me && side.tick > 0) {
      side.world.ships[0].x += 1e-6;
      drifts++;
    }
    for (let i = 0; i < f.ticks; i++) if (!side.advance(unpackInput(f.keys))) break;
    side.flush();

    for (const p of others) {
      const guest = sides[p];
      for (; compared[p] < Math.min(host.tick, guest.tick); compared[p]++)
        assert.deepEqual(played[p][compared[p]], played[0][compared[p]], `other keys at tick ${compared[p]}`);
      assert.ok(guest.tick <= host.tick, 'a guest played a tick before the host');
      assert.ok(
        host.tick <= guest.tick + (players > 2 ? 1200 : 121 + guest.delayTicks + 30),
        'the host left a guest behind',
      );
    }
  };
  frames.forEach(step);

  // The network recovers. All play on to the same tick, far enough to compare fingerprints and to
  // get over a drift, then send what is left.
  for (const l of [...down, ...up]) l.held = false;
  const end = host.tick + 2 * hashEvery + 60;
  const good = (who: number, ticks: number) => step({ who, ticks, keys: 0, lose: false, late: 0 });
  for (let i = 0; i < 400 && sides.some((s) => s.tick < end); i++)
    for (const who of everyone) good(who, clamp(end - sides[who].tick, 0, 4));
  for (let i = 0; i < 12; i++) for (const who of everyone) good(who, 0);

  assert.deepEqual(
    sides.map((s) => s.tick),
    everyone.map(() => end),
    'stuck',
  );
  for (const p of others) {
    const guest = sides[p],
      heard = host.guests[p - 1];
    assert.deepEqual(
      [guest.paused, guest.pausedBy, guest.goesAt],
      [host.paused, host.pausedBy, host.goesAt],
      'not paused alike, or by whom, or until when',
    );
    assert.ok(!guest.awaitingSnapshot, 'still waiting for a snapshot');
    assert.equal(hashWorld(guest.world), hashWorld(host.world), 'different worlds');
    // (The fingerprint leaves some of the world out.)
    assert.deepEqual(wire(saveWorld(guest.world)), wire(saveWorld(host.world)));
    assert.deepEqual(
      [heard.acked, guest.acked],
      [host.tick, guest.scheduledTo],
      'ticks or keys the other side never said it has',
    );
    assert.equal(heard.theirsTo, guest.scheduledTo);
    assert.ok(!heard.owesAck && !guest.owesAck, 'would go on sending for ever');
  }
  assert.ok(others.reduce((n, p) => n + sides[p].resyncs, 0) <= drifts, `resyncs for ${drifts} drifts`);
  return returns;
}

test('any mix of loss, delay, reordering, stalls, pauses, retunes and drift ends in the same fight', () =>
  check(match, (m) => {
    play(m);
  }));

test('a guest who is left behind by the others, and comes back, ends in the same fight too', () => {
  // Two or three play on, while one of them stands still for a while.
  const absent = fc.record({
    players: fc.constantFrom(3, 4),
    delay: fc.integer({ min: 1, max: 14 }),
    hashEvery: fc.integer({ min: 1, max: 40 }),
    countdown,
    before: frames({ maxLength: 60 }),
    after: frames({ maxLength: 60 }),
    who: fc.nat(2),
  });
  const on = (who: number): Frame => ({ who, ticks: 30, keys: (who * 5) % 32, lose: false, late: 0 });
  return check(absent, ({ before, after, who, ...m }) => {
    const gone = 1 + (who % (m.players - 1)),
      here = Array.from({ length: m.players }, (_, i) => i).filter((p) => p !== gone);
    const started = Array.from({ length: 4 }, () => [...here, gone].map(on)).flat(),
      alone = Array.from({ length: 60 }, () => here.map(on)).flat();
    const unheld = (f: Frame) => ({ ...f, hold: undefined });
    assert.ok(
      play({ ...m, frames: [...started, ...before.map(unheld), ...alone, ...after] }) > 0,
      'nobody was left behind',
    );
  });
});
