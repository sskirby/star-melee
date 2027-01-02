// How fast an online match plays (src/online/pacing.ts), without a room: a clock, and frames that go as the test says.
// The same in whole matches, over a network: unit/src/online/online.lag.test.ts.
import '../../support/chance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pacing } from '../../../src/online/pacing.ts';
import { HOST, PLAYER_2, type PlayerNumber, SPECTATOR } from '../../../src/config/players.ts';

const STEP = 1 / 120,
  FRAME = 1 / 60;

/** A screen that plays its match by a Pacing, with `inHand` ticks of the host's word there to play as each frame begins. */
function screen(me: PlayerNumber) {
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
    /** ...or `count` of them, */
    frames(count: number, inHand?: number, dt?: number): number {
      let ticks = 0;
      for (let i = 0; i < count; i++) ticks += this.frame(inHand, dt);
      return ticks;
    },
    /** ...or as many as last for so many seconds. */
    play(seconds: number, inHand?: number): number {
      return this.frames(Math.round(seconds / FRAME), inHand);
    },
  };
}
/** Like `near` of unit/support/helpers.ts, but as far off as `by` still counts. */
const within = (got: number, wanted: number, by: number, what: string) =>
  assert.ok(Math.abs(got - wanted) <= by, `${what}: ${got}, not ${wanted}`);

test('after a stall a match wins back a quarter of a second at most', () => {
  const s = screen(HOST);
  s.play(1);
  assert.equal(s.play(2, 0), 0);
  within(s.pace.stalled, 2, 0.05, 'seconds stalled');
  within(s.frame(), 0.25 / STEP, 1, 'ticks at once');
  assert.equal(s.pace.stalled, 0);
  within(s.play(1), 1 / STEP, 1, 'ticks in the next second');
});

test('a guest or spectator makes up for the time its own page stood still, up to a second, and the host does not', () => {
  for (const [me, asleep, wanted] of [
    [PLAYER_2, 0.6, 0.6],
    [PLAYER_2, 5, 1],
    [SPECTATOR, 0.6, 0.6],
    [HOST, 0.6, 0],
  ] as const) {
    const s = screen(me);
    s.play(0.5);
    s.pace.asleep = asleep;
    within(s.frame(), (wanted + FRAME) / STEP, 1, `player ${me}, ${asleep} s asleep: ticks at once`);
    assert.equal(s.pace.asleep, 0);
  }
});

test('a guest with more ticks in hand than it needs plays them a little faster than time, once it has had them for some seconds', () => {
  for (const [inHand, spare] of [
    [14, 11],
    [3, 0],
  ]) {
    // (each frame plays two of them, and one is kept)
    const s = screen(PLAYER_2);
    within(s.play(4.9, inHand), 4.9 / STEP, 1, `${inHand} in hand: ticks before that`);
    within(s.play(3, inHand), 3 / STEP + spare, 1.5, `${inHand} in hand: ticks from then on`);
  }
});

test('where every tick has to wait, the clock lets go of what it owes, instead of never winning it back', () => {
  const s = screen(HOST);
  s.frame(0, 0.05); // the guest begins a moment later
  s.frames(50, 2);
  assert.ok(s.clock.acc > 0.04, `${s.clock.acc} s owed`);
  s.frames(20, 2);
  assert.ok(s.clock.acc < STEP, `${s.clock.acc} s owed`);
});

test('the notice of a wait comes up after a while', () => {
  const s = screen(HOST);
  s.play(0.4, 0);
  assert.equal(s.pace.waitShown, 0);
  s.play(0.2, 0);
  assert.ok(s.pace.waitShown > 0);
});

/** A screen whose notice of a wait is up, and whose match has just gone on. */
function goneOn() {
  const s = screen(HOST);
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
  const s = screen(HOST);
  s.pace.standStill(FRAME, 0.5);
  assert.ok(s.pace.waitShown > 0);
});

test('going on drops the wait and its notice', () => {
  const s = screen(HOST);
  s.play(0.6, 0);
  s.pace.goOn();
  assert.deepEqual([s.pace.stalled, s.pace.waitShown], [0, 0]);
});

/** A guest's screen, and a host whose word on its ticks comes evenly, but for seconds of silence with all of it at their end. */
function guest(me = PLAYER_2) {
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
    within(after, usual, 3, 'ticks in hand');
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
    within(g.play(3), usual, 3, 'ticks in hand');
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
  within(before, usual, 3, 'ticks in hand later');
});

test('a screen of few frames a second goes on owing what its last frame could not play, and a fast one lets go of it', () => {
  for (const [dt, keeps] of [
    [1 / 20, true],
    [1 / 60, false],
  ] as const) {
    const s = screen(HOST),
      ticks = Math.round(dt / STEP);
    s.frame(0, dt);
    s.frames(3 / dt, ticks, dt);
    assert.equal(s.clock.acc > dt - STEP, keeps, `${1 / dt} frames a second: ${s.clock.acc} s owed`);
  }
});

/** Ways in which a fight can end for a guest's screen. */
const ENDINGS: [string, (g: ReturnType<typeof guest>) => void][] = [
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
      g.pace.begin(FRAME, STEP, PLAYER_2, 10);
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
      g.frames(290, 20);
    },
  ],
  [
    'in a hurry',
    (g) => {
      g.frames(330, 20);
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

/** The ticks in hand at each frame of a fight: `usual`, but for a silence of a while, with all of its word at its end. */
const inHandByFrame = (usual: number) => [
  ...Array(201).fill(usual),
  ...Array(39).fill(0),
  90,
  ...Array(459).fill(usual),
];

/** What there is to see of a screen after a frame with this many ticks in hand: ticks, owed, stalled, notice, behind. */
const seenAfterFrame = (g: ReturnType<typeof guest>, inHand: number) => [
  g.frame(inHand),
  g.clock.acc,
  g.pace.stalled,
  g.pace.waitShown,
  g.pace.timing.behind,
];

/** A new fight and match on this screen, as MatchFlow begins them. */
function beginAnew(g: ReturnType<typeof guest>): void {
  g.clock.acc = 0;
  g.pace.newFight();
  g.pace.newMatch();
}

test('a new fight goes as if there had been none before, however the last one ended', () => {
  for (const [name, last] of ENDINGS)
    for (const usual of [2, 9, 20]) {
      const old = guest(),
        fresh = guest();
      last(old);
      beginAnew(old);
      for (const [i, inHand] of inHandByFrame(usual).entries())
        assert.deepEqual(
          seenAfterFrame(old, inHand),
          seenAfterFrame(fresh, inHand),
          `the last ended ${name}; ${usual} ticks in hand, frame ${i}: ticks, owed, stalled, notice, behind`,
        );
    }
});

test('a new match forgets how our keys fared in the last one, and a new fight of the same match does not', () => {
  const { pace } = screen(PLAYER_2);
  pace.timing.add(50, 0);
  pace.timing.secondOver(10);
  pace.newFight();
  assert.equal(pace.timing.needed, 50);
  pace.newMatch();
  assert.equal(pace.timing.needed, null);
});
