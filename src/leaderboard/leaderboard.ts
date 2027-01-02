// The shared gauntlet leaderboard, as the game sees it: the list of each season, and how sending a run to it goes. The service
// it asks is services/leaderboard/cloudflare/worker.ts. The game goes on as ever if that can't be reached: a run that was sent is
// kept (src/leaderboard/unsent-runs.ts) and tried again, on later visits too, until it has arrived. The player can delete all
// they sent from this browser, with the secrets it kept of them (src/leaderboard/sent-runs.ts).

import {
  hashOf,
  MARK_LENGTH,
  MAX_DELETED,
  namesOf,
  SEASON,
  type Refusal,
  type SentRun,
  type ShownRun,
} from './sent-run.ts';
import { withShipIdsOfNow } from '../config/old-ship-ids.ts';
import { BALANCE, RELEASE } from '../browser/release.ts';
import { firstKept } from './day.ts';
import { KeptRuns } from './kept-runs.ts';
import { namesIn, SentRuns, type SecretOfRun } from './sent-runs.ts';
import { countEvent, reportError, reportPlayerProblem } from '../telemetry/telemetry.ts';
import { sameRun, UnsentRuns, type Over, type UnsentRun } from './unsent-runs.ts';

/** Where the service is: its name in services/leaderboard/cloudflare/wrangler.json, at the account's address. */
export const LEADERBOARD_URL = 'https://star-melee-leaderboard.sskirby-melee.workers.dev/runs';
/** How long to wait for an answer. */
const GIVE_UP_MS = 15_000;
/** How long to wait before going through the unsent runs again, by how often that was done since the last run was sent. */
const RETRY_MS = [10_000, 60_000, 60_000, 300_000];
/** The same after a refusal for sending too often: the service takes two runs a minute. */
const TOO_OFTEN_MS = 60_000;
/** The same once the page has opened, or the connection is back. */
const RESUME_MS = 3_000;
/** How long the player is told that runs are no longer stuck, in ms. */
const TOLD_MS = 6_000;
/** For this long after a run was renamed, a list that doesn't say so may just be an older one. */
const OLD_LIST_MS = 90_000;
/** After this many failed tries, the player gets a button. */
export const TRIES_ALONE = 3;
/** The leaderboard refuses runs of a release that was replaced longer ago than this (OLD_RELEASE_DAYS, services/leaderboard/github-actions/runs.ts). */
const TOO_OLD_MS = 7 * 24 * 60 * 60_000;

/** How sending the run on screen goes: not sent, on its way, taken, or why it wasn't ('down': no answer that makes sense; 'nameless': there was no name to send it under). */
export type Sending = null | 'sending' | Outcome | 'nameless';
/** How deleting the runs that were sent goes ('down': it was not done, as far as we know). */
export type Deleting = null | 'deleting' | 'deleted' | 'too-often' | 'down';
/** How giving a run another name goes ('name': it can't be that one; 'gone': the leaderboard hasn't got the run any more). */
export type Renaming = 'renaming' | 'name' | 'gone' | 'too-often' | 'down';
type Outcome = 'taken' | Refusal | 'down';
/** After these, sending the same run once more changes nothing. */
const SETTLED: readonly Sending[] = ['taken', 'sent-before', 'not-a-run', 'day-over'];
/** After these, the run goes by itself later. */
export const goesLater = (sending: Sending): boolean =>
  sending === 'down' || sending === 'full' || sending === 'too-often';
/** Is it the player's to send the run on screen? */
export const mayPress = (sending: Sending): boolean => !SETTLED.includes(sending) && !goesLater(sending);
const REFUSALS: readonly Refusal[] = ['too-often', 'not-a-run', 'name', 'sent-before', 'full', 'day-over'];

export const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
/** Is this a list of ids? */
export const areIds = (list: unknown): list is string[] =>
  Array.isArray(list) && list.every((id) => typeof id === 'string');

/** Does the service itself tell the owner why it gave this answer (services/shared/report.ts)? Then the game doesn't. */
const isServicesTrouble = (status: number): boolean => status >= 500;
/** The service answered that it is in trouble. */
export class ServiceTrouble extends Error {}

/** Says what went wrong with asking the service, each kind of trouble once. */
export class TroubleReports {
  /** What was said to have gone wrong. */
  private readonly said = new Set<string>();

