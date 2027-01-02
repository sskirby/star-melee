// How a match online plays with lag, on slow screens and after a page or the network stood still. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muteChannel, room, shipped, wait, type Room } from './room.ts';
import type { Channel } from '../../../src/online/net.ts';
import { rampUp } from '../../../src/maths/curves.ts';
import { duelUnderway, inStep, resume, waitsForGuest } from './online-room.ts';

/** How long each message is under way, in seconds, or how long one sent at `at` is. */
type Lag = number | ((at: number) => number);
/** Whether the page of player 0 or 1 stands still at `at` seconds. */
type Stands = (at: number, player: number) => boolean;

/** The player's page stands still for the first `seconds`. */
const stalledFor =
  (player: number, seconds: number): Stands =>
  (at, p) =>
    p === player && at < seconds;
/** The player's page stands still for 0.2 s of every 3 s. */
const stallsAgainAndAgain =
  (player: number): Stands =>
  (at, p) =>
    p === player && at % 3 < 0.2;

/** Both players press ready. The word travels with whatever lag the next play() gives it. */
function bothPressReady(r: Room): void {
  r.host.online!.setReady();
  r.guest.online!.setReady();
}
/** A duel that has been played for `seconds` on screens of 60 frames a second, with this lag. */
async function playingWithLag(lag: number, seconds = 15): Promise<Room> {
  const r = await room();
  bothPressReady(r);
  r.play(seconds, 60, lag);
  return r;
}
/** On screens of 60 frames a second, while `stands` says which page stands still. */
function playStalled(r: Room, seconds: number, lag: number, stands: Stands): void {
  r.play(seconds, 60, lag, () => {}, { stands });
}

/** For `seconds`, a part of a big message arrives at each of these ends every second, and nothing whole. */
function partsArrive(r: Room, seconds: number, ...ends: Channel[]): void {
  for (let i = 0; i < seconds; i++) {
    for (const end of ends) end.onPart!();
    r.pass(1);
  }
}

test('a big message still arriving counts as hearing from the other side, however slow the link', async () => {
  const r = await room();
  const o = r.host.online!,
    limit = r.host.config.net.connectTimeoutSeconds / 2;
  const spec = muteChannel(); // a spectator's end, saying nothing
  o.spectators.add(spec);
  r.guestLink.silence();
  partsArrive(r, 2 * limit, r.hostLink, spec);
  assert.deepEqual([r.host.online, o.spectators.list.length], [o, 1]);
  partsArrive(r, limit + 1, r.hostLink);
  assert.deepEqual([r.host.online, o.spectators.list.length], [o, 0], 'the spectator has gone quiet');
  r.pass(limit + 1);
  waitsForGuest(r.host, 'Lost the connection to your opponent.');
});

/**
 * Plays 16 s, and counts the frames once the match has settled, and for the host and the guest those among them in which
 * the ships moved unevenly.
 */
function unevenFrames(r: Room, rate: number, lag: Lag): { frames: number; uneven: number[] } {
  const drawn = [0, 0],
    uneven = [0, 0],
    perFrame = 1 / rate / shipped.game.physics.timestep;
  let frames = 0;
  r.play(16, rate, lag, () => {
    const games = [r.host, r.guest];
    if (!games.every((g) => g.online!.fight.hostTicks)) return;
    const settled = r.host.online!.fight.hostTicks!.tick > 13 / shipped.game.physics.timestep;
    if (settled) frames++;
    games.forEach((g, i) => {
      // The moment a frame shows, in steps: between the last two, by what is left over (Game.stepShare).
      const at = g.online!.fight.hostTicks!.tick + rampUp(g.acc, g.world!.dt);
      if (settled && Math.abs(at - drawn[i] - perFrame) > 0.1) uneven[i]++;
      drawn[i] = at;
    });
  });
  return { frames, uneven };
}

const hiccup = (at: number) => (at > 3 && at < 3.3 ? 3.31 - at : 0.01); // everything sent in those 0.3 s comes at their end

