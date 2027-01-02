// What the usage page says (src/pages/tools/usage.tsx), worked out from the service's totals (services/usage/cloudflare/totals.ts) for what is picked on it: how the
// ships do against their scores, which options earn their place, and who plays. It never touches the page.

import {
  AGES,
  DAYS,
  OPTIONS,
  type OnlineTrouble,
  type Option,
  type Slice,
  type Totals,
} from '../../../services/usage/cloudflare/totals.ts';
import { shipIdOfNow } from '../../config/old-ship-ids.ts';
import { ROSTER_LINE, winRateAgainst } from './score-line.ts';

/** What is picked at the top of the page. */
export interface Picked {
  /** Visits of so many days back at most. */
  days: (typeof AGES)[number];
  balance: number | 'all';
  players: 'all' | 'new' | 'back';
  device: 'all' | 'touch' | 'computer';
}
export const EVERYTHING: Picked = { days: Infinity, balance: 'all', players: 'all', device: 'all' };

// When a number is enough to act on.
/** An option is hardly used when a smaller share of the visits than this changes it, of at least so many that could. */
const HARDLY_USED = 0.02,
  ENOUGH_VISITS = 150;
/** Another default would be better when a larger share of the matches than this has the same other value, of at least so many. */
const MOST = 0.5,
  ENOUGH_MATCHES = 50;
/** A ship's score is wrong when it wins so many points more or less often than its score and those of the ships it met predict, over so many fights from so many visits. */
const FAR_OFF = 10,
  ENOUGH_FIGHTS = 100,
  ENOUGH_SHIP_VISITS = 20;
/** How often a special goes unused is said from so many fights on. */
const ENOUGH_SPECIAL_FIGHTS = 30;

type PartOfSlice = Omit<Slice, 'age'> & { age?: number };

/** These rows added up by `key`, column by column. */
function addUp<R extends PartOfSlice, C extends keyof R & string>(
  rows: readonly R[],
  picked: Picked,
  key: (row: R) => string,
  ...columns: C[]
): Map<string, Record<C, number>> {
  const sums = new Map<string, Record<C, number>>();
  for (const row of rows) {
    if (!isIn(picked, row)) continue;
    const sum = sums.get(key(row)) ?? (Object.fromEntries(columns.map((c) => [c, 0])) as Record<C, number>);
    for (const c of columns) sum[c] += row[c] as number;
    sums.set(key(row), sum);
  }
  return sums;
}

const isIn = ({ days, balance, players, device }: Picked, s: PartOfSlice): boolean =>
  (s.age === undefined || AGES[s.age] <= days) &&
  (balance === 'all' || s.balance_version === balance) &&
  (players === 'all' || s.is_new === (players === 'new' ? 1 : 0)) &&
  (device === 'all' || !!s.has_touch_screen === (device === 'touch'));

