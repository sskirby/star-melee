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
import { Fight } from '../../../src/sim/fight.ts';
import { HostTicks } from '../../../src/online/host-ticks.ts';
import { unpackInput } from '../../../src/replay/packed-input.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { isReceived, type NetMessage } from '../../../src/online/protocol.ts';
import { clamp } from '../../../src/maths/util.ts';
import { wire } from '../../support/helpers.ts';
import { HOST, type PlayerNumber, playerNumber } from '../../../src/config/players.ts';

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

/** On the way from the host to a guest, or back: keys messages, and the ordered channel, which `held` stops. */
const newLine = () => ({ keys: [] as { at: number; m: NetMessage }[], ordered: [] as NetMessage[], held: false });
type Line = ReturnType<typeof newLine>;

/** What gets to the other end by now: what the ordered channel lets through, then the keys messages, as they arrive. */
function arrivals(line: Line, now: number): NetMessage[] {
  const due = line.keys
    .filter((q) => q.at <= now)
    .sort((a, b) => a.at - b.at)
    .map((q) => q.m);
  line.keys = line.keys.filter((q) => q.at > now);
  return [...(line.held ? [] : line.ordered.splice(0)), ...due];
}

/** A match over the network that the frames describe: everyone's side of it, and the lines between them. */
class NetMatch {
  readonly config: Omit<Match, 'frames'>;
  readonly everyone: PlayerNumber[];
  readonly others: PlayerNumber[];
  readonly down: Line[];
  readonly up: Line[];
  readonly sides: HostTicks[];
  /** How often a guest was left behind and came back. */
  returns = 0;
  private now = 0;
  private current: Frame;
  private drifts = 0;
  /** Every player's keys at each tick, as each side played them. (A guest who was left behind lacks some.) */
  private readonly played: number[][][];
  /** Ticks found the same on each side so far. */
  private readonly compared: number[];

  constructor({ frames, ...config }: Match) {
    this.config = config;
    this.current = frames[0];
    this.everyone = Array.from({ length: config.players }, (_, i) => playerNumber(i));
    this.others = this.everyone.slice(1);
    this.down = this.everyone.map(newLine);
    this.up = this.everyone.map(newLine);
    this.played = this.everyone.map(() => []);
    this.compared = this.everyone.map(() => 0);
    this.sides = this.everyone.map((me) => this.newSide(me));
    this.host.onLeftBehind = (p) => this.joinAgain(p);
  }

  get host(): HostTicks {
    return this.sides[0];
  }

