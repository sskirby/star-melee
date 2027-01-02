// The lists of runs: what those of the leaderboard are made of, with renaming and deleting your own. The dialog they are in: leaderboard-ui.tsx.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentPropsWithRef, ReactNode, Ref } from 'react';
import { Button, CardList, cx, HoldButton } from '../../ui/kit/ui-kit.tsx';
import { scrollToShow } from '../../ui/kit/ui-layout.ts';
import { dayName } from '../../leaderboard/day.ts';
import type { Daily, DayList } from '../../leaderboard/daily.ts';
import { WINGMAN, type CoopRecord } from '../coop.ts';
import { upgradeById, type RunRecord } from '../gauntlet.ts';
import type { Deleting, Renaming } from '../../leaderboard/leaderboard.ts';
import { isRude, nameToShow } from '../../leaderboard/rude-names.ts';
import { besideAI, LISTED, SEASON, SEASON_NEWS, type ShownRun } from '../../leaderboard/sent-run.ts';
import type { Game } from '../../app/main.ts';
import { type Mode, NotToday, NoRuns, TryAgain, counted, nameTimes, REPAIR_ICON, Icon } from './run-parts.tsx';
import { useFocusAfter } from './focus-after.ts';

type GameProps = { g: Game };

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

/** Why a run wasn't renamed. */
const NOT_RENAMED: Record<Exclude<Renaming, 'renaming'>, string> = {
  name: "Your name can't go on this run. Change it, then come back.",
  gone: 'This run is no longer on the leaderboard.',
  'too-often': 'Too many tries at once. Try again in a minute.',
  down: "The leaderboard can't be reached right now. Try again later.",
};

/** What is wrong with a run's name, or with the one that it was to get, and what else there is to do about it. */
function namingNews(g: Game, run: NamedRun, { failed, refused }: ReturnType<typeof namingOf>): string {
  const byOther = g.gauntlet.leaderboard.flownHere(run) && (failed ? failed === 'name' : run.standIn),
    problem = failed || (refused && 'name'),
    why = problem ? NOT_RENAMED[problem] : REPLACED;
  return `${why}${byOther ? " Player 2's name is changed on the menu for two." : ''}`;
}

export const NOT_KEPT = 'Runs with tweaked ships or rules are not kept.';
