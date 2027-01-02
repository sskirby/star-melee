// Sending runs to the shared leaderboard: the button and name on the result screen, what became of it in words, and the note about runs that are stuck.

import { Button, cx } from '../../ui/kit/ui-kit.tsx';
import { PlayerNameBox } from '../../ui/kit/player-name-box.tsx';
import {
  goesLater,
  mayPress,
  TRIES_ALONE,
  type Leaderboard,
  type Renaming,
  type Sending,
} from '../../leaderboard/leaderboard.ts';
import { isRude } from '../../leaderboard/rude-names.ts';
import type { Over } from '../../leaderboard/unsent-runs.ts';
import type { Game } from '../../app/main.ts';
import { useFocusAfter } from './focus-after.ts';

type GameProps = { g: Game };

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
export const NOT_RENAMED: Record<Exclude<Renaming, 'renaming'>, string> = {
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

/** Send the run to the shared leaderboard, under the player's name. With one, it went by itself, and there is only what goes wrong. */
export function SendRun({ g }: GameProps) {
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
