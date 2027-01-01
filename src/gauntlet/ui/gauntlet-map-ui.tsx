// The map of a gauntlet run on screen (src/gauntlet/gauntlet-map.ts): the whole of it, with the way the run took and where it can go, and
// a card for each stop that can be picked next. For one player and for two, and on the menu for today's run. What it says of a stop is here too.

import type { GauntletRun } from '../gauntlet.ts';
import { missionAt } from '../gauntlet-fights.ts';
import { reachable, type GauntletMap, type Stop } from '../gauntlet-map.ts';
import { SKILL_NAMES } from '../../config/skill.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import type { Config, GauntletMission, ShipConfig, StopKind } from '../../config/types.ts';
import { cx } from '../../ui/kit/ui-kit.tsx';
import { RAID, TUG } from '../../config/reserved-ids.ts';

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

/** What a mission is called, and what to do in it. */
export function missionText(config: Rules, m: GauntletMission): { name: string; what: string } {
  const { convoy } = config.gauntlet,
    mission = missionAt(config, m);
  if (m.id === RAID)
    return {
      name: 'Convoy raid',
      what: `Stop ${Math.min(convoy.stop, convoy.transports)} of ${convoy.transports} transports`,
    };
  if (m.id === TUG) return { name: 'Tug of war', what: 'Tow the wreck into your gate, before they tow it into theirs' };
  if (!mission) return { name: 'Fight', what: '' };
  const { name, kind, seconds = 0, text } = mission;
  const what = {
    protect: `Keep the rocks off it for ${seconds} seconds`,
    holdOut: `Last ${seconds} seconds, then fly into the exit gate`,
    storm: `Get through ${seconds} seconds of meteors`,
    flagship: text,
    monster: text,
  }[kind];
  return { name, what: what.replace(/\.$/, '') };
}

/** What a stop is called on the map, short, for there is little room. */
export function stopName(config: Rules, { kind, mission }: Stop): string {
  const is = mission && missionAt(config, mission)?.kind;
  return kind === 'ace'
    ? 'Ace'
    : kind === 'dock'
      ? 'Repair dock'
      : is === 'protect'
        ? 'Jump ship'
        : is === 'storm'
          ? 'Storm'
          : mission
            ? missionText(config, mission).name
            : 'Fight';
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
      reward: runs.map((r) => `${r.dockCrew} crew back${runs.length > 1 ? ` for the ${r.base.name}` : ''}`).join(', '),
      ships,
    };
  const points = `~${runs.reduce((sum, r) => sum + r.worthOf(column, stop), 0)} points`,
    picks = config.gauntlet.picks[kind];
  const reward =
    column === run.length - 1
      ? points
      : `${kind === 'mission' && runs.some((r) => r.maySign) ? 'Signature on offer' : picks === 1 ? 'Upgrade or repair' : `${picks} upgrades or repairs`}, ${points}`;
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
    column = small ? 58 : COLUMN,
    edge = small ? 32 : EDGE,
    height = small ? 170 : HEIGHT,
    width = 2 * edge + (map.length - 1) * column;
  const x = (i: number) => edge + i * column,
    y = (s: Stop) => (small ? 0 : 8) + s.y * (height - (small ? 0 : 26));
  const isOpen = (i: number, k: number) =>
    i <= at ? path[i] === k : at < 0 || reachable(map, at, path[at], i).includes(k);
  return (
    <svg
      className={cx('run-map rounded-lg border border-line bg-panel/85', className)}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`The map: ${map.map((column, i) => `${i + 1}, ${column.map((s) => stopName(config, s)).join(' or ')}`).join('. ')}.`}
    >
      {map.slice(0, -1).flatMap((column, i) =>
        column.flatMap((from, a) =>
          from.to.map((b) => {
            const been = path[i] === a && path[i + 1] === b,
              next = i === at && path[i] === a && ways.includes(b);
            return (
              <line
                key={`${i}.${a}.${b}`}
                x1={x(i)}
                y1={y(from)}
                x2={x(i + 1)}
                y2={y(map[i + 1][b])}
                className={been ? 'been' : next ? 'open' : undefined}
                stroke={been ? 'var(--color-crew)' : next ? 'white' : 'var(--color-stop-way)'}
                strokeWidth={been || next ? 3.5 : 1.8}
                strokeDasharray={been ? undefined : '6 6'}
                opacity={been || next || (isOpen(i, a) && i > at) ? 1 : 0.35}
              />
            );
          }),
        ),
      )}
      {map.flatMap((column, i) =>
        column.map((stop, k) => {
          const { color, icon } = LOOKS[stop.kind],
            cx0 = x(i),
            cy = y(stop),
            n = i === at + 1 ? ways.indexOf(k) : -1,
            chosen = n >= 0 && n === choice,
            props = { fill: 'var(--color-panel)', stroke: chosen ? 'white' : color, strokeWidth: chosen ? 4 : 2 };
          return (
            <g
              key={`${i}.${k}`}
              data-stop={`${i}.${k}`}
              className={cx('stop', stop.kind, n >= 0 && pressing && 'cursor-pointer', path[i] === k && 'been')}
              opacity={isOpen(i, k) ? 1 : 0.35}
              {...(n >= 0 && pressing?.(n))}
            >
              {stop.kind === 'boss' ? (
                <path
                  d={`M${cx0} ${cy - SIZE * 1.3}l${SIZE * 1.3} ${SIZE * 1.3}l${-SIZE * 1.3} ${SIZE * 1.3}l${-SIZE * 1.3} ${-SIZE * 1.3}z`}
                  {...props}
                />
              ) : stop.kind === 'mission' ? (
                <rect x={cx0 - SIZE} y={cy - SIZE} width={2 * SIZE} height={2 * SIZE} rx="5" {...props} />
              ) : (
                <circle cx={cx0} cy={cy} r={SIZE} {...props} />
              )}
              <path
                d={icon}
                fill={color}
                fillRule="evenodd"
                transform={`translate(${cx0 - 10} ${cy - 10}) scale(${20 / 24})`}
              />
              {!small && (
                <text x={cx0} y={cy + SIZE + 17} textAnchor="middle" fontSize="13" fill={color}>
                  {stopName(config, stop)}
                </text>
              )}
            </g>
          );
        }),
      )}
    </svg>
  );
}

/** The colour of a stop's title. */
export const stopColor = ({ kind }: Stop): string => LOOKS[kind].color;
