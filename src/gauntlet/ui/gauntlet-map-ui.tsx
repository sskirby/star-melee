// The map of a gauntlet run on screen (src/gauntlet/gauntlet-map.ts): the whole of it, with the way the run took and where it can go, and
// a card for each stop that can be picked next. For one player and for two, and on the menu for today's run. What it says of a stop is here too.

import type { GauntletRun } from '../gauntlet.ts';
import { missionAt } from '../gauntlet-fights.ts';
import { reachable, type GauntletMap, type Stop } from '../gauntlet-map.ts';
import { SKILL_NAMES } from '../../config/skill.ts';
import { toStop } from '../../fight-setup/mission-plans.ts';
import { kindOf } from '../../config/mission-rules.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import type { Config, GauntletMission, ShipConfig, StopKind } from '../../config/types.ts';
import type { MissionConfig } from '../../config/mission-types.ts';
import { cx } from '../../ui/kit/ui-kit.tsx';

/** The colour of each kind of stop, as a CSS colour, and its picture, as an SVG path in a square 24 wide. */
const LOOKS: Record<StopKind, { color: string; icon: string }> = {
  ship: {
    color: 'var(--color-stop-ship)',
    icon: 'M4 3l9.5 9.5-1.8 1.8L3 5.5V3zM20 3h1v2.5l-12 12 1.5 1.5-1.4 1.4-2.3-2.3L4 21l-1.5-1.5 2.9-2.8-2.3-2.3 1.4-1.4L6 14.5zM14.5 15.3l1.8-1.8 1.7 1.7 1.5-1.5 1.4 1.4-2.3 2.3 2.9 2.8L20 21.7l-2.8-2.9-2.3 2.3-1.4-1.4 1.5-1.5z',
  },
  ace: {
    color: 'var(--color-stop-ace)',
    icon: 'M12 2l2.9 6.5 7.1.7-5.3 4.7 1.5 7L12 17.3 5.8 20.9l1.5-7L2 9.2l7.1-.7z',
  },
  mission: {
    color: 'var(--color-gold)',
    icon: 'M10.2 3h3.6l-.6 11h-2.4zM12 16.5a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4z',
  },
  boss: {
    color: 'var(--color-stop-boss)',
    icon: 'M12 2.5a8.5 8.5 0 0 0-5 15.3V21h2.5v-2h1.5v2h2v-2h1.5v2H17v-3.2a8.5 8.5 0 0 0-5-15.3zM8.7 9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM15.3 9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM12 13.6l1.3 2.4h-2.6z',
  },
  dock: { color: 'var(--color-crew)', icon: 'M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z' },
};

type Rules = Pick<Config, 'gauntlet' | 'missions'>;
/** Any stop but a dock. */
type FoughtStop = Stop & { kind: Exclude<StopKind, 'dock'> };

/** What a mission is called, and what to do in it. */
export function missionText(config: Rules, m: GauntletMission): { name: string; what: string } {
  const mission = missionAt(config, m);
  return mission ? { name: mission.name, what: toDoIn(mission).replace(/\.$/, '') } : { name: 'Fight', what: '' };
}

/** What to do in a mission, with the numbers that the gauntlet has for it. */
function toDoIn(mission: MissionConfig): string {
  const { holdOut, convoy } = mission.tasks,
    { seconds = 0, exit } = holdOut ?? {};
  switch (kindOf(mission)) {
    case 'protect':
      return `Keep the rocks off it for ${seconds} seconds`;
    case 'storm':
      return `Get through ${seconds} seconds of meteors`;
    case 'holdOut':
      return `Last ${seconds} seconds${exit ? ', then fly into the exit gate' : ''}`;
    case 'convoy':
      return `Stop ${toStop(convoy!)} of ${convoy!.transports} transports`;
    default:
      return mission.text;
  }
}

/** What a stop is called on the map, short, for there is little room. */
export function stopName(config: Rules, { kind, mission }: Stop): string {
  if (kind === 'ace') return 'Ace';
  if (kind === 'dock') return 'Repair dock';
  if (!mission) return 'Fight';
  const there = missionAt(config, mission),
    is = there && kindOf(there);
  if (is === 'protect') return 'Jump ship';
  if (is === 'storm') return 'Storm';
  return missionText(config, mission).name;
}

