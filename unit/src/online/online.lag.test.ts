// How a match online plays with lag, on slow screens and after a page or the network stood still. Rooms as in unit/src/online/online.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room, shipped, wait } from './room.ts';
import type { Channel } from '../../../src/online/net.ts';
import { rampUp } from '../../../src/maths/curves.ts';
import { duelUnderway, inStep, waitsForGuest } from './online-room.ts';

test('a big message still arriving counts as hearing from the other side, however slow the link', async () => {
  const r = await room();
  const o = r.host.online!,
    limit = r.host.config.net.connectTimeoutSeconds / 2;
  const spec: Channel = { send() {}, close() {}, onMessage() {}, onClose() {} }; // a spectator's end, saying nothing
  o.addSpectator(spec);
  r.guestLink.loses = () => true;
  for (let i = 0; i < 2 * limit; i++) {
    r.hostLink.onPart!();
    spec.onPart!();
    r.pass(1);
  }
  assert.deepEqual([r.host.online, o.spectators.length], [o, 1]);
  for (let i = 0; i <= limit; i++) {
    r.hostLink.onPart!();
    r.pass(1);
  }
  assert.deepEqual([r.host.online, o.spectators.length], [o, 0], 'the spectator has gone quiet');
  r.pass(limit + 1);
  waitsForGuest(r.host, 'Lost the connection to your opponent.');
});

test('ships move evenly on both screens of a match with lag, or after a hiccup, however fast the screens', async () => {
  const hiccup = (at: number) => (at > 3 && at < 3.3 ? 3.31 - at : 0.01); // everything sent in those 0.3 s comes at their end
  for (const rate of [60, 90, 144])
    for (const [name, lag] of [
      ['30 ms', 0.03],
      ['40 ms', 0.04],
      ['45 ms', 0.045],
      ['50 ms', 0.05],
      ['70 ms', 0.07],
      ['100 ms', 0.1],
      ['a hiccup', hiccup],
    ] as const) {
      const r = await room();
      r.host.online!.setReady();
      r.guest.online!.setReady();
      const drawn = [0, 0],
        uneven = [0, 0],
        perFrame = 1 / rate / shipped.game.physics.timestep;
      let frames = 0;
      r.play(16, rate, lag, () => {
        const games = [r.host, r.guest];
        if (!games.every((g) => g.online!.hostTicks)) return;
        const settled = r.host.online!.hostTicks!.tick > 13 / shipped.game.physics.timestep;
        if (settled) frames++;
        games.forEach((g, i) => {
          // The moment a frame shows, in steps: between the last two, by what is left over (Game.stepShare).
          const at = g.online!.hostTicks!.tick + rampUp(g.acc, g.world!.dt);
          if (settled && Math.abs(at - drawn[i] - perFrame) > 0.1) uneven[i]++;
          drawn[i] = at;
        });
      });
      assert.ok(frames > 2 * rate, `${rate} Hz, ${name}: ${frames} frames`);
      assert.ok(
        uneven.every((n) => n <= frames * 0.02),
        `${rate} Hz, ${name}: ${uneven} of ${frames} frames (host, guest) moved ships unevenly`,
      );
    }
});

test("the guest's input delay follows the lag, and the host's stays short", async () => {
  const r = await room();
  r.host.online!.rtts = [];
  r.host.online!.measured(10);
  r.ready();
  // 10 + 30 ms is under net.minInputDelayMs: 50 ms, 6 ticks (12 = net.inputDelayMs, before anything is measured).
  const delays = () => [r.host, r.guest].map((g) => g.online!.hostTicks!.delayTicks);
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
  const { lateTicks } = r.host.online!.hostTicks!;
  r.play(5, 60, 0.075);
  assert.equal(r.host.online!.hostTicks!.lateTicks, lateTicks, 'enough for every key to be in time');
  r.play(30, 60, 0.005);
  between(6, 10, 'a quick link again');
  assert.ok(r.guest.online!.hostTicks!.backlog <= 4, 'and it shows the fight as soon as it may');
  r.run(2);
  inStep(r);
});

test("after either page stands still for a moment, the guest's input delay is soon as before, and its keys in time", async () => {
  for (const who of [0, 1])
    for (const long of [0.3, 0.8]) {
      const r = await room();
      r.host.online!.setReady();
      r.guest.online!.setReady();
      r.play(15, 60, 0.02);
      const hostTicks = r.guest.online!.hostTicks!,
        before = hostTicks.delayTicks,
        name = `${who ? 'the guest' : 'the host'} for ${long} s`;
      r.play(
        long + 1.5,
        60,
        0.02,
        () => {},
        1,
        1,
        (at, p) => p === who && at < long,
      );
      const host = r.host.online!.hostTicks!,
        { lateTicks } = host;
      r.play(4, 60, 0.02, () =>
        assert.ok(hostTicks.delayTicks <= before + 3, `${name}: ${before} ticks before, then ${hostTicks.delayTicks}`),
      );
      assert.ok(
        host.lateTicks - lateTicks < 40,
        `${name}: ${host.lateTicks - lateTicks} ticks of 480 without its keys`,
      );
      assert.ok(hostTicks.backlog <= 4, `${name}: the guest is ${hostTicks.backlog} ticks behind the host's word`);
    }
});

