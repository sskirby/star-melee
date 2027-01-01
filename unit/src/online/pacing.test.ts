// How fast an online match plays (src/online/pacing.ts), without a room: a clock, and frames that go as the test says.
// The same in whole matches, over a network: unit/src/online/online.lag.test.ts.
import '../../support/chance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pacing } from '../../../src/online/pacing.ts';

const STEP = 1 / 120,
  FRAME = 1 / 60;

/** A screen that plays its match by a Pacing, with `inHand` ticks of the host's word there to play as each frame begins. */
function screen(me: number) {
  const clock = { acc: 0 },
    pace = new Pacing(clock);
  pace.newFight();
  return {
    clock,
    pace,
    /** Play a frame, and give the number of ticks in it. */
    frame(inHand = Infinity, dt = FRAME): number {
      pace.begin(dt, STEP, me, 10);
      let ticks = 0,
        waiting = false;
      while (pace.due(STEP)) {
        if (ticks >= inHand) {
          waiting = true;
          break;
        }
        pace.beforeTick(STEP);
        pace.afterTick(STEP);
        ticks++;
      }
      pace.end(dt, STEP, ticks, inHand - ticks, waiting);
      pace.stood(waiting && !ticks, dt);
      pace.showWait(dt, 0.5);
      return ticks;
    },
    /** ...or as many as last for so many seconds. */
    play(seconds: number, inHand?: number): number {
      let ticks = 0;
      for (let i = 0; i < Math.round(seconds / FRAME); i++) ticks += this.frame(inHand);
      return ticks;
    },
  };
}
const near = (got: number, wanted: number, by: number, what: string) =>
  assert.ok(Math.abs(got - wanted) <= by, `${what}: ${got}, not ${wanted}`);

test('after a stall a match wins back a quarter of a second at most', () => {
  const s = screen(0);
  s.play(1);
  assert.equal(s.play(2, 0), 0);
  near(s.pace.stalled, 2, 0.05, 'seconds stalled');
  near(s.frame(), 0.25 / STEP, 1, 'ticks at once');
  assert.equal(s.pace.stalled, 0);
  near(s.play(1), 1 / STEP, 1, 'ticks in the next second');
});

test('a guest or spectator makes up for the time its own page stood still, up to a second, and the host does not', () => {
  for (const [me, asleep, wanted] of [
    [1, 0.6, 0.6],
    [1, 5, 1],
    [-1, 0.6, 0.6],
    [0, 0.6, 0],
  ]) {
    const s = screen(me);
    s.play(0.5);
    s.pace.asleep = asleep;
    near(s.frame(), (wanted + FRAME) / STEP, 1, `player ${me}, ${asleep} s asleep: ticks at once`);
    assert.equal(s.pace.asleep, 0);
  }
});

test('a guest with more ticks in hand than it needs plays them a little faster than time, once it has had them for some seconds', () => {
  for (const [inHand, spare] of [
    [14, 11],
    [3, 0],
  ]) {
    // (each frame plays two of them, and one is kept)
    const s = screen(1);
    near(s.play(4.9, inHand), 4.9 / STEP, 1, `${inHand} in hand: ticks before that`);
    near(s.play(3, inHand), 3 / STEP + spare, 1.5, `${inHand} in hand: ticks from then on`);
  }
});

test('where every tick has to wait, the clock lets go of what it owes, instead of never winning it back', () => {
  const s = screen(0);
  s.frame(0, 0.05); // the guest begins a moment later
  for (let i = 0; i < 50; i++) s.frame(2);
  assert.ok(s.clock.acc > 0.04, `${s.clock.acc} s owed`);
  for (let i = 0; i < 20; i++) s.frame(2);
  assert.ok(s.clock.acc < STEP, `${s.clock.acc} s owed`);
});

test('the notice of a wait comes up after a while', () => {
  const s = screen(0);
  s.play(0.4, 0);
  assert.equal(s.pace.waitShown, 0);
  s.play(0.2, 0);
  assert.ok(s.pace.waitShown > 0);
});

/** A screen whose notice of a wait is up, and whose match has just gone on. */
function goneOn() {
  const s = screen(0);
  s.play(0.6, 0);
  s.play(0.4);
  return s;
}

test('the notice of a wait stays for as long as it took to come up once the match goes on', () => {
  const s = goneOn();
  assert.ok(s.pace.waitShown > 0);
  s.play(0.2);
  assert.equal(s.pace.waitShown, 0);
});

test('a wait for a guest who is known to be gone is noticed at once', () => {
  const s = screen(0);
  s.pace.standStill(FRAME, 0.5);
  assert.ok(s.pace.waitShown > 0);
});

test('going on drops the wait and its notice', () => {
  const s = screen(0);
  s.play(0.6, 0);
  s.pace.goOn();
  assert.deepEqual([s.pace.stalled, s.pace.waitShown], [0, 0]);
});