/** Where chance could put a share of `n`, 19 times out of 20 (Wilson's interval), from 0 to 1. */
export function chanceRange(share: number, n: number): [low: number, high: number] {
  const z = 1.96,
    d = 1 + (z * z) / n,
    middle = (share + (z * z) / (2 * n)) / d,
    half = (z * Math.sqrt((share * (1 - share)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, middle - half), Math.min(1, middle + half)];
}

/** How a ship did in fights between two people. Shares are in percent. */
export interface ShipFigures {
  id: string;
  fights: number;
  visits: number;
  /** A draw is half a win. */
  won: number;
  low: number;
  high: number;
  /** The mean of its scores in those fights, as a score may have changed since. */
  score: number;
  /** The same of the ships it met. */
  opponents: number;
  predicted: number;
  verdict: 'too strong' | 'too weak' | 'as its score says' | 'not sure yet';
}

/** What is said of an option. */
export type OptionVerdict = 'hardly used' | 'another default' | 'earns its place' | 'not sure yet';
export interface OptionFigures {
  id: string;
  label: string;
  /** Visits that could change it, and the share of them that did, in percent. */
  visits: number;
  changed: number;
  verdict: OptionVerdict;
  says: string;
}
const OPTION_LABELS: Record<Option, string> = {
  special_rule: 'Special rules',
  hazards: 'Hazards',
  changing_centre: 'Changing centre',
  team_goal: 'What two teams fight about',
  mission_level: 'Level of a mission',
  campaign_difficulty: 'Campaign difficulty',
  computer_level: 'Computer level',
  budgets: 'Handicap (points for ships)',
  extra_points: 'Handicap (extra points for a team)',
  ships_kept: 'Keeping ships',
  daily_run: 'Daily gauntlet',
  tweaks: 'Tweaks',
};
/** The settings, by the words of the Settings page. */
export const SETTING_LABELS = {
  music: 'Music',
  cameraShake: 'Camera shake',
  detail: 'Detail',
  frameRate: 'Show frame rate',
  shipGauges: 'Crew and energy around ships',
  shipMarks: 'Ship markers',
  gravityRings: 'Rings showing gravity',
  wayOut: 'Arrow out of deep gravity',
  jokes: 'Jokes',
  highlights: 'Highlights afterwards',
  keyLayout: 'Keys',
  letters: 'Letters on the keyboard',
  volume: 'Volume',
  muted: 'Sound off',
};

const MODE_LABELS: Record<string, string> = {
  duel: 'Duel',
  free: 'Free for all',
  teams: 'Two teams',
  pve: 'PvE',
  gauntlet: 'Gauntlet',
  campaign: 'Campaign',
  practice: 'Practice',
};
/** The verdicts, those to act on first. */
const FIRST: readonly OptionVerdict[] = ['hardly used', 'another default', 'earns its place', 'not sure yet'];

/** Everything on the page. */
export interface Figures {
  visits: number;
  matches: number;
  hours: number;
  /** One against one, between people, with ships of the game. */
  fightsBetweenPeople: number;
  /** Those that can be judged first, and of these the furthest from what their score predicts. */
  ships: ShipFigures[];
  modes: { label: string; hours: number }[];
  /** The last two weeks. `day`: counted from 1970. */
  days: { day: number; visits: number }[];
  options: OptionFigures[];
  /** How many visits got so far. */
  steps: { label: string; visits: number }[];
  /** Games in which somebody tried to join, and beside them those where nobody came. Of each trouble, how many games it spoiled, and how many got over it. */
  online: {
    games: number;
    wentWell: number;
    playedOn: number;
    wentWrong: number;
    nobodyCame: number;
    troubles: { label: string; wentWrong: number; playedOn: number }[];
  };
  /** Only ships with enough fights. `unused`: in percent. */
  specials: { id: string; fights: number; unused: number }[];
}

const TROUBLE_LABELS: Record<OnlineTrouble, string> = {
  versions: 'Different versions of the game, after a release',
  lost: 'Lost the connection in a match',
  connecting: 'Could not connect',
  stuck: 'The game stood still',
  'broke-down': 'Got something that could not be played',
};
/** `n` of `all`, in words that never call a few none, or nearly all of them all. */
export function percent(n: number, all: number): string {
  const p = (100 * n) / all;
  if (n && p < 1) return 'under 1%';
  return n < all && p > 99 ? 'over 99%' : `${Math.round(p)}%`;
}

export function figuresOf(totals: Totals, picked: Picked): Figures {
  const visits = visitSums(totals, picked),
    modes = modeSums(totals, picked),
    ships = allShipFigures(totals, picked);
  return {
    visits: visits.visits,
    matches: modes.reduce((sum, [, m]) => sum + m.matches, 0),
    hours: inHours(modes.reduce((sum, [, m]) => sum + m.seconds, 0)),
    fightsBetweenPeople: ships.reduce((sum, s) => sum + s.fights, 0) / 2, // (each fight is counted for both its ships)
    ships: ships.sort(furthestOffFirst),
    modes: hoursByMode(modes),
    days: lastDays(totals, picked),
    options: optionsToActOnFirst(totals, picked, visits),
    steps: stepsOf(visits),
    online: onlineFigures(totals, picked),
    specials: unusedSpecials(totals, picked),
  };
}

function onlineFigures(totals: Totals, picked: Picked): Figures['online'] {
  const games = addUp(totals.online, picked, (o) => `${o.outcome}/${o.trouble}`, 'games'),
    of = (outcome: string, trouble: OnlineTrouble | null = null) => games.get(`${outcome}/${trouble}`)?.games ?? 0;
  const troubles = (Object.keys(TROUBLE_LABELS) as OnlineTrouble[]).map((t) => ({
    label: TROUBLE_LABELS[t],
    wentWrong: of('went-wrong', t),
    playedOn: of('played-on', t),
  }));
  const wentWell = of('went-well'),
    playedOn = troubles.reduce((n, t) => n + t.playedOn, 0),
    wentWrong = troubles.reduce((n, t) => n + t.wentWrong, 0);
  return {
    games: wentWell + playedOn + wentWrong,
    wentWell,
    playedOn,
    wentWrong,
    nobodyCame: of('nobody-came'),
    troubles,
  };
}

type VisitSums = Record<'visits' | 'played' | 'browser_matches' | 'started' | 'finished' | 'again', number>;
type ModeSums = [mode: string, sums: Record<'matches' | 'seconds', number>][];

const inHours = (seconds: number): number => seconds / 3600;

function visitSums(totals: Totals, picked: Picked): VisitSums {
  const every = () => '';
  return (
    addUp(totals.visits, picked, every, 'visits', 'played', 'browser_matches', 'started', 'finished', 'again').get(
      '',
    ) ?? { visits: 0, played: 0, browser_matches: 0, started: 0, finished: 0, again: 0 }
  );
}

/** The matches and time of each mode, a melee's by how its sides are made up. */
function modeSums(totals: Totals, picked: Picked): ModeSums {
  return [...addUp(totals.modes, picked, (m) => (m.mode === 'melee' ? m.melee_sides : m.mode), 'matches', 'seconds')];
}

/** The modes by the time spent in them, the most first. */
const hoursByMode = (modes: ModeSums): Figures['modes'] =>
  modes
    .map(([id, m]) => ({ label: MODE_LABELS[id] ?? id, hours: inHours(m.seconds) }))
    .sort((a, b) => b.hours - a.hours);

function allShipFigures(totals: Totals, picked: Picked): ShipFigures[] {
  return [
    ...addUp(
      totals.ships,
      picked,
      (s) => shipIdOfNow(s.ship_id),
      'fights',
      'won',
      'drawn',
      'scores',
      'opponent_scores',
      'visits',
    ),
  ].map(([id, sums]) => shipFigures(id, sums));
}

function shipFigures(
  id: string,
  {
    fights,
    won,
    drawn,
    scores,
    opponent_scores,
    visits,
  }: Record<'fights' | 'won' | 'drawn' | 'scores' | 'opponent_scores' | 'visits', number>,
): ShipFigures {
  const share = (won + drawn / 2) / fights,
    [low, high] = chanceRange(share, fights),
    score = scores / fights,
    opponents = opponent_scores / fights,
    predicted = winRateAgainst(ROSTER_LINE, score, opponents);
  return {
    id,
    fights,
    visits,
    won: 100 * share,
    low: 100 * low,
    high: 100 * high,
    score,
    opponents,
    predicted: 100 * predicted,
    verdict: shipVerdict(100 * (share - predicted), fights, visits),
  };
}

/** `off`: by how many points it wins more often than predicted. */
function shipVerdict(off: number, fights: number, visits: number): ShipFigures['verdict'] {
  if (fights < ENOUGH_FIGHTS || visits < ENOUGH_SHIP_VISITS) return 'not sure yet';
  if (Math.abs(off) < FAR_OFF) return 'as its score says';
  return off > 0 ? 'too strong' : 'too weak';
}

/** Those that can be judged before those that can't, and among each the furthest from what their score predicts. */
const furthestOffFirst = (a: ShipFigures, b: ShipFigures): number =>
  Number(a.verdict === 'not sure yet') - Number(b.verdict === 'not sure yet') ||
  Math.abs(b.won - b.predicted) - Math.abs(a.won - a.predicted);

/** The visits of each of the last days, up to the day the totals were counted on. */
function lastDays(totals: Totals, picked: Picked): Figures['days'] {
  const days = addUp(totals.days, picked, (d) => String(d.day), 'visits'),
    today = Math.floor(totals.counted_at / (24 * 60 * 60_000));
  return Array.from({ length: DAYS }, (_, i) => today - DAYS + 1 + i).map((day) => ({
    day,
    visits: days.get(String(day))?.visits ?? 0,
  }));
}

/** The verdicts of the options and settings, those to act on first. */
function optionsToActOnFirst(totals: Totals, picked: Picked, visits: VisitSums): OptionFigures[] {
  const could = addUp(totals.options, picked, (o) => o.option, 'visits', 'changed'),
    values = addUp(totals.values, picked, (v) => `${v.option}=${v.value}`, 'matches');
  const valuesOf = (option: string) =>
    [...values]
      .filter(([key]) => key.startsWith(`${option}=`))
      .map(([key, { matches }]): [string, number] => [key.slice(option.length + 1), matches]);
  const options = (Object.keys(OPTIONS) as Option[]).map((id) => {
    const all = valuesOf(id),
      { visits: n = 0, changed = 0 } = could.get(id) ?? {};
    return optionFigures(
      id,
      OPTION_LABELS[id],
      n,
      changed,
      all.reduce((sum, [, matches]) => sum + matches, 0),
      all.filter(([value]) => value !== OPTIONS[id].usual),
    );
  });
  const settings = Object.entries(SETTING_LABELS).map(([name, label]) =>
    optionFigures(
      `setting.${name}`,
      `Setting: ${label}`,
      visits.played,
      could.get(`setting.${name}`)?.changed ?? 0,
      visits.browser_matches,
      valuesOf(`setting.${name}`),
    ),
  );
  return [...options, ...settings].sort(
    (a, b) => FIRST.indexOf(a.verdict) - FIRST.indexOf(b.verdict) || a.changed - b.changed || b.visits - a.visits,
  );
}

/** These are on for one match, and these values are no single choice, so neither can be a default. */
const FOR_ONE_MATCH: readonly string[] = [
    'daily_run',
    'tweaks',
    'budgets',
    'extra_points',
    'ships_kept',
  ] satisfies Option[],
  NO_CHOICE = ['mixed', 'custom', 'tweaked'];
const SWITCHED: Record<string, string> = { 1: 'on', 0: 'off' };

function optionFigures(
  id: string,
  label: string,
  visits: number,
  changedVisits: number,
  matches: number,
  values: readonly [value: string, matches: number][],
): OptionFigures {
  const changed = visits ? changedVisits / visits : 0,
    [top, most] = values.reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0]);
  const about = { id, label, visits, changed: 100 * changed };
  if (matches >= ENOUGH_MATCHES && most > MOST * matches && !FOR_ONE_MATCH.includes(id) && !NO_CHOICE.includes(top))
    return {
      ...about,
      verdict: 'another default',
      says: `Most matches have "${SWITCHED[top] ?? top}", so try that as the default`,
    };
  if (visits < ENOUGH_VISITS)
    return { ...about, verdict: 'not sure yet', says: `Only ${visits} ${visits === 1 ? 'visit' : 'visits'} so far` };
  if (changed < HARDLY_USED)
    return { ...about, verdict: 'hardly used', says: 'Hardly used: rework it, move it or remove it' };
  return { ...about, verdict: 'earns its place', says: 'Earns its place' };
}