test('after no word has come for a moment, the guest is soon as close behind the host as before', async () => {
  for (const [quiet, way] of [
    [0.4, 0.03],
    [0.8, 0.03],
    [1, 0.1],
  ] as const) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    r.play(15, 60, way);
    const hostTicks = r.guest.online!.hostTicks!,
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
          `${quiet} s: ${before} ticks before, then ${hostTicks.delayTicks}, and ${hostTicks.backlog} in hand`,
        );
      },
    );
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
  for (let t = 0; t < 40; t += gap) gaps.push((t += 0.1 + random() * 1.9));
  // Nothing gets through a gap: it all comes at its end.
  const lag = (at: number) => {
    const start = gaps.find((from) => at >= from && at < from + gap);
    return start === undefined ? 0.03 : start + gap - at + 0.03;
  };
  const hostTicks = r.guest.online!.hostTicks!;
  let frames = 0,
    still = 0,
    last = hostTicks.tick;
  r.play(40, 60, lag, () => {
    if (++frames > 600 && hostTicks.tick === last) still++; // (it has ten seconds to get used to them)
    last = hostTicks.tick;
  });
  assert.ok(still <= 20, `the guest's fight stood still for ${still} of ${frames - 600} frames`);
});

test("a host whose page stands still again and again costs the guest's keys no more time", async () => {
  const r = await room();
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(10, 60, 0.015);
  const before = r.guest.online!.hostTicks!.delayTicks;
  let longest = 0;
  r.play(
    25,
    60,
    0.015,
    () => {
      longest = Math.max(longest, r.guest.online!.hostTicks!.delayTicks);
    },
    1,
    1,
    (at, p) => p === 0 && at % 3 < 0.2,
  );
  assert.ok(longest <= before + 4, `${before} ticks before, then up to ${longest}`);
});

test("few of the guest's keys are late as a match begins, whatever the lag", async () => {
  for (const lag of [0.03, 0.05, 0.1]) {
    const r = await room();
    r.play(3, 60, lag); // (a few pings)
    r.host.online!.setReady();
    r.guest.online!.setReady();
    r.play(10, 60, lag);
    const { lateTicks } = r.host.online!.hostTicks!;
    assert.ok(lateTicks < 60, `a lag of ${lag} s: ${lateTicks} ticks without them`);
  }
});

test('a guest who looked away is soon as close behind the host as before', async () => {
  const r = await room();
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(15, 60, 0.015);
  const hostTicks = r.guest.online!.hostTicks!,
    before = hostTicks.delayTicks;
  r.guest.hide();
  r.play(
    5,
    60,
    0.015,
    () => {},
    1,
    1,
    (at, p) => p === 1 && at < 4,
  );
  r.guest.hide(false);
  r.play(1, 60, 0.015);
  r.host.online!.hostTicks!.request = 'resume';
  r.play(9, 60, 0.015);
  assert.ok(!hostTicks.paused);
  assert.ok(
    hostTicks.delayTicks <= before + 3 && hostTicks.backlog <= 4,
    `${before} ticks before, then ${hostTicks.delayTicks}, and ${hostTicks.backlog} in hand`,
  );
});

test("with adaptiveDelay off, both players' delays are the one in the settings, whatever the lag", async () => {
  const r = await room({ host: { 'config/net.json': { adaptiveDelay: false, inputDelayMs: 150 } } });
  r.host.online!.setReady();
  r.guest.online!.setReady();
  r.play(6, 60, 0.02);
  assert.deepEqual(
    [r.host, r.guest].map((g) => g.online!.hostTicks!.delayTicks),
    [18, 18],
  );
});

test("the guest's keys are in time on screens of any two speeds, and when its page stood still twice in a row", async () => {
  for (const [rate, guestFrames, hostFrames] of [
    [60, 1, 1],
    [120, 2, 1],
    [120, 1, 2],
    [60, 2, 1],
    [144, 3, 1],
  ] as const) {
    const r = await room(),
      name = `host ${rate / hostFrames}, guest ${rate / guestFrames} frames a second`;
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const play = (seconds: number, seen?: () => void, stands?: (at: number, p: number) => boolean) =>
      r.play(seconds, rate, 0.04, seen, guestFrames, hostFrames, stands);
    play(12);
    const host = r.host.online!.hostTicks!,
      guest = r.guest.online!.hostTicks!,
      { lateTicks } = host,
      before = guest.delayTicks;
    play(10);
    assert.ok(host.lateTicks - lateTicks <= 12, `${name}: ${host.lateTicks - lateTicks} of 1200 ticks without them`);
    play(3, undefined, (at, p) => p === 1 && at < 0.5);
    play(3, undefined, (at, p) => p === 1 && at < 0.5);
    play(5, () =>
      assert.ok(guest.delayTicks <= before + 4, `${name}: ${before} ticks before, then ${guest.delayTicks}`),
    );
  }
});