/** All there is to say of a stop that can be next: what it is, who is there, and what it brings. `runs`: of each player. */
export function stopText(
  config: Rules,
  runs: readonly GauntletRun[],
  column: number,
  stop: Stop,
): { title: string; what: string; reward: string; ships: ShipConfig[] } {
  const { kind, mission } = stop,
    [run] = runs,
    { skill } = run.foeAt(column, kind),
    ships = mission || kind === 'dock' ? [] : runs.map((r) => r.foeAt(column, kind).ship);
  if (kind === 'dock')
    return {
      title: 'Repair dock',
      what: 'No fight, and no points',
      reward: dockText(runs),
      ships,
    };
  const reward = rewardText(config, runs, column, { ...stop, kind });
  if (mission) {
    const { name, what } = missionText(config, mission);
    return { title: kind === 'boss' ? `Boss: ${name}` : name, what, reward, ships };
  }
  const names = ships.map((s) => s.name).join(' and '),
    scores = ships.map((s) => scoreText(s.score)).join(' and ');
  return {
    title: kind === 'ace' ? `Ace: ${names}` : names,
    what: `${SKILL_NAMES[skill]} pilot${ships.length > 1 ? 's' : ''}, balance score ${scores}`,
    reward,
    ships,
  };
}

/** How many of its crew each ship gets back at a dock. */
const dockText = (runs: readonly GauntletRun[]): string =>
  runs.map((r) => `${r.dockCrew} crew back${runs.length > 1 ? ` for the ${r.base.name}` : ''}`).join(', ');

/** What a win at a stop brings: something to pick, unless it is the last, and points. */
function rewardText(config: Rules, runs: readonly GauntletRun[], column: number, stop: FoughtStop): string {
  const points = `~${runs.reduce((sum, r) => sum + r.worthOf(column, stop), 0)} points`,
    isLast = column === runs[0].length - 1;
  return isLast ? points : `${pickingText(config, runs, stop)}, ${points}`;
}

/** What there is to pick from after a stop. */
function pickingText(config: Rules, runs: readonly GauntletRun[], { kind }: FoughtStop): string {
  if (kind === 'mission' && runs.some((r) => r.maySign)) return 'Signature on offer';
  const picks = config.gauntlet.picks[kind];
  return picks === 1 ? 'Upgrade or repair' : `${picks} upgrades or repairs`;
}

/** Between two columns, from a stop to the edge of the box, and between the stops of a column, in the map's own units. */
const COLUMN = 124,
  EDGE = 62,
  HEIGHT = 250,
  SIZE = 17;

/** What the map shows of a run: the places it came by, those to choose from now, and the highlighted one of them. */
interface Way {
  path: readonly number[];
  ways: readonly number[];
  choice?: number;
}

interface Point {
  x: number;
  y: number;
}
const LEG_COLORS = { been: 'var(--color-crew)', open: 'white' };

/** The map. `way`: of the run that is on (default: none yet, so that all of it is open). `pressing`: what a press on a stop to choose from does. `small`: without names, for a narrow panel. */
export function RunMap({
  config,
  map,
  way = { path: [], ways: [] },
  pressing,
  small,
  className,
}: {
  config: Rules;
  map: GauntletMap;
  way?: Way;
  pressing?: (i: number) => object;
  small?: boolean;
  className?: string;
}) {
  const { path, ways, choice } = way,
    at = path.length - 1,
    { width, height, x, y } = layoutOf(map, small);
  const place = (i: number, stop: Stop): Point => ({ x: x(i), y: y(stop) }),
    isOpen = (i: number, k: number) =>
      i <= at ? path[i] === k : at < 0 || reachable(map, at, path[at], i).includes(k);
  /** What the way from stop k of column i to stop `to` of the next is to this run. */
  const legIs = (i: number, k: number, to: number) => {
    if (path[i] !== k) return undefined;
    if (path[i + 1] === to) return 'been';
    return i === at && ways.includes(to) ? 'open' : undefined;
  };
  return (
    <svg
      className={cx('run-map rounded-lg border border-line bg-panel/85', className)}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={mapText(config, map)}
    >
      {map
        .slice(0, -1)
        .flatMap((column, i) =>
          column.flatMap((from, k) =>
            from.to.map((to) => (
              <Leg
                key={`${i}.${k}.${to}`}
                from={place(i, from)}
                to={place(i + 1, map[i + 1][to])}
                is={legIs(i, k, to)}
                reachable={isOpen(i, k) && i > at}
              />
            )),
          ),
        )}
      {map.flatMap((column, i) =>
        column.map((stop, k) => {
          const n = i === at + 1 ? ways.indexOf(k) : -1, // (which of those to choose from it is)
            mayPick = n >= 0;
          return (
            <g
              key={`${i}.${k}`}
              data-stop={`${i}.${k}`}
              className={cx('stop', stop.kind, mayPick && pressing && 'cursor-pointer', path[i] === k && 'been')}
              opacity={isOpen(i, k) ? 1 : 0.35}
              {...(mayPick && pressing?.(n))}
            >
              <StopMark
                kind={stop.kind}
                at={place(i, stop)}
                chosen={mayPick && n === choice}
                name={small ? undefined : stopName(config, stop)}
              />
            </g>
          );
        }),
      )}
    </svg>
  );
}

