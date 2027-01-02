// The result of a match, or why an online one stopped halfway; and watching it again: the replay's bar and the highlights.

import { isLong, StrandedButtons, strandedNote, waitingForThem } from './kit/between-ui.tsx';
import { matchScreens } from './mode-screens.ts';
import type { HighlightKind } from '../replay/highlights.ts';
import { settings } from '../settings/settings.ts';
import { rematchCrowdNote } from '../melee/ui/melee-ui.tsx';
import type { Game } from '../app/main.ts';
import { clock } from '../maths/util.ts';
import { cx, KeyButton, Note, Overlay, Slider, Sub, Title } from './kit/ui-kit.tsx';
import { SEAT_IS_FREE, TakeSeat } from './watching-ui.tsx';
import { otherPlayer } from '../config/players.ts';

type GameProps = { g: Game };

/** Online, after a match: whom or what the next one waits for. */
export function rematchNote(g: Game): string {
  const o = g.online;
  if (!o) return '';
  if (o.inMelee) return rematchCrowdNote(g);
  if (o.watching) return o.waiting ? SEAT_IS_FREE : 'Waiting for the players to start the next match...';
  if (g.picks[o.me].ready) return waitingForThem(o);
  if (!o.matches && !o.isHost) return `${o.opponent} is back, and is in the picker.`; // the host has reloaded
  if (!o.matches) return `${o.names[otherPlayer(o.me)] || 'Someone else'} has joined, and is in the picker.`;
  // (After a melee it may have been someone who only watches now.)
  if (!o.sameAgain)
    return o.themInPicker
      ? `${o.opponent} is back in the picker, and has changed the next match.`
      : 'Another player has changed the next match.';
  if (g.picks[otherPlayer(o.me)].ready) return `${o.opponent} wants ${g.coop.run ? 'another run' : 'a rematch'}.`;
  if (o.theirAway) return `${o.opponent} switched away.`;
  return o.themInPicker ? `${o.opponent} is back in the picker.` : '';
}

export const stoppedTitle = (g: Game): string => (g.online?.gauntlet.mayCarryOn ? 'The run waits' : 'Match ended');

/** Over an online fight that stopped halfway because the other side is gone. */
export const Stopped = ({ g }: GameProps) => (
  <Overlay id="stopped" bar={!g.online?.closed}>
    <Title>{stoppedTitle(g)}</Title>
    <Sub>{strandedNote(g)}</Sub>
    <StrandedButtons g={g} />
  </Overlay>
);

export function Over({ g }: GameProps) {
  const { result, dense, Score, Sides, again: more, back, lastFight } = matchScreens(g),
    r = result(g);
  if (!r) return null;
  const again = !g.online || g.online.sameAgain;
  return (
    <Overlay id="over" bar={!!g.online} dense={dense}>
      <Title small={isLong(r.title) || dense} color={r.color}>
        {r.title}
      </Title>
      {/* (Side by side on a phone, to leave more of its low screen to the buttons.) */}
      <div className="flex flex-col items-center gap-3.5 phone:flex-row phone:flex-wrap phone:justify-center phone:gap-x-6 phone:gap-y-1">
        <Sub>{r.sub}</Sub>
        <Score g={g} />
      </div>
      {Sides && <Sides g={g} />}
      {/* (Just above the big button, which stays in view: what pressing it did shows only here. So it can lie over the teams.) */}
      {!g.goingOnline.stranded && (
        <Note
          className={cx(
            g.online &&
              (!g.spectating || g.online.waiting) &&
              'sticky bottom-14 z-1 rounded-sm text-center not-empty:bg-space/85 not-empty:px-3',
          )}
        >
          {rematchNote(g)}
        </Note>
      )}
      <TakeSeat g={g} className="sticky bottom-0 z-1" />
      {/* (Named after the match that ended: online, the other player may have switched the mode since.) */}
      {g.goingOnline.stranded ? (
        <StrandedButtons g={g} why />
      ) : (
        !g.spectating && (
          <>
            {/* (Always in view, as on a phone big teams are taller than the screen. Smaller in a narrow window, to stop short of the sound button, which lies over this row in a small one.) */}
            {again && (
              <KeyButton
                id="btn-rematch"
                big
                className="sticky bottom-0 z-1 max-[640px]:px-4 max-[640px]:text-md"
                g={g}
                act={g.acts.start}
              >
                {more(g)}
              </KeyButton>
            )}
          </>
        )
      )}
      {/* (All in one row on a phone, where a second one would be out of sight, with room to scroll it above the buttons in the corner, which online the bar leaves anyway. The big one stands by itself, to stay in view.) */}
      <div
        className={
          again
            ? cx(
                'flex flex-col items-center gap-3.5 empty:hidden phone:flex-row phone:flex-wrap phone:justify-center phone:gap-2',
                !g.online && 'phone:pb-11',
              )
            : 'contents'
        }
      >
        {/* (One button, so that it keeps the focus when the other player changes the next match.) */}
        {!g.goingOnline.stranded && !g.spectating && (
          <KeyButton
            id="btn-menu"
            big={!again}
            className={again ? undefined : 'sticky bottom-0 z-1'}
            g={g}
            act={g.acts.toMenu}
          >
            {again ? back(g) : 'To the picker'}
          </KeyButton>
        )}
        <div className="flex flex-wrap justify-center gap-3 empty:hidden phone:gap-2">
          {g.rewatch.possible && (
            <KeyButton id="btn-replay" g={g} act={g.acts.watchReplay}>
              Watch replay{lastFight && ` of ${lastFight}`}
            </KeyButton>
          )}
          {g.rewatch.hasHighlights && (
            <KeyButton id="btn-highlights" g={g} act={g.acts.watchHighlights}>
              Watch highlights
            </KeyButton>
          )}
        </div>
      </div>
    </Overlay>
  );
}