for (const rate of [60, 90, 144])
  for (const [name, lag] of [
    ['30 ms of lag', 0.03],
    ['40 ms of lag', 0.04],
    ['45 ms of lag', 0.045],
    ['50 ms of lag', 0.05],
    ['70 ms of lag', 0.07],
    ['100 ms of lag', 0.1],
    ['a hiccup', hiccup],
  ] as const) {
    test(`ships move evenly on both screens at ${rate} Hz with ${name}`, async () => {
      const r = await room();
      bothPressReady(r);
      const { frames, uneven } = unevenFrames(r, rate, lag);
      assert.ok(frames > 2 * rate, `${frames} frames`);
      assert.ok(
        uneven.every((n) => n <= frames * 0.02),
        `${uneven} of ${frames} frames (host, guest) moved ships unevenly`,
      );
    });
  }

test("the guest's input delay follows the lag, and the host's stays short", async () => {
  const r = await room();
  r.host.online!.inTouch.rtts = [];
  r.host.online!.inTouch.measured(10);
  r.ready();
  // 10 + 30 ms is under net.minInputDelayMs: 50 ms, 6 ticks (12 = net.inputDelayMs, before anything is measured).
  const delays = () => [r.host, r.guest].map((g) => g.online!.fight.hostTicks!.delayTicks);
  assert.deepEqual(
    [r.host.online!.match!.start.delayTicks, r.guest.online!.match!.start.delayTicks, ...delays()],
    [6, 6, 6, 6],
  );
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
  const { lateTicks } = r.host.online!.fight.hostTicks!;
  r.play(5, 60, 0.075);
  assert.equal(r.host.online!.fight.hostTicks!.lateTicks, lateTicks, 'enough for every key to be in time');
  r.play(30, 60, 0.005);
  between(6, 10, 'a quick link again');
  assert.ok(r.guest.online!.fight.hostTicks!.backlog <= 4, 'and it shows the fight as soon as it may');
  r.run(2);
  inStep(r);
});

for (const [who, whose] of [
  [0, "the host's"],
  [1, "the guest's"],
] as const)
  for (const long of [0.3, 0.8]) {
    test(`soon after ${whose} page stood still for ${long} s, the guest's delay is as before and its keys in time`, async () => {
      const r = await playingWithLag(0.02);
      const hostTicks = r.guest.online!.fight.hostTicks!,
        before = hostTicks.delayTicks;
      playStalled(r, long + 1.5, 0.02, stalledFor(who, long));
      const host = r.host.online!.fight.hostTicks!,
        { lateTicks } = host;
      r.play(4, 60, 0.02, () =>
        assert.ok(hostTicks.delayTicks <= before + 3, `${before} ticks before, then ${hostTicks.delayTicks}`),
      );
      assert.ok(host.lateTicks - lateTicks < 40, `${host.lateTicks - lateTicks} ticks of 480 without its keys`);
      assert.ok(hostTicks.backlog <= 4, `the guest is ${hostTicks.backlog} ticks behind the host's word`);
    });
  }

for (const [quiet, way] of [
  [0.4, 0.03],
  [0.8, 0.03],
  [1, 0.1],
] as const) {
  test(`after no word has come for ${quiet} s, the guest is soon as close behind the host as before`, async () => {
    const r = await playingWithLag(way);
    const hostTicks = r.guest.online!.fight.hostTicks!,
      before = hostTicks.delayTicks;
    let frames = 0;
    // (In one go: whatever is on its way when a play() ends comes at once.)
    r.play(
      quiet + 8,
      60,
      (at) => (at < quiet ? quiet + way - at : way),
      () => {
        if (++frames / 60 < quiet + 3) return;
        assert.ok(
          hostTicks.delayTicks <= before + 4 && hostTicks.backlog <= 6,
          `${before} ticks before, then ${hostTicks.delayTicks}, and ${hostTicks.backlog} in hand`,
        );
      },
    );
  });
}