  private newSide(me: PlayerNumber): HostTicks {
    const { players, delay, hashEvery, countdown } = this.config;
    const world = new Fight(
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
      send: (m, to) => this.send(me, m, to),
    });
    hostTicks.onTick = (t, ...keys) => {
      assert.equal(t, me === HOST ? this.played[0].length : this.sides[me].tick, 'a tick played twice, or passed over');
      assert.equal(this.played[me][t], undefined, 'a tick played twice');
      this.played[me][t] = keys;
    };
    return hostTicks;
  }

  private send(me: number, m: NetMessage, to?: number): void {
    const lines = me === HOST ? (to ? [to] : this.others).map((p) => this.down[p]) : [this.up[me]];
    for (const { keys, ordered } of lines) {
      if (m.type !== 'in' && m.type !== 'ticks') ordered.push(wire(m));
      else if (!this.current.lose) keys.push({ at: this.now + LATENCY + this.current.late, m: wire(m) });
    }
  }

  /** A guest who was left behind joins again: a new connection, and the world as it is now. */
  private joinAgain(p: PlayerNumber): void {
    const { host } = this;
    this.returns++;
    this.down[p] = newLine();
    this.up[p] = newLine();
    this.sides[p] = this.newSide(p);
    loadWorld(this.sides[p].world, wire(saveWorld(host.world)));
    this.sides[p].startAt(host.tick, host.paused, host.pausedBy, host.goesAt);
    this.played[p] = [];
    this.played[p].length = host.tick;
    this.compared[p] = host.tick;
    host.rejoin(p);
  }

  /** One frame on one side: what has arrived for it, then what it does. */
  step(f: Frame): void {
    this.current = f;
    this.now++;
    const me = f.who % this.config.players;
    this.receive(me, f.hold);
    this.play(me, f);
    this.assertInStep();
  }

  private receive(me: number, hold: boolean | undefined): void {
    const lines = me === HOST ? this.others.map((p) => this.up[p]) : [this.down[me]];
    if (hold !== undefined) for (const l of lines) l.held = hold;
    lines.forEach((l, i) => {
      for (const m of arrivals(l, this.now)) {
        assert.ok(isReceived(m));
        this.sides[me].receive(m, playerNumber(i + 1));
      }
    });
  }

  private play(me: number, f: Frame): void {
    const side = this.sides[me];
    if (f.ask) side.request = f.ask;
    if (f.retune) side.retune(f.retune);
    if (f.drift && me !== HOST && side.tick > 0) {
      side.world.ships[0].x += 1e-6;
      this.drifts++;
    }
    for (let i = 0; i < f.ticks; i++) if (!side.advance(unpackInput(f.keys))) break;
    side.flush();
  }

  /** Every guest has played the host's keys, and is neither ahead of the host nor far behind it. */
  private assertInStep(): void {
    const { host, played, compared } = this;
    for (const p of this.others) {
      const guest = this.sides[p];
      for (; compared[p] < Math.min(host.tick, guest.tick); compared[p]++)
        assert.deepEqual(played[p][compared[p]], played[0][compared[p]], `other keys at tick ${compared[p]}`);
      assert.ok(guest.tick <= host.tick, 'a guest played a tick before the host');
      assert.ok(
        host.tick <= guest.tick + (this.config.players > 2 ? 1200 : 121 + guest.delayTicks + 30),
        'the host left a guest behind',
      );
    }
  }

  /**
   * The network recovers. All play on to the same tick, far enough to compare fingerprints and to
   * get over a drift, then send what is left. Returns that tick.
   */
  playOut(): number {
    for (const l of [...this.down, ...this.up]) l.held = false;
    const end = this.host.tick + 2 * this.config.hashEvery + 60;
    const good = (who: number, ticks: number) => this.step({ who, ticks, keys: 0, lose: false, late: 0 });
    for (let i = 0; i < 400 && this.sides.some((s) => s.tick < end); i++)
      for (const who of this.everyone) good(who, clamp(end - this.sides[who].tick, 0, 4));
    for (let i = 0; i < 12; i++) for (const who of this.everyone) good(who, 0);
    return end;
  }

  assertSameFight(end: number): void {
    const { host, sides } = this;
    assert.deepEqual(
      sides.map((s) => s.tick),
      this.everyone.map(() => end),
      'stuck',
    );
    for (const p of this.others) this.assertSameAsHost(sides[p], host.guests[p - 1]);
    assert.ok(
      this.others.reduce((n, p) => n + sides[p].resyncs, 0) <= this.drifts,
      `resyncs for ${this.drifts} drifts`,
    );
  }

  /** `heard`: what the host has heard from this guest. */
  private assertSameAsHost(guest: HostTicks, heard: HostTicks['guests'][number]): void {
    const { host } = this;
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
}

/** Plays it all, and returns how often a guest was left behind and came back. */
function play(match: Match): number {
  const net = new NetMatch(match);
  for (const f of match.frames) net.step(f);
  const end = net.playOut();
  net.assertSameFight(end);
  return net.returns;
}

test('any mix of loss, delay, reordering, stalls, pauses, retunes and drift ends in the same fight', () =>
  check(match, (m) => {
    play(m);
  }));

test('a guest who is left behind by the others, and comes back, ends in the same fight too', () => {
  // Two or three play on, while one of them stands still for a while.
  const lost = fc.record({
    players: fc.constantFrom(3, 4),
    delay: fc.integer({ min: 1, max: 14 }),
    hashEvery: fc.integer({ min: 1, max: 40 }),
    countdown,
    before: frames({ maxLength: 60 }),
    after: frames({ maxLength: 60 }),
    who: fc.nat(2),
  });
  const on = (who: number): Frame => ({ who, ticks: 30, keys: (who * 5) % 32, lose: false, late: 0 });
  return check(lost, ({ before, after, who, ...m }) => {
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
