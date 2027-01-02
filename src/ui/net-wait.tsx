// What stands over a fight that waits for the other side's keys: why, for how long, and the ways out.

import { CarryOn, stopWaiting, waitReason } from './kit/between-ui.tsx';
import type { Game } from '../app/main.ts';
import { Button, cx, HoldButton, KeyButton } from './kit/ui-kit.tsx';

type GameProps = { g: Game };

/**
 * The match stands still for want of the other side's keys: why, how long until we give up on them, and the host's
 * way to do so now. `row`: the last two side by side, in fewer words. `leave`: with a button to leave. Esc makes it a box with a way to leave (Game.waitMenu).
 */
export function NetWait({
  g,
  className,
  row,
  leave,
}: GameProps & { className: string; row?: boolean; leave?: boolean }) {
  const ending = row ? 'Ending' : 'Ending the match';
  return (
    <div
      id="net-wait"
      data-keep-clear
      className={cx(
        'absolute left-1/2 flex w-max max-w-[calc(96*var(--vw))] -translate-x-1/2 flex-col items-center gap-2 text-center text-2xl font-bold text-gold [text-shadow:0_0_10px_var(--color-black)]',
        g.waitMenu && 'rounded-md border border-edge bg-space/90 px-6 py-4',
        className,
      )}
    >
      {/* (Paused, this stands where the pause's own note was, so it also says why Resume is off.) */}
      {waitReason(g, row)}
      {row && g.online?.theirAway && !g.spectating && (
        <div className="text-md font-normal">You can go on once they are back.</div>
      )}
      <div
        className={cx('flex items-center gap-x-3 gap-y-2', !row && (leave ? 'flex-wrap justify-center' : 'flex-col'))}
      >
        {g.online?.inTouch.givesUpIn != null && (
          <div id="net-wait-left" className={cx('text-lg', leave && 'basis-full')}>
            {g.spectating ? 'Leaving' : ending} in {g.online.inTouch.givesUpIn}
          </div>
        )}
        {!g.waitMenu && !g.sidePage && <CarryOn g={g} className="pointer-events-auto text-md font-normal" />}
        {g.online?.mayStopWaiting && (
          <HoldButton
            g={g}
            action="stopWaiting"
            id="btn-stop-waiting"
            className="pointer-events-auto text-md font-normal"
          >
            {stopWaiting(g)}
          </HoldButton>
        )}
        {/* No pause gets through to an opponent gone quiet, so by touch this is the way out. Not at a mere hiccup: a thumb may be coming down there. */}
        {leave && !g.waitMenu /* which has its own */ && g.online?.fight.longStalled && (
          <Button
            id="btn-wait-leave"
            className="pointer-events-auto text-md font-normal"
            onClick={() => g.goingOnline.leave()}
          >
            Leave
          </Button>
        )}
      </div>
      {g.waitMenu && (
        <div className="pointer-events-auto flex flex-wrap justify-center gap-3 text-md font-normal">
          <KeyButton id="btn-keep-waiting" selected={g.pauseChoice === 0} g={g} act={g.acts.resume}>
            Keep waiting
          </KeyButton>
          <Button id="btn-wait-leave" selected={g.pauseChoice === 1} onClick={() => g.quitMatch()}>
            Leave online game
          </Button>
        </div>
      )}
    </div>
  );
}