/** How far the visits got. */
const stepsOf = ({ visits, started, finished, again }: VisitSums): Figures['steps'] => [
  { label: 'Opened the page', visits },
  { label: 'Started a match', visits: started },
  { label: 'Finished one', visits: finished },
  { label: 'Started another', visits: again },
];

function unusedSpecials(totals: Totals, picked: Picked): Figures['specials'] {
  return [...addUp(totals.specials, picked, (s) => shipIdOfNow(s.ship_id), 'fights', 'unused')]
    .filter(([, s]) => s.fights >= ENOUGH_SPECIAL_FIGHTS)
    .map(([id, { fights, unused }]) => ({ id, fights, unused: (100 * unused) / fights }))
    .sort((a, b) => b.unused - a.unused);
}

/** The balance versions that can be picked, the newest first. */
export const versionsIn = (totals: Totals): number[] =>
  [...new Set(totals.visits.map((v) => v.balance_version))].filter(Boolean).sort((a, b) => b - a);

/** What the page says first. */
export function headline({ visits, ships, options }: Figures): string {
  if (!visits) return 'No visits to show';
  const wrong = ships.filter((s) => s.verdict === 'too strong' || s.verdict === 'too weak').length,
    having = (verdict: OptionVerdict) => options.filter((o) => o.verdict === verdict).length,
    unused = having('hardly used'),
    others = having('another default');
  const said = [
    wrong && `${wrong} ${wrong === 1 ? 'ship is' : 'ships are'} far from what the score predicts`,
    unused && `${unused} ${unused === 1 ? 'option is' : 'options are'} hardly used`,
    others && `${others} ${others === 1 ? 'option needs' : 'options need'} another default`,
  ].filter((s) => typeof s === 'string');
  if (said.length) return [said.slice(0, -1).join(', '), said.at(-1)].filter(Boolean).join(', and ');
  return ships.some((s) => s.verdict !== 'not sure yet') || options.some((o) => o.verdict !== 'not sure yet')
    ? 'Nothing stands out so far'
    : 'Too few matches to judge anything yet';
}
