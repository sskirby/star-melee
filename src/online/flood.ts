// How much of this page's time the other browser may take up: how many messages it may
// send (answering one can be real work, as a start builds a world and a resync sends one
// back), and how long its messages, rules and world may keep the page busy. No game that
// plays at full speed comes near either.

import type { NetMessage } from './protocol.ts';

type MessageType = NetMessage['type'];

/** Saved up at most, and earned back each second. */
const ALLOWANCE = 200;
const PER_SECOND = 40;

/** What a message costs, if not 1. Those sent every frame, or that take next to nothing to read, are free. */
const COST: Partial<Record<MessageType, number>> = {
  in: 0,
  ticks: 0,
  feed: 0,
  hash: 0,
  ping: 0.1,
  pong: 0.1,
  snap: 0, // HostTicks limits the time they take
  view: 0.2,
  pick: 0.5, // many a second while keys are held in the picker
  resync: 2,
  start: 10,
  match: 10,
  tweaks: 10,
};

/** The allowance of one connection. */
export class FloodGuard {
  #left = ALLOWANCE;
  #at = -Infinity;

  /** A message of this type came at `now` (milliseconds). False if that is more than any game would send. */
  allows(type: MessageType, now: number): boolean {
    this.#left = Math.min(ALLOWANCE, this.#left + ((now - this.#at) / 1000) * PER_SECOND);
    this.#at = now;
    this.#left -= COST[type] ?? 1;
    return this.#left >= 0;
  }
}

/** Milliseconds of work saved up at most, and the share of the time that is earned back. */
const WORK_MS = 3000;
const WORK_SHARE = 0.75;

/** The online game took up more than that. */
export class TooSlowError extends Error {}

/** The time one online game may take up. */
export class WorkBudget {
  #left = WORK_MS;
  /** Earned up to here, and counted up to here. */
  #earned = -Infinity;
  #counted = 0;

  /** Do part of that work. Throws once it has taken too long, which a long part finds out sooner by calling `check` as it goes. */
  run<T>(part: () => T): T {
    const began = performance.now();
    this.#left = Math.min(WORK_MS, this.#left + (began - this.#earned) * WORK_SHARE);
    this.#earned = this.#counted = began;
    const done = part();
    this.check();
    return done;
  }

  /** Count the time since the last look. */
  check(): void {
    const now = performance.now();
    this.#left -= now - this.#counted;
    this.#counted = now;
    if (this.#left < 0) throw new TooSlowError('an online game that takes up too much time');
  }
}