/** Where everything on a map is: how large it is, how far down a stop, and how far along its column. */
interface Layout {
  width: number;
  height: number;
  x(column: number): number;
  y(stop: Stop): number;
}

/** `small`: for a narrow panel, without room for the stops' names. */
function layoutOf(map: GauntletMap, small = false): Layout {
  const column = small ? 58 : COLUMN,
    edge = small ? 32 : EDGE,
    height = small ? 170 : HEIGHT;
  return {
    width: 2 * edge + (map.length - 1) * column,
    height,
    x: (i) => edge + i * column,
    y: (s) => (small ? 0 : 8) + s.y * (height - (small ? 0 : 26)),
  };
}

/** The map in words. */
const mapText = (config: Rules, map: GauntletMap): string =>
  `The map: ${map.map((column, i) => `${i + 1}, ${column.map((s) => stopName(config, s)).join(' or ')}`).join('. ')}.`;

/** The way from one stop on to another: flown, open to choose now, or neither, and then faint if the run can't come by it any more (`reachable` false). */
function Leg({ from, to, is, reachable }: { from: Point; to: Point; is?: 'been' | 'open'; reachable: boolean }) {
  return (
    <line
      x1={from.x}
      y1={from.y}
      x2={to.x}
      y2={to.y}
      className={is}
      stroke={is ? LEG_COLORS[is] : 'var(--color-stop-way)'}
      strokeWidth={is ? 3.5 : 1.8}
      strokeDasharray={is === 'been' ? undefined : '6 6'}
      opacity={is || reachable ? 1 : 0.35}
    />
  );
}

/** What is in a stop's place: its frame with its picture, and below it its `name`, if that is to be there. */
function StopMark({ kind, at, chosen, name }: { kind: StopKind; at: Point; chosen: boolean; name?: string }) {
  const { color, icon } = LOOKS[kind];
  return (
    <>
      <Frame kind={kind} at={at} chosen={chosen} />
      <path
        d={icon}
        fill={color}
        fillRule="evenodd"
        transform={`translate(${at.x - 10} ${at.y - 10}) scale(${20 / 24})`}
      />
      {name !== undefined && (
        <text x={at.x} y={at.y + SIZE + 17} textAnchor="middle" fontSize="13" fill={color}>
          {name}
        </text>
      )}
    </>
  );
}

/** The shape round a stop's picture: a diamond for a boss, a square for a mission, a circle for the rest. */
function Frame({ kind, at: { x, y }, chosen }: { kind: StopKind; at: Point; chosen: boolean }) {
  const props = {
    fill: 'var(--color-panel)',
    stroke: chosen ? 'white' : LOOKS[kind].color,
    strokeWidth: chosen ? 4 : 2,
  };
  if (kind === 'boss')
    return (
      <path
        d={`M${x} ${y - SIZE * 1.3}l${SIZE * 1.3} ${SIZE * 1.3}l${-SIZE * 1.3} ${SIZE * 1.3}l${-SIZE * 1.3} ${-SIZE * 1.3}z`}
        {...props}
      />
    );
  if (kind === 'mission')
    return <rect x={x - SIZE} y={y - SIZE} width={2 * SIZE} height={2 * SIZE} rx="5" {...props} />;
  return <circle cx={x} cy={y} r={SIZE} {...props} />;
}

/** The colour of a stop's title. */
export const stopColor = ({ kind }: Stop): string => LOOKS[kind].color;