test('a guest whose page stands still again and again, or has under 10 frames a second, keeps up with the host', async () => {
  for (const [name, slow, stands] of [
    ['0.2 s every 3 s', 1, (at: number, p: number) => p === 1 && at % 3 < 0.2],
    ['7.5 frames a second', 8, () => false],
    ['5 frames a second', 12, () => false],
  ] as const) {
    const slowed = slow > 1 ? Math.round(120 / (60 / slow)) : 0; // ticks in one of its frames
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const behind: number[] = [];
    r.play(
      30,
      60,
      0.015,
      () => {
        if (r.guest.online!.hostTicks) behind.push(r.host.online!.hostTicks!.tick - r.guest.online!.hostTicks.tick);
      },
      slow,
      1,
      stands,
    );
    const usual = behind.slice(behind.length / 2).sort((a, b) => a - b)[Math.floor(behind.length / 4)];
    assert.ok(usual <= 20 + slowed / 2, `${name}: usually ${usual} ticks behind the host`);
    assert.ok(
      r.guest.online!.hostTicks!.delayTicks <= 16 + slowed,
      `${name}: a delay of ${r.guest.online!.hostTicks!.delayTicks} ticks`,
    );
    const { lateTicks } = r.host.online!.hostTicks!;
    r.play(10, 60, 0.015, () => {}, slow);
    assert.ok(
      r.host.online!.hostTicks!.lateTicks - lateTicks < 24,
      `${name}: ${r.host.online!.hostTicks!.lateTicks - lateTicks} of 1200 ticks without its keys`,
    );
  }
});

test('a tap counts at any moment, also as a match with a long lag begins or while no word comes', async () => {
  for (const [lag, quiet] of [
    [0.2, 0],
    [0.03, 0.9],
  ] as const)
    for (let tap = 0.05; tap < 1.3; tap += 0.09) {
      const r = await room();
      r.host.online!.setReady();
      r.guest.online!.setReady();
      const start = quiet ? 4 : 0,
        taps: number[] = [];
      if (start) r.play(start, 60, lag);
      let began = -1,
        at = 0,
        held = 0;
      r.hostLink.loses = (m) => m.type === 'ticks' && at >= start && at < start + quiet;
      r.play(3.5, 60, lag, () => {
        at = start + (at < start ? 0 : at - start + 1 / 60);
        const { hostTicks } = r.host.online!;
        if (hostTicks && !taps.length) {
          taps.push(0);
          const was = hostTicks.onTick;
          hostTicks.onTick = (t, a, b) => {
            was?.(t, a, b);
            const fire = b & 8;
            if (fire && !held) taps[0]++;
            held = fire;
          };
        }
        if (r.guest.online!.hostTicks && began < 0) began = at;
        r.guest.held = { ...r.guest.held, primary: began >= 0 && at >= began + tap && at < began + tap + 0.08 };
      });
      assert.deepEqual(taps, [1], `a lag of ${lag} s, no word for ${quiet} s, a tap at ${tap.toFixed(2)} s`);
    }
});

test("a match goes on at full speed though one player's screen is slow, or the link keeps stalling", async () => {
  const stalls = (at: number) => (at % 1.3 < 0.12 ? 0.15 - (at % 1.3) : 0.03); // nothing comes for 0.12 s, every 1.3 s
  let sent = 0;
  const jitter = () => 0.03 + (sent++ % 7) / 700; // (up to 10 ms more)
  for (const [name, slow, lag, slowHost = 1] of [
    ['12 frames a second', 5, jitter],
    ['15 frames a second', 4, jitter],
    ['stalls', 1, stalls],
    ['a host with 12 frames a second', 1, 0.03, 5],
    ['a host with 15 frames a second', 1, jitter, 4],
  ] as const) {
    const r = await room();
    r.host.online!.setReady();
    r.guest.online!.setReady();
    const ticks: number[] = [],
      guestTicks: number[] = [];
    r.play(
      20,
      60,
      lag,
      () => {
        ticks.push(r.host.online!.hostTicks?.tick ?? 0);
        guestTicks.push(r.guest.online!.hostTicks?.tick ?? 0);
      },
      slow,
      slowHost,
    );
    const played = (ticks.at(-1)! - ticks[ticks.length / 2]) * shipped.game.physics.timestep;
    if (slow === 1 && name !== 'stalls') {
      const still = guestTicks.filter((t, i) => i > guestTicks.length / 2 && t === guestTicks[i - 1]).length;
      assert.ok(still < 12, `${name}: ${still} of 600 frames of the guest's stood still`);
    }
    assert.ok(played > 9.85, `${name}: ${played.toFixed(2)} s of the match in 10 s`);
  }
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
