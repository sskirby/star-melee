// Visitor counts (GoatCounter), error reports and speed (Sentry) from the live
// site. Neither sets cookies or collects names or addresses: GoatCounter counts
// a page view or an event by path, and Sentry gets the error, the browser and
// the stack trace.
//
// Only the copy at sskirby.github.io reports, so local servers, branch
// previews and the browser tests stay out of the numbers. ?telemetry in the
// address turns reporting on anywhere (to try it), ?notelemetry turns it off.
// A test browser that turns it on (the check of the live site after a deploy,
// live/site.spec.ts) is kept apart from the players: see whoReports and send.
//
// The build stamps the commit it was made from (GITHUB_SHA in CI, see
// release.ts) as Sentry's release, so an error names the version it came
// from. Sentry gets that version's source maps after the deploy
// (.github/workflows/source-maps.yml), to show the TypeScript lines in a stack trace.
//
// Sentry's library comes with the game, so that no error is thrown before it is there. What goes wrong before
// any of the game's code runs is reported by src/page-start.js.
//
// Every error says what the game was doing (tellOfGame) and what led up to it (leaveTrail).

import { newId } from './util.ts';
import { BALANCE, RELEASE } from './release.ts';
import { PROTOCOL_VERSION } from './protocol.ts';
import { RANDOM_SHIP } from './picks.ts';
import { ConfigError } from './schema.ts';
import { lowDetail } from './settings.ts';
import { SENTRY_DSN } from './sentry-dsn.ts';
import { whenNotKept, type NotKept } from './storage.ts';

/** GoatCounter's counting address for this site (https://<code>.goatcounter.com/count). */
const GOATCOUNTER = 'https://star-melee.goatcounter.com/count';
/** GoatCounter's number for a browser driven by a program, which it leaves out of the visitors. */
const GOATCOUNTER_BOT = '153';

/** The live site: the only host that reports unless ?telemetry says otherwise. */
const LIVE_HOST = 'sskirby.github.io';

/** Whether this page reports at all. */
export function telemetryOn(loc: { hostname: string; search: string } = location, automated = navigator.webdriver): boolean {
  const q = new URLSearchParams(loc.search);
  if (q.has('notelemetry')) return false;
  if (q.has('telemetry')) return true;
  return loc.hostname === LIVE_HOST && !automated;
}

/** Sentry's "environment" for what this page sends: players, the check of the live site, or someone trying it elsewhere. */
export function whoReports(hostname: string = location.hostname, automated = navigator.webdriver): string {
  if (hostname !== LIVE_HOST) return 'dev';
  return automated ? 'live-check' : 'production';
}

/** The ids of the ships the game has of its own. */
let ownShips: ReadonlySet<string> = new Set();
export function setOwnShips(ids: readonly string[]): void { ownShips = new Set(ids); }

/** This ship's id, or 'custom' for a ship of the player's own, as its id is their words. */
export const reportedShip = (id: string): string => (id === RANDOM_SHIP || ownShips.has(id) ? id : 'custom');

const on = typeof location !== 'undefined' && telemetryOn();
/** Does this page report? */
export const reports = on;

/** The parts of Sentry's library that are used. */
export type SentryLibrary = typeof import('./sentry.ts');
let sentry: SentryLibrary | null = null;

declare global {
  /** Whether the game reports its errors by now, and src/page-start.js no longer has to. */
  interface Window { gameReports?: boolean }
}

/** Tells the reports of one visit from those of others, and leads from an error to the logs of the same visit and to its matches in the usage service's database (visit_id). It is never saved. */
export const visit = newId();

/** Start reporting: count the page view, and have Sentry take all errors from now on. (The page brings the library, so that the tests in Node load none.) */
export function startTelemetry(library: SentryLibrary): void {
  if (!on) return;
  pageView();
  startErrorReporting(library);
}

/**
 * Sentry sends most reports so that they arrive even if the page closes meanwhile (`keepalive`). Browsers refuse those while 64 kB of them
 * are on their way, which Sentry's count of them misses at times, and the report was lost: it is then sent without.
 */
export function sendAnyway(send: typeof fetch): typeof fetch {
  return (to, how) => send(to, how).catch((refusal: unknown) => { if (!how?.keepalive) throw refusal; return send(to, { ...how, keepalive: false }); });
}