/** A guest's screen, and a host whose word on its ticks comes evenly, but for seconds of silence with all of it at their end. */
function guest(me = 1) {
  const s = screen(me);
  let told = 4,
    held = 0;
  return {
    ...s,
    /** The host is this many ticks further ahead from now on. */
    ahead(ticks: number): void {
      told += ticks;
    },
    /** Play for so many seconds, `silent` or not, and give the ticks then in hand. `asleep`: our page stands still for that long first. */
    play(seconds: number, { silent = false, asleep = 0 } = {}): number {
      s.pace.asleep = asleep;
      held += asleep / STEP;
      for (let i = 0; i < Math.round(seconds / FRAME); i++) {
        held += FRAME / STEP;
        if (!silent) {
          told += held;
          held = 0;
        }
        told -= s.frame(Math.floor(told + 1e-6));
      }
      return told;
    },
  };
}

for (const [name, holdUp] of [
  ['the network', (g: ReturnType<typeof guest>) => g.play(0.8, { silent: true })],
  ['its own page', (g: ReturnType<typeof guest>) => g.play(FRAME, { asleep: 1.6 })],
] as const) {
  /** A guest that was held up once, and has played on for three seconds. `usual`: the ticks it had in hand before. */
  const heldUp = () => {
    const g = guest(),
      usual = g.play(12);
    holdUp(g);
    return { g, usual, after: g.play(3) };
  };

  test(`a guest held up once by ${name} makes up for it at once`, () => {
    const { usual, after } = heldUp();
    near(after, usual, 3, 'ticks in hand');
  });

  test(`a guest held up again soon by ${name} keeps what it has in hand`, () => {
    const { g, usual } = heldUp();
    holdUp(g);
    const again = g.play(3);
    assert.ok(again > usual + 15, `${again} ticks in hand, ${usual} before`);
  });

  test(`a guest held up again by ${name} long after makes up for it at once again`, () => {
    const { g, usual } = heldUp();
    holdUp(g);
    g.play(3);
    g.play(20);
    holdUp(g);
    near(g.play(3), usual, 3, 'ticks in hand');
  });
}

test('ticks that pile up long after the last hold-up are played a little faster than time, not at once', () => {
  const g = guest(),
    usual = g.play(12);
  g.play(0.8, { silent: true });
  g.play(12);
  g.ahead(12);
  let before = usual + 12;
  for (let half = 1; half <= 25; half++) {
    const now = g.play(0.5);
    assert.ok(now > before - 9, `${before} ticks in hand, and ${now} half a second later`); // (a tenth of 60, and up to a frame's)
    before = now;
  }
  near(before, usual, 3, 'ticks in hand later');
});

test('a screen of few frames a second goes on owing what its last frame could not play, and a fast one lets go of it', () => {
  for (const [dt, keeps] of [
    [1 / 20, true],
    [1 / 60, false],
  ] as const) {
    const s = screen(0),
      ticks = Math.round(dt / STEP);
    s.frame(0, dt);
    for (let i = 0; i < 3 / dt; i++) s.frame(ticks, dt);
    assert.equal(s.clock.acc > dt - STEP, keeps, `${1 / dt} frames a second: ${s.clock.acc} s owed`);
  }
});

test('a new fight goes as if there had been none before, however the last one ended', () => {
  const before: [string, (g: ReturnType<typeof guest>) => void][] = [
    [
      'stalled',
      (g) => {
        g.play(0.8, { silent: true });
      },
    ],
    [
      'asleep',
      (g) => {
        g.pace.asleep = 0.9;
        g.pace.begin(FRAME, STEP, 1, 10);
      },
    ], // it ended before the frame's first tick
    [
      'just asleep',
      (g) => {
        g.pace.asleep = 0.9;
      },
    ],
    [
      'with ticks to spare',
      (g) => {
        g.play(1, { asleep: 0 });
        for (let i = 0; i < 290; i++) g.frame(20);
      },
    ],
    [
      'in a hurry',
      (g) => {
        for (let i = 0; i < 330; i++) g.frame(20);
      },
    ],
    [
      'halfway through a second',
      (g) => {
        g.play(1.5);
      },
    ],
    [
      'soon after a stall',
      (g) => {
        g.play(0.8, { silent: true });
        g.play(2);
      },
    ],
  ];
  for (const [name, last] of before)
    for (const inHand of [2, 9, 20]) {
      const old = guest(),
        fresh = guest();
      last(old);
      old.clock.acc = 0; // (as MatchFlow does)
      old.pace.newFight();
      old.pace.newMatch();
      for (const [i, what] of Array.from({ length: 700 }, (_, i) => [
        i,
        i > 200 && i < 240 ? 0 : i === 240 ? 90 : inHand,
      ])) {
        const seen = [old, fresh].map((g) => [
          g.frame(what),
          g.clock.acc,
          g.pace.stalled,
          g.pace.waitShown,
          g.pace.timing.behind,
        ]);
        assert.deepEqual(
          seen[0],
          seen[1],
          `the last ended ${name}; ${inHand} ticks in hand, frame ${i}: ticks, owed, stalled, notice, behind`,
        );
      }
    }
});

test('a new match forgets how our keys fared in the last one, and a new fight of the same match does not', () => {
  const { pace } = screen(1);
  pace.timing.add(50, 0);
  pace.timing.secondOver(10);
  pace.newFight();
  assert.equal(pace.timing.needed, 50);
  pace.newMatch();
  assert.equal(pace.timing.needed, null);
});
