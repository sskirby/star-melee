// The gauntlet's part of the result screen: how far the run got, its points, and its place among the others.

import { SKILL_NAMES } from '../../config/skill.ts';
import { cx, Note } from '../../ui/kit/ui-kit.tsx';
import type { CoopRun } from '../coop.ts';
import type { GauntletRun } from '../gauntlet.ts';
import { ordinal, standingOf, type Neighbour, type Standing } from '../../leaderboard/standing.ts';
import { LISTED, type ShownRun } from '../../leaderboard/sent-run.ts';
import type { GauntletMission } from '../../config/types.ts';
import { missionText } from './gauntlet-map-ui.tsx';
import type { Game } from '../../app/main.ts';
import type { Result } from '../../ui/kit/mode-ui.ts';
import { crewText, theirColor, pointsText, type Mode } from './run-parts.tsx';
import { NOT_KEPT, BestRuns } from './run-lists.tsx';
import { SendRun } from './send-run.tsx';
import { NO_SIDE } from '../../sim/world/sides.ts';

type GameProps = { g: Game };

/** How a run ended. */
export function gauntletResult(g: Game): Result | null {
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
      (g.resultWorld ?? g.world)?.winner === NO_SIDE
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
export function runScoreNews(g: Game): string {
  const run = g.runMode.run;
  return run?.over
    ? [`${pointsText(run.points)}.`, rankText(g), g.runMode.listThen !== 'loading' && placeText(g)]
        .filter(Boolean)
        .join(' ')
    : '';
}

/** What the run was worth, and the list it may have got into. */
export function RunScore({ g }: GameProps) {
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