/** Only the errors, for the pages in tools/, which nobody visits to play. */
export function startErrorReporting(library: SentryLibrary): void {
  if (!on || !SENTRY_DSN) return;
  try {
    const send = sendAnyway(globalThis.fetch?.bind(globalThis)); // (before Sentry puts its own in place, to watch the game's requests)
    library.init({
      dsn: SENTRY_DSN,
      transport: (options) => library.makeFetchTransport(options, send),
      release: RELEASE.id,
      environment: whoReports(),
      integrations: [library.browserTracingIntegration()],
      tracesSampleRate: 1, // a small game: keep every page load and match
      dataCollection: { userInfo: false }, // no IP addresses: reports say what broke, not who hit it
      // Nor which game: an invite link's room code (?join=) stays out of reports.
      // Nor what players call their own ships, which is in the addresses of the ships' files.
      beforeSend: (event) => withoutPrivateNames(withGame(event)),
      beforeSendLog: (log) => withoutPrivateNames(log),
      beforeSendSpan: (span) => withoutPrivateNames(span), // page loads and matches: sent span by span, not as events
      beforeBreadcrumb: (crumb) => (onlyHere ? null : withoutPrivateNames(crumb)),
    });
  } catch (err) {
    console.warn('Error reporting did not start', err);
    return;
  }
  sentry = library;
  window.gameReports = true;
  describeDevice();
}

/** The draw quality this device gets. */
const deviceQuality = (): string => (lowDetail() ? 'low' : 'high');

/** Have every report say what it is played on, and by which version of the game. Again whenever that changes: the player can set how finely to draw. */
export function describeDevice(): void {
  if (!sentry) return;
  const all = {
    quality: deviceQuality(), touch: matchMedia('(pointer: coarse)').matches ? 'yes' : 'no',
    balance: String(BALANCE ?? 'unknown'), protocol: String(PROTOCOL_VERSION), visit,
  };
  sentry.setTags(all);
  // (Logs get no tags, nor the browser that errors come with, as Sentry is told not to work it out for them.)
  sentry.getGlobalScope().setAttributes({ ...all, user_agent: navigator.userAgent });
}

/** What the game is doing: `tags` to look errors up by, and `details` to read. Never what a player typed. */
export interface GameNow { tags: Record<string, string>; details: Record<string, string | number>; /** The recording of the fight, or why there is none (src/fight-report.ts). */ fight?(): { text: string } | { without: string } }
let gameNow: (() => GameNow) | null = null;
/** Have every error say what the game was doing as it was thrown. */
export function tellOfGame(now: () => GameNow): void { gameNow = now; }

function recordingOf(fight: NonNullable<GameNow['fight']>): ReturnType<typeof fight> {
  try { return fight(); } catch (err) { return { without: String(err) }; } // (the rest is still worth having)
}

interface TaggedEvent { tags?: Record<string, unknown>; contexts?: Record<string, Record<string, unknown> | undefined>; extra?: Record<string, unknown> }
function withGame<T extends TaggedEvent>(event: T): T {
  if (!gameNow) return event;
  try {
    const { tags, details, fight } = gameNow(), sent = fight && recordingOf(fight);
    return {
      ...event,
      tags: { ...tags, ...event.tags },
      contexts: { ...event.contexts, game: { ...details, ...(sent && { recording: 'text' in sent ? 'sent: node tools/replay-fight.ts plays it' : `none: ${sent.without}` }) } },
      ...(sent && 'text' in sent && { extra: { ...event.extra, fight: sent.text } }),
    };
  } catch (err) { // the game may be broken by what is being reported
    return { ...event, tags: { ...event.tags, game: 'unreadable' }, contexts: { ...event.contexts, game: { unreadable: String(err) } } };
  }
}

/** Something happened that may explain an error after it: the errors of this visit come with the last of these, among the clicks and requests. */
export function leaveTrail(what: string, about: Record<string, string | number> = {}): void {
  sentry?.addBreadcrumb({ category: 'game', message: what, data: about });
}

let onlyHere = false;
/** Warn whoever has the console open, with what they typed. Sentry sends what the console says along with an error, so the trail gets `reported` in its place. */
export function warnOnlyHere(text: string, reported: string): void {
  onlyHere = true;
  try { console.warn(text); } finally { onlyHere = false; }
  leaveTrail(reported);
}

