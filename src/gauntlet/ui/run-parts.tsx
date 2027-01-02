// What several of the gauntlet's screens are made of: icons, points and crew in words, and what stands in for a list with no runs or a day with no run.

import type { ComponentPropsWithRef, ReactNode, Ref } from 'react';
import { Button, cx } from '../../ui/kit/ui-kit.tsx';
import type { CoopRun } from '../coop.ts';
import type { GauntletRun } from '../gauntlet.ts';
import type { Game } from '../../app/main.ts';

type GameProps = { g: Game };

/** The gauntlet for one or for two: whose runs they are. */
export type Mode = Game['runMode'];

export const pointsText = (points: number): string => `${points.toLocaleString('en')} point${points === 1 ? '' : 's'}`;
export const crewText = (crew: number): string => `${crew} crew`;

const OLD_COPY = "This copy of the game doesn't have all of today's ships. Reload the page to get the newest.";
const SHIPS_MISSING = "Your tweaks take away some of today's ships.";
/** Why today's run can't be flown (yet). */
export function notToday({ tweaks }: Game, { daily }: Mode): string {
  if (daily.run) return tweaks.tweaked ? SHIPS_MISSING : OLD_COPY;
  return daily.down ? "Today's run can't be reached right now." : "Loading today's run…";
}

/** The run of each player. */
export const runsOf = (run: GauntletRun | CoopRun): readonly GauntletRun[] => ('runs' in run ? run.runs : [run]);

/** After a list or today's run couldn't be loaded. `leaving`: its ref, as it goes when it has done its job. `busy`: it is trying. */
export const TryAgain = ({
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
export const NotToday = ({ g, mode, leaving }: GameProps & { mode: Mode; leaving: Ref<HTMLButtonElement> }) => (
  <NoRuns>
    {notToday(g, mode)}{' '}
    {mode.daily.down && !mode.daily.run && (
      <TryAgain leaving={leaving} busy={mode.daily.loading} load={() => mode.daily.load({ day: null })} />
    )}
  </NoRuns>
);

/** Which of several lists is on show, between the arrows to the one before and the one after. `label`: more for the text between them. */
export function Steps({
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

/** The repair's picture, a cross. (The upgrades' are in config/gauntlet.json.) */
export const REPAIR_ICON = 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z';

/** A cup. */
export const TROPHY =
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
export function counted<T>(things: readonly T[]): [thing: T, times: number][] {
  const times = new Map<T, number>();
  for (const t of things) times.set(t, (times.get(t) ?? 0) + 1);
  return [...times];
}
/** "Tuned reactor ×2", or "Gyros" for one. */
export const nameTimes = (name: string, times: number): string => (times > 1 ? `${name} ×${times}` : name);

export const NoRuns = ({ children }: { children: ReactNode }) => (
  <p className="none m-0 text-sm opacity-70 phone:text-xs">{children}</p>
);

/** The colour of whoever stands against the players, also in a mission without any ships. */
export const theirColor = (g: Game): string =>
  g.colors[g.coop.run ? 2 : 1] ?? g.config.game.render.teamColors.orange[0];
