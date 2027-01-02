// The gauntlet's screens: its side of the menu (with player 2's open seat, and what the lists of the leaderboard are made of), the choice between two fights, and its part of the
// result screen. The rules are in src/gauntlet/gauntlet.ts, and src/match/modes/gauntlet.ts runs it.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ComponentPropsWithRef,
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
  MouseEvent as ReactMouseEvent,
} from 'react';
import { keyLabel } from '../../settings/key-letters.ts';
import { SKILL_NAMES } from '../../config/skill.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import {
  Badge,
  Button,
  Card,
  CardList,
  COLUMN_BESIDE_CARDS,
  cx,
  Detail,
  Hint,
  HoldButton,
  KeyButton,
  KeyOf,
  Note,
  Overlay,
  Panel,
  Role,
  Sub,
  SwitchButton,
  SwitchRow,
  Title,
  useKeysTakeFocus,
} from '../../ui/kit/ui-kit.tsx';
import { scrollToShow } from '../../ui/kit/ui-layout.ts';
import { dayName } from '../../leaderboard/day.ts';
import type { Daily, DayList } from '../../leaderboard/daily.ts';
import { WINGMAN, type CoopRecord, type CoopRun } from '../coop.ts';
import { upgradeById, type GauntletRun, type Offer, type RunRecord } from '../gauntlet.ts';
import type { Stop } from '../gauntlet-map.ts';
import type { Fitting } from '../../fight-setup/improvements.ts';
import { pointsParts } from '../gauntlet-points.ts';
import { ordinal, standingOf, type Neighbour, type Standing } from '../../leaderboard/standing.ts';
import { combined } from '../../fight-setup/upgrades.ts';
import { PlayerNameBox } from '../../ui/kit/player-name-box.tsx';
import {
  goesLater,
  mayPress,
  TRIES_ALONE,
  type Deleting,
  type Leaderboard,
  type Renaming,
  type Sending,
} from '../../leaderboard/leaderboard.ts';
import { isRude, nameToShow } from '../../leaderboard/rude-names.ts';
import { besideAI, LISTED, SEASON, SEASON_NEWS, type ShownRun } from '../../leaderboard/sent-run.ts';
import type { Over } from '../../leaderboard/unsent-runs.ts';
import type { GauntletMission, ShipConfig, UpgradeStats } from '../../config/types.ts';
import { missionText, RunMap, stopColor, stopText } from './gauntlet-map-ui.tsx';
import type { OnlineSession } from '../../online/online.ts';
import type { Game } from '../../app/main.ts';
import type { Act } from '../../match/screen-keys.ts';
import { LeaveRun, runNote } from '../../ui/kit/between-ui.tsx';
import type { ModeScreens, Result } from '../../ui/kit/mode-ui.ts';
import { LIST_HEIGHT, OpenSeats, pickNews, PlayerColumn, SHIP_TAP_HINT, SkillPicker } from '../../ui/kit/picker-ui.tsx';
import { RecordLine } from '../../ui/kit/ship-record-ui.tsx';
import { DAILY_HELP, gauntletIntro } from '../gauntlet-words.ts';
import { RAID } from '../../config/reserved-ids.ts';

type GameProps = { g: Game };
/** The gauntlet for one or for two: whose runs they are. */
export type Mode = Game['runMode'];

export const pointsText = (points: number): string => `${points.toLocaleString('en')} point${points === 1 ? '' : 's'}`;
export const crewText = (crew: number): string => `${crew} crew`;

// ---------------------------------------------------------------- menu

/** Opens the leaderboard (leaderboard-ui.tsx). Runs that are stuck are marked on it, as what to do about them is there. */
export function BoardButton({ g }: GameProps) {
  const { stuck, unsent } = g.gauntlet.leaderboard,
    // (A spectator may have a wide button for a free seat beside it, and the gear is close in a narrow window.)
    short = g.spectating;
  return (
    <Button
      id="btn-board"
      title={short ? 'Leaderboard' : undefined}
      aria-haspopup="dialog"
      className="absolute top-1/2 left-full ml-3 flex -translate-y-1/2 items-center gap-2 px-3.5 py-2 text-sm whitespace-nowrap phone:static phone:ml-0 phone:translate-y-0 phone:px-3"
      onClick={() => g.gauntlet.openBoard()}
    >
      <Icon d={TROPHY} className="size-4 flex-none text-gold" />
      <span className={cx(short && 'sr-only')}>Leaderboard</span>
      {(stuck || unsent.all.some((u) => u.over)) && (
        <b className="stuck text-gold">
          <span aria-hidden="true">!</span>
          <span className="sr-only">: there is news of a run you sent</span>
        </b>
      )}
    </Button>
  );
}

const OLD_COPY = "This copy of the game doesn't have all of today's ships. Reload the page to get the newest.";
const SHIPS_MISSING = "Your tweaks take away some of today's ships.";
/** Why today's run can't be flown (yet). */
export function notToday({ tweaks }: Game, { daily }: Mode): string {
  if (daily.run) return tweaks.tweaked ? SHIPS_MISSING : OLD_COPY;
  return daily.down ? "Today's run can't be reached right now." : "Loading today's run…";
}

/** The run of each player. */
const runsOf = (run: GauntletRun | CoopRun): readonly GauntletRun[] => ('runs' in run ? run.runs : [run]);

/** Today's run in a few words, for a screen reader. */
export function todaysNews(g: Game): string {
  const { todays } = g.runMode;
  if (!todays) return notToday(g, g.runMode);
  const { ships, ahead } = todays,
    runs = runsOf(ahead);
  const who =
      ships.length > 1
        ? ships.map((s, i) => `${flyerNews(g, i)} the ${s.name}`).join(', ')
        : `you fly the ${ships[0].name}`,
    stops = ahead.map.map((column, i) => column.map((stop) => stopText(g.config, runs, i, stop).title).join(' or '));
  return `Today's run: ${who}. The map: ${stops.join(', then ')}.`;
}

/** The same of ship i of two, here or online, in a line for a screen reader: "Ann flies". */
function flyerNews({ online, coop: { wingmanPicked: wingman } }: Game, i: number): string {
  if (online) return i === online.me ? 'you fly' : `${online.nameOf(i)} flies`;
  return i && wingman ? `a computer wingman (${SKILL_NAMES[wingman]}) flies` : `player ${i + 1} flies`;
}

/** After a list or today's run couldn't be loaded. `leaving`: its ref, as it goes when it has done its job. `busy`: it is trying. */
const TryAgain = ({
  leaving,
  busy,
  load,
}: {
  leaving: Ref<HTMLButtonElement>;
  busy: boolean;
  load: () => Promise<void>;
}) => (
  <Button
    ref={leaving}
    className="px-2 py-0.5 aria-disabled:opacity-50"
    aria-disabled={busy}
    onClick={() => void load()}
  >
    Try again
  </Button>
);

/** Why today's run can't be flown, and the button to try again, if that is all there is to it. */
const NotToday = ({ g, mode, leaving }: GameProps & { mode: Mode; leaving: Ref<HTMLButtonElement> }) => (
  <NoRuns>
    {notToday(g, mode)}{' '}
    {mode.daily.down && !mode.daily.run && (
      <TryAgain leaving={leaving} busy={mode.daily.loading} load={() => mode.daily.load({ day: null })} />
    )}
  </NoRuns>
);

/** What player i of two at this keyboard is called on the leaderboard. */
export const SeatName = ({ g, i, className }: GameProps & { i: number; className?: string }) => (
  <PlayerNameBox
    g={g}
    id={`seat-name-${i}`}
    second={i === 1}
    label={`Player ${i + 1}'s name`}
    placeholder="Name"
    className={cx('w-0 min-w-0 flex-1 py-0', className)}
  />
);

/** What is said if that can't be shown there. */
export const seatNameRefused = (g: Game, i: number): ReactNode =>
  isRude(nameTyped(g, i)) ? (
    <span role="status" className="name-refused text-gold">
      This name can't go on the leaderboard
    </span>
  ) : null;

/** What is typed as the name of player i of two at this keyboard. A wingman has none. */
function nameTyped(g: Game, i: number): string {
  if (i === 0) return g.myName;
  return g.coop.wingmanPicked ? '' : g.coop.partnerName;
}

/** For a ✕ in the corner of a card: it makes the row of the name no higher, and on a phone lies over the areas of the skill's buttons, which reach up to it. */
const IN_CARD_CORNER =
  '-my-0.5 phone:text-2xs phone:relative phone:z-1 phone:after:absolute phone:after:-top-1 phone:after:-right-2 phone:after:bottom-0 phone:after:-left-0.5';

/** In place of the ship list: what everyone flies today. */
export function TodaysShips({ g, className }: GameProps & { className: string }) {
  const { online } = g,
    { daily, todays } = g.runMode,
    { ref, left } = useFocusAfter(),
    openSeat = !g.coop.isPicked && <OpenSeat g={g} className="mt-3" />;
  useEffect(() => void daily.load({ day: null }), [daily]); // (the leaderboard over the menu may have the list of another day up)
  if (!todays)
    return (
      <div className={className}>
        <NotToday g={g} mode={g.runMode} leaving={ref} />
        {openSeat}
      </div>
    );
  return (
    <div {...left} className={cx('todays-run overflow-y-auto outline-none', className)}>
      <ul className="m-0 list-none p-0">
        {todays.ships.map((ship, i) => (
          <Card key={i} selected data-tip-ship={ship.id} style={{ '--pc': g.colors[i] } as CSSProperties}>
            <div className="flex items-start justify-between gap-2">
              <span className="name min-w-0 font-semibold wrap-anywhere">
                {ship.name} <Role>{ship.role}</Role>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge title="Balance score">{scoreText(ship.score)}</Badge>
                {i > 0 && g.coop.isPicked && <RemovePlayer2 g={g} className={IN_CARD_CORNER} />}
              </span>
            </div>
            {g.coop.isPicked && !online ? (
              <SeatDetails g={g} i={i} />
            ) : (
              <Detail>{online ? pilotOf(online, i) : 'Everyone flies this ship today'}</Detail>
            )}
            <RecordLine g={g} ship={ship.id} />
          </Card>
        ))}
      </ul>
      {openSeat}
    </div>
  );
}