  /** `broken` if there was an answer, which is ours to mend, or else `unreached`. Nothing of what the service says itself. */
  report(broken: string, unreached: string, cause: unknown, answered: boolean): void {
    if (cause instanceof ServiceTrouble) return;
    const message = answered ? broken : unreached;
    if (this.said.has(message)) return;
    this.said.add(message);
    if (answered) reportError(new Error(message, { cause }), { why: String(cause) });
    else reportPlayerProblem(new Error(message, { cause }), {});
  }
}

/** The service's answer to a request for what is at `address`. `cache`: whether one that the browser has kept will do. */
export async function askService(address: string, cache?: RequestCache): Promise<{ res: Response; text: string }> {
  const res = await fetch(address, { cache, signal: AbortSignal.timeout(GIVE_UP_MS) });
  return { res, text: await res.text() };
}

/** What an answer of the service's says. Throws in our own words if that is nothing: the browser's quote what is around a fault, which can be a player's name. */
export function saidIn({ ok, status }: Response, text: string): unknown {
  if (!ok) throw new (isServicesTrouble(status) ? ServiceTrouble : Error)(`Status ${status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('No JSON');
  }
}

/** The runs in the service's answer that this copy of the game can show (a newer service may say things differently). Throws if it holds no list. */
export function shownRuns(answer: unknown): ShownRun[] {
  const runs = (answer as { runs?: unknown } | null)?.runs;
  if (!Array.isArray(runs)) throw new Error('No list of runs');
  return (runs.filter(canBeShown) as ShownRun[]).map((r) => ({
    ...r,
    ...flownAsNow(r),
    ...(r.partner && { partner: { ...r.partner, ...flownAsNow(r.partner) } }),
    balance: whole(r.balance) ? r.balance : null,
  }));
}

/** What was flown and picked, with the ships' ids of now: the leaderboard keeps those of the release that a run was flown on. */
const flownAsNow = ({ ship, upgrades }: Pick<ShownRun, 'ship' | 'upgrades'>): Pick<ShownRun, 'ship' | 'upgrades'> =>
  JSON.parse(withShipIdsOfNow(JSON.stringify({ ship, upgrades })));

/** Has it all that a line of the list is made of? */
const canBeShown = (r: Partial<ShownRun> | null) =>
  r &&
  typeof r.name === 'string' &&
  typeof r.ship === 'string' &&
  [r.id, r.points, r.won, r.of, r.repairs].every(whole) &&
  areIds(r.upgrades) &&
  (!r.partner || isPartner(r.partner));

const isPartner = ({ ship, upgrades, repairs }: Partial<NonNullable<ShownRun['partner']>>): boolean =>
  typeof ship === 'string' && whole(repairs) && areIds(upgrades);

/** One of the lists: a season's, of runs of two players or of one. */
interface ListOf {
  season: number;
  two: boolean;
}
/** Where the list of a day is (null: today), of runs of two or of one. */
export function dayAddress(day: number | null, two: boolean): string {
  const asked = [...(day === null ? [] : [`day=${day}`]), ...(two ? ['players=2'] : [])].join('&');
  return `${LEADERBOARD_URL}/daily${asked && `?${asked}`}`;
}

/** A run on a list, as far as its name goes. */
type Named = Pick<ShownRun, 'mark' | 'standIn'> & { name?: string };

export class Leaderboard {
  /** The season whose list is on show. */
  season = SEASON;
  /** The list on show is of runs of two. */
  two = false;
  /** The lists that have been loaded. */
  private readonly lists = new Map<string, { of: ListOf; runs: readonly ShownRun[] }>();
  /** The balance version this copy of the game has: a run flown on an older one was another challenge. */
  balance = BALANCE;
  /** The list that is being loaded for the player to see. (One they went on from may still be on its way too.) */
  private coming: ListOf | null = null;
  /** The marks of the runs that were sent from this browser, as the list shows them. */
  private mine: ReadonlyMap<string, SecretOfRun> = new Map();
  /** The list on show couldn't be loaded the last time. (An older one may still be in `runs`.) */
  down = false;
  sending: Sending = null;
  /** That run went without the player pressing anything, and nothing has gone wrong with it. */
  byItself = false;
  /** The run that `sending` is about: an answer about an earlier one says nothing about the one on screen. */
  private onScreen: SentRun | null = null;
  readonly unsent = new UnsentRuns();
  /** Finished with no name to send them under. */
  readonly unnamed = new KeptRuns();
  /** The runs sent from this browser, those that haven't arrived too. */
  readonly sent = new SentRuns();
  deleting: Deleting = null;
  /** The entries that were deleted: a list that was made before that may still come. */
  readonly gone = new Set<number>();
  /** How giving the run with this id another name goes, or why it didn't. */
  renaming: { id: number; name: string; how: Renaming } | null = null;
  /** The run whose line the player left to change their name in the settings: it is open again when they are back. */
  leftAt: number | null = null;
  /** The names that runs were given here, and when, by the runs' ids. */
  private readonly renamed = new Map<number, { name: string; at: number }>();
  /** The unsent runs are being sent because the player pressed the button for it. */
  resending = false;
  /** Runs were stuck and are no more, so the player is told how all of them stand, for a moment (`tell`). */
  unstuck = false;
  /** The player pressed that button, but the runs wait for a name and there was none. */
  nameless = false;
  /** Which release this page runs. */
  release = RELEASE;
  /** The runs on their way. */
  private readonly underWay = new Map<SentRun, Promise<unknown>>();
  /** The unsent runs are being gone through. */
  private round: Promise<void> | null = null;
  /** Runs were stuck as that began: the button stays until it is done. */
  private wereStuck = false;
  /** The player deleted some meanwhile, here or in another tab. */
  private someDeleted = false;
  /** How often that was done since the last run was sent. */
  private rounds = 0;
  /** The connection came back while they were. */
  private hurry = false;
  private timer?: ReturnType<typeof setTimeout>;
  private toldTimer?: ReturnType<typeof setTimeout>;
  /** Something here has changed. */
  private readonly changed: () => void;

  constructor(changed: () => void) {
    this.changed = changed;
  }

  /** The best runs of the season on show, best first. Null until they have been loaded once. */
  get runs(): readonly ShownRun[] | null {
    return this.lists.get(keyOf(this))?.runs ?? null;
  }
  set runs(runs: readonly ShownRun[]) {
    this.show({ season: this.season, two: this.two }, runs);
  }

  get loading(): boolean {
    return !!this.coming && keyOf(this.coming) === keyOf(this);
  }

  /** Look at the list of runs of `two`, or of one. */
  async open(two: boolean): Promise<void> {
    if (two !== this.two) this.down = false; // (that was about the other list)
    this.two = two;
    await this.load();
  }

  /** Is there a season to go to, this many on? */
  has(step: number): boolean {
    return this.season + step >= 1 && this.season + step <= SEASON;
  }

  /** Look at the list so many seasons on. */
  go(step: number): void {
    if (!step || !this.has(step)) return;
    this.season += step;
    this.down = false; // (that was about the other list)
    this.changed();
    void this.load();
  }

  /** The player has turned from the list: the next look at it begins with the newest season. */
  leave(): void {
    if (this.leftAt === null && this.season !== SEASON) {
      this.season = SEASON;
      this.down = false;
    } // (they may be back from the settings at once)
  }

  /** Runs were deleted or renamed: load every list again that was loaded before. */
  async reload(): Promise<void> {
    await Promise.all([...this.lists.values()].map(({ of }) => this.load('reload', of)));
  }

  /** Is a run of this player on any of the lists, not only the one on show, to get another name? */
  get awaitsName(): boolean {
    return [...this.lists.values()].flatMap((l) => l.runs).some((r) => this.isMine(r) && this.isRenaming(r));
  }

  /** Load the list on show, or this season's, again if it is there already. `cache`: whether one that the browser has kept will do. */
  async load(cache?: RequestCache, { season, two }: ListOf = this): Promise<void> {
    const mine = { season, two },
      onShow = () => keyOf(mine) === keyOf(this);
    if (onShow()) {
      if (this.loading) return;
      this.coming = mine;
    }
    await null; // the screen that asks is still being drawn
    this.changed();
    let down = false,
      answered = false;
    try {
      const { res, text } = await askService(addressOf(mine), cache);
      answered = true;
      const runs = runsOf(mine, saidIn(res, text));
      await this.findMine(); // (before the list is seen)
      this.show(mine, runs);
    } catch (cause) {
      down = true;
      this.troubles.report("The leaderboard can't be loaded", 'The leaderboard could not be reached', cause, answered);
    }
    if (this.coming === mine) {
      // (or else the player went on to another list)
      this.coming = null;
      if (onShow()) this.down = down;
    }
    this.changed();
  }

  /** Work out the marks of the runs sent from here. A page that isn't served securely (a preview on another machine) has no means to. */
  async findMine(): Promise<void> {
    try {
      this.mine = new Map(await Promise.all(this.sent.read().map(async (s) => [await markOf(s.secret), s] as const)));
    } catch {
      /* no mark, then */
    }
  }

  /** Before a day's list is seen: what was sent on days that are gone by now is forgotten, and the rest found. */
  async onDay(today: number): Promise<void> {
    this.sent.forgetBefore(firstKept(today));
    await this.findMine();
  }

  /** Was this run sent from here, so that it can be renamed? (Whatever else tells whose it is, only its secret proves it.) */
  isMine({ mark }: Pick<ShownRun, 'mark'>): boolean {
    return !!mark && this.mine.has(mark);
  }

  /** Did two fly this run at this keyboard? Then player 2's name is this browser's to change. */
  flownHere({ mark }: Pick<ShownRun, 'mark'>): boolean {
    return !!this.mine.get(mark ?? '')?.besideHere;
  }

  /** What a run of this player is called once it goes under `name`, with that of whoever flew beside them. `partner`: what player 2 at this keyboard is called now. */
  calledWith({ mark, ...run }: Named, name: string, partner = ''): string {
    const names = name && namesIn(this.mine.get(mark ?? ''), name, listedAs(run), partner);
    return names ? namesOf(...names) : ((name && run.name) ?? ''); // (or there is nothing to change)
  }

  /** Is this run to get another name, once the leaderboard has looked at it? */
  isRenaming({ id, name, renaming }: Pick<ShownRun, 'id' | 'renaming'> & { name?: string }): boolean {
    const given = this.renamed.get(id);
    return !!renaming || (!!given && given.name !== name && Date.now() - given.at < OLD_LIST_MS);
  }

  /** That name, if it was given on this page. */
  comingName(run: Parameters<Leaderboard['isRenaming']>[0]): string | null {
    return this.isRenaming(run) ? (this.renamed.get(run.id)?.name ?? null) : null;
  }

  /** Ask for another name for a run of this player. The leaderboard looks at it before it shows it. */
  async rename({ id, mark, ...listed }: Named & { id: number }, name: string, partner = ''): Promise<void> {
    if (!name || this.renaming?.how === 'renaming') return;
    const now = (how: Renaming | null) => {
      this.renaming = how && { id, name, how };
      this.changed();
    };
    now('renaming');
    const { run, sameDay } = await this.sentAs(mark),
      names = namesIn(run, name, listedAs(listed), partner);
    // (Without its secret, another tab has deleted it.)
    const renamed = run && names ? await renameRun(run.secret, names, sameDay) : false;
    if (renamed === true && run!.besideHere && names![1]) this.sent.nameBeside(run!.secret, names![1]);
    if (renamed === true) this.renamed.set(id, { name: namesOf(...names!), at: Date.now() });
    now(renamed === true ? null : renamed || 'gone');
  }

  /** The run that the list marks so, if it was sent from here, and the secrets of the others of its day that were. */
  private async sentAs(mark: string | null | undefined): Promise<{ run?: SecretOfRun; sameDay: string[] }> {
    const sent = this.sent.read(),
      marks = await Promise.all(sent.map((s) => markOf(s.secret)));
    const run = sent[marks.indexOf(mark ?? '')],
      sameDay = sent
        .filter((s) => s !== run && s.day !== undefined && s.day === run?.day)
        .slice(-MAX_DELETED)
        .map((s) => s.secret);
    return { run, sameDay };
  }

  /** What went wrong with giving a run another name has been read. */
  forgetRenaming(): void {
    if (this.renaming?.how !== 'renaming') this.renaming = null;
  }

  /** What goes wrong with asking for a list. */
  private readonly troubles = new TroubleReports();

  /** The list that this run would go on, of this season or its day, as it is now, or null if it can't be had. It is for telling a finished run's place: the lists on the menu are left alone. */
  async listNow({ day, partner }: Pick<SentRun, 'day' | 'partner'> = {}): Promise<ShownRun[] | null> {
    const of = { season: SEASON, two: !!partner };
    let answered = false;
    try {
      const { res, text } = await askService(day === undefined ? addressOf(of) : dayAddress(day, of.two));
      answered = true;
      return runsOf(of, saidIn(res, text));
    } catch (cause) {
      this.troubles.report(
        "A finished run's place can't be looked up",
        "The leaderboard could not be reached to look up a run's place",
        cause,
        answered,
      );
      return null;
    }
  }

  private show(of: ListOf, runs: readonly ShownRun[]): void {
    this.lists.set(keyOf(of), { of, runs: runs.filter((r) => !this.gone.has(r.id)) });
  }

  /** Another run begins, which has not been sent. */
  nextRun(): void {
    this.onScreen = this.sending = null;
    this.nameless = false;
    this.tell(false);
    if (this.deleting !== 'deleting') this.deleting = null;
  }

  /** Keep a run that there is no name to send under. `partner`: as for `send`. */
  keep(run: SentRun, partner?: string): void {
    this.unnamed.add(run, partner);
  }

  /** What was kept is now to be sent under this name, with the other unsent runs. Was there any? */
  private queueUnnamed(name: string): boolean {
    const kept = this.unnamed.take();
    for (const { run, at, partner } of kept) {
      if (partner) this.sent.secretOf(run, partner); // (which has their name from now on)
      this.unsent.add(run, name, at); // (at: from when it may be too old)
    }
    return kept.length > 0;
  }

  /** The player has given a name, and is done typing it: send what waited for one. */
  sendKept(name: string): void {
    if (name && this.queueUnnamed(name)) this.soon(); // (with none, the waits between tries stay as they are)
  }

  /** Go through the unsent runs shortly, or again shortly after the round that is under way. */
  private soon(): void {
    if (this.round) this.hurry = true;
    else this.retryIn(RESUME_MS);
  }

  /** Send the run on screen, unless it is on its way or has been taken. Without a name, only say so. `byItself`: nobody pressed the button. `shared`: online, done once it is known whether it goes under the name of player 2 too. `partner`: at one keyboard, what player 2 was called. */
  async send(
    run: SentRun,
    name: string,
    { byItself = false, shared, partner }: { byItself?: boolean; shared?: Promise<void>; partner?: string } = {},
  ): Promise<void> {
    if (this.sending === 'sending' || this.sending === 'taken') return;
    this.byItself = byItself;
    this.onScreen = run;
    this.sending = name ? 'sending' : 'nameless';
    if (name) this.sent.secretOf(run, partner);
    if (name) this.queueUnnamed(name); // (those that waited for one go too)
    const unsent = name && this.unsent.add(run, name); // (first of all: the page may close at any time)
    this.changed();
    if (!unsent) return;
    this.rounds = 0;
    if (shared) await shared;
    if (!this.unsent.find(run)) return; // (deleted meanwhile, or sent by another tab)
    const outcome = await this.deliver(unsent, byItself);
    this.retryIn(outcome === 'too-often' ? TOO_OFTEN_MS : undefined);
  }

  /** Runs that trying alone doesn't get sent: the player gets a button for all of them. */
  get stuck(): boolean {
    return this.wereStuck || this.unsent.waiting.some((u) => u.badName || u.tries >= TRIES_ALONE);
  }

  /** The page has opened, or the connection is back: try what is unsent soon. */
  resume(): void {
    this.unsent.read(); // (another tab may have left some)
    this.soon();
    const unwanted = this.sent.read().filter((s) => s.unwanted);
    if (unwanted.length) void this.erase(unwanted.map((s) => s.secret));
  }

  /** Another tab may have sent runs, or deleted them. */
  otherTab(): void {
    this.unsent.read();
    this.sent.read();
    this.changed();
  }

  /** Stop trying. */
  stop(): void {
    clearTimeout(this.timer);
    clearTimeout(this.toldTimer);
  }

  /** Say that runs are no longer stuck, for a moment, or no more. */
  private tell(unstuck: boolean): void {
    clearTimeout(this.toldTimer);
    this.unstuck = unstuck;
    if (unstuck)
      this.toldTimer = setTimeout(() => {
        this.unstuck = false;
        this.changed();
      }, TOLD_MS);
  }

  /** The player asks for every unsent run to be sent now, those with a refused name under this one. */
  async resend(name: string): Promise<void> {
    if (this.resending) return;
    this.tell(false);
    this.nameless = !name && this.unsent.read().every((u) => u.over || u.badName);
    this.resending = !this.nameless;
    this.changed();
    if (this.nameless) return;
    await this.sendAll(name);
  }

  /** The player has read what became of the runs that are done with. */
  forgetOver(): void {
    this.unsent.forgetOver();
    this.tell(false);
    this.changed();
  }

  /** Delete every run that was sent from this browser, and send none of those that haven't arrived. */
  async deleteSent(): Promise<void> {
    if (this.deleting === 'deleting') return;
    this.deleting = 'deleting';
    this.tell(false);
    this.someDeleted = true;
    this.unsent.write([]);
    this.unnamed.write([]);
    this.changed();
    const secrets = this.sent.read().map((s) => s.secret); // (not those of runs that are sent from now on)
    await Promise.all(this.underWay.values()); // (one that arrives after its deletion would stay)
    const outcome = await this.eraseAll(secrets);
    this.deleting = outcome;
    this.changed();
    if (outcome !== 'deleted') return;
    countEvent('leaderboard/deleted');
    await this.reload(); // (an earlier try may have deleted some without our hearing which)
  }

  /** Delete the runs with these secrets, however many, until the service doesn't. */
  private async eraseAll(secrets: string[]): Promise<Exclude<Deleting, null>> {
    const may = this.sent.mayYetArrive;
    // (Those apart, as the answer only says how many the leaderboard had.)
    for (const some of [secrets.filter((s) => !may.includes(s)), may])
      for (let i = 0; i < some.length; i += MAX_DELETED) {
        const outcome = await this.erase(some.slice(i, i + MAX_DELETED));
        if (outcome !== 'deleted') return outcome;
      }
    return 'deleted';
  }

  /** Delete the runs with these secrets, which are then forgotten, unless the leaderboard may get one of them yet. */
  private async erase(secrets: string[]): Promise<Exclude<Deleting, null>> {
    const ids = await eraseRuns(secrets);
    if (typeof ids === 'string') return ids;
    this.sent.forgetErased(secrets, ids.length);
    this.takeOffLists(ids);
    return 'deleted';
  }

  /** The runs with these ids are not to be seen again. */
  private takeOffLists(ids: readonly number[]): void {
    for (const id of ids) this.gone.add(id);
    for (const { of, runs } of this.lists.values()) this.show(of, runs);
  }

  /** Go through the unsent runs again later, if there are any that this may help. */
  private retryIn(ms = RETRY_MS[Math.min(this.rounds, RETRY_MS.length - 1)]): void {
    clearTimeout(this.timer);
    if (this.round || !this.unsent.waiting.some((u) => !u.badName)) return; // (a round sees to the next one itself)
    this.timer = setTimeout(() => void this.sendAll(), ms);
  }

  /** Go through the unsent runs. `name`: the player asked for it, and is called this. */
  private async sendAll(name?: string): Promise<void> {
    while (this.round) await this.round;
    clearTimeout(this.timer);
    this.wereStuck = this.stuck;
    this.someDeleted = false;
    this.round = this.goThrough(name).then((tooOften) => this.endRound(tooOften, name));
    await this.round;
  }

  /** A round is over: tell the player if nothing is stuck any more, and see when the next one is. */
  private endRound(tooOften: boolean, name?: string): void {
    this.round = null;
    const { wereStuck } = this;
    this.wereStuck = false;
    if (wereStuck && !this.stuck && !(this.someDeleted && !this.unsent.all.length)) this.tell(true); // (nor were deleted runs sent)
    if (name !== undefined) this.resending = false;
    this.changed();
    this.rounds++;
    const wait = tooOften ? TOO_OFTEN_MS : undefined;
    this.retryIn(this.hurry ? RESUME_MS : wait);
    this.hurry = false;
  }

  /** One round. Was it cut short for sending too often? */
  private async goThrough(name?: string): Promise<boolean> {
    let sent = false;
    // (All of them first: a round that is cut short leaves the rest to go by themselves.)
    if (name) this.renameRefused(name);
    for (const { run } of this.unsent.read()) {
      const unsent = this.unsent.find(run); // (much may have happened to it while the others were sent)
      this.noteIfDeleted(run, unsent);
      if (!unsent || unsent.over) continue;
      if (this.tooOld(unsent)) {
        this.end(run, 'old');
        continue;
      }
      if (unsent.badName) continue;
      // (Too often is no failure while others get through.)
      const outcome = await this.deliver(unsent, name === undefined, sent);
      if (outcome === 'taken') sent = true;
      if (outcome === 'too-often' || outcome === 'full') return outcome === 'too-often'; // so would the others be
    }
    this.catchUpOnScreen();
    return false;
  }

  /** Runs whose name was refused wait under this one now. */
  private renameRefused(name: string): void {
    for (const { run } of this.unsent.read().filter((u) => u.badName && !u.over)) this.unsent.add(run, name);
  }

  /** A run that no longer waits, as `waiting` shows, and never arrived was deleted. */
  private noteIfDeleted(run: SentRun, waiting: UnsentRun | undefined): void {
    if (!waiting && !this.sent.arrived(run)) this.someDeleted = true; // (not if it was sent)
  }

  /** Another tab may have sent the run on screen, or deleted it: then it can be sent again. */
  private catchUpOnScreen(): void {
    if (this.deleting || !this.onScreen || !goesLater(this.sending) || this.unsent.find(this.onScreen)) return;
    this.sending = this.sent.arrived(this.onScreen) ? 'sent-before' : null;
    this.changed();
  }

  /** Was this run's release replaced so long ago that the leaderboard would refuse it? (If it was sent before this one was built, then it was replaced by that time, at the latest. Otherwise only the leaderboard knows: this page may be the old one.) */
  private tooOld({ run, at: sentAt }: UnsentRun): boolean {
    const { id, at } = this.release;
    return id !== 'dev' && id !== run.release && sentAt < at && Date.now() - at > TOO_OLD_MS;
  }

  /** Nothing more comes of a run, which the player has to be told, on another visit if need be. */
  private end(run: SentRun, over: Over): void {
    this.unsent.change(run, { over });
    this.changed();
  }

  /** Send an unsent run, and see what became of it. `alone`: nobody asked for it. `othersSent`: some have just been taken. */
  private async deliver({ run, name }: UnsentRun, alone: boolean, othersSent = false): Promise<Outcome | null> {
    if (this.isUnderWay(run)) return null;
    const secret = this.sent.secretOf(run),
      answer = post(run, name, secret);
    this.underWay.set(run, answer);
    let { outcome, deletable, status } = await answer;
    this.underWay.delete(run);
    await this.afterSending(secret, outcome, deletable);
    const now = this.unsent.find(run);
    this.noteIfDeleted(run, now);
    const onScreen = !!this.onScreen && sameRun(this.onScreen, run);
    if (outcome === 'name' && now && now.name !== name) outcome = 'down'; // it has another by now, which nobody refused
    if (outcome === 'taken') countEvent('leaderboard/sent');
    if (outcome === 'not-a-run') reportError(new Error('The leaderboard refused a run of this game'));
    const over = this.overAfter(outcome, now);
    if (over) this.end(run, over);
    else if (SETTLED.includes(outcome)) this.unsent.remove(run);
    else if (outcome === 'name') this.unsent.change(run, { badName: true });
    else if (now && alone && !(outcome === 'too-often' && othersSent)) this.countFailedTry(now, outcome, status);
    if (onScreen) {
      this.sending = outcome;
      // (What went wrong is said, so how it ends is too.)
      if (outcome !== 'taken' && outcome !== 'sent-before') this.byItself = false;
    }
    this.changed();
    return outcome;
  }

  private isUnderWay(run: SentRun): boolean {
    return [...this.underWay.keys()].some((r) => sameRun(r, run));
  }

  /** A try to send a run is over. Keep its secret only if that is of use. */
  private async afterSending(secret: SecretOfRun, outcome: Outcome, deletable: boolean): Promise<void> {
    const arrived = outcome === 'taken' || outcome === 'sent-before';
    if (outcome === 'not-a-run' || outcome === 'day-over' || (arrived && !deletable)) this.sent.forget([secret.secret]);
    // Another tab deleted the runs meanwhile, perhaps before this one arrived. If this fails, the player can do it again.
    else if (arrived && (this.sent.has(secret) || (await this.erase([secret.secret])) !== 'deleted'))
      this.sent.markArrived(secret);
  }

  /** What the player still has to be told of a run that a try to send ended this way, or null. `waiting`: it, unless it waits no more. */
  private overAfter(outcome: Outcome, waiting: UnsentRun | undefined): Over | null {
    if (outcome === 'not-a-run') return 'refused';
    if (outcome === 'day-over') return 'old';
    return outcome === 'taken' && waiting && this.sentLate(waiting) ? 'late' : null;
  }

  /** (The leaderboard counts from when the run's release was replaced, which this page doesn't know.) */
  private sentLate({ run, at }: UnsentRun): boolean {
    return run.release !== this.release.id && Date.now() - at > TOO_OLD_MS;
  }

  /** Trying without being asked has not got this run through. After TRIES_ALONE of those that are ours to mend, say so. */
  private countFailedTry({ run, tries: before, excused = 0 }: UnsentRun, outcome: Outcome, status: number): void {
    const tries = before + 1;
    if (isServicesTrouble(status)) this.unsent.change(run, { tries, excused: excused + 1 });
    else {
      if (tries - excused === TRIES_ALONE)
        reportError(new Error("A run can't be sent to the leaderboard"), { why: outcome });
      this.unsent.change(run, { tries });
    }
  }
}

const keyOf = ({ season, two }: ListOf): string => `${season}${two ? ' two' : ''}`;

const addressOf = ({ season, two }: ListOf): string => `${LEADERBOARD_URL}?season=${season}${two ? '&players=2' : ''}`;

/** The runs in the service's answer that belong on this list. (A service from before there were runs of two would give those of one.) */
const runsOf = ({ two }: ListOf, answer: unknown): ShownRun[] => shownRuns(answer).filter((r) => !!r.partner === two);

/** The mark that the list shows for the run with this secret. */
const markOf = async (secret: string): Promise<string> => (await hashOf(secret)).slice(0, MARK_LENGTH);

/** What the list calls a run, if that is what its players are called. */
const listedAs = ({ name, standIn }: Omit<Named, 'mark'>): string | undefined => (standIn ? undefined : name);

/** Send a run. `deletable`: the service has it, with this secret. `status`: of its answer (0: none came). */
async function post(
  run: SentRun,
  name: string,
  { secret, beside }: SecretOfRun,
): Promise<{ outcome: Outcome; deletable: boolean; status: number }> {
  let status = 0;
  try {
    // (As plain text, which a browser sends to another site without asking it first.)
    const res = await fetch(LEADERBOARD_URL, {
      method: 'POST',
      body: JSON.stringify({ name, beside, secret, ...run }),
      signal: AbortSignal.timeout(GIVE_UP_MS),
    });
    ({ status } = res);
    const { taken, error, deletable } = (await res.json()) as { taken?: unknown; error?: unknown; deletable?: unknown };
    return {
      outcome: taken === true ? 'taken' : (REFUSALS.find((r) => r === error) ?? 'down'),
      deletable: deletable === true,
      status,
    };
  } catch {
    return { outcome: 'down', deletable: false, status };
  }
}

/** Have the service erase the runs with these secrets. Returns the ids of those it had, or why it didn't. */
async function eraseRuns(secrets: string[]): Promise<number[] | 'too-often' | 'down'> {
  const ids = await change('delete', { secrets }, ({ deleted }) =>
    Array.isArray(deleted) ? deleted.filter(whole) : null,
  );
  return ids === 'name' ? 'down' : ids;
}

/**
 * Have the service give the run with this secret these names, and those of `sameDay` that had its name too.
 * Returns whether the run is on the list, or why it wasn't done.
 */
function renameRun(secret: string, [name, beside]: [string, string?], sameDay: string[]) {
  return change('rename', { secret, name, beside, sameDay }, (said) =>
    typeof said.renamed === 'boolean' ? said.renamed : null,
  );
}

/** Have the service do something to runs of this player. `read`: finds what it did in its answer, or null. Returns that, or why it wasn't done. */
async function change<T>(
  what: 'delete' | 'rename',
  body: object,
  read: (said: Record<string, unknown>) => T | null,
): Promise<T | 'too-often' | 'name' | 'down'> {
  let text: string, status: number;
  try {
    const res = await fetch(`${LEADERBOARD_URL}/${what}`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GIVE_UP_MS),
    });
    ({ status } = res);
    text = await res.text();
  } catch (cause) {
    reportPlayerProblem(new Error(`The leaderboard could not be reached to ${what} runs`, { cause }), {});
    return 'down';
  }
  let said: Record<string, unknown> = {};
  try {
    said = JSON.parse(text) ?? {};
  } catch {
    /* not the service's */
  }
  const did = read(said);
  if (did !== null) return did;
  if (said.error === 'too-often' || (said.error === 'name' && what === 'rename')) return said.error;
  if (!isServicesTrouble(status))
    reportError(
      new Error(
        what === 'delete' ? "Runs can't be deleted from the leaderboard" : "Runs can't be renamed on the leaderboard",
      ),
      { why: `${status}` },
    );
  return 'down';
}