/** The controls of a replay, along the bottom of the screen. */
export function ReplayBar({ g }: GameProps) {
  const r = g.rewatch.replay;
  if (!r) return null;
  const note = g.goingOnline.stranded ? strandedNote(g) : rematchNote(g);
  return (
    // (Above the online status line, and the buttons in the corner if the window is too narrow for both.)
    <div
      id="replay"
      className={cx(
        'absolute inset-x-0 flex flex-col items-center gap-1.5',
        g.online ? 'bottom-14' : 'bottom-12 min-[800px]:bottom-3',
      )}
    >
      {note && (
        <div data-keep-clear>
          <Note>{note}</Note>
        </div>
      )}
      {/* (In one row where it fits, to cover little of the arena. Wide enough to drag in, and short of those buttons.) */}
      <div
        data-keep-clear
        className="flex w-4xl max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-2 rounded-md border border-line bg-space/65 px-3 py-2 min-[800px]:max-w-[calc(100%-14.5rem)]"
      >
        <span className="mr-1 font-bold tracking-wide text-gold uppercase max-[900px]:hidden">Replay</span>
        {/* (As wide with either word, or the timeline would shift under the pointer.) */}
        <KeyButton id="btn-replay-pause" className={g.touchUi ? 'min-w-18' : 'min-w-31'} g={g} act={g.acts.pauseReplay}>
          {r.paused ? 'Play' : 'Pause'}
        </KeyButton>
        {/* The whole fight, with where the replay is in it. HudUpdates (src/ui/hud.ts) moves it along. */}
        <div className="flex min-w-64 flex-1 items-center phone:min-w-56 gap-2 text-sm tabular-nums">
          <span id="replay-time">{clock(r.position * r.length)}</span>
          <Slider
            id="replay-timeline"
            aria-label="Moment of the fight"
            aria-valuetext={`${clock(r.position * r.length)} of ${clock(r.length)}`}
            className="min-w-0 flex-1 touch-none"
            value={r.position}
            max={Math.max(1, Math.round(r.length * 10))}
            step={1}
            onChange={(at) => g.rewatch.seek(at)}
            onStart={(how) => {
              if (how === 'pointer') g.rewatch.hold(true);
            }}
            onSettle={() => g.rewatch.hold(false)}
          />
          <span>{clock(r.length)}</span>
        </div>
        <KeyButton id="btn-replay-slow" aria-pressed={r.slow} selected={r.slow} g={g} act={g.acts.slowReplay}>
          Half speed
        </KeyButton>
        <KeyButton id="btn-replay-back" g={g} act={g.acts.endReplay}>
          Back
        </KeyButton>
      </div>
    </div>
  );
}

export const HIGHLIGHT_NAMES: Readonly<Record<HighlightKind, string>> = {
  crash: 'Crash',
  close: 'Close call',
  snipe: 'Long shot',
  trade: 'Double loss',
  streak: 'On a roll',
  mismatch: 'One-sided',
  final: 'The last blow',
};

/** The best moments of a fight, along the bottom of the screen before its result: which one is on, and what is said of it once it has happened. */
export function Highlights({ g }: GameProps) {
  const { reel, toldMoment: told } = g.rewatch;
  if (!reel) return null;
  const note = g.goingOnline.stranded ? strandedNote(g) : rematchNote(g);
  return (
    // (On a phone in the corner opposite the buttons, as there it would cover much of the fight above them. Online that is the place of the status line.)
    <div
      id="highlights"
      className={cx(
        'absolute inset-x-0 flex flex-col items-center gap-1.5',
        g.online ? 'bottom-14' : 'bottom-3 phone:bottom-2 phone:items-start phone:pl-2',
      )}
    >
      {note && (
        <div data-keep-clear>
          <Note>{note}</Note>
        </div>
      )}
      <div
        data-keep-clear
        className={cx(
          'flex w-3xl max-w-[calc(100%-22rem)] items-center gap-4 rounded-md border border-line bg-space/75 px-4 py-2 phone:gap-2 phone:px-2.5 phone:py-1',
          g.online ? 'phone:max-w-[calc(100%-1rem)]' : 'phone:max-w-[calc(100%-10rem)]',
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="m-0 text-sm font-bold tracking-wide text-gold uppercase phone:text-xs">
            {told ? HIGHLIGHT_NAMES[told.kind] : 'Highlights'}{' '}
            <span className="font-normal opacity-75">
              {reel.at + 1} of {reel.clips.length}
            </span>
          </p>
          {/* (Room for two lines, so that the box stays the size it is as they come.) */}
          <p className="lines m-0 min-h-12 text-md/6 italic phone:min-h-10 phone:text-sm/5">
            {settings().jokes && told?.line}
          </p>
        </div>
        <KeyButton id="btn-skip-highlights" className="shrink-0" g={g} act={g.acts.skipHighlights}>
          Skip
        </KeyButton>
      </div>
    </div>
  );
}
