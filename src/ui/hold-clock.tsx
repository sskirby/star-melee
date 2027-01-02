// The line over a fight of any mode that tells how its clock or its goal stands: how long there still is to last, how many transports there are to stop...

import { cx } from './kit/ui-kit.tsx';
import type { Game } from '../app/main.ts';

type GameProps = { g: Game };

/** How long there still is to last, in a fight that is won by that, or how many transports there are to stop. (`HudUpdates`, src/ui/hud.ts, keeps it up to date.) */
export function HoldClock({ g }: GameProps) {
  const text = g.clockText;
  return (
    <div
      id="hold-clock"
      data-keep-clear
      role="timer"
      hidden={!text}
      className={cx(
        'pointer-events-none absolute left-1/2 z-5 -translate-x-1/2 rounded-md border border-line bg-space/60 px-3 py-1 text-lg font-bold text-center whitespace-pre text-gold tabular-nums phone:text-sm', // (Between the ships' boxes where there is room, or else at the bottom: between the thumbs, or over the ark's buttons.)
        clockPlace(g),
      )}
    >
      {text}
    </div>
  );
}

function clockPlace(g: Game): string {
  if (!g.touchUi) return 'top-2.5 max-[899px]:top-auto max-[899px]:bottom-28';
  if (g.online?.watching) return 'bottom-12 phone:bottom-15'; // over the bar of whoever watches, two lines on the narrowest
  return g.online ? 'bottom-11' /* over the ping */ : 'bottom-3';
}
