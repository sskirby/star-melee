// How fast an online match plays on one screen, frame by frame: what its clock owes when the other side's word is late,
// how it wins that back after a stall or a page that stood still, and how a guest comes to have just enough ticks in
// hand. The session's fight (online-fight.ts) plays the ticks and says how each frame went; nothing here knows of messages or players.
//
// The host's clock sets the time (`me` 0). A guest (1 and up) or spectator (below 0) plays what the host has told it of.

import { KeyTiming } from './host-ticks.ts';
import { drain } from '../maths/curves.ts';
import { clamp } from '../maths/util.ts';
import { HOST, type PlayerNumber } from '../config/players.ts';

/** With no tick to play for this long, a match is stalled, rather than playing each only just in time (dropOwed). */
const STALL_SECONDS = 0.1;
/** With more than this share of frames waiting for the host's word, ships move unevenly: our clock is a little too early (dropOwed). */
const LATE_SHARE = 0.02;

/** A screen whose frames take longer than this many seconds is a slow one (dropOwed). */
const SLOW_FRAME = 1 / 40;

/** The most seconds that a match waiting for the other side owes, to be played at once when their word comes. */
const OWED_SECONDS = 0.25;
/** With this many more ticks in hand than usual all through a second, we have fallen behind (takeUpSlack). */
const SLIP_TICKS = 5;
/** Being held up is an exception, not how this network or page always is, if it hasn't happened for this long. */
const CALM_SECONDS = 10;
/** The most seconds that our own page stood still for that we make up for. */
const MISSED_SECONDS = 1;

/** A screen that needs more ticks in hand, or fewer, gets there by playing at most this much slower or faster than time: too little to notice. */
const MOST_HURRY = 0.1;
/** ...once it has had them for this many seconds, so that a network's now and then bad second is still allowed for. */
const SPARE_SECONDS = 5;

/** The match's own clock (OnlineGame): the seconds it has yet to play. */
export interface Clock {
  acc: number;
}

export class Pacing {
  /** Guest: how our keys have fared in this match. */
  timing = new KeyTiming();
  /** Seconds that our own page stood still for since the last frame, beyond what the frame plays (Game.frame). */
  asleep = 0;
  /** Seconds spent waiting on the other side mid-match, since the last tick played. */
  stalled = 0;
  /**
   * Seconds of play until the wait on the other side counts as over; 0 when it isn't shown (MatchFlow.netWaiting).
   * Play that comes in bursts, as when their page is slowed down in a hidden tab, is one long wait,
   * not one after another, or the engines and the notice would come and go with each.
   */
  waitShown = 0;

  readonly #clock: Clock;
  #owed = nothingOwed();
  /** Whether our page stood still before the last frame, too. */
  #slept = false;
  /** The last time it did was only for once. (If every frame is that long, our keys need the time.) */
  #hiccup = false;
  /** Those of the seconds asleep that we have yet to make up for: the host played on, so a guest or spectator plays them at once. */
  #missed = 0;
  /** Guest: seconds since we last stood still for longer than we catch up on by ourselves (OWED_SECONDS)... */
  #sinceStall = Infinity;
  /** ...and whether it was the first time in a while, and is still to be made up for (takeUpSlack). */
  #stallToMakeUp = false;
  /** How much faster than time (or slower: below 0) we play for the moment (dropOwed, takeUpSlack). */
  #hurry = 0;
  /** Guest: the fewest ticks it had in hand in each of the last seconds. */
  #spares: number[] = [];
  /** As this frame began: the seconds our page had stood still for, and those we already owed. */
  #began = { asleep: 0, owed: 0 };

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /** Another match begins: how our keys fared in the last one says nothing. */
  newMatch(): void {
    this.timing = new KeyTiming();
  }

  /** A fight begins, or goes on from where the host says it is. */
  newFight(): void {
    this.goOn();
    this.#hurry = this.#missed = this.asleep = 0;
    this.#owed = nothingOwed();
    this.#spares = [];
    this.#sinceStall = Infinity;
    this.#stallToMakeUp = false;
  }

  /** The wait for the other side is over. */
  goOn(): void {
    this.stalled = this.waitShown = 0;
  }

  /** A frame of `dt` seconds in which the match waits for a guest who is lost. */
  standStill(dt: number, notice: number): void {
    this.stalled += dt;
    this.waitShown = Math.max(notice, dt);
  }

  /** A frame of `dt` seconds begins, in a match of ticks of `step` seconds. `window`: the seconds a guest's delay goes by. Gives the seconds our page stood still for before it. */
  begin(dt: number, step: number, me: PlayerNumber, window: number): number {
    const clock = this.#clock,
      { asleep } = this;
    this.#began = { asleep, owed: clock.acc + this.#missed };
    // Don't bank more than this while waiting, or we'd fast-forward in a burst.
    clock.acc = Math.min(clock.acc + dt, OWED_SECONDS);
    this.#missed = me === HOST ? 0 : Math.min(this.#missed + asleep, MISSED_SECONDS);
    this.asleep = 0;
    if (asleep) this.#hiccup = !this.#slept;
    this.#slept = asleep > 0;
    this.#noteHoldUps(dt, asleep);
    this.#dropOwed(step, dt, me, window);
    clock.acc += dt * this.#hurry;
    return asleep;
  }

