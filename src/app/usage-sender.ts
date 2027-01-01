// Tells the usage service (services/usage/README.md) that this page was opened, and how each match on it was played (src/match/match-usage.ts),
// and what happened in its online games (src/online/online-log.ts).
// Only the live site's words are kept: whatever else reports (src/telemetry/telemetry.ts) sends them as a trial, to be checked and no more.
// A match that doesn't get through is gone, and nobody is told but us, if the service refuses it. Steps go along with the next message: those of a
// player whose connection fails tell the most.

import type { SentMatch } from '../match/match-usage.ts';
import { BALANCE, RELEASE } from '../browser/release.ts';
import { browserStorage, keep } from '../browser/storage.ts';
import { reports, reportError, sendAnyway, visit, whoReports } from '../telemetry/telemetry.ts';
import type { NotedStep } from '../online/online-log.ts';
import {
  matchesAtLeast,
  MAX_ONLINE_STEPS,
  USAGE_SERVICE,
  type SentUsage,
  type VisitRow,
} from '../telemetry/usage-rows.ts';

/** How many matches this browser has played. */
const PLAYED_KEY = 'starMelee.matchesPlayed';
/** The most that a browser sends for a page that has gone. */
const MOST_LEFT_BEHIND = 60_000;

const howMany = (): number => {
  const storage = browserStorage();
  return storage ? Number(storage.getItem(PLAYED_KEY) ?? 0) : NaN;
};

/** The browsers that say what they are in their user agent, the first that fits first: most call themselves Chrome or Safari besides. */
const BROWSERS: readonly [RegExp, string][] = [
  [/HeadlessChrome/, 'headless-chrome'],
  [/Edg(e|A|iOS)?\//, 'edge'],
  [/OPR\/|OPiOS\//, 'opera'],
  [/SamsungBrowser\//, 'samsung'],
  [/Firefox\/|FxiOS\//, 'firefox'],
  [/Chrome\/|CriOS\//, 'chrome'],
  [/Safari\//, 'safari'],
];
const SYSTEMS: readonly [RegExp, string][] = [
  [/iPhone|iPod/, 'ios'],
  [/iPad/, 'ipados'],
  [/Android/, 'android'],
  [/Windows/, 'windows'],
  [/CrOS/, 'chromeos'],
  [/Macintosh/, 'macos'],
  [/Linux/, 'linux'],
];
/** The browser and the system that this user agent names. (An iPad says that it is a Mac, but a Mac has no touch screen.) */
export function deviceOf(userAgent: string, touch: boolean): Pick<VisitRow, 'browser' | 'operating_system'> {
  const first = (all: typeof BROWSERS) => all.find(([is]) => is.test(userAgent))?.[1] ?? 'other';
  const system = first(SYSTEMS);
  return { browser: first(BROWSERS), operating_system: system === 'macos' && touch ? 'ipados' : system };
}

function hostOf(address: string): string {
  let host = '';
  try {
    host = new URL(address).hostname;
  } catch {
    /* there is none */
  }
  return host.startsWith('[') ? 'other' : host || 'none'; // (a bare IPv6 address says nothing)
}

let row: VisitRow | null = null;

/** This visit, as it is when the page opens. */
function visitRow(page: VisitRow['page_name']): VisitRow {
  const touch = navigator.maxTouchPoints > 0;
  return {
    visit_id: visit,
    page_name: page,
    game_version: RELEASE.id,
    balance_version: BALANCE ?? 0,
    matches_played_before_at_least: matchesAtLeast(howMany()),
    ...deviceOf(navigator.userAgent, touch),
    screen_width: Math.round(screen.width),
    screen_height: Math.round(screen.height),
    window_width: Math.round(innerWidth),
    window_height: Math.round(innerHeight),
    pixel_density: Math.round(devicePixelRatio * 100) / 100 || 1,
    has_touch_screen: touch,
    referring_site: hostOf(document.referrer),
  };
}

/** This page has been opened. Call it once, before any match. */
export function sendVisit(page: VisitRow['page_name']): void {
  if (!reports) return;
  row = visitRow(page);
  send(null);
}

/** A match has ended, or was left. (The visit goes along, in case its own message was lost.) */
export function sendUsage(match: SentMatch): void {
  if (!reports || !row) return;
  if (match.browser_role !== 'spectator') keep(PLAYED_KEY, String((howMany() || 0) + 1));
  send(match);
}

/** Steps that did not get through. They go along with whatever is sent next. */
let unsent: NotedStep[] = [];

/** Something happened in an online game. */
export function sendOnlineStep(step: NotedStep): void {
  if (!reports || !row) return;
  unsent.push(step);
  send(null);
}

function send(match: SentUsage['match']): void {
  const going = unsent.slice(-MAX_ONLINE_STEPS);
  unsent = [];
  const keepSteps = () => {
    unsent.push(...going);
  }; // (the service keeps once what it gets twice)
  post(JSON.stringify(messageOf(match, going)), keepSteps);
}

/** What to tell the service: the visit as it is now, a match if one has ended, and these steps. */
function messageOf(match: SentUsage['match'], going: readonly NotedStep[]): SentUsage {
  const online_steps = going.map(({ at, ...step }) => ({
    ...step,
    seconds_ago: Math.max(0, Math.round((performance.now() - at) / 1000)),
  }));
  // (performance.now() counts from when this page began to load, whatever the device's clock says.)
  return {
    is_trial: whoReports() !== 'production',
    visit: { ...row!, seconds_since_opened: Math.round(performance.now() / 1000) },
    match,
    ...(online_steps.length && { online_steps }),
  };
}

/** Send a message. `tryLater`: it did not get through, but may the next time. */
function post(body: string, tryLater: () => void): void {
  // (`keepalive`: also when the page is closing. A browser refuses that for more than 64 kB, with whatever else is on its way.)
  sendAnyway(fetch)(`${USAGE_SERVICE}/usage`, { method: 'POST', body, keepalive: body.length < MOST_LEFT_BEHIND }).then(
    async (res) => {
      if (res.ok) return;
      if (res.status === 429 || res.status >= 500) {
        tryLater();
        return;
      } // (this address sent too much, or the service has a trouble of its own, which it reports itself)
      const { wrong = [] } = (await res.json().catch(() => ({}))) as { wrong?: string[] };
      reportError(
        new Error(`The usage service did not take what we sent: ${res.status} ${wrong.join(', ')}`),
        {},
        'usage-refused',
      );
    },
    tryLater,
  ); // (no connection, or something in the browser that blocks it)
}
