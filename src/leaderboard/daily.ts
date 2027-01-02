// The daily run, as the game sees it: what everyone flies today, and the lists of the last days. The leaderboard's
// service draws the runs and says which day it is (services/leaderboard/cloudflare/worker.ts), so a player's clock may be wrong.

import { firstKept, withShipsOfNow, type DayRun } from './day.ts';
import {
  areIds,
  askService,
  dayAddress,
  saidIn,
  ServiceTrouble,
  shownRuns,
  TroubleReports,
  whole,
} from './leaderboard.ts';
import type { ShownRun } from './sent-run.ts';

/** What the service says of a day: `run` is null if nobody flew then. */
export interface DayList {
  run: DayRun | null;
  runs: readonly ShownRun[];
}

/** How long to wait before asking for today's run again, by how often it failed: a menu may stay open for days. */
const RETRY_MS = [10_000, 60_000, 300_000, 600_000];

/** The service's answer, checked. Throws if it makes no sense. */
export function readDay(answer: unknown, two = false): DayList & { today: number; left: number } {
  const { today, left, run } = (answer ?? {}) as { today?: unknown; left?: unknown; run?: Partial<DayRun> | null };
  if (!whole(today) || !whole(left) || run === undefined) throw new Error('No day');
  if (run && !isDayRun(run)) throw new Error('No run of the day');
  // (A service from before there were days for two gives the run of one. That is mended within minutes, as both come with the same release.)
  if (two && run && !run.partner) throw new ServiceTrouble('No run for two');
  return { today, left, run: run && withShipsOfNow(run as DayRun), runs: shownRuns(answer) };
}

/** Has it all that a day's run is made of? */
const isDayRun = (run: Partial<DayRun>): boolean =>
  whole(run.day) &&
  whole(run.seed) &&
  typeof run.ship === 'string' &&
  areIds(run.opponents) &&
  run.opponents.length > 0 &&
  (run.partner === undefined || typeof run.partner === 'string');

export class Daily {
  /** The day it is, as far as the service has said. */
  today: number | null = null;
  /** When it is over, by this device's clock. */
  ends = 0;
  /** The days that were loaded. */
  private readonly days = new Map<number, DayList>();
  /** The day whose list is looked at: null for today's. */
  private looking: number | null = null;
  /** What is being loaded. */
  private underWay: { day: number | null } | null = null;
  /** The days whose last try to load failed (null: today's). */
  private readonly failed = new Set<number | null>();
  /** So many tries failed since the last that didn't, and no other is made by itself before this time. */
  private failures = 0;
  private waitUntil = 0;
  private readonly troubles = new TroubleReports();
  private readonly changed: () => void;
  /** Done before a list is seen. */
  private readonly prepare: (today: number) => Promise<void>;

  /** The days of runs of two, which are others than those of one. */
  private readonly two: boolean;

  constructor(changed: () => void, prepare: (today: number) => Promise<void>, { two = false }: { two?: boolean } = {}) {
    this.two = two;
    this.changed = changed;
    this.prepare = prepare;
  }

  get loading(): boolean {
    return !!this.underWay;
  }
  /** What everyone flies now. Null until it is known, and again once the day is over. */
  get run(): DayRun | null {
    return this.today !== null && Date.now() < this.ends ? (this.days.get(this.today)?.run ?? null) : null;
  }
  /** Today's run couldn't be loaded the last time. */
  get down(): boolean {
    return this.failed.has(null);
  }
  /** Nor could the list on show. */
  get listDown(): boolean {
    return this.failed.has(this.looking);
  }
  /** The day on show. */
  get day(): number | null {
    return this.looking ?? this.today;
  }
  /** Its list, once it is loaded. */
  get list(): DayList | null {
    return this.day === null ? null : (this.days.get(this.day) ?? null);
  }
  /** Is there a day to go to, this many days on? */
  has(step: number): boolean {
    return (
      this.day !== null &&
      this.today !== null &&
      this.day + step <= this.today &&
      this.day + step >= firstKept(this.today)
    );
  }

  /** Look at the list so many days on. */
  go(step: number): void {
    if (!this.has(step)) return;
    const day = this.day! + step;
    this.looking = day === this.today ? null : day;
    this.failed.delete(this.looking); // (that was some time ago)
    this.changed(); // (nothing may be left to load)
    void this.load();
  }

  /** Today's run is on screen: when the day is over, see what the next one brings. */
  keepUp(): void {
    if (!this.run && !this.underWay && Date.now() >= this.waitUntil) void this.load({ day: null });
  }

  /** Load the day on show, or this one (null: today), again if it is there already. `cache`: whether one that the browser has kept will do. */
  async load({ cache, day = this.looking }: { cache?: RequestCache; day?: number | null } = {}): Promise<void> {
    const mine = { day };
    if (this.underWay && this.underWay.day === mine.day) return;
    this.underWay = mine;
    await null; // the screen that asks is still being drawn
    this.changed();
    let failed = false,
      answered = false;
    try {
      const { res, text } = await askService(dayAddress(mine.day, this.two), cache);
      answered = true;
      if (res.status === 400 && mine.day !== null) {
        // that day has just gone
        if (this.underWay !== mine) return;
        this.underWay = null;
        await this.loadToday();
        return;
      }
      const said = readDay(saidIn(res, text), this.two);
      await this.prepare(said.today);
      this.keepAnswer(mine, said);
    } catch (e) {
      failed = true;
      this.troubles.report("The daily run can't be loaded", 'The daily run could not be reached', e, answered);
    }
    if (!failed) this.failed.delete(mine.day);
    if (this.underWay !== mine) {
      this.changed();
      return;
    } // the player went on to another day (but today's run may be known now)
    this.underWay = null;
    if (failed) this.backOff(mine.day);
    else this.failures = 0;
    this.changed();
  }

  /** Keep the list that was asked for as `asked`, and from the answer what day it is. */
  private keepAnswer(asked: { day: number | null }, { today, left, run, runs }: ReturnType<typeof readDay>): void {
    this.days.set(asked.day ?? today, { run, runs });
    // (An answer about another day may be older than the one that said when today ends.)
    if (this.today !== null && today < this.today) return;
    if (this.underWay === asked && asked.day === null && today !== this.today) this.looking = null; // a new day has begun
    this.today = today;
    this.ends = Date.now() + left;
  }

  /** This day's list couldn't be loaded: the longer it goes on, the longer until the next try by itself. */
  private backOff(day: number | null): void {
    this.failed.add(day);
    this.waitUntil = Date.now() + RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)];
  }

  /** On to today's run and list, which may be of a new day. */
  async loadToday(): Promise<void> {
    this.looking = null;
    await this.load();
  }

  /** Runs were deleted or renamed, so every list may have changed. */
  async reload(): Promise<void> {
    if (this.today === null) return;
    for (const day of [...this.days.keys()]) if (day !== this.day && day !== this.today) this.days.delete(day);
    await this.load({ cache: 'reload' });
  }
}