/** Nothing gets through for 0.1 s, here and there over the first 40 s: what is sent then comes at the end of the gap. */
function manyShortGaps(): Lag {
  const gap = 0.1;
  const gaps: number[] = [];
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let t = 0; t < 40; t += gap) gaps.push((t += 0.1 + random() * 1.9));
  return (at) => {
    const start = gaps.find((from) => at >= from && at < from + gap);
    return start === undefined ? 0.03 : start + gap - at + 0.03;
  };
}

test('on a network with many short gaps, the guest keeps the ticks in hand that carry it over them', async () => {
  const r = await playingWithLag(0.03, 10);
  const hostTicks = r.guest.online!.fight.hostTicks!;
  let frames = 0,
    still = 0,
    last = hostTicks.tick;
  r.play(40, 60, manyShortGaps(), () => {
    if (++frames > 600 && hostTicks.tick === last) still++; // (it has ten seconds to get used to them)
    last = hostTicks.tick;
  });
  assert.ok(still <= 20, `the guest's fight stood still for ${still} of ${frames - 600} frames`);
});

test("a host whose page stands still again and again costs the guest's keys no more time", async () => {
  const r = await playingWithLag(0.015, 10);
  const before = r.guest.online!.fight.hostTicks!.delayTicks;
  let longest = 0;
  r.play(
    25,
    60,
    0.015,
    () => {
      longest = Math.max(longest, r.guest.online!.fight.hostTicks!.delayTicks);
    },
    { stands: stallsAgainAndAgain(0) },
  );
  assert.ok(longest <= before + 4, `${before} ticks before, then up to ${longest}`);
});

for (const lag of [0.03, 0.05, 0.1]) {
  test(`few of the guest's keys are late as a match begins with a lag of ${lag} s`, async () => {
    const r = await room();
    r.play(3, 60, lag); // (a few pings)
    bothPressReady(r);
    r.play(10, 60, lag);
    const { lateTicks } = r.host.online!.fight.hostTicks!;
    assert.ok(lateTicks < 60, `${lateTicks} ticks without them`);
  });
}

test('a guest who looked away is soon as close behind the host as before', async () => {
  const r = await playingWithLag(0.015);
  const hostTicks = r.guest.online!.fight.hostTicks!,
    before = hostTicks.delayTicks;
  r.guest.hide();
  playStalled(r, 5, 0.015, stalledFor(1, 4));
  r.guest.hide(false);
  r.play(1, 60, 0.015);
  resume(r.host);
  r.play(9, 60, 0.015);
  assert.ok(!hostTicks.paused);
  assert.ok(
    hostTicks.delayTicks <= before + 3 && hostTicks.backlog <= 4,
    `${before} ticks before, then ${hostTicks.delayTicks}, and ${hostTicks.backlog} in hand`,
  );
});

test("with adaptiveDelay off, both players' delays are the one in the settings, whatever the lag", async () => {
  const r = await room({ host: { 'config/net.json': { adaptiveDelay: false, inputDelayMs: 150 } } });
  bothPressReady(r);
  r.play(6, 60, 0.02);
  assert.deepEqual(
    [r.host, r.guest].map((g) => g.online!.fight.hostTicks!.delayTicks),
    [18, 18],
  );
});

/** A duel between screens of these speeds, 22 s old: where the guest's delay stood after 12 s, and the keys that came late since. */
async function settledOnScreens(rate: number, guestFrames: number, hostFrames: number) {
  const r = await room();
  bothPressReady(r);
  const play = (seconds: number, seen?: () => void, stands?: Stands) =>
    r.play(seconds, rate, 0.04, seen, { guestFrames, hostFrames, stands });
  play(12);
  const host = r.host.online!.fight.hostTicks!,
    guest = r.guest.online!.fight.hostTicks!,
    { lateTicks } = host,
    before = guest.delayTicks;
  play(10);
  return { play, guest, before, late: host.lateTicks - lateTicks };
}