  /** Note if we stand still for longer than we catch up on by ourselves, and whether that is an exception, to make up for (#stallToMakeUp). */
  #noteHoldUps(dt: number, asleep: number): void {
    if (Math.max(this.stalled, asleep + dt) >= OWED_SECONDS) {
      if (this.#sinceStall > CALM_SECONDS) this.#stallToMakeUp = true;
      else if (this.#sinceStall > 1) this.#stallToMakeUp = false; // (sooner, it is still the same one)
      this.#sinceStall = 0;
    } else {
      this.#sinceStall += dt;
      if (this.#sinceStall > SPARE_SECONDS) this.#stallToMakeUp = false;
    }
  }

  /** Is there time for another tick in this frame? */
  due(step: number): boolean {
    return this.#clock.acc >= step || this.#missed >= step;
  }

  /** The next tick is about to be played, if the other side's keys are there. */
  beforeTick(step: number): void {
    this.timing.catchingUp = this.#hiccup && this.#missed >= step;
  }

  /** It was: that much less to play. */
  afterTick(step: number): void {
    if (this.#missed >= step) this.#missed -= step;
    else this.#clock.acc = Math.max(0, this.#clock.acc - step);
  }

  /** The frame has played `ticks`, and there are `backlog` more in hand. `waiting`: it had time for more, but the other side's word is late. */
  end(dt: number, step: number, ticks: number, backlog: number, waiting: boolean): void {
    const { acc } = this.#clock,
      { asleep, owed } = this.#began,
      o = this.#owed;
    // Our clock is the tick we are at and what we still owe. Where it did not go on by the time that went by, our keys go out later or sooner.
    this.timing.behind += (dt + asleep + owed - acc - this.#missed) / step - ticks;
    this.timing.owing = acc / step;
    this.timing.catchingUp = false;
    if (waiting) this.#missed = drain(this.#missed, dt); // the host stood still too, or it would have been told by now
    o.spare = Math.min(o.spare, backlog);
    o.least = Math.min(o.least, acc);
    o.frames++;
    if (waiting) o.waits.push(acc);
  }

  /** ...and whether the match stood still all through it. */
  stood(still: boolean, dt: number): void {
    this.stalled = still ? this.stalled + dt : 0;
  }

  /** Show that we wait once we have for `notice` seconds, and for a while after. */
  showWait(dt: number, notice: number): void {
    if (this.stalled > notice) this.waitShown = Math.max(notice, dt);
    else if (!this.stalled) this.waitShown = drain(this.waitShown, dt);
  }

  /**
   * Time spent waiting for keys is owed, and played as soon as they come. But where every tick waits, as on a host that
   * began a moment before its guest, what is owed is never won back: we would play each tick the moment its keys came,
   * and ships would move as unevenly as the network. So once a second we let go of what we have owed all through it, and
   * our clock runs that far behind the other side's from then on. (What a stall or a slow frame cost is won back within
   * the second.) If ticks still come too late now and then, we play a little slower until we have enough in hand.
   * A slow screen lets go of nothing: it cannot show smooth motion, and its keys would only reach the other side later still.
   */
  #dropOwed(step: number, dt: number, me: PlayerNumber, window: number): void {
    const o = this.#owed;
    // Nothing has come for a while: that is a stall, and what is owed for it is played once it ends.
    if (this.stalled > STALL_SECONDS) {
      this.#owed = nothingOwed();
      this.#hurry = 0;
      return;
    }
    o.seconds += dt;
    if (o.seconds < 1) return;
    this.#hurry = 0;
    if (me > HOST) this.#takeUpSlack(step, window);
    const slowScreen = o.seconds > o.frames * SLOW_FRAME;
    if (!slowScreen) {
      if (o.least >= step) this.#clock.acc -= o.least;
      else this.#slowDownIfLate();
    }
    this.#owed = nothingOwed();
  }

  /** Play a little slower if more than a few of the last second's frames waited for the host's word. */
  #slowDownIfLate(): void {
    const { waits, frames } = this.#owed,
      late = waits.sort((a, b) => b - a)[Math.floor(frames * LATE_SHARE)] ?? 0;
    if (late) this.#hurry = -Math.min(late, MOST_HURRY);
  }

  /**
   * Guest, once a second: what we had in hand all through it was more than we needed, and every tick of it shows the
   * host's fight that much later. Play a little faster until it is gone. (dropOwed is what gets us more.) But if we
   * have just been held up, by the network or our page, and it is far more than in any of the seconds before, we make up
   * for that at once. (Not if it happens again and again: then what we have in hand carries us over the next time.)
   */
  #takeUpSlack(step: number, window: number): void {
    this.timing.secondOver(Math.max(1, window));
    const { spare, seconds, frames } = this.#owed,
      slip = this.#spares.length ? spare - Math.max(...this.#spares) : 0;
    // (On a slow screen it goes up and down by as much as a frame.)
    if (this.#stallToMakeUp && slip >= Math.max(SLIP_TICKS, seconds / frames / step)) {
      this.#missed = Math.min(slip * step, MISSED_SECONDS);
      this.#hiccup = true;
      return;
    }
    this.#spares.push(spare);
    if (this.#spares.length > SPARE_SECONDS) this.#spares.shift();
    if (this.#spares.length < SPARE_SECONDS) return;
    this.#hurry = clamp((Math.min(...this.#spares) - 1) * step, 0, MOST_HURRY);
    this.#spares = this.#spares.map((spare) => spare - this.#hurry / step); // they are from before
  }
}

/** What dropOwed looks at, over the last second: its frames, the time left over after each that waited for the host's word, the least left over after any, and the fewest ticks still in hand (takeUpSlack). */
const nothingOwed = () => ({ seconds: 0, frames: 0, waits: [] as number[], least: Infinity, spare: Infinity });