/** On the card of a ship that two at this keyboard fly today: whose it is, with their name, or how well the wingman flies. */
const SeatDetails = ({ g, i }: GameProps & { i: number }) => (
  <>
    <Detail className="flex items-center gap-2">
      {i && g.coop.wingmanPicked ? (
        <>
          {WINGMAN}
          <SkillPicker g={g} i={i} hidden={false} bare />
        </>
      ) : (
        <>
          Player {i + 1}
          <span data-no-tip className="flex min-w-0 flex-1">
            <SeatName g={g} i={i} className="h-7" />
          </span>
        </>
      )}
    </Detail>
    {/* (Its line is always there, so that the cards below don't move.) */}
    <Detail>{seatNameRefused(g, i) ?? '\u00a0'}</Detail>
  </>
);

/** Online: who flies the ship of player i today. */
const pilotOf = (online: OnlineSession, i: number): string =>
  i === online.me ? 'You fly this ship today' : `${online.nameOf(i)} flies this ship today`;

/** Beside that: its map, and who comes. */
export function TodaysMap({ g }: GameProps) {
  const { todays } = g.runMode;
  if (!todays) return <NoRuns>{notToday(g, g.runMode)}</NoRuns>;
  const { ahead } = todays;
  return (
    <div>
      <RunMap config={g.config} map={ahead.map} small className="h-auto w-full" />
      <ol className="who-comes m-0 mt-1.5 list-none p-0 text-sm phone:text-2xs">
        {ahead.map.map((column, i) => (
          <li
            key={i}
            className="flex min-w-0 items-baseline gap-2 border-b border-line py-0.5 phone:gap-1.5 phone:py-px"
          >
            <span className="w-3 flex-none opacity-60">{i + 1}</span>
            <span className="flex min-w-0 flex-1 flex-wrap gap-x-2.5">
              {column.map((stop, k) => {
                const {
                  title,
                  ships: [comes],
                } = stopText(g.config, runsOf(ahead), i, stop);
                return (
                  <span key={k} data-tip-ship={comes?.id} style={{ color: stopColor(stop) }}>
                    {title}
                  </span>
                );
              })}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** ...in a panel, where no player has that column. */
export const MapPanel = ({ g }: GameProps) => (
  <Panel
    color="var(--color-gold)"
    id="todays-map"
    role="group"
    aria-labelledby="todays-map-title"
    data-in-place-of={g.coop.isPicked ? 1 : undefined} /* (that player's ship has its card beside it) */
    className={cx(
      'w-[380px] overflow-y-auto px-3.5 py-3 narrow:px-2.5 phone:min-w-0 phone:flex-1 phone:px-2.5 phone:py-1.5',
      !g.touchUi && COLUMN_BESIDE_CARDS,
    )}
  >
    <h2 id="todays-map-title" className="m-0 mb-2 text-lg text-gold phone:mb-1.5 phone:text-sm">
      Today's map
    </h2>
    <TodaysMap g={g} />
  </Panel>
);

/** Which of several lists is on show, between the arrows to the one before and the one after. `label`: more for the text between them. */
function Steps({
  lists,
  what,
  label,
  children,
}: {
  lists: { has(step: number): boolean; go(step: number): void };
  what: 'day' | 'season';
  label?: ComponentPropsWithRef<'span'>;
  children: ReactNode;
}) {
  const go = (step: -1 | 1, name: string, text: string) => (
    <Button
      aria-label={name}
      title={name}
      className="px-2.5 py-0.5 aria-disabled:opacity-35 phone:py-0"
      aria-disabled={!lists.has(step) || undefined}
      onClick={() => lists.go(step)}
    >
      {text}
    </Button>
  );
  return (
    <div className={cx(what, 'mb-1.5 flex flex-none items-center gap-2 text-sm phone:mb-1 phone:text-xs')}>
      {go(-1, `The ${what} before`, '‹')}
      <span {...label} aria-live="polite" className="min-w-0 flex-1 text-center outline-none">
        {children}
      </span>
      {go(1, `The ${what} after`, '›')}
    </div>
  );
}

/** The list of a day, today's or one of the last: every player's best run. */
export function DayRuns({ g, mode, className }: GameProps & { mode: Mode; className: string }) {
  const { daily } = mode,
    { day, today, list } = daily,
    { ref, left } = useFocusAfter();
  const [back] = useState(g.gauntlet.leaderboard.leftAt !== null); // (from the settings, to the day that was on show)
  useEffect(() => {
    void (back ? daily.load({ day: null }) : daily.loadToday());
  }, [daily, back]);
  if (day === null) return <NotToday g={g} mode={mode} leaving={ref} />;
  const ships =
    day !== today && list?.run
      ? [list.run.ship, list.run.partner].flatMap((id) => (id && g.shipById(id)?.name) || [])
      : [];
  return (
    <>
      <Steps lists={daily} what="day" label={left}>
        <b>{day === today && daily.run ? `Today, ${dayName(day)}` : dayName(day)}</b>
        {ships.length > 0 && <span className="opacity-75"> · {ships.join(' & ')}</span>}
      </Steps>
      <SharedDay g={g} daily={daily} day={day} list={list} className={className} leaving={ref} />
      {day === today && daily.run && <Countdown daily={daily} />}
    </>
  );
}

/** Every player's best runs of a day. `leaving`: the ref of a button that goes when it has done its job. */
function SharedDay({
  g,
  daily,
  day,
  list,
  className,
  leaving,
}: GameProps & {
  daily: Daily;
  day: number;
  list: DayList | null;
  className: string;
  leaving: Ref<HTMLButtonElement>;
}) {
  const { leaderboard } = g.gauntlet,
    { balance, gone } = leaderboard,
    today = day === daily.today;
  if (!list)
    return (
      <NoRuns>
        {daily.listDown ? (
          <>
            The leaderboard can't be reached right now.{' '}
            <TryAgain leaving={leaving} busy={daily.loading} load={() => daily.load()} />
          </>
        ) : (
          'Loading…'
        )}
      </NoRuns>
    );
  const runs = list.runs.filter((r) => !gone.has(r.id));
  if (!runs.length)
    return (
      <NoRuns>
        {today
          ? 'Nobody is on it yet today. Finish the run with a win or more to be the first.'
          : 'Nobody is on the list of that day.'}
      </NoRuns>
    );
  // Runs from before a release that changed the balance are dimmed. A day of the past is only compared with itself.
  const now = today && balance === null ? null : newestVersion(runs, today ? balance! : 0) || null;
  return (
    <RunList
      key={day}
      g={g}
      className={cx('shared-runs', className)}
      runs={runs}
      marked={(r) => leaderboard.isMine(r)}
      now={now}
      sameShip
      shared
    />
  );
}

/** How long today's run lasts. */
function Countdown({ daily }: { daily: Daily }) {
  const [, again] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => again((n) => n + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  const minutes = Math.max(1, Math.ceil((daily.ends - Date.now()) / 60_000)),
    hours = Math.floor(minutes / 60);
  return (
    <p className="countdown m-0 mt-1.5 flex-none text-xs opacity-75 phone:mt-1">
      Next run in {hours > 0 && `${hours} h `}
      {minutes % 60} min.
    </p>
  );
}

/** The repair's picture, a cross. (The upgrades' are in config/gauntlet.json.) */
const REPAIR_ICON = 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z';

/** A cup. */
const TROPHY =
  'M6 2h12v2h4v3a5 5 0 0 1-5 5h-.3A6 6 0 0 1 13 14.9V18h4v4H7v-4h4v-3.1A6 6 0 0 1 7.300 12H7a5 5 0 0 1-5-5V4h4zM4 6v1a3 3 0 0 0 2 2.800V6zM18 6v3.800A3 3 0 0 0 20 7V6z';

export const Icon = ({ d, className }: { d: string; className?: string }) => (
  <svg
    className={cx('inline-block flex-none fill-current', className ?? 'size-[1.1em]')}
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path fillRule="evenodd" d={d} />
  </svg>
);

/** Each thing once, in the order they first come, with how often it comes. (Not Map.groupBy: an iPhone on iOS 16 has none.) */
function counted<T>(things: readonly T[]): [thing: T, times: number][] {
  const times = new Map<T, number>();
  for (const t of things) times.set(t, (times.get(t) ?? 0) + 1);
  return [...times];
}
/** "Tuned reactor ×2", or "Gyros" for one. */
export const nameTimes = (name: string, times: number): string => (times > 1 ? `${name} ×${times}` : name);

/** This browser's best runs, of a day or of its own ships. The one just played stands out, and shows what was picked in it. */
export function BestRuns({ g, mode, day, className }: GameProps & { mode: Mode; day?: number; className: string }) {
  const bestRuns: readonly (RunRecord | CoopRecord)[] = day === undefined ? mode.bestRuns : mode.bestOf(day),
    latest = mode.run?.over ? bestRuns[mode.rank]?.at : undefined;
  if (!bestRuns.length && day !== undefined && day !== mode.daily.today) return <NoRuns>None on that day.</NoRuns>;
  if (!bestRuns.length)
    return <NoRuns>{g.gauntlet.keepsRuns ? 'None yet. Win a fight to get on the list.' : NOT_KEPT}</NoRuns>;
  return (
    <RunList
      g={g}
      className={cx('best-runs', className)}
      runs={bestRuns.map((r) => ({ ...r, id: r.at }))}
      marked={(r) => r.id === latest}
      // (A run of two is twice as tall open, which the result has no room for under the lines about the leaderboard. A press opens it.)
      first={mode.toSend?.partner ? undefined : latest}
    />
  );
}

/** Every player's best runs of a season: the newest, until the player goes back to one before. */
export function SharedRuns({ g, two, className }: GameProps & { two: boolean; className: string }) {
  const { leaderboard } = g.gauntlet,
    { season } = leaderboard,
    { ref, left } = useFocusAfter();
  useEffect(() => {
    void leaderboard.open(two);
    return () => leaderboard.leave();
  }, [leaderboard, two]);
  return (
    <>
      <Steps lists={leaderboard} what="season" label={left}>
        <b>
          Season {season}
          {season === SEASON && ', now'}
        </b>
        {season !== SEASON && <span className="opacity-75"> · older rules</span>}
      </Steps>
      <SeasonRuns key={season} g={g} className={className} leaving={ref} />
    </>
  );
}

/** The runs of the season on show, those from this browser marked, each with the balance version it was flown on. `leaving`: the ref of a button that goes when it has done its job. */
function SeasonRuns({ g, className, leaving }: GameProps & { className: string; leaving: Ref<HTMLButtonElement> }) {
  const { leaderboard } = g.gauntlet,
    { runs, down, loading, season } = leaderboard,
    newest = season === SEASON;
  const [only, setOnly] = useState(false),
    name = g.myName;
  // (The button stays while it tries, and keeps the focus: the next Enter would start a run. Then it hands the focus on.)
  if (!runs)
    return down ? (
      <NoRuns>
        The leaderboard can't be reached right now.{' '}
        <TryAgain leaving={leaving} busy={loading} load={() => leaderboard.load()} />
      </NoRuns>
    ) : (
      <NoRuns>Loading…</NoRuns>
    );
  if (!runs.length && !newest) return <NoRuns>Nobody is on the list of that season.</NoRuns>;
  if (!runs.length) {
    return (
      <div className="none text-sm phone:text-xs">
        <p className="m-0">
          <b className="text-gold">Season {season} has begun, and nobody is on its list yet.</b>{' '}
          <span className="opacity-90">{SEASON_NEWS} Finish a run with a win or more to be the first on it.</span>
        </p>
        {leaderboard.has(-1) && (
          <Button ref={leaving} id="btn-season-before" className="mt-2 px-2 py-0.5" onClick={() => leaderboard.go(-1)}>
            See the runs of season {season - 1}
          </Button>
        )}
      </div>
    );
  }
  // Sent from here, under whatever name. The name and what a run came to tell too: of runs from before there were secrets, and where no mark can be worked out.
  const own = (r: ShownRun) =>
    leaderboard.isMine(r) || (!r.partner && r.name === name && g.gauntlet.bestRuns.some((b) => cameToTheSame(b, r)));
  // (A page left open for long may be behind the newest runs. In an earlier season they are all from older versions, which goes without saying.)
  const now = newest ? leaderboard.balance && newestVersion(runs, leaderboard.balance) : null;
  const older = runs.some((r) => isOlder(r, now)),
    listed = only && older ? runs.filter((r) => r.balance === now) : runs;
  return (
    <>
      {now !== null && (
        <div className="balance mb-1.5 flex flex-none items-center justify-between text-xs">
          <span title="It goes up when the ships, the rules or the points change." className="opacity-75">
            Balance is now <b className="text-gold">v{now}</b>
          </span>
          {older && (
            <Button
              aria-pressed={only}
              className="px-2 py-0.5 text-xs aria-pressed:border-gold aria-pressed:bg-gold aria-pressed:font-semibold aria-pressed:text-black"
              onClick={() => setOnly(!only)}
            >
              Only v{now} runs
            </Button>
          )}
        </div>
      )}
      {listed.length ? (
        <RunList
          g={g}
          className={cx('shared-runs', className)}
          runs={listed.slice(0, LISTED)}
          marked={own}
          now={now}
          shared
        />
      ) : (
        <NoRuns>Nobody has a run on v{now} yet.</NoRuns>
      )}
    </>
  );
}

/** Did these two fly the same ship with the same picks, and do as well? */
const cameToTheSame = (a: RunRecord, b: ShownRun): boolean =>
  a.ship === b.ship &&
  a.points === b.points &&
  a.won === b.won &&
  a.repairs === b.repairs &&
  a.upgrades.join() === b.upgrades.join();

/** How deleting the player's runs went, or goes. */
const DELETING: Record<NonNullable<Deleting>, string> = {
  deleting: 'Deleting…',
  deleted: 'Your runs are deleted.',
  'too-often': 'Not deleted yet: too many tries at once. Try again in a minute.',
  down: "Not deleted yet: the leaderboard can't be reached. Try again later.",
};

/** The same, for a screen reader. */
export const deletingNews = ({
  gauntlet: {
    leaderboard: { deleting },
  },
}: Game): string => (deleting ? DELETING[deleting] : '');

/** Deletes every run that was sent from this browser. */
export function DeleteRuns({ g }: GameProps) {
  const { sent, deleting } = g.gauntlet.leaderboard,
    count = sent.wanted.length,
    busy = deleting === 'deleting',
    news = deletingNews(g);
  const { ref, left } = useFocusAfter();
  const runs = `${count} run${count === 1 ? '' : 's'}`,
    them = count === 1 ? 'it' : 'them';
  // (Without anything to say it is still there, to keep the focus, but takes no room.)
  return (
    <div
      {...left}
      className={cx(
        'delete-runs outline-none',
        count > 0 &&
          'mt-1.5 flex flex-none items-center gap-2 rounded border border-line px-2.5 py-1.5 text-xs short:py-1',
        !count && (news ? 'mt-1.5 flex-none text-sm text-gold phone:text-xs' : 'absolute'),
      )}
    >
      {count ? (
        <>
          <span id="delete-note" className="min-w-0 flex-1">
            {news && !busy && deleting !== 'deleted' /* those here were sent since */ ? (
              <span className="text-gold">{news}</span>
            ) : (
              <>
                <span className="short:[display:none] phone:inline">
                  {runs} sent from this browser. Deleting {them} is for good.
                </span>
                <span className="[display:none] short:inline phone:[display:none]">{runs} sent. No undo.</span>
              </>
            )}
          </span>
          {/* (Never `disabled`: see SendRun.) */}
          <HoldButton
            g={g}
            action="deleteRuns"
            ref={ref}
            id="btn-delete-runs"
            aria-describedby="delete-note"
            className="flex-none px-2 py-0.5 text-xs aria-disabled:opacity-50"
            aria-disabled={busy}
          >
            {busy ? DELETING.deleting : 'Delete my runs'}
          </HoldButton>
        </>
      ) : (
        news
      )}
    </div>
  );
}

/** The newest balance version that there is, as far as these runs tell. `known`: one there is for sure. */
const newestVersion = (runs: readonly ShownRun[], known: number): number =>
  Math.max(known, ...runs.map((r) => r.balance ?? 0));

/** Was this run flown on an older balance version than `now`, so that it can't quite be compared with a new one? */
const isOlder = ({ balance }: { balance?: number | null }, now: number | null): boolean =>
  now !== null && !!balance && balance < now;

export const NoRuns = ({ children }: { children: ReactNode }) => (
  <p className="none m-0 text-sm opacity-70 phone:text-xs">{children}</p>
);

/** A run on any of the lists. One of this browser's own goes without a name. */
type ListedRun = Omit<ShownRun, 'name' | 'balance'> &
  Partial<Pick<ShownRun, 'name' | 'balance'> & Pick<CoopRecord, 'partner'>>;

/**
 * A list of runs, best first. A run pressed shows what was picked in it; `first`: the one that does from the start.
 * (Exported for the tests, which open a line that way.) `sameShip`: they all flew the same, so it goes unsaid. `now`: the balance version of this game, which dims the runs flown on older ones.
 */
export function RunList<R extends ListedRun>({
  g,
  runs,
  marked,
  first,
  now = null,
  sameShip,
  shared,
  className,
}: GameProps & {
  shared?: boolean;
  runs: readonly R[];
  sameShip?: boolean;
  marked: (run: R) => boolean;
  first?: number;
  now?: number | null;
  className: string;
}) {
  const [open, setOpen] = useState(shared ? (g.gauntlet.leaderboard.leftAt ?? undefined) : first);
  useEffect(() => {
    if (shared) g.gauntlet.leaderboard.leftAt = null;
  }, [g, shared]);
  const list = useRef<HTMLUListElement>(null),
    shown = useRef<HTMLLIElement>(null);
  // Low in the list, what a press opens would be out of sight. (On a phone it is the list with what stands over it that scrolls.)
  useLayoutEffect(() => {
    for (const box of [list.current, list.current?.closest('.runs')]) {
      if (box && shown.current)
        box.scrollTop += scrollToShow(shown.current.getBoundingClientRect(), box.getBoundingClientRect());
    }
  }, [open, g.gauntlet.leaderboard.renaming]); // (which may add a line below)
  return (
    <CardList ref={list} className={cx('m-0 pl-0', className)}>
      {runs.map((r, i) => (
        <RunRow
          key={r.id}
          g={g}
          run={r}
          place={i + 1}
          old={isOlder(r, now)}
          marked={marked(r)}
          sameShip={sameShip}
          open={open === r.id}
          shown={shown}
          press={() => {
            g.gauntlet.leaderboard.forgetRenaming();
            setOpen(open === r.id ? undefined : r.id);
          }}
        />
      ))}
    </CardList>
  );
}

/** A line of a list of runs. `old`: flown on an older balance version. `shown`: the ref of the line that is open. */
function RunRow({
  g,
  run: r,
  place,
  old,
  marked,
  sameShip,
  open,
  shown,
  press,
}: GameProps & {
  run: ListedRun;
  place: number;
  old: boolean;
  marked: boolean;
  sameShip?: boolean;
  open: boolean;
  shown: Ref<HTMLLIElement>;
  press: () => void;
}) {
  const { leaderboard } = g.gauntlet,
    isMine = leaderboard.isMine(r),
    cleared = r.won >= r.of;
  return (
    <li ref={open ? shown : null} aria-current={marked || undefined} className="@container flex-none">
      <Button
        aria-expanded={open}
        onClick={press}
        className={cx(
          'block w-full px-2.5 py-1 text-left text-sm phone:py-0.5 phone:text-xs',
          marked ? 'border-gold bg-white/6' : 'border-line bg-transparent',
        )}
      >
        <span
          className={cx(
            'flex items-baseline gap-2 tabular-nums',
            old && 'older opacity-55' /* (alone: what is faint in the others would be too faint to read) */,
          )}
        >
          <span className={cx('w-5 flex-none text-right phone:w-3.5', !old && 'opacity-60')}>{place}</span>
          <span className="min-w-0 flex-1 wrap-anywhere">
            {r.standIn && isMine && !leaderboard.isRenaming(r) && <StandInMark />}
            {r.name && (
              <>
                <bdi className="by font-bold">{`${r.name}${besideAI(r.partner)}`}</bdi>{' '}
              </>
            )}
            {!sameShip && (
              <span className={cx(r.name && 'text-xs', r.name && !old && 'opacity-70')}>
                {shipIn(g, r.ship, r.name)}
                {r.partner && <> &amp; {shipIn(g, r.partner.ship)}</>}
                {!r.name && besideAI(r.partner)}
              </span>
            )}
            <VersionMark
              run={r}
              old={old}
              className="ml-1 [display:none] @max-[300px]:[display:inline]" /* (in a narrow list it has no column of its own: that would break the ships' names) */
            />
          </span>
          <VersionMark run={r} old={old} className="flex-none @max-[300px]:[display:none]" />
          <span className={cx('flex-none text-xs', cleared ? 'text-gold' : !old && 'opacity-70')}>
            {cleared ? 'Cleared' : `${r.won} of ${r.of}`}
          </span>
          <b className="w-12 flex-none text-right phone:w-9">{r.points.toLocaleString('en')}</b>
          <span aria-hidden="true" className="flex-none text-xs opacity-60">
            {open ? '▾' : '▸'}
          </span>
        </span>
        {open && <Picks g={g} run={r} who={r.partner && 'Player 1'} unknown={unknownUpgrade(r)} />}
        {open && r.partner && (
          <Picks g={g} run={r.partner} who={r.partner.computer ? WINGMAN : 'Player 2'} unknown={unknownUpgrade(r)} />
        )}
      </Button>
      {open && isMine && <RenameRun g={g} run={r} />}
    </li>
  );
}

/** What was picked in a run: "Tuned reactor ×2, Gyros, 1 repair", with their icons. */
function Picks({
  g,
  run: { upgrades, repairs },
  unknown,
  who,
}: GameProps & { unknown: string; who?: string; run: Pick<RunRecord, 'upgrades' | 'repairs'> }) {
  const known = new Map(upgrades.map((id) => [id, upgradeById(g.config, id)]));
  const picks = counted(upgrades.map((id) => known.get(id))).map(([u, times]) => ({
    text: nameTimes(u?.name ?? unknown, u?.graft ? 1 : times),
    icon: u?.icon,
  }));
  if (repairs) picks.push({ text: `${repairs} repair${repairs === 1 ? '' : 's'}`, icon: REPAIR_ICON });
  return (
    <span className="picks mt-0.5 block pl-7 text-xs opacity-80 phone:pl-5.5">
      {who && `${who}: `}
      {picks.length
        ? picks.map(({ text, icon }, i) => (
            <Fragment key={text}>
              {i > 0 && ' '}
              <span className="inline-flex items-center gap-1">
                {icon && <Icon d={icon} />}
                {text}
                {i < picks.length - 1 && ','}
              </span>
            </Fragment>
          ))
        : 'No upgrades or repairs'}
    </span>
  );
}

/** What a ship of a run is called. `by`: the name on the run, if it isn't one of this browser's own list. */
const shipIn = (g: Game, ship: string, by?: string): string =>
  g.shipById(ship)?.name ?? (by ? "A ship you don't have" : 'A ship you no longer have');
/** ...and an upgrade that isn't in this game. */
const unknownUpgrade = ({ name }: ListedRun): string =>
  name ? "An upgrade you don't have" : 'An upgrade you no longer have';

/** The balance version that a run was flown on, if that is known. */
const VersionMark = ({ run: { balance }, old, className }: { run: ListedRun; old: boolean; className: string }) =>
  balance ? (
    <span
      title={`Flown on balance version ${balance}`}
      className={cx(
        'version rounded border px-1 text-xs leading-tight whitespace-nowrap',
        className,
        old ? 'border-line' : 'border-gold text-gold',
      )}
    >
      v{balance}
    </span>
  ) : null;

/** A pencil. */
const RENAME_ICON =
  'M3 17.2V21h3.8L17.9 9.9l-3.8-3.8L3 17.2ZM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8L19 8.8 20.7 7Z';
const REPLACED = 'This name is a placeholder, as the one on this run looked rude.',
  STAND_IN = `${REPLACED} Open the run to give it another.`;

/** Beside a name that the leaderboard put in place of a rude one: only its player sees it. */
const StandInMark = () => (
  <span
    title={STAND_IN}
    role="img"
    aria-label={STAND_IN}
    className="stand-in mr-1.5 inline-block cursor-help rounded-full bg-gold p-[3px] align-[0.02em] leading-none text-black"
  >
    <Icon d={RENAME_ICON} className="size-3" />
  </span>
);

/** A run on a list, as far as its name goes. */
type NamedRun = { id: number; name?: string; mark?: string | null; standIn?: true; renaming?: true };

/** In the open line of a run of this player, if it has another name than they have now: a button that gives it theirs. */
function RenameRun({ g, run }: GameProps & { run: NamedRun }) {
  const { ref, left } = useFocusAfter(),
    naming = namingOf(g, run),
    { called, may, failed, refused, waits, coming, says, busy, busyHere } = naming;
  // (Without anything to say it is still there, to keep the focus, but takes no room.)
  return (
    <div
      {...left}
      className={cx(
        'rename-run outline-none',
        waits || may || says
          ? 'flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 pt-1 pb-1.5 text-sm phone:text-xs'
          : 'absolute',
      )}
    >
      {waits && (
        <span role="status" className="text-gold">
          {coming ? (
            <>
              It will be called <bdi className="font-bold">{coming}</bdi> soon.
            </>
          ) : (
            'Its new name will be here soon.'
          )}
        </span>
      )}
      {says && (
        <span role="status" className="basis-full text-gold">
          {namingNews(g, run, naming)}
        </span>
      )}
      {/* (Never `disabled`: see SendRun.) */}
      {may && (
        <Button
          ref={ref}
          id="btn-rename"
          className="max-w-full px-2 py-0.5 wrap-anywhere aria-disabled:opacity-50"
          aria-disabled={busy}
          onClick={() => void g.gauntlet.rename(run)}
        >
          {busyHere ? (
            'Renaming…'
          ) : (
            <>
              Rename to <bdi>{called}</bdi>
            </>
          )}
        </Button>
      )}
      {says && (run.standIn || refused) && failed !== 'gone' && (
        <Button
          id="btn-change-name"
          className="px-2 py-0.5"
          onClick={() => {
            g.gauntlet.leaderboard.leftAt = run.id;
            g.openSidePage('settings');
          }}
        >
          {g.myName ? 'Change my name' : 'Set my name'}
        </Button>
      )}
    </div>
  );
}

/** How things stand with the name of a run of this player. */
function namingOf({ gauntlet: { leaderboard }, myName: name, coop }: Game, run: NamedRun) {
  const { renaming } = leaderboard,
    called = leaderboard.calledWith(run, name, nameToShow(coop.partnerName) ?? ''),
    busy = renaming?.how === 'renaming',
    isAbout = renaming?.id === run.id;
  /** Why it wasn't given the name that the player has now. */
  const failed = isAbout && renaming.name === name && !busy ? (renaming.how as Exclude<Renaming, 'renaming'>) : null,
    refused = isRude(name) || failed === 'name',
    waits = leaderboard.isRenaming(run),
    isOther = called !== run.name;
  return {
    /** What it would be called, and whether the player may have that done. */
    called,
    may: !waits && !!name && !refused && isOther,
    failed,
    refused,
    /** It is to get another name already: which, if that is known. */
    waits,
    coming: leaderboard.comingName(run),
    /** There is something to say of the name that it has, or can't have. */
    says: !waits && (run.standIn || (isOther && (refused || failed))),
    /** Some run is being renamed: this one? */
    busy,
    busyHere: busy && isAbout,
  };
}

/** What is wrong with a run's name, or with the one that it was to get, and what else there is to do about it. */
function namingNews(g: Game, run: NamedRun, { failed, refused }: ReturnType<typeof namingOf>): string {
  const byOther = g.gauntlet.leaderboard.flownHere(run) && (failed ? failed === 'name' : run.standIn),
    problem = failed || (refused && 'name'),
    why = problem ? NOT_RENAMED[problem] : REPLACED;
  return `${why}${byOther ? " Player 2's name is changed on the menu for two." : ''}`;
}

const NOT_KEPT = 'Runs with tweaked ships or rules are not kept.';

// ---------------------------------------------------------------- in a fight

/** Between the two HUD panels: which fight this is, and the points so far. */
export function RunLine({ g }: GameProps) {
  const run = g.runMode.run;
  return run && !g.overlay ? (
    <div
      id="run-line"
      data-keep-clear
      className={cx(
        'absolute left-1/2 -translate-x-1/2 rounded-md bg-space/60 px-2.5 py-1 text-sm whitespace-nowrap tabular-nums max-[760px]:[display:none] phone:[display:none]',
        belowOthers(g, run.stop),
      )}
    >
      {fightName(run)} · {pointsText(run.points)}
    </div>
  ) : null;
}

/** How far down the line over a fight is: below the pause button, or what a mission is about (HoldClock), which is two lines in a raid. */
function belowOthers({ touchUi }: Game, { mission }: Stop): string | undefined {
  if (touchUi) return 'top-15';
  if (!mission) return undefined;
  return mission.id === RAID ? 'min-[900px]:top-19' : 'min-[900px]:top-10';
}

/** The colour of whoever stands against the players, also in a mission without any ships. */
export const theirColor = (g: Game): string =>
  g.colors[g.coop.run ? 2 : 1] ?? g.config.game.render.teamColors.orange[0];

const fightName = (run: GauntletRun | CoopRun): string => `Stop ${run.fight.number} of ${run.length}`;

// ---------------------------------------------------------------- between two fights

export function offerText(run: GauntletRun, offer: Offer): { name: string; what: string; icon?: string } {
  if ('upgrade' in offer)
    return { name: offer.upgrade.name, what: offer.upgrade.description, icon: offer.upgrade.icon };
  if (!offer.repair) return { name: 'Carry on', what: 'On to the next stop' };
  return {
    name: 'Repair',
    what: `${crewText(offer.repair)} back aboard, for ${run.crew + offer.repair} of ${run.ship.crew}`,
    icon: REPAIR_ICON,
  };
}

/** What there is to pick from. (If the next fight failed to start, the pick is made and only that is left to try again.) */
const offersOf = ({ offers }: GauntletRun): readonly Offer[] => (offers.length ? offers : [{ repair: 0 }]);

/** What has just come of the last stop, or that the way is all there is left to pick. */
export function wonTitle({ won, length, ways, failed, stop: { kind, mission } }: GauntletRun | CoopRun): string {
  if (failed) return 'Mission failed';
  if (kind === 'dock') return 'Repair dock';
  if (ways.length) return 'Choose your way';
  if (kind === 'boss') return 'Boss beaten!';
  return mission ? 'Mission complete!' : `Stop ${won} of ${length} won`;
}
/** ...and more of it: what was won, or how far the run has come. `crew`: how much came back. */
export function wonLine(
  { won, length, ways, failed, stop: { kind }, points }: GauntletRun | CoopRun,
  gained: number,
  crew: number,
): string {
  if (failed) return 'No points and nothing to pick';
  if (kind === 'dock') return `${crewText(crew)} back aboard`;
  return ways.length ? `${won} of ${length} stops behind you, ${pointsText(points)}` : wonSub(gained, points);
}
/** What the points of the last win are made of, or ''. (Only with the offers: if the next fight fails to start after the last pick, `run` is at that one already.) */
export const partsText = (run: GauntletRun): string => (run.offers.length > 0 ? pointsParts(run) : '');
/** The same, under "+382 points". */
export const Parts = ({ run, className }: { run: GauntletRun; className?: string }) => {
  const parts = partsText(run);
  return parts ? (
    <p className={cx('points-parts m-0 text-center text-xs opacity-75 phone:text-2xs phone:leading-tight', className)}>
      {parts}
    </p>
  ) : null;
};
/** After an ace or a boss: which of several picks this is. '' if there is only the one. */
export function pickText({ rules, stop: { kind }, picksLeft, ways }: GauntletRun | CoopRun): string {
  const all = kind === 'dock' || ways.length ? 1 : rules.picks[kind];
  return all > 1 ? `Pick ${all - picksLeft + 1} of ${all}` : '';
}
const wonSub = (gained: number, points: number): string =>
  `+${pointsText(gained)}, ${points.toLocaleString('en')} in all`;
/** How the ship is after a fight. One that steals crew may have more than its full number. `towed`: say that it was lost, rather than who came back. */
export function crewLine({ crew, ship, gained }: GauntletRun, towed = false): string {
  const aboard =
    crew > ship.crew
      ? `${crew} crew, ${crew - ship.crew} more than its usual ${ship.crew}`
      : `${crew} of ${ship.crew} crew`;
  const back = gained.crew ? `, ${gained.crew} of them just back` : '';
  return `${ship.name}: ${aboard}${towed ? ', towed home' : back}.`;
}
/** Where the run goes after this pick, if that isn't open yet. */
export function nextText(
  g: Game,
  run: GauntletRun | CoopRun,
): { title: string; what: string; color: string; ships: ShipConfig[] } | null {
  if (!run.next) return null;
  const { title, what, ships } = stopText(g.config, runsOf(run), run.won, run.next);
  return { title, what, ships, color: stopColor(run.next) };
}
/** The same on one line. */
export function nextNews(g: Game, run: GauntletRun | CoopRun): string {
  const next = nextText(g, run);
  return next ? `Next: ${next.title}, ${next.what}.` : 'Then you choose your way.';
}
/** The ways there are to pick from, for a screen reader. */
export const waysNews = (g: Game, run: GauntletRun | CoopRun): string =>
  run.ways
    .map((k) => stopText(g.config, runsOf(run), run.won, run.map[run.won][k]))
    .map(({ title, what, reward }) => `${title}: ${what}. ${reward}.`)
    .join(' ');

const STAT_NAMES: Record<keyof UpgradeStats, string> = {
  crew: 'crew',
  energy: 'energy',
  regen: 'energy refill',
  abilityCost: 'ability costs',
  primaryCost: 'main gun cost',
  primaryRange: 'main gun range',
  thrust: 'thrust',
  maxSpeed: 'top speed',
  turnRate: 'turning',
};

/** The upgrades the ship has, each with how often it was picked, and what they come to: "energy refill +56%, turning +6%". Null without any. */
export function builtIn({
  fitted: upgrades,
  ship,
  base,
}: GauntletRun): { picked: [Fitting, number][]; effects: string } | null {
  if (!upgrades.length) return null;
  const all = { ...combined(upgrades), crew: ship.crew / base.crew, energy: ship.energy.max / base.energy.max }; // (whole numbers: each upgrade rounds them)
  const effects = (Object.keys(STAT_NAMES) as (keyof UpgradeStats)[]).flatMap(
    (stat) => changeText(STAT_NAMES[stat], all[stat]) ?? [],
  );
  effects.push(...counted(upgrades.filter((u) => u.fit || u.signature || u.graft)).map(([u]) => u.name.toLowerCase()));
  return { picked: counted(upgrades), effects: effects.join(', ') || 'no change' };
}

/** "turning +6%", for what has become this many `times` as much, or null if that is no change. */
function changeText(what: string, times = 1): string | null {
  const percent = Math.round((times - 1) * 100);
  return percent ? `${what} ${percent > 0 ? '+' : '−'}${Math.abs(percent)}%` : null;
}

/** What is built into the ship, for a screen reader, after a space: " Your upgrades: Gyros. In all: turning +6%." Nothing without any. */
export function upgradeNews(run: GauntletRun, label: string): string {
  const built = builtIn(run);
  if (!built) return '';
  const names = built.picked.map(([u, times]) => nameTimes(u.name, times));
  return ` ${label}: ${names.join(', ')}. In all: ${built.effects}.`;
}

/** What there is to pick from, for a screen reader. `own`: the part in `run` of the player whose offers these are. */
export function offerNews(run: GauntletRun | CoopRun, own: GauntletRun, offers: readonly Offer[]): string {
  const each = offers.map((o) => offerText(own, o)).map(({ name, what }) => `${name}: ${what}.`);
  return `${pickText(run) || 'Pick one'}: ${each.join(' ')}`;
}

/** The same screen in words, for a screen reader. */
function gauntletNews(g: Game): string {
  const { run } = g.gauntlet;
  if (!run) return '';
  const { points, crew } = run.gained,
    parts = partsText(run);
  const won = `${wonTitle(run)}. ${wonLine(run, points, crew)}.`,
    ship = `${parts && `${parts}. `}${crewLine(run)}${upgradeNews(run, 'Your upgrades')}`,
    next = run.ways.length
      ? `Pick a way: ${waysNews(g, run)}`
      : `${nextNews(g, run)} ${offerNews(run, run, offersOf(run))}`;
  return `${won} ${ship} ${next}`;
}

type Press = (act: () => void) => {
  onPointerDown: (e: ReactPointerEvent) => void;
  onClick: (e: ReactMouseEvent) => void;
};

/**
 * For the buttons of a screen that comes up unasked, under the thumbs that were flying: a press counts only once the
 * screen has been there for a moment (Game.dialogGrace), and a finger's only if it came down on that button. One still
 * down from the fight may be lifted over it, and a browser can take that for a tap.
 */
export function useStrayPressGuard(g: Game): Press {
  const touched = useRef<EventTarget | null>(null);
  return (act) => ({
    onPointerDown: (e) => {
      touched.current = e.currentTarget;
    },
    onClick: (e) => {
      const { nativeEvent: click } = e,
        byTouch = 'pointerType' in click && click.pointerType === 'touch';
      if (g.dialogGrace <= 0 && (!byTouch || touched.current === e.currentTarget)) act();
    },
  });
}

/** That a fight is won, and what for: under one another, or side by side where there is little height. */
export const Won = ({ color, title, sub }: { color: string; title: string; sub: string }) => (
  <div className="flex flex-col items-center gap-3.5 low:flex-row low:items-baseline low:gap-4">
    <Title small color={color}>
      {title}
    </Title>
    <p className="gained m-0 text-lg text-gold tabular-nums phone:text-md phone:leading-tight">{sub}</p>
  </div>
);

/** What is built into the ship so far, if anything: a picture of each upgrade, and what they come to. */
export function Upgrades({
  run,
  label = 'Your upgrades',
  className,
}: {
  run: GauntletRun;
  label?: string;
  className?: string;
}) {
  const built = builtIn(run);
  return (
    built && (
      <div className={cx('upgrades flex flex-col gap-1 text-sm phone:gap-0.5 phone:text-xs', className)}>
        <ul aria-label={label} className="m-0 flex list-none flex-wrap gap-3 p-0">
          {built.picked.map(([u, times]) => (
            <li key={u.id} title={u.name} className="flex items-center gap-0.5">
              <Icon d={u.icon} className="size-6 phone:size-4.5" />
              <span className="sr-only">{u.name}</span>
              {times > 1 && <b> ×{times}</b>}
            </li>
          ))}
        </ul>
        <span className="effects text-gold">{built.effects}</span>
      </div>
    )
  );
}

/** The map, and below it a card for each stop there is to choose from. A press on either only highlights the stop (`look`), as a tap also shows the ship there: `fly` is what FlyThere does, and Enter on a card. `two`: for two players, whose highlight or pick each card has, and what else is said, with the map. On a phone theirs lie beside the map, as they say more. */
export function Ways({
  g,
  run,
  choice,
  may = true,
  look,
  fly,
  two,
}: GameProps & {
  run: GauntletRun | CoopRun;
  choice: number;
  may?: boolean;
  look: (i: number) => void;
  fly: () => void;
  two?: { marks: (i: number) => ReactNode; above: ReactNode; below: ReactNode };
}) {
  const press = useStrayPressGuard(g),
    byEnter = useRef(false),
    { map, path, ways, won } = run,
    runs = runsOf(run);
  return (
    <div className={cx('contents', two && 'phone:flex phone:w-[calc(96*var(--vw))] phone:items-center phone:gap-2')}>
      <div
        className={cx(
          'contents',
          two && 'phone:flex phone:w-[46%] phone:flex-none phone:flex-col phone:items-center phone:gap-1.5',
        )}
      >
        {two?.above}
        <RunMap
          config={g.config}
          map={map}
          way={{ path, ways, choice }}
          pressing={may ? (i) => press(() => look(i)) : undefined}
          className={cx(
            'h-auto w-[min(990px,calc(96*var(--vw)))] flex-none low:w-[min(780px,calc(96*var(--vw)))] phone:[&_text]:text-[19px]',
            two ? 'phone:w-full' : 'phone:w-[min(400px,calc(58*var(--vw)))]',
          )}
        />
        {two?.below}
      </div>
      <div
        className={cx(
          'ways flex max-w-[calc(96*var(--vw))] items-stretch justify-center gap-3 phone:gap-1.5',
          two && 'phone:min-w-0 phone:flex-1 phone:flex-col phone:gap-1',
        )}
      >
        {ways.map((k, i) => {
          const stop = map[won][k],
            { title, what, reward, ships } = stopText(g.config, runs, won, stop);
          return (
            <Button
              key={`${won}.${k}`}
              data-way={i}
              data-tip-ship={ships[0]?.id}
              selected={choice === i}
              disabled={!may}
              aria-pressed={choice === i}
              onFocus={two ? undefined : () => look(i)}
              onKeyDown={(e) => {
                byEnter.current = !e.repeat && g.keys.isEnter(e.code);
              }}
              onKeyUp={() => {
                byEnter.current = false;
              }}
              onBlur={() => {
                byEnter.current = false;
              }}
              {...press(() => {
                look(i);
                if (byEnter.current) fly();
              })}
              className={cx(
                'flex w-78 min-w-0 flex-col items-center gap-0.5 px-3 py-2 phone:w-auto phone:flex-1 phone:px-2',
                two ? 'phone:gap-0 phone:py-0.5' : 'phone:py-1',
                !may && 'pointer-events-none',
              )}
            >
              <span className="text-lg leading-tight font-bold phone:text-sm" style={{ color: stopColor(stop) }}>
                {title}
              </span>
              <span className="text-sm opacity-85 phone:text-xs phone:leading-tight">{what}</span>
              <span className="contents phone:flex phone:flex-wrap phone:justify-center phone:gap-x-2">
                <span className="reward text-sm text-gold phone:text-xs phone:leading-tight">{reward}</span>
                {two?.marks(i)}
              </span>
            </Button>
          );
        })}
      </div>
    </div>
  );
}

/** The button that goes to the highlighted stop. */
export function FlyThere({
  g,
  run,
  act,
  className,
  children = 'Fly there',
}: GameProps & { run: GauntletRun | CoopRun; act: Act; className?: string; children?: ReactNode }) {
  const press = useStrayPressGuard(g);
  return (
    <Button
      big
      id="btn-fly"
      data-for={run.won}
      className={cx('phone:px-6 phone:py-1.5 phone:text-md', className)}
      {...press(act.run)}
    >
      {children}
      <KeyOf g={g} act={act} />
    </Button>
  );
}

/** What comes after this pick, below the offers. */
export function NextStop({ g, run }: GameProps & { run: GauntletRun | CoopRun }) {
  const next = nextText(g, run);
  return (
    <p className="next m-0 text-center text-md phone:text-sm phone:leading-tight">
      {next ? (
        <>
          Next:{' '}
          <b
            className={cx(next.ships.length > 0 && 'cursor-help')}
            data-tip-ship={next.ships[0]?.id}
            style={{ color: next.color }}
          >
            {next.title}
          </b>
          . {next.what}.
        </>
      ) : (
        'Then you choose your way.'
      )}
    </p>
  );
}

/** A stop is behind the ship: pick what it gets, and then the way on. */
function GauntletBetween({ g }: GameProps) {
  const run = g.gauntlet.run;
  useKeysTakeFocus(g.steering.flatMap((k) => [k.left, k.right, k.thrust, k.down]));
  const press = useStrayPressGuard(g);
  if (!run) return null;
  const choose = (i: number) => {
    if (g.gauntlet.choice !== i) {
      g.gauntlet.choice = i;
      g.render();
    }
  };
  const built = builtIn(run),
    onMap = run.ways.length > 0,
    which = pickText(run);
  return (
    <Overlay id="gauntlet-between" dense tight={onMap}>
      <Won
        color={run.failed ? theirColor(g) : g.colors[0]}
        title={wonTitle(run)}
        sub={wonLine(run, run.gained.points, run.gained.crew)}
      />
      {/* (A phone has no height for two lines, so there they share one.) */}
      <div className="contents phone:flex phone:flex-wrap phone:items-baseline phone:justify-center phone:gap-x-2 phone:text-sm">
        <Parts run={run} />
        <Sub>{crewLine(run)}</Sub>
      </div>
      <Upgrades
        run={run}
        className={cx(
          'max-w-[min(calc(96*var(--vw)),44rem)] items-center text-center [&>ul]:justify-center',
          onMap && 'low:[display:none]',
        )}
      />
      {onMap ? (
        <Ways g={g} run={run} choice={g.gauntlet.choice} look={choose} fly={g.gauntlet.flyThere.run} />
      ) : (
        <>
          {which && <p className="pick-count m-0 text-md font-bold phone:text-sm phone:leading-tight">{which}</p>}
          {/* (On a phone the special of the beaten ship lies across, below the others.) */}
          <div className="offers flex max-w-[calc(96*var(--vw))] items-stretch justify-center gap-3 max-[500px]:flex-col phone:flex-wrap phone:gap-1.5">
            {offersOf(run).map((offer, i) => {
              const { name, what, icon } = offerText(run, offer),
                graft = 'upgrade' in offer && !!offer.upgrade.graft;
              return (
                <Button
                  key={`${run.picks.length}.${i}`}
                  data-offer={i}
                  selected={g.gauntlet.choice === i}
                  onFocus={() => choose(i)}
                  {...press(() => g.gauntlet.choose(i))}
                  className={cx(
                    'flex w-60 flex-col items-center gap-1 px-3 py-3 max-[500px]:w-72 phone:px-2 phone:py-1',
                    graft
                      ? 'phone:w-full phone:flex-row phone:gap-3 phone:text-left'
                      : 'phone:w-[31%] phone:grow phone:gap-0',
                  )}
                >
                  <span className="flex flex-none items-center gap-2 text-lg font-bold phone:text-md phone:leading-tight">
                    {icon && <Icon d={icon} className="size-5 text-gold phone:size-4" />}
                    {name}
                  </span>
                  <span className="text-sm opacity-80 phone:text-xs phone:leading-tight">{what}</span>
                </Button>
              );
            })}
          </div>
          <NextStop g={g} run={run} />
        </>
      )}
      {/* (A phone needs the room for the upgrades or the map, and who has some knows how this goes.) */}
      <Hint className={cx((built || onMap) && 'phone:[display:none]')}>{choosingHint(g, onMap)}</Hint>
      <LeaveRun g={g} first={onMap && <FlyThere g={g} run={run} act={g.gauntlet.flyThere} />} />
    </Overlay>
  );
}

/** How one player picks. */
function choosingHint({ touchUi, config }: Game, onMap: boolean): string {
  if (touchUi) return onMap ? 'Tap a stop to see more of it.' : 'Tap one.';
  const [{ left, right }] = config.controls.players;
  return `${keyLabel(left)} and ${keyLabel(right)} choose, Enter confirms.`;
}

// ---------------------------------------------------------------- result

/** How a run ended. */
function gauntletResult(g: Game): Result | null {
  const run = g.gauntlet.run;
  if (!run?.over) return null;
  const {
      ship,
      skill,
      number,
      stop: { kind, mission },
    } = run.fight,
    where = `stop ${number} of ${run.length}`;
  if (run.cleared)
    return {
      title: clearedTitle(run),
      color: g.colors[0],
      sub: `${run.base.name} got past ${everyStop(run)}, with ${crewText(run.crew)} left`,
    };
  if (mission) return { title: 'Run over', color: theirColor(g), sub: lostIn(g, mission, where) };
  const who = `${kind === 'ace' ? 'ace in the ' : ''}${ship.name} (${SKILL_NAMES[skill]})`;
  return {
    title: 'Run over',
    color: g.colors[1],
    sub:
      (g.resultWorld ?? g.world)?.winner === -1
        ? `You and the ${who} took each other out at ${where}`
        : `The ${who} won at ${where}`,
  };
}

/** (A mod's last stop can be a mission that fails.) */
export const clearedTitle = ({ failed }: GauntletRun | CoopRun): string =>
  failed ? 'The end of the gauntlet' : 'Gauntlet cleared!';

/** What a run that was cleared got past. */
export const everyStop = ({ length }: GauntletRun | CoopRun): string =>
  length === 1 ? 'the only stop' : `all ${length} stops`;

/** How a run ended in a mission or against a boss. */
export const lostIn = (g: Game, mission: GauntletMission, where: string): string =>
  `Lost at ${where}: ${missionText(g.config, mission).name}`;

const RANKS = ['Your best run yet!', 'Your second best run.', 'Your third best run.'],
  DAY_RANKS = ['Your best run of the day!', 'Your second best run of the day.', 'Your third best run of the day.'];

/** How the run on screen did among this browser's own. */
function rankText({ gauntlet, runMode: { rank, runOf } }: Game): string {
  if (!gauntlet.keepsRuns) return NOT_KEPT;
  if (rank < 0) return '';
  const ranks = runOf ? DAY_RANKS : RANKS;
  return ranks[rank] ?? `Number ${rank + 1} of your best runs${runOf ? ' of the day' : ''}.`;
}

/** Where the run on screen would stand on the shared list, or null if that isn't known or it can't go there. */
function standing(g: Game): Standing | null {
  const { toSend, listThen, listedName } = g.runMode,
    { leaderboard } = g.gauntlet;
  if (!toSend || !Array.isArray(listThen) || leaderboard.sending === 'day-over' || leaderboard.sending === 'not-a-run')
    return null;
  const runs = (listThen as readonly ShownRun[]).filter((r) => !leaderboard.gone.has(r.id));
  return standingOf(
    runs,
    { ship: toSend.ship, partner: toSend.partner?.ship, points: toSend.points },
    toSend.day !== undefined,
    listedName,
  );
}

/** Said of the run's place while it is looked up, and after. */
function placeText(g: Game): string {
  const { listThen, toSend } = g.runMode,
    s = standing(g);
  if (!toSend) return '';
  if (s) return standingText(g, s);
  if (listThen === 'loading') return 'Looking up your place…';
  return listThen === 'down' ? "Your place can't be looked up right now." : '';
}

/** "That would be 12th this season." */
function standingText(g: Game, s: Standing): string {
  const when = whenListed(g.runMode),
    isDaily = g.runMode.toSend?.day !== undefined;
  if ('place' in s) return `That would be ${ordinal(s.place)} ${when}.`;
  if ('short' in s) return `${pointsText(s.short)} short of the best ${LISTED} ${isDaily ? `of ${when}` : when}.`;
  return `Your run of ${pointsText(s.points)} stays ${ordinal(s.earlier)} ${when}.`;
}

/** Of which list that is. */
function whenListed({ toSend, daily }: Mode): string {
  const day = toSend?.day;
  if (day === undefined) return 'this season';
  return day === daily.today && Date.now() < daily.ends ? 'today' : 'that day'; // (the day may have ended since the service last said which it is)
}

/** What the run was worth, for a screen reader. */
function runScoreNews(g: Game): string {
  const run = g.runMode.run;
  return run?.over
    ? [`${pointsText(run.points)}.`, rankText(g), g.runMode.listThen !== 'loading' && placeText(g)]
        .filter(Boolean)
        .join(' ')
    : '';
}

/** How sending the run went. */
const SENT: Record<NonNullable<Sending>, string> = {
  sending: 'Sending…',
  taken: 'Sent! It should appear on the leaderboard within a few minutes if it makes the best 100.',
  'sent-before': 'This run has been sent already.',
  nameless: 'Type a name first, one of your own: "You" and "Player 1" don\'t count.',
  name: "That name can't go on the leaderboard. Try another.",
  'day-over': 'That day is no longer on the leaderboard.',
  'too-often': 'Too many runs at once. This one is sent by itself in a minute.',
  full: 'Too many runs are waiting to be checked. This one is sent by itself later.',
  'not-a-run': "The leaderboard can't take this run.",
  down: "The leaderboard can't be reached right now. This run is sent by itself later.",
};

/** Why a run wasn't renamed. */
const NOT_RENAMED: Record<Exclude<Renaming, 'renaming'>, string> = {
  name: "Your name can't go on this run. Change it, then come back.",
  gone: 'This run is no longer on the leaderboard.',
  'too-often': 'Too many tries at once. Try again in a minute.',
  down: "The leaderboard can't be reached right now. Try again later.",
};

const DAILY_SENT = "Sent! The day's leaderboard shows your best run within a few minutes.";

/** `kept`: the unsent runs are in the browser's storage. */
const sentText = (sending: NonNullable<Sending>, kept: boolean, daily = false): string =>
  `${daily && sending === 'taken' ? DAILY_SENT : SENT[sending]}${kept || !goesLater(sending) ? '' : ' Keep this page open until then: your browser stores nothing.'}`;

/** A run that went by itself and is arriving is nothing to tell the player of. */
const unsaid = ({ sending, byItself }: Leaderboard): boolean =>
  byItself && (sending === 'sending' || sending === 'taken' || sending === 'sent-before');

/** The same, for a screen reader. */
export const sendingNews = ({ runMode: { run, runOf }, gauntlet: { leaderboard } }: Game): string =>
  run?.over && leaderboard.sending && !unsaid(leaderboard)
    ? sentText(leaderboard.sending, leaderboard.unsent.kept, !!runOf)
    : '';

const OVER_NEWS: Record<Over, [one: string, more: string]> = {
  old: ['A run you sent is too old for the leaderboard now.', 'runs you sent are too old for the leaderboard now.'],
  refused: ["The leaderboard can't take a run you sent.", "runs you sent can't go on the leaderboard."],
  late: [
    'An older run has reached the leaderboard, perhaps too late to count.',
    'older runs have reached the leaderboard, perhaps too late to count.',
  ],
};

/** Is the leaderboard up? */
export const listsUp = (g: Game): boolean => g.sidePage === 'leaderboard';

/** What there is to say of the runs that wouldn't go by themselves, on the screen that is up. (The result screen has no room for all of it, and the menu comes next.) */
export function unsentNews(g: Game): string {
  const { leaderboard } = g.gauntlet,
    { stuck, unstuck, sending } = leaderboard,
    onMenu = listsUp(g),
    onResult = g.runMode.run?.over && g.runMode.toSend && !mayPress(sending);
  if (!onMenu && !onResult) return '';
  if (stuck) return stuckNews(leaderboard, onMenu);
  if (unstuck) return unstuckNews(leaderboard, onMenu);
  return onMenu ? overNews(leaderboard, onMenu) : '';
}

/** ...while some of them only go if the player does something. */
function stuckNews(leaderboard: Leaderboard, onMenu: boolean): string {
  const { waiting } = leaderboard.unsent,
    badNames = waiting.filter((u) => u.badName).length;
  if (leaderboard.nameless && onMenu) return SENT.nameless;
  const news = [notArrivedNews(leaderboard, onMenu), onMenu && badNames ? refusedNews(badNames) : ''].filter(Boolean);
  return news.join(' ') || (badNames ? '' : 'Sending…');
}

/** How many haven't arrived for another reason than their name, once trying alone hasn't helped one of them. */
function notArrivedNews(leaderboard: Leaderboard, onMenu: boolean): string {
  const waiting = leaderboard.unsent.waiting.filter((u) => !u.badName);
  if (!waiting.some((u) => u.tries >= TRIES_ALONE)) return '';
  if (waiting.length > 1) return `${waiting.length} runs you sent haven't reached the leaderboard yet.`;
  // (With no line for the run on screen, "a run" would seem to be that one.)
  const one = !onMenu && unsaid(leaderboard) ? 'An earlier run' : 'A run you sent';
  return `${one} hasn't reached the leaderboard yet.`;
}

const refusedNews = (runs: number): string =>
  `The leaderboard refuses the name on ${runs === 1 ? 'a run' : `${runs} runs`} you sent. Try another.`;

/** What became of the runs that are done with. */
function overNews({ unsent, sending }: Leaderboard, onMenu: boolean): string {
  return (Object.keys(OVER_NEWS) as Over[])
    .flatMap((why) => {
      const [one, more] = OVER_NEWS[why],
        toldBeside = why === 'refused' && saysRefused(sending, onMenu) ? 1 : 0,
        runs = unsent.all.filter((u) => u.over === why).length - toldBeside;
      return runs > 0 ? [runs === 1 ? one : `${runs} ${more}`] : [];
    })
    .join(' ');
}

/** The result screen has a line of its own about its run, which was refused. */
const saysRefused = (sending: Sending, onMenu: boolean): boolean => !onMenu && sending === 'not-a-run';

/** How all of them stand, just after some were stuck. */
function unstuckNews(leaderboard: Leaderboard, onMenu: boolean): string {
  const { sending, unsent } = leaderboard,
    { length: waiting } = unsent.waiting,
    saysWaiting = waiting > 0 && (onMenu || !goesLater(sending));
  const news = [overNews(leaderboard, onMenu), saysWaiting ? stillToGo(waiting) : ''].filter(Boolean).join(' ');
  return news || (waiting || saysRefused(sending, onMenu) ? '' : 'All your runs are sent.');
}

const stillToGo = (runs: number): string =>
  runs === 1
    ? 'A run is still to be sent. It goes by itself.'
    : `${runs} runs are still to be sent. They go by themselves.`;

/** What this element has for an Enter that was meant for a button that has gone: the focus, and with it that one Enter. */
function takeOver(el: HTMLElement): void {
  el.tabIndex = -1; // (only for as long as it has the focus, or a click on it would take that, and the next Enter with it)
  // (A window that the player leaves for another also says blur, but the focus is still here when they come back.)
  el.onblur = () => {
    if (document.activeElement === el) return;
    el.removeAttribute('tabindex');
    el.onkeydown = null;
  };
  el.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.target !== el) return;
    e.stopPropagation();
    if (!e.repeat) el.blur(); // (else it is still the press that made the button go)
  };
  el.focus();
}

/** The ref of a button among the players' columns that goes once it is pressed: the box around them, which stays, has its focus then. */
const handOn = (button: HTMLButtonElement | null) => () => {
  if (!button || document.activeElement !== button) return;
  queueMicrotask(() => {
    const players = button.isConnected ? null : document.getElementById('players');
    if (players) takeOver(players);
  });
};

/**
 * A button that goes when it has done its job leaves the focus nowhere, and the next Enter, meant for it, would start a
 * run. So what is left in its place gets the focus (`left`), and one Enter. Give the button `button` as its ref.
 */
function useFocusAfter() {
  const button = useRef<HTMLButtonElement>(null),
    left = useRef<HTMLElement>(null),
    had = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const el = left.current;
    if (had.current && !had.current.isConnected && el) takeOver(el);
    had.current = null;
  });
  return {
    button,
    ref: (el: HTMLButtonElement | null) => {
      button.current = el;
      return () => {
        had.current = document.activeElement === el ? el : null;
        button.current = null;
      };
    },
    left: {
      ref: (el: HTMLElement | null) => {
        left.current = el;
      },
    },
  };
}

/** Nothing, unless runs are stuck: then one button sends them all. */
export function UnsentNote({ g, className }: GameProps & { className?: string }) {
  const { unsent, stuck, resending } = g.gauntlet.leaderboard,
    news = unsentNews(g),
    menu = listsUp(g);
  const { button, ref, left } = useFocusAfter();
  // (Without news it is still there, to keep the focus, but takes no room.)
  return (
    <div
      {...left}
      className={cx(
        'unsent outline-none',
        news ? cx('flex flex-wrap items-center gap-x-2 gap-y-1 text-sm phone:text-xs', className) : 'absolute',
      )}
    >
      {news && <span className="min-w-0 flex-1 basis-40 text-gold">{news}</span>}
      {menu && stuck && !resending && unsent.waiting.some((u) => u.badName) && (
        <PlayerNameBox g={g} id="unsent-name" className="w-36" next={() => button.current} />
      )}
      {/* (Never `disabled`: see SendRun. Two keys, or the focus would go from the one to the other, and Enter with it.) */}
      {news && stuck ? (
        <Button
          key="resend"
          ref={ref}
          id="btn-resend"
          className="px-2 py-0.5 aria-disabled:opacity-50"
          aria-disabled={resending}
          onClick={() => g.gauntlet.resend()}
        >
          {resending ? 'Sending…' : 'Send again'}
        </Button>
      ) : (
        menu &&
        unsent.all.some((u) => u.over) && (
          <Button
            key="over"
            ref={ref}
            id="btn-forget-over"
            className="px-2 py-0.5"
            onClick={() => g.gauntlet.leaderboard.forgetOver()}
          >
            OK
          </Button>
        )
      )}
    </div>
  );
}

/** What the run was worth, and the list it may have got into. */
function RunScore({ g }: GameProps) {
  const run = g.runMode.run;
  if (!run) return null;
  return (
    <>
      <p id="run-points" className="m-0 text-2xl font-bold text-gold tabular-nums">
        {pointsText(run.points)}
      </p>
      <Note>{rankText(g)}</Note>
      <SendRun g={g} />
      {/* (Under the form: what becomes of this line moves nothing that is about to be pressed there.) */}
      <Place g={g} />
      {/* (A phone has no room for it here: the menu shows it.) */}
      {g.runMode.itsBestRuns.length > 0 && (
        <div className="w-[380px] max-w-[calc(92*var(--vw))] phone:[display:none]">
          <BestRuns
            g={g}
            mode={g.runMode}
            day={g.runMode.runOf?.day}
            className={cx('max-h-[26vh]', g.runMode.toSend && 'short:max-h-[11vh]')}
          />
        </div>
      )}
    </>
  );
}

/** Send the run to the shared leaderboard, under the player's name. With one, it went by itself, and there is only what goes wrong. */
function SendRun({ g }: GameProps) {
  const { sending, byItself } = g.gauntlet.leaderboard,
    { button, ref, left } = useFocusAfter();
  if (!g.runMode.toSend) return null;
  return (
    <div
      id="send-run"
      className="flex max-w-[calc(92*var(--vw))] flex-col items-center gap-1.5 text-sm phone:gap-1 phone:text-xs"
    >
      {mayPress(sending) && !(byItself && sending === 'sending') && (
        <div className="flex items-center gap-2">
          {/* (Not while it sends: the answer may take the box away, and whoever types in it would press the game's keys.) */}
          {sending !== 'sending' && <PlayerNameBox g={g} id="run-name" className="w-44" next={() => button.current} />}
          {/* (Never `disabled`: it would lose the focus, and the next Enter is for a new run.) */}
          <Button
            ref={ref}
            id="btn-send-run"
            className="aria-disabled:opacity-50"
            aria-disabled={sending === 'sending'}
            onClick={() => g.runMode.send()}
          >
            Send to the leaderboard
          </Button>
        </div>
      )}
      {mayPress(sending) && <NameRefused name={g.myName} unless={sending === 'name'} />}
      {sending && !unsaid(g.gauntlet.leaderboard) && (
        <p {...left} className="sent outline-none m-0 max-w-md text-center text-gold">
          {sentText(sending, g.gauntlet.leaderboard.unsent.kept, !!g.runMode.runOf)}
        </p>
      )}
      <UnsentNote g={g} />
    </div>
  );
}

/** Said while a name is typed that the leaderboard would refuse at once. `unless`: something nearby says so already. */
const NameRefused = ({ name, unless }: { name: string; unless: boolean }) =>
  isRude(name) && !unless ? (
    <p role="status" className="name-refused m-0 mb-1.5 flex-none text-sm text-gold phone:text-xs">
      {SENT.name}
    </p>
  ) : null;

/** The run's place on the shared list, with those just above and below. It is as tall before the list has come as after, or the buttons below would move under a press. */
function Place({ g }: GameProps) {
  const s = standing(g),
    { sending, byItself } = g.gauntlet.leaderboard;
  // (What is said beside the button to send takes its line, or the screen would have to scroll on a low one.)
  const buttonSays = sending === 'nameless' || sending === 'name' || (sending === 'sending' && !byItself);
  if (!g.runMode.toSend) return null;
  return (
    <div className="place flex w-[380px] max-w-[calc(92*var(--vw))] flex-none flex-col items-center gap-0.5 text-sm phone:text-xs">
      {!buttonSays && <p className="m-0 min-h-5 text-center phone:min-h-4">{placeText(g)}</p>}
      {/* (A phone has no room for the lines around it.) */}
      <ol className="m-0 h-[3.6rem] w-full list-none p-0 text-xs tabular-nums phone:[display:none]">
        {s && 'place' in s && s.rows.map((r) => <PlaceRow key={r.place} g={g} row={r} />)}
      </ol>
    </div>
  );
}

/** One of those on the list around the run's place, or the run itself. */
const PlaceRow = ({ g, row: r }: GameProps & { row: Neighbour }) => (
  <li
    aria-current={r.mine || undefined}
    className={cx(
      'flex items-baseline gap-2 px-2 leading-[1.2rem]',
      r.mine ? 'rounded bg-white/6 font-bold text-gold' : 'opacity-75',
    )}
  >
    <span className="w-6 flex-none text-right">{r.place}</span>
    <span className="min-w-0 flex-1 truncate">
      <bdi>{r.mine ? 'This run' : r.name}</bdi> ·{' '}
      {[r.ship, r.partner].flatMap((id) => (id ? [g.shipById(id)?.name ?? "A ship you don't have"] : [])).join(' & ')}
    </span>
    <span className="flex-none">{r.points.toLocaleString('en')}</span>
  </li>
);

/** Player 2's seat, which nobody has yet. By touch alone two need a device each, so there it leads online. */
const OpenSeat = ({ g, className }: GameProps & { className?: string }) => (
  <OpenSeats
    title="1 open seat"
    note={
      g.touchOnly
        ? 'For a computer wingman, or a friend on a device of their own, to fly the gauntlet side by side'
        : 'For a computer wingman, or someone at this keyboard, to fly the gauntlet side by side'
    }
    className={
      className ?? cx('w-[380px] narrow:min-w-0 phone:min-w-0 phone:flex-1', !g.touchUi && COLUMN_BESIDE_CARDS)
    }
  >
    {g.touchOnly ? (
      <Button id="btn-seat-online" onClick={() => g.lobby.open()}>
        Play online
      </Button>
    ) : (
      <KeyButton id="btn-add-player" ref={handOn} g={g} act={g.gauntlet.addPlayer}>
        Add player 2
      </KeyButton>
    )}
    <Button id="btn-add-wingman" ref={handOn} onClick={() => g.coop.addWingman()}>
      Add computer
    </Button>
  </OpenSeats>
);

/** Empties player 2's seat. */
export const RemovePlayer2 = ({ g, className }: GameProps & { className?: string }) =>
  g.online ? null : (
    <Button
      id="btn-remove-player"
      ref={handOn}
      className={cx('ml-auto px-2 py-0.5 text-xs', className)}
      aria-label={g.coop.wingmanPicked ? 'Remove the wingman' : 'Remove player 2'}
      title={g.coop.wingmanPicked ? 'Remove the wingman' : 'Remove this player'}
      onClick={() => g.coop.setTogether(false)}
    >
      ✕
    </Button>
  );

/** Your ship, or the one that everyone flies today, and beside it its map or the other seat. */
const columns = (g: Game) => [
  <PlayerColumn
    key={0}
    g={g}
    i={0}
    title="Your ship"
    person
    list={g.gauntlet.today ? <TodaysShips g={g} className={LIST_HEIGHT} /> : undefined}
  />,
  g.gauntlet.today ? <MapPanel key="map" g={g} /> : <OpenSeat key="open" g={g} />,
];

const RunOptions = ({ g, about }: GameProps & { about: ReactNode }) => (
  <>
    <RunSwitch g={g} />
    {about}
  </>
);

/** Today's run, the same for everyone, or one with ships of the players' own. */
function RunSwitch({ g }: GameProps) {
  const mode = g.runMode;
  return (
    <SwitchRow id="run-switch" label="Run">
      {[true, false].map((today) => (
        <SwitchButton
          key={String(today)}
          pressed={mode.today === today}
          disabled={!g.maySetArena}
          onClick={() => mode.setToday(today)}
        >
          {today ? "Today's run" : 'Custom run'}
        </SwitchButton>
      ))}
      {!g.touchUi && !g.online && (
        <span className="ml-2.5 self-center text-xs whitespace-nowrap opacity-60">
          {keyLabel(g.config.controls.players[0].secondary)} switches
        </span>
      )}
    </SwitchRow>
  );
}

/** What a run for one and one for two have in common. */
export const RUN_SCREENS = {
  introClass: 'min-[960px]:max-w-[calc(100*var(--vw)-338px)] short:min-[1280px]:max-w-[724px]', // between the picked ships' cards, which reach up beside it in a low window
  Options: RunOptions,
  picked: (g) => (g.runMode.today ? "Today's run" : 'Custom run'),
  Beside: BoardButton,
  quit: 'End the run',
  betweenNote: runNote,
  Score: RunScore,
  scoreNews: runScoreNews,
  dense: true,
  lastFight: 'the last fight',
} satisfies Partial<ModeScreens>;

export const GAUNTLET_SCREENS: ModeScreens = {
  ...RUN_SCREENS,
  intro: (g) => (g.gauntlet.today ? DAILY_HELP : gauntletIntro(g.config.gauntlet.fights.length)),
  columns,
  menuNews: (g) => ({ 'player 0': g.gauntlet.today ? todaysNews(g) : pickNews(g, 0), 'row 0': '' }),
  notYet: (g) => g.gauntlet.today && !g.gauntlet.todays,
  cards: (g) => [g.gauntlet.today ? (g.gauntlet.todays?.ships[0].id ?? '') : g.picks[0].ship],
  tapHint: (g) => (g.gauntlet.today ? 'Tap a ship to see its stats.' : SHIP_TAP_HINT),
  Between: GauntletBetween,
  betweenNews: gauntletNews,
  result: gauntletResult,
  again: (g) => (g.runMode.runOf ? 'Try again' : 'New run'),
  back: (g) => (g.runMode.runOf ? 'To the menu' : 'Change ship'),
};