for (const [rate, guestFrames, hostFrames] of [
  [60, 1, 1],
  [120, 2, 1],
  [120, 1, 2],
  [60, 2, 1],
  [144, 3, 1],
] as const) {
  const screens = `host ${rate / hostFrames}, guest ${rate / guestFrames} frames a second`;

  test(`the guest's keys are in time with the ${screens}`, async () => {
    const { late } = await settledOnScreens(rate, guestFrames, hostFrames);
    assert.ok(late <= 12, `${late} of 1200 ticks without them`);
  });

  test(`a guest whose page stood still twice in a row soon has its delay back, with the ${screens}`, async () => {
    const { play, guest, before } = await settledOnScreens(rate, guestFrames, hostFrames);
    play(3, undefined, stalledFor(1, 0.5));
    play(3, undefined, stalledFor(1, 0.5));
    play(5, () => assert.ok(guest.delayTicks <= before + 4, `${before} ticks before, then ${guest.delayTicks}`));
  });
}

/** The middle value of the later half of these. */
const usualLately = (values: number[]) =>
  values.slice(values.length / 2).sort((a, b) => a - b)[Math.floor(values.length / 4)];

// `slow`: the guest draws only every so many frames of 60 a second.
for (const [how, slow, stands] of [
  ['stands still for 0.2 s every 3 s', 1, stallsAgainAndAgain(1)],
  ['has 7.5 frames a second', 8, () => false],
  ['has 5 frames a second', 12, () => false],
] as const) {
  test(`a guest whose page ${how} keeps up with the host`, async () => {
    const slowed = slow > 1 ? Math.round(120 / (60 / slow)) : 0; // ticks in one of its frames
    const r = await room();
    bothPressReady(r);
    const behind: number[] = [];
    r.play(
      30,
      60,
      0.015,
      () => {
        if (r.guest.online!.fight.hostTicks)
          behind.push(r.host.online!.fight.hostTicks!.tick - r.guest.online!.fight.hostTicks.tick);
      },
      { guestFrames: slow, stands },
    );
    const usual = usualLately(behind);
    assert.ok(usual <= 20 + slowed / 2, `usually ${usual} ticks behind the host`);
    assert.ok(
      r.guest.online!.fight.hostTicks!.delayTicks <= 16 + slowed,
      `a delay of ${r.guest.online!.fight.hostTicks!.delayTicks} ticks`,
    );
    const { lateTicks } = r.host.online!.fight.hostTicks!;
    r.play(10, 60, 0.015, () => {}, { guestFrames: slow });
    assert.ok(
      r.host.online!.fight.hostTicks!.lateTicks - lateTicks < 24,
      `${r.host.online!.fight.hostTicks!.lateTicks - lateTicks} of 1200 ticks without its keys`,
    );
  });
}

/**
 * Plays 3.5 s, from `start` seconds on, with no word from the host for the first `quiet` of them, in which the guest taps
 * fire `tap` seconds after its match began. Returns how many presses of it the host counted.
 */
function tapAndCount(
  r: Room,
  { lag, start, quiet, tap }: { lag: number; start: number; quiet: number; tap: number },
): number {
  let began = -1,
    at = 0,
    held = 0,
    presses = 0,
    counting = false;
  r.hostLink.loses = (m) => m.type === 'ticks' && at >= start && at < start + quiet;
  r.play(3.5, 60, lag, () => {
    at = start + (at < start ? 0 : at - start + 1 / 60);
    const { hostTicks } = r.host.online!.fight;
    if (hostTicks && !counting) {
      counting = true;
      const was = hostTicks.onTick;
      hostTicks.onTick = (t, a, b) => {
        was?.(t, a, b);
        const fire = b & 8;
        if (fire && !held) presses++;
        held = fire;
      };
    }
    if (r.guest.online!.fight.hostTicks && began < 0) began = at;
    r.guest.held = { ...r.guest.held, primary: began >= 0 && at >= began + tap && at < began + tap + 0.08 };
  });
  return presses;
}