/** An address with any invite code (?join=CODE) taken out. */
export function withoutInviteCode(url: string): string {
  return url.replace(/([?&])(?:join=[^&#\s]*&?)+/g, '$1').replace(/[?&](#|$)/, '$1');
}

/** Any text with the names of players' own ships taken out (also of the hull gallery's address: ?only=), and invite codes: of an address, or of PeerJS's name for a room (net.json roomPrefix + CODE), which its errors quote. */
function withoutPrivate(text: string): string {
  return (text.includes('join=') ? withoutInviteCode(text) : text).replace(/\b(star|kirby)-melee-[A-Z0-9]+\b/g, '$1-melee-(room)')
    .replace(/\bconfig\/ships\/([\w-]+)\.json/g, (path, id: string) => (id === 'index' ? path : `config/ships/${reportedShip(id)}.json`))
    .replace(/([?&]only=)[^&#\s]*/g, '$1');
}

/** A Sentry event, span or breadcrumb with invite codes and the names of players' own ships taken out of all the text in it (page address, navigation, requests, console messages). */
export function withoutPrivateNames<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value), (_k, v: unknown) => (typeof v === 'string' ? withoutPrivate(v) : v)) as T;
  } catch {
    return value; // not plain data (nothing Sentry builds itself): leave it
  }
}

/** An error as it is reported: a config error without the text that was typed into the config. */
export function asReported(err: unknown): unknown {
  if (!(err instanceof ConfigError) || err.report === err.message) return err;
  const safe = new ConfigError(err.report);
  safe.stack = err.stack?.replace(err.message, () => err.report);
  return safe;
}

/**
 * Report an error the game caught itself (and so the global handlers never see): one that only we can mend, by changing
 * the code or the configuration. What a player can mend goes to reportPlayerProblem. `issue`: a name for all errors that
 * are the same problem to us, wherever in the code they arise. Without one, Sentry tells them apart by their stack.
 */
export function reportError(err: unknown, context: Record<string, string> = {}, issue?: string): void {
  sentry?.captureException(asReported(err), { tags: context, fingerprint: issue === undefined ? undefined : [issue] });
}

const survived = new Set<string>();
/**
 * Something that the game goes on without failed (`what`, such as a texture): written to the console, and reported as an error
 * the first time in a visit, with the words and the stack of its cause. Those of one `issue` are one problem to us.
 */
export function reportSurvived(what: string, cause: unknown, issue: string): void {
  console.error(what, cause);
  if (survived.has(what)) return;
  survived.add(what);
  const said = String(cause), stack = (cause as Partial<Error> | null)?.stack ?? '', err = new Error(`${what}: ${said.replace(/^Error: /, '')}`);
  const frames = stack.startsWith(said) ? stack.slice(said.length + 1) : stack; // (Chrome begins with the words)
  if (frames) err.stack = `${err}\n${frames}`;
  reportError(err, { survived: 'yes' }, issue); // (one error, not two with a `cause`: Sentry would take pictures that fail for the same cause for one)
}

/**
 * Something went wrong that the player can mend, and was told how (reload, check the code or the connection...): a
 * warning in Sentry's logs with the words of `problem` and what caused it, so that the errors there are all ours to mend.
 */
export function reportPlayerProblem(problem: Error, context: Record<string, string>): void {
  logWarning(problem.message, { ...context, ...(problem.cause !== undefined && { cause: String(problem.cause) }) });
}

/**
 * The browser didn't keep something that the game saved (src/storage.ts). If it is set to block saved data, that is the
 * player's to change. Otherwise it is an error: most likely the storage is full, and we may be what fills it.
 */
export function reportNotKept({ key, where, refusal, held, ours }: NotKept): void {
  if (refusal === null) reportPlayerProblem(new Error('The browser is set to block saved data'), { key, where });
  else reportError(new Error('The browser refused to save something', { cause: refusal }), { key, where, why: refusal instanceof Error ? refusal.name : String(refusal), held: `${held}`, ours: `${ours}` }, 'storage-refused');
}
whenNotKept(reportNotKept);

/** A warning in Sentry's logs. */
function logWarning(line: string, attributes: Record<string, string>): void {
  sentry?.logger.warn(line, attributes);
}

/** Count a page view (GoatCounter). */
function pageView(): void {
  send({ p: location.pathname, t: document.title, r: withoutInviteCode(document.referrer) });
}

/** Count something that happened, by name: shows up as an event in GoatCounter ("match/duel", "match/online"...). */
export function countEvent(name: string): void {
  if (!on) return;
  leaveTrail(name);
  send({ p: name, t: name, e: 'true' });
}

function send(params: Record<string, string>): void {
  const q = new URLSearchParams({
    ...params,
    ...(navigator.webdriver ? { b: GOATCOUNTER_BOT } : {}),
    s: `${screen.width},${screen.height},${devicePixelRatio}`,
    rnd: Math.random().toString(36).slice(2),
  });
  // An image request, as GoatCounter's own script makes: no script to load, works with any CORS setup.
  const img = new Image();
  img.referrerPolicy = 'origin'; // not the whole address, which may hold an invite code
  img.src = `${GOATCOUNTER}?${q}`;
}

/**
 * How smoothly one match drew: frames, playing time and the frames that took
 * too long. Time with the tab hidden or the game paused is left out (the
 * browser stops drawing a hidden tab, which would look like one huge stall).
 */
export class MatchStats {
  readonly started = Date.now();
  frames = 0;
  /** Seconds of play that were drawn. */
  seconds = 0;
  /** Frames that took over 1/30 s: what a player sees as stutter. */
  slow = 0;
  /** The longest frame, in milliseconds. */
  worst = 0;

  /** What was played: mode, ships, online or not, draw quality, and whether the rules, ships or teams were tweaked. */
  readonly info: Record<string, string>;
  /** A player's online match: how the connection held up. */
  readonly net?: NetStats;

  constructor(info: Record<string, string>, net?: NetStats) { this.info = info; this.net = net; }

  /** From here on it is drawn at this quality. Its figures then say nothing about either. */
  changeQuality(quality: string): void { this.info.quality = this.frames ? 'mixed' : quality; }

  /** One frame of play that took `ms` milliseconds, as the browser counts them: a player who saves battery sees every other one or so, but this is how well the device keeps up. */
  frame(ms: number): void {
    if (ms <= 0 || ms > 1000) return; // a hidden tab or a pause, not a frame
    this.frames++;
    this.seconds += ms / 1000;
    if (ms > 1000 / 30) this.slow++;
    this.worst = Math.max(this.worst, ms);
  }

  get fps(): number { return this.seconds ? this.frames / this.seconds : 0; }
  get slowShare(): number { return this.frames ? this.slow / this.frames : 0; }
}

/** A wait on the other player this long is a hitch a player notices. */
const HITCH_MS = 100;
/** An input delay over this (the fixed delay online play used to have) counts toward high_delay_share. */
const HIGH_DELAY_MS = 100;
/** A wait this long is the other player away (their tab hidden: it stops playing), not lag. */
const AWAY_MS = 3000;

/** What a Lockstep counts. */
type FoughtDuel = { me: number; flownTicks: number; resyncs: number; lateTicks: number };

/**
 * How one online match held up for a player: time spent waiting for the other
 * player (the game stalls), the round trips measured, and the input
 * delay they set (src/lockstep.ts, Lockstep.retune). Paused time is left out, as in
 * MatchStats. Each duel begins with a short wait for the other side's first words.
 */
export class NetStats {
  /** Seconds of play lost waiting on the other player, in all (not counting their being away). */
  waitSeconds = 0;
  /** Waits of HITCH_MS or more. */
  hitches = 0;
  /** The longest wait, in milliseconds. */
  worstWaitMs = 0;
  /** Waits of AWAY_MS or more: the other player was away, so these count in none of the above. */
  aways = 0;
  /** Milliseconds of play (paused and away time left out), and how much of it had an input delay over HIGH_DELAY_MS. */
  playMs = 0;
  highDelayMs = 0;
  /** Each round trip measured (once a second), in milliseconds. */
  pings: number[] = [];
  /** The input delay when each round trip came back, in milliseconds. */
  delays: number[] = [];
  /** The running wait: how long it has gone on, and the play it has cost (ms). */
  private wait = 0;
  private lost = 0;
  /** The running wait's share of playMs and highDelayMs: counted once it ends, unless the other player was away. */
  private waitHigh = 0;
  /** Host: ticks played, and those played without the guest's keys for them, over the duels before this one. */
  private hosted = { flownTicks: 0, lateTicks: 0 };
  private duel: FoughtDuel | null = null;
  private resyncsBefore = 0;

  /** World resyncs, over every duel of the match. */
  get resyncs(): number { return this.resyncsBefore + (this.duel?.resyncs ?? 0); }

  /** Host: the share of ticks played without the guest's keys, which had not come in time; null for a guest. */
  get lateShare(): number | null {
    const now = this.duel ?? { me: 1, flownTicks: 0, lateTicks: 0 };
    return now.me === 0 ? (this.hosted.lateTicks + now.lateTicks) / Math.max(1, this.hosted.flownTicks + now.flownTicks) : null;
  }

  /**
   * One frame of play that took `ms` and played `played` ms of the match: `waited` if it
   * stopped short for want of a word from the other player (all of the frame or part of it).
   * `delayMs` is this player's input delay. `duel` is the running duel's Lockstep, for what it counts.
   */
  frame(ms: number, played: number, waited: boolean, delayMs: number, duel: FoughtDuel): void {
    if (duel !== this.duel) {
      this.resyncsBefore = this.resyncs;
      if (this.duel) this.hosted = { flownTicks: this.hosted.flownTicks + this.duel.flownTicks, lateTicks: this.hosted.lateTicks + this.duel.lateTicks };
      this.duel = duel;
    }
    const high = delayMs > HIGH_DELAY_MS + 0.5 ? ms : 0; // (12 ticks of 0.008333 s is 100 ms, give or take)
    if (!waited) {
      this.endWait();
      this.playMs += ms;
      this.highDelayMs += high;
      return;
    }
    this.wait += ms;
    this.lost += Math.max(0, ms - played);
    this.waitHigh += high;
  }

  /** A round trip took `pingMs`, with the input delay at `delayMs`. */
  measured(pingMs: number, delayMs: number): void {
    this.pings.push(pingMs);
    this.delays.push(delayMs);
  }

  /** A wait is over (or the match is): count it. */
  endWait(): void {
    if (this.wait >= AWAY_MS) this.aways++;
    else {
      this.playMs += this.wait;
      this.highDelayMs += this.waitHigh;
      this.waitSeconds += this.lost / 1000;
      if (this.wait >= HITCH_MS) this.hitches++;
      this.worstWaitMs = Math.max(this.worstWaitMs, this.wait);
    }
    this.wait = this.lost = this.waitHigh = 0;
  }
}

/** The middle value of some numbers (0 for none). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** One duel that was fought to the end (a gauntlet has one for each fight). Player order: ships[0] is player 1's. */
export interface DuelReport {
  /** Ship ids, or 'custom' for a player's own ship. */
  ships: string[];
  /** Crew at the start and at the end, as a percentage of the ship's normal crew (0 = destroyed; a ship that steals crew can pass 100). */
  crewStart: number[];
  crewEnd: number[];
  /** The winning player (0 or 1), or -1 when both died. */
  winner: number;
  seconds: number;
  /** Who flew each ship: human, ai, ai-easy or ai-hard. */
  pilots: string[];
  /** What was played: mode, players, quality, tweaked (as MatchStats.info), and in a gauntlet which fight, and the upgrades of player 1's ship. */
  info: Record<string, string>;
}

/**
 * A duel ended: send it to Sentry as a log line ("duel <ship> vs <ship>")
 * whose attributes hold the ships, their crew at start and end and the
 * winner. Explore -> Logs can count wins per ship or average the crew left.
 */
export function reportDuel(d: DuelReport): void {
  if (!on || !sentry) return;
  const [a, b] = d.ships;
  sentry.logger.info(`duel ${a} vs ${b}`, {
    ...d.info,
    ship_1: a,
    ship_2: b,
    crew_start_1: d.crewStart[0],
    crew_start_2: d.crewStart[1],
    crew_end_1: d.crewEnd[0],
    crew_end_2: d.crewEnd[1],
    pilot_1: d.pilots[0],
    pilot_2: d.pilots[1],
    winner: d.winner < 0 ? 'draw' : d.ships[d.winner],
    loser: d.winner < 0 ? 'draw' : d.ships[1 - d.winner],
    winner_player: d.winner < 0 ? 'draw' : String(d.winner + 1),
    winner_crew_left: d.winner < 0 ? 0 : d.crewEnd[d.winner],
    winner_pilot: d.winner < 0 ? 'draw' : d.pilots[d.winner],
    duel_seconds: Math.round(d.seconds),
  });
}

/** An online match's numbers, for Sentry (match.online.* metrics and span attributes). */
export function onlineNumbers(stats: MatchStats): Record<string, number> | null {
  const n = stats.net;
  if (!n) return null;
  n.endWait();
  const round = (x: number) => Math.round(x);
  return {
    wait_share: n.playMs ? Math.round((n.waitSeconds * 1000 / n.playMs) * 1000) / 1000 : 0,
    wait_seconds: Math.round(n.waitSeconds * 10) / 10,
    hitches: n.hitches,
    worst_wait_ms: round(n.worstWaitMs),
    ping_ms: round(median(n.pings)),
    worst_ping_ms: round(Math.max(0, ...n.pings)),
    delay_ms: round(median(n.delays)),
    worst_delay_ms: round(Math.max(0, ...n.delays)),
    resyncs: n.resyncs,
    aways: n.aways,
    ...(n.lateShare === null ? {} : { late_keys_share: Math.round(n.lateShare * 1000) / 1000 }),
    high_delay_share: n.playMs ? Math.round((n.highDelayMs / n.playMs) * 1000) / 1000 : 0,
  };
}

/**
 * An online game went over one of the limits on what the other browser may ask of this one, and ended:
 * counted in Sentry as match.online.over_limit, by which `limit` (things: over MAX_BODIES in the world;
 * time: too much of this page's), the match (`info`) and `where` it showed.
 */
export function reportOverLimit(limit: 'things' | 'time', info: Record<string, string>, where: { role: string; kind: string; tweaked: string }): void {
  if (!on || !sentry) return;
  sentry.metrics.count('match.online.over_limit', 1, { attributes: { ...info, ...where, limit } });
}

/**
 * The other browser sent a message that makes no sense where the online game stands (OnlineSession.outOfTurn): a
 * warning in Sentry's logs, "online message out of turn: <type>", with who got it (`role`) and what their game was doing.
 */
export function reportOutOfTurn(type: string, where: { role: string; state: string; mode: string }): void {
  logWarning(`online message out of turn: ${type}`, { message_type: type, ...where });
}

const ONLINE_UNITS: Record<string, string> = {
  wait_share: 'ratio', late_keys_share: 'ratio', high_delay_share: 'ratio', wait_seconds: 'second', worst_wait_ms: 'millisecond',
  ping_ms: 'millisecond', worst_ping_ms: 'millisecond', delay_ms: 'millisecond', worst_delay_ms: 'millisecond',
};

/**
 * A match ended (`how`: finished or quit): send how well it drew to Sentry,
 * as metrics (match.fps, match.slow_frame_share, match.worst_frame_ms: chart
 * them by quality, mode or players) and as a "match" span in the traces.
 * A player's online match also sends how the connection held up
 * (match.online.wait_share, hitches, ping_ms, delay_ms...: onlineNumbers).
 */
export function reportMatch(stats: MatchStats, how: 'finished' | 'quit'): void {
  if (!on || !sentry || stats.frames < 30) return;
  const attributes = { ...stats.info, how };
  sentry.metrics.distribution('match.fps', stats.fps, { attributes });
  sentry.metrics.distribution('match.slow_frame_share', stats.slowShare, { unit: 'ratio', attributes });
  sentry.metrics.distribution('match.worst_frame_ms', stats.worst, { unit: 'millisecond', attributes });
  sentry.metrics.distribution('match.play_seconds', stats.seconds, { unit: 'second', attributes });
  const online = onlineNumbers(stats);
  for (const [k, v] of Object.entries(online ?? {})) sentry.metrics.distribution(`match.online.${k}`, v, { unit: ONLINE_UNITS[k], attributes });
  const span = sentry.startInactiveSpan({
    name: `match ${stats.info.mode ?? ''}`.trim(),
    op: 'game.match',
    startTime: stats.started / 1000,
    forceTransaction: true,
    attributes: {
      ...attributes,
      fps: Math.round(stats.fps * 10) / 10,
      slow_frame_share: Math.round(stats.slowShare * 1000) / 1000,
      worst_frame_ms: Math.round(stats.worst),
      play_seconds: Math.round(stats.seconds),
      ...Object.fromEntries(Object.entries(online ?? {}).map(([k, v]) => [`online_${k}`, v])),
    },
  });
  span.end();
}
