// How fast an online match plays (src/pacing.ts), without a room: a clock, and frames that go as the test says.
// The same in whole matches, over a network: test/online-session.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Pacing } from '../src/pacing.ts';

const STEP = 1 / 120, FRAME = 1 / 60;

/** A screen that plays its match by a Pacing, with `inHand` ticks of the host's word there to play as each frame begins. */
function screen(me: number) {
  const clock = { acc: 0 }, pace = new Pacing(clock);
  pace.newFight();
  return {
    clock, pace,
    /** Play a frame, and give the number of ticks in it. */
    frame(inHand = Infinity, dt = FRAME): number {
      pace.begin(dt, STEP, me, 10);
      let ticks = 0, waiting = false;
      while (pace.due(STEP)) {
        if (ticks >= inHand) { waiting = true; break; }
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
const near = (got: number, wanted: number, by: number, what: string) => assert.ok(Math.abs(got - wanted) <= by, `${what}: ${got}, not ${wanted}`);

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
  for (const [me, asleep, wanted] of [[1, 0.6, 0.6], [1, 5, 1], [-1, 0.6, 0.6], [0, 0.6, 0]]) {
    const s = screen(me);
    s.play(0.5);
    s.pace.asleep = asleep;
    near(s.frame(), (wanted + FRAME) / STEP, 1, `player ${me}, ${asleep} s asleep: ticks at once`);
    assert.equal(s.pace.asleep, 0);
  }
});

test('a guest with more ticks in hand than it needs plays them a little faster than time, once it has had them for some seconds', () => {
  for (const [inHand, spare] of [[14, 11], [3, 0]]) { // (each frame plays two of them, and one is kept)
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

test('the notice of a wait comes up after a while, and stays for as long once the match goes on', () => {
  const s = screen(0);
  s.play(0.4, 0);
  assert.equal(s.pace.waitShown, 0);
  s.play(0.2, 0);
  assert.ok(s.pace.waitShown > 0);
  s.play(0.4);
  assert.ok(s.pace.waitShown > 0);
  s.play(0.2);
  assert.equal(s.pace.waitShown, 0);
  s.pace.standStill(FRAME, 0.5); // a guest who is known to be gone: at once
  assert.ok(s.pace.waitShown > 0);
  s.pace.goOn();
  assert.deepEqual([s.pace.stalled, s.pace.waitShown], [0, 0]);
});