for (const [when, lag, quiet] of [
  ['as a match with a long lag begins', 0.2, 0],
  ['while no word comes', 0.03, 0.9],
] as const) {
  test(`a tap counts at any moment, also ${when}`, async () => {
    for (let tap = 0.05; tap < 1.3; tap += 0.09) {
      const r = await room();
      bothPressReady(r);
      // Without a word from the host for a while, the match has been going for 4 s.
      const start = quiet ? 4 : 0;
      if (start) r.play(start, 60, lag);
      const counted = tapAndCount(r, { lag, start, quiet, tap });
      assert.equal(counted, 1, `a tap at ${tap.toFixed(2)} s`);
    }
  });
}

const stalls = (at: number) => (at % 1.3 < 0.12 ? 0.15 - (at % 1.3) : 0.03); // nothing comes for 0.12 s, every 1.3 s
/** Up to 10 ms more than 30, in a cycle of seven messages. `sent`: where in it the first one is. */
function jitterFrom(sent: number): Lag {
  let at = sent;
  return () => 0.03 + (at++ % 7) / 700;
}

// `slow` and `slowHost`: the guest's and the host's page draws only every so many frames of 60 a second.
for (const [what, slow, lag, slowHost] of [
  ["the guest's screen has 12 frames a second", 5, jitterFrom(0), 1],
  ["the guest's screen has 15 frames a second", 4, jitterFrom(3), 1],
  ['the link keeps stalling', 1, stalls, 1],
  ["the host's screen has 12 frames a second", 1, 0.03, 5],
  ["the host's screen has 15 frames a second", 1, jitterFrom(2), 4],
] as const) {
  test(`a match goes on at full speed though ${what}`, async () => {
    const r = await room();
    bothPressReady(r);
    const ticks: number[] = [],
      guestTicks: number[] = [];
    r.play(
      20,
      60,
      lag,
      () => {
        ticks.push(r.host.online!.fight.hostTicks?.tick ?? 0);
        guestTicks.push(r.guest.online!.fight.hostTicks?.tick ?? 0);
      },
      { guestFrames: slow, hostFrames: slowHost },
    );
    const played = (ticks.at(-1)! - ticks[ticks.length / 2]) * shipped.game.physics.timestep;
    // A guest's own screen shows the fight moving in every frame, when only the other side is slow.
    if (slow === 1 && lag !== stalls) {
      const still = guestTicks.filter((t, i) => i > guestTicks.length / 2 && t === guestTicks[i - 1]).length;
      assert.ok(still < 12, `${still} of 600 frames of the guest's stood still`);
    }
    assert.ok(played > 9.85, `${played.toFixed(2)} s of the match in 10 s`);
  });
}

test('an opponent whose page runs only once a second is one long wait, which ends once play has run on for a while', async () => {
  const r = await duelUnderway();
  const s = r.host.online!;
  const shown: boolean[] = [];
  const second = (slow: boolean) => {
    for (let i = 0; i < 60; i++) {
      r.host.tick(1 / 60);
      if (!slow || i === 0) r.guest.tick(slow ? 1 : 1 / 60);
      r.settle();
      shown.push(s.fight.pace.waitShown > 0);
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

test('only an answer to a ping of ours counts as a round trip, and only once', async () => {
  const r = await room();
  r.pass(1);
  const session = r.guest.online!;
  session.inTouch.rtts = [];
  r.hostLink.loses = (m) => m.type === 'pong'; // this test answers
  wait(1000);
  const [ts] = session.inTouch.pings;
  wait(50);
  for (const t of [ts + 1e6, -5, 0, ts, ts]) session.receive({ type: 'pong', ts: t });
  assert.deepEqual(session.inTouch.rtts, [50]);
});
