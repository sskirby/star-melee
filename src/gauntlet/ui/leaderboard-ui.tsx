// The leaderboard, a panel over the gauntlet's menu: this browser's best runs, and beside them everyone's. There are four of each, of runs of one or two
// and of today's run or the players' own ships, and the switches over them go from one to another. Nothing picked on the menu changes with that.
// What a list looks like is in run-lists.tsx, as the result of a run has one too.

import type { ReactNode } from 'react';
import type { Game } from '../../app/main.ts';
import { PanelBox } from '../../ui/kit/panel-box.tsx';
import { ClearedCount } from '../../ui/kit/ship-record-ui.tsx';
import { cx, SwitchButton } from '../../ui/kit/ui-kit.tsx';
import { BestRuns, DayRuns, DeleteRuns, SharedRuns } from './run-lists.tsx';
import { NoRuns, notToday } from './run-parts.tsx';
import { UnsentNote } from './send-run.tsx';

type GameProps = { g: Game };

const PLAYERS = { false: 'One player', true: 'Two players' },
  RUNS = { true: "Today's run", false: 'Custom run' };

/** Which of the lists is up, for a screen reader. */
export const boardNews = ({ gauntlet: { board } }: Game): string =>
  `Leaderboard: ${PLAYERS[`${board.two}`].toLowerCase()}, ${RUNS[`${board.today}`].toLowerCase()}.`;

const LIST = 'min-h-16 flex-1 phone:flex-none phone:overflow-visible';

export function LeaderboardPanel({ g }: GameProps) {
  const { board, boardMode: mode } = g.gauntlet,
    { two, today } = board,
    { day } = mode.daily;
  return (
    <PanelBox
      g={g}
      id="leaderboard"
      title="Leaderboard"
      beside={
        <>
          <Switch label="Players" names={PLAYERS} on={two} pick={(two) => g.gauntlet.showBoard({ two })} />
          <Switch label="Run" names={RUNS} on={today} pick={(today) => g.gauntlet.showBoard({ today })} />
        </>
      }
    >
      {/* (As high whatever is on the lists, so that no switch moves.) */}
      <div
        key={`${two} ${today}`}
        className={cx('flex h-[min(60dvh,620px)] gap-4 phone:h-[calc(100dvh-72px)] phone:gap-2')}
      >
        <Runs id="own-runs" title="Your best runs" aside={!two && <ClearedCount g={g} className="m-0" />}>
          <UnsentNote g={g} className="mb-1.5 flex-none" />
          {today && day === null ? (
            <NoRuns>{notToday(g, mode)}</NoRuns>
          ) : (
            <BestRuns g={g} mode={mode} day={today ? day! : undefined} className={LIST} />
          )}
        </Runs>
        <Runs id="all-runs" title="Everyone's">
          {today ? <DayRuns g={g} mode={mode} className={LIST} /> : <SharedRuns g={g} two={two} className={LIST} />}
          <DeleteRuns g={g} />
        </Runs>
      </div>
    </PanelBox>
  );
}

/** One of the two things that the lists differ in. */
const Switch = ({
  label,
  names,
  on,
  pick,
}: {
  label: string;
  names: Record<'true' | 'false', string>;
  on: boolean;
  pick: (value: boolean) => void;
}) => (
  <div
    role="group"
    aria-label={label}
    className="flex [--pc:var(--color-gold)] [&>button]:px-3 [&>button]:py-1.5 [&>button]:text-sm phone:[&>button]:px-2 phone:[&>button]:py-1 phone:[&>button]:text-xs"
  >
    {Object.entries(names).map(([value, name]) => (
      <SwitchButton key={value} pressed={`${on}` === value} onClick={() => pick(value === 'true')}>
        {name}
      </SwitchButton>
    ))}
  </div>
);

/** One of the lists with its name. On a phone all of it scrolls, elsewhere the list in it. (`relative`: what is only for a screen reader scrolls along.) */
const Runs = ({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) => (
  <section
    id={id}
    aria-labelledby={`${id}-title`}
    className="runs relative flex min-w-0 flex-1 flex-col overflow-y-auto rounded-md border border-line px-3 py-2.5 phone:px-2 phone:py-1.5"
  >
    <div className="mb-2 flex flex-none items-center justify-between gap-2 phone:mb-1">
      <h3 id={`${id}-title`} className="m-0 text-md font-bold text-gold phone:text-sm">
        {title}
      </h3>
      {aside}
    </div>
    {children}
  </section>
);
