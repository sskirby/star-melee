// The menus and overlays, as React components, with the HUD's frame (hud-ui.tsx) and the ships' stat sheets (ship-cards.tsx) among them: App, which puts
// them together, and what a screen reader hears. What is on a screen is in a file of its own here: menu-ui.tsx, online-ui.tsx, pause-ui.tsx, result-ui.tsx...
//
// The Game (main.ts) owns all the state. Whenever it changes something the
// player can see, it calls ui.render(), which draws the whole UI again from
// that state; React works out which parts of the page actually changed. So
// there is no "build this screen" + "update this screen" pair to keep in step,
// and text is always escaped.
//
// What only one way to play has on its screens is in the `ui/` of the mode's directory, listed in mode-screens.ts.
//
// Two things stay outside React on purpose: what changes every frame, which
// HudUpdates (hud.ts) writes directly (the HUD bars, and what dims the HUD's
// ability labels and dims or hides the touch controls), and the config editor (editor.ts), all but its buttons to hold.

import { playerByNumber } from '../match/flyers.ts';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { isTextBox } from '../settings/input.ts';
import { strandedNote, waitReason, whoIsLost } from './kit/between-ui.tsx';
import { PracticeBar } from '../melee/ui/duel-ui.tsx';
import { EdgePointers, Hud } from './hud-ui.tsx';
import { ShipCards } from './ship-cards.tsx';
import { matchScreens, menuScreens } from './mode-screens.ts';
import { TAB_ON } from './mode-tabs.tsx';
import { headline } from './kit/mode-ui.ts';
import { settings } from '../settings/settings.ts';
import { pickedNews } from '../gauntlet/ui/coop-ui.tsx';
import { boardNews, LeaderboardPanel } from '../gauntlet/ui/leaderboard-ui.tsx';
import { deletingNews } from '../gauntlet/ui/run-lists.tsx';
import { listsUp, sendingNews, unsentNews } from '../gauntlet/ui/send-run.tsx';
import { ArkBar } from '../campaign/ui/campaign-fight.tsx';
import { HoldClock } from './hold-clock.tsx';
import { guardClicks } from '../browser/double-clicks.ts';
import { outNews, OutNote } from '../melee/ui/melee-ui.tsx';
import { HowToPlay } from './how-to-play.tsx';
import { PauseButton, RotateNote, TouchControls } from './touch-ui.tsx';
import { KeysPage } from './keys-ui.tsx';
import { StartCountdown } from './start-countdown.tsx';
import { FrameRate, SettingsGear, SettingsPage } from './settings-ui.tsx';
import { ArenaPanel, CustomHazardsPanel } from '../melee/ui/arena-panel.tsx';
import type { Game } from '../app/main.ts';
import type { TakeOver } from '../match/modes/campaign.ts';
import type { TweakStore } from '../config/tweaks.ts';
import { Button, cx, Float, HoldButton, KeyButton, Overlay, playerColor, Title } from './kit/ui-kit.tsx';
import type { Ui } from '../app/screens.ts';
import { taskKindOf } from '../sim/tasks/tasks.ts';
import { NetWait } from './net-wait.tsx';
import { NetInfo, Online } from './online-ui.tsx';
import { SoundToggle } from './sound-toggle.tsx';
import { Pause, pauseNote } from './pause-ui.tsx';
import { HowToPlayButton, Menu } from './menu-ui.tsx';
import { Over, ReplayBar, Highlights, Stopped, stoppedTitle, HIGHLIGHT_NAMES, rematchNote } from './result-ui.tsx';
import { watchersNote, watchingNote } from './watching-ui.tsx';
import { shipOf } from '../sim/world/seats.ts';
import { PLAYER_1 } from '../config/players.ts';

type GameProps = { g: Game };

/** What draws into the page's #ui now: the game's UI, or the "could not start" screen in its place. */
let mounted: Root | null = null;

/** Draw the UI for this game into `container`. Call render() after any change to the game's state. */
export function mountUi(container: HTMLElement, game: Game): Ui {
  const { root, draw } = openRoot(container, game);
  guardClicks(() => game.everyClickCounts);
  leaveButtonsToKeyboard(container);
  markLastPointer();
  // Once the "could not start" screen has taken over, whatever the game still does draws nothing.
  return {
    render: () => {
      if (mounted === root) draw();
    },
  };
}

/**
 * Where React draws this game. It hands an error thrown while drawing to `onUncaughtError`, after taking the UI down, rather than throwing it
 * on to whoever asked for the drawing. `draw` does that instead, so that an error at startup is seen as one.
 */
function openRoot(container: HTMLElement, game: Game): { root: Root; draw: () => void } {
  let drawing = false;
  let thrown: { err: unknown } | null = null;
  const root = (mounted = createRoot(container, {
    onUncaughtError: (err) => {
      if (drawing) thrown ??= { err };
      else reportError(err);
    },
  }));
  const draw = () => {
    drawing = true;
    try {
      flushSync(() => root.render(<App g={game} />));
    } finally {
      drawing = false;
    }
    if (thrown) {
      const { err } = thrown;
      thrown = null;
      throw err;
    }
  };
  return { root, draw };
}

/** The focus is for the keyboard, which presses a button once. */
function leaveButtonsToKeyboard(container: HTMLElement): void {
  const onButton = (e: Event) => !!(e.target as Element | null)?.closest?.('button, a');
  // Enter presses the button that Tab moved to, but once: held down, it would go on to press what the next screen puts there.
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.repeat && onButton(e)) e.preventDefault();
  });
  // The mouse never gives a button (or a link) the focus (and takes it from where it was), or Enter and Space would press that button again.
  container.addEventListener('mousedown', (e) => {
    if (onButton(e)) {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    }
  });
}

/**
 * Have the page say which pointer was used last (`data-pointer`), until a key is. Screens give a button the focus for the keyboard, and browsers ring it even after a tap or a click. styles.css leaves
 * the ring out while a pointer was used last. A touch screen starts that way: no key has been pressed yet.
 */
function markLastPointer(): void {
  const page = document.documentElement;
  if (window.matchMedia('(pointer: coarse)').matches) page.dataset.pointer = 'touch';
  window.addEventListener(
    'pointerdown',
    (e) => {
      page.dataset.pointer = e.pointerType;
    },
    true,
  );
  // A phone's keyboard on the screen sends keys too, to a text box. Only Tab from one says there is a real keyboard.
  const onScreen = (e: KeyboardEvent) =>
    e.key !== 'Tab' && isTextBox(e.target) && ['touch', 'pen'].includes(page.dataset.pointer ?? '');
  window.addEventListener(
    'keydown',
    (e) => {
      if (!onScreen(e)) delete page.dataset.pointer;
    },
    true,
  );
}

/** The "could not start" screen (or "the game stopped"), for when there is no game to show. It takes the place of a menu that is already up. */
export function renderFatal(
  container: HTMLElement,
  {
    title,
    message,
    store,
    reload,
    onReload,
    onNoTweaks,
    onReset,
  }: {
    title: string;
    message: string;
    store: TweakStore | null;
    reload: string;
    onReload: () => void;
    onNoTweaks: () => void;
    onReset: () => void;
  },
): void {
  // The game's keys mean nothing here, and would keep Enter from pressing a button.
  for (const type of ['keydown', 'keyup'])
    window.addEventListener(type, (e) => e.stopImmediatePropagation(), { capture: true });
  mounted?.unmount();
  const root = (mounted = createRoot(container));
  flushSync(() =>
    root.render(
      <Overlay id="fatal">
        <div role="alert" className="flex flex-col items-center gap-3.5">
          <Title>{title}</Title>
          <pre className="max-w-[calc(80*var(--vw))] rounded-md border border-danger bg-fatal p-3.5 whitespace-pre-wrap wrap-anywhere select-text">
            {message}
          </pre>
        </div>
        {store && (
          <div className="flex flex-col items-center gap-2">
            <p>Your saved config tweaks may be the cause.</p>
            <Button id="btn-fatal-notweaks" big onClick={onNoTweaks}>
              Start without tweaks
            </Button>
            <Button id="btn-fatal-reset" onClick={onReset}>
              Delete all tweaks
            </Button>
          </div>
        )}
        <Button id="btn-fatal-reload" big={!store} onClick={onReload}>
          {reload}
        </Button>
      </Overlay>,
    ),
  );
}

type SidePageName = Game['sidePage'];

/** The side page that one is opened over, where there is one. */
const OVER: Partial<Record<NonNullable<SidePageName>, SidePageName>> = { keys: 'settings' };

/** Everything on the screen but the 3D view and the config editor, of which only the buttons to hold are here. (Exported for the integration tests, which read its words: integration/support/bare-game.ts.) */
export function App({ g }: GameProps) {
  const ov = g.overlay;
  const hud = showsHud(g),
    fight = ov === null, // nothing lies over it
    runs = fight && !g.onlinePaused,
    again = g.replayed && !g.sidePage,
    menu = ov === 'menu' && (!g.sidePage || g.overMenu);
  // A button left with the focus as a fight starts (Leave, the sound button) would take Enter and Space from the players, and the volume slider their arrow keys.
  const { fighting } = g;
  useLayoutEffect(() => {
    const el = document.activeElement;
    if (fighting && (el instanceof HTMLButtonElement || el instanceof HTMLInputElement)) el.blur();
  }, [fighting]);
  const touchP = g.touchUi ? g.touchPlayer() : null,
    // (No controls for one who has nothing left to fly: they would lie over the button to the result.)
    flying = touchP !== null && !g.onlinePaused && !g.melee.grounded;
  // By touch a message goes at a tap on it, as it may lie over buttons (one with a button of its own only at its ✕, as a tap may miss that button).
  // Not in a fight, where thumbs come down anywhere.
  const closes = g.touchUi && (ov !== null || g.onlinePaused);
  const paused = ov === 'pause' || g.onlinePaused,
    gear = g.maySidePage,
    onMap = ov === 'campaign' && !g.sidePage;
  useReturnFocus(g);
  return (
    <>
      <Announcer g={g} />
      {/* (Behind the config editor, which covers it all, neither Tab nor a screen reader gets to any of it: online, Leave is still there.) */}
      <div className="contents" inert={ov === 'tweaks' && !!g.editor}>
        <Hud g={g} hidden={!hud} low={paused} />
        {g.practice.on && fight && <PracticeBar g={g} />}
        {fight && hasClock(g.shown) && <HoldClock g={g} />}
        {(g.campaign.mayAskArk || g.campaign.mayRetreat) && fight && <ArkBar g={g} />}
        {/* (They would lie over the pause menu, the result and the settings.) */}
        {((runs && !g.skipping) || again) && <EdgePointers g={g} />}
        {fight && g.campaign.takeOvers.length > 0 && <TakingOver g={g} />}
        {runs && <OutNote g={g} />}
        {fight && g.countdown && <StartCountdown g={g} />}
        {runs && g.newRule && <FightRule g={g} rule={g.newRule} />}
        {/* (The menu stays as it is under the panels that lie over it, its lists where they were scrolled to.) */}
        {(!g.sidePage || g.overMenu) && (
          <div className="contents" inert={g.overMenu}>
            <Screen g={g} paused={paused} />
          </div>
        )}
        {g.sidePage && (
          <SidePages g={g} wait={paused && g.netWaiting() && <NetWait g={g} row className="bottom-0" />} />
        )}
        {/* (The menu has it beside its tabs.) */}
        {!menu && g.online && !g.online.closed && ov !== 'online' && <NetInfo g={g} flying={flying} />}
        {/* (While paused it has its place on that screen.) */}
        {g.netWaiting() && !g.onlinePaused && (
          <NetWait g={g} leave={flying} className="pointer-events-none top-[40%] z-20 phone:top-18" />
        )}
        {g.toastText && <Toast g={g} closes={closes} />}
        {/* (A phone has no room for them beside a panel over the menu. On the campaign's map "End turn" has the corner: they are on the menu.) */}
        {!onMap && (
          <div
            data-keep-clear
            className={cx('absolute right-3 bottom-3 z-5 flex items-end gap-1.5', g.overMenu && 'phone:[display:none]')}
          >
            {gear && <SettingsGear g={g} />}
            {g.sound.status !== 'off' && <SoundToggle g={g} short={gear} />}
          </div>
        )}
        <ShipCards g={g} />
        {flying && <TouchControls key={touchP} g={g} p={touchP} />}
        {/* (Computers alone in a fight here: whoever watches has no other way out by touch.) */}
        {g.touchUi && g.state === 'playing' && !g.online && !flying && <PauseButton g={g} />}
        {/* (The settings have one of their own.) */}
        {(runs || (!fight && again)) && <FightFrameRate g={g} />}
      </div>
      {g.editor?.resetPlace &&
        createPortal(
          <HoldButton g={g} action="resetTweaks" className="btn-reset">
            Reset all tweaks
          </HoldButton>,
          g.editor.resetPlace,
        )}
      {g.editor?.closePlace &&
        createPortal(
          <HoldButton
            g={g}
            action="closeEditor"
            atOnce={g.editsUnsaved ? undefined : g.acts.closeEditor}
            className="btn-close min-w-32 phone:min-w-0"
          >
            Close
          </HoldButton>,
          g.editor.closePlace,
        )}
      {/* (It lies over the editor too, and has to stop a finger there.) */}
      <RotateNote />
    </>
  );
}

/** Do the ships' boxes show? (Not on a screen of its own, nor at a result without a fight.) */
const showsHud = ({ overlay, world }: Game): boolean =>
  overlay === 'over' ? !!world : overlay === null || !['menu', 'online', 'tweaks', 'campaign'].includes(overlay);

/**
 * A side page takes the focus, and the button that opened it goes, or lies under it. Whoever uses the keyboard gets the
 * focus back on that button as they close it. (The mouse and a finger give no button the focus, see leaveButtonsToKeyboard, and leave it
 * alone: Enter is for Fight! then.)
 */
function useReturnFocus(g: Game): void {
  const page = g.sidePage,
    was = useRef(page),
    openers = useRef(new Map<SidePageName, { id: string; over: Game['overlay'] }>());
  /** The page that went for the config editor, which goes back to it: whoever closes it then gets the focus back where they had it before. */
  const forEditor = useRef<SidePageName | null>(null);
  const on = page === was.current ? null : document.activeElement; // (before this is drawn)
  const had = on?.id || on?.closest('#mode-options')?.id; // (few of a mode's options have one of their own)
  useLayoutEffect(() => {
    const before = was.current;
    // (Out of the editor another way, as a guest leaves: nothing goes back to that page.)
    if (forEditor.current && g.overlay !== 'tweaks' && g.overlay !== 'menu') {
      openers.current.delete(forEditor.current);
      forEditor.current = null;
    }
    if (before === page) return;
    was.current = page;
    const closed = closedOver(before, page);
    if (closed) {
      const from = openers.current.get(closed);
      forEditor.current = g.overlay === 'tweaks' ? closed : null;
      if (!forEditor.current) openers.current.delete(closed);
      // (A page that goes because the screen under it did, as a guest joins, was not closed by whoever reads it.)
      if (from && from.over === g.overlay && !g.fighting && !document.documentElement.dataset.pointer)
        focusAgain(from.id);
    } else if (page) {
      // From one page straight to another, by a key: its button is gone with the page, so the first one's is still the way back.
      const switched = !!before && OVER[page] !== before && !(had && document.getElementById(had));
      const opener = had ? { id: had, over: g.overlay } : undefined,
        from = switched ? openers.current.get(OVER[before] ?? before) : opener;
      if (from) openers.current.set(page, from);
      else if (forEditor.current !== page) openers.current.delete(page);
      forEditor.current = null;
    }
  });
}

/** The page that was opened over what is up now, if `before` is being closed and `now` is the way back. Else null. */
function closedOver(before: SidePageName, now: SidePageName): SidePageName {
  let closed = before;
  while (closed && (OVER[closed] ?? null) !== now) closed = OVER[closed] ?? null;
  return closed;
}

/** Give the focus back to what had it. (The mode's options, where that was, may have closed: then to their tab.) */
const focusAgain = (id: string): void =>
  (document.getElementById(id) ?? document.querySelector<HTMLElement>(TAB_ON))?.focus();

/** Is the fight one with a clock, or something else that HoldClock tells? */
const hasClock = (world: Game['shown']): boolean =>
  !!world && (!!taskKindOf(world) || world.ships.some((s) => s.cfg.flagship) || typeof world.leaving === 'number');

/** The special rule that a fight begins with. */
const FightRule = ({ g, rule }: GameProps & { rule: NonNullable<Game['newRule']> }) => (
  <Float
    id="fight-rule"
    at="bottom"
    className={
      cx(
        'pointer-events-none w-max max-w-[calc(60*var(--vw))] border-gold bg-space/80 px-3.5 py-1.5 text-center text-sm phone:bottom-auto phone:max-w-[calc(100*var(--vw)-22.5rem)] phone:py-1 phone:text-xs',
        g.touchUi ? 'bottom-34' /* over the clock and the frame rate */ : 'bottom-14',
        g.practice.on ? 'phone:top-27' : 'phone:top-14',
        (g.toastText || g.netWaiting()) && 'phone:[display:none]' /* (those have its place) */,
      ) /* (on a phone under the pause button, and the buttons for another ship, clear of the thumbs; between the ships' boxes) */
    }
  >
    <b className="text-gold">{rule.name}</b> {rule.text}
  </Float>
);

/** A message. `closes`: a tap on it, or on its ✕, does away with it. */
const Toast = ({ g, closes }: GameProps & { closes: boolean }) => (
  <Float
    id="toast"
    at="top"
    onClick={
      closes && !g.toastAction
        ? () => {
            if (!getSelection()?.toString()) g.closeToast();
          }
        : undefined
    }
    className={cx(
      'flex max-w-[560px] items-center gap-3 border-danger bg-toast px-3.5 py-2',
      g.overlay === 'menu' && 'phone:top-auto phone:bottom-14' /* clear of the switches */,
      g.overlay === null && g.touchUi && 'phone:max-w-[calc(100*var(--vw)-22.5rem)]' /* between the ships' boxes */,
      g.overlay === null && g.touchUi && underTopButtons(g),
      // While a room code is typed its box is at the top: the toast keeps out of the way, as long as the box is up.
      '[body:has(#join-code[data-typing])_&]:top-auto [body:has(#join-code[data-typing])_&]:bottom-3',
    )}
  >
    <span className="whitespace-pre-line select-text">{g.toastText}</span>
    {g.toastAction && (
      <Button id="btn-toast-action" className="shrink-0" onClick={g.toastAction.run}>
        {g.toastAction.label}
      </Button>
    )}
    {closes && (
      <Button id="btn-toast-close" aria-label="Close" className="shrink-0 px-2 py-0.5" onClick={() => g.closeToast()}>
        ✕
      </Button>
    )}
  </Float>
);

/** On a phone, a place for a message below the buttons that a fight has at the top. */
function underTopButtons(g: Game): string {
  if (g.campaign.mayAskArk || g.campaign.mayRetreat) return 'phone:top-22'; // the ark's
  if (g.practice.on) return 'phone:top-27'; // those for another ship
  return 'phone:top-14'; // the pause button
}

/** The frame rate over a fight, clear of what else is there. */
const FightFrameRate = ({ g }: GameProps) => (
  <FrameRate className={cx('fixed left-1/2 z-30 -translate-x-1/2', frameRatePlace(g))} />
);
function frameRatePlace(g: Game): string {
  // (By touch between the thumbs, as the top is full.)
  if (g.touchUi && !g.overlay)
    return cx(
      'bottom-28',
      g.online && g.clockText ? 'phone:bottom-27' /* over the clock, which is over the ping */ : 'phone:bottom-16',
    );
  return g.world?.convoys[0]?.wins ? 'top-28' : 'top-19'; // under the clock, and how far a run is
}

/** Says which ship a player who lost theirs gets, and then that they fly it. (Below the clock and the frame rate, between the ships' boxes. At the bottom above the clock where there is no room between them, or the ark's buttons are at the top. Said by the Announcer.) */
const TakingOver = ({ g }: GameProps) => (
  <div
    id="taking-over"
    className={cx(
      'pointer-events-none absolute left-1/2 z-10 flex -translate-x-1/2 flex-col gap-1.5',
      g.touchUi ? 'bottom-14 phone:top-24 phone:bottom-auto' : 'top-24 max-[760px]:top-auto max-[760px]:bottom-40',
    )}
  >
    {g.campaign.takeOvers.map((t) => (
      <div
        key={t.player}
        data-keep-clear
        className="w-max max-w-[max(10rem,calc(100*var(--vw)-36rem))] self-center phone:max-w-[calc(100*var(--vw)-22rem)] rounded-md border border-(--pc) bg-space/80 px-3.5 py-1.5 text-center font-semibold phone:text-sm"
        style={playerColor(g.colors[t.seat])}
      >
        {takeOverText(g, t)}
      </div>
    ))}
  </div>
);
function takeOverText(g: Game, { player, seat, until }: TakeOver): string {
  const { name } = g.world!.ships[seat].cfg,
    who = g.playersHere().length > 1 ? playerByNumber(player, 'long') : null;
  return until === null
    ? `Get ready: ${who ? `${who} takes` : 'you take'} over the ${name}`
    : `${who ? `${who} flies` : 'You fly'} the ${name} now`;
}

/** What is up over the arena, if anything is. */
function Screen({ g, paused }: GameProps & { paused: boolean }) {
  const { Between } = matchScreens(g);
  if (paused)
    return (
      <>
        <Pause g={g} />
        <HowToPlayButton g={g} />
      </>
    );
  switch (g.overlay) {
    case 'menu':
      return <Menu g={g} />;
    case 'over':
      return <Over g={g} />;
    case 'replay':
      return <ReplayBar g={g} />;
    case 'highlights':
      return <Highlights g={g} />;
    case 'stopped':
      return <Stopped g={g} />;
    case 'gauntlet':
    case 'campaign':
      return Between ? <Between g={g} /> : null;
    case 'online':
      return <Online g={g} />;
    case 'tweaks':
      return g.editor ? null : <LoadingEditor g={g} />;
    default:
      return null;
  }
}

/**
 * What a screen reader reads out as it changes: messages, results, and on the menu each player's pick and, online,
 * whether they are ready. It is always on the page, out of sight, as text that arrives along with its box often goes unread.
 * Text that goes away isn't read, nor text that is the same as before. Leave countdowns out, or every second is read.
 */
function Announcer({ g }: GameProps) {
  const onResult = g.overlay === 'over' || g.overlay === 'replay' || !!g.rewatch.reel?.again; // (or it is read again after them)
  const lines: Record<string, string | null | undefined> = {
    toast: g.toastText,
    out: g.overlay === null ? outNews(g) : '',
    'taking over': g.overlay === null ? g.campaign.takeOvers.map((t) => `${takeOverText(g, t)}.`).join(' ') : '',
    ...waitNews(g),
    screen: screenNews(g),
    tally: onResult ? matchScreens(g).scoreNews(g) : '',
    sending: onResult ? sendingNews(g) : '',
    unsent: unsentNews(g),
    deleting: listsUp(g) ? deletingNews(g) : '',
    picked: g.overlay === 'gauntlet' ? pickedNews(g) : '',
    note: noteNews(g),
    hint: g.overlay === 'online' ? watchersNote(g) : '',
  };
  if (g.overlay === 'menu') Object.assign(lines, menuScreens(g).menuNews(g));
  // (Not atomic: only the line that changed is read, not all of them.)
  return (
    <div id="announcer" role="status" aria-atomic="false" className="sr-only">
      {Object.entries(lines).map(([key, line]) => (
        <p key={key}>{line}</p>
      ))}
    </div>
  );
}

/** Why an online match stands still, once it is more than a hiccup, that this can end it, and the box to leave from. */
function waitNews(g: Game): { wait: string; end: string; box: string } {
  const o = g.online,
    lost = whoIsLost(g);
  const waiting = g.netWaiting() && !!o && (o.fight.longStalled || !!lost);
  const said = g.onlinePaused && !lost && pauseNote(g).startsWith(waitReason(g)); // by the pause's own words
  return {
    wait: waiting && !said ? waitReason(g) : '',
    end:
      waiting && o.inTouch.givesUpIn != null
        ? (g.spectating ? 'You leave the game' : 'The match ends') + ' if this takes too long.'
        : '',
    box: g.waitMenu ? 'Keep waiting, or leave the online game?' : '',
  };
}

/** Two fights of a match have a screen between them, and it is up. */
const isBetween = (g: Game): boolean => g.overlay === 'gauntlet' || g.overlay === 'campaign';

/** What the screen that is up says first. */
function screenNews(g: Game): string {
  if (g.practice.on && g.overlay === null) return `You fly the ${g.flownBy(shipOf(PLAYER_1))?.name}.`;
  if (g.sidePage)
    return {
      settings: 'Settings.',
      keys: `Keys. ${g.keyNote}`,
      howToPlay: 'How to play.',
      arena: 'Special rules.',
      customHazards: 'Custom hazards.',
      leaderboard: boardNews(g),
    }[g.sidePage];
  if (g.overlay === 'pause' || g.onlinePaused)
    return `Paused. ${whoIsLost(g) ? '' /* waitNews says so */ : pauseNote(g)}`;
  if (g.overlay === 'stopped') return `${stoppedTitle(g)}. ${strandedNote(g)}`;
  if (g.overlay === 'tweaks' && !g.editor) return LOADING_EDITOR;
  if (g.overlay === 'highlights')
    return g.rewatch.toldMoment
      ? `${HIGHLIGHT_NAMES[g.rewatch.toldMoment.kind]}. ${settings().jokes ? g.rewatch.toldMoment.line : ''}`
      : 'Highlights of the fight.';
  if (g.overlay === 'online') return g.lobby.code ? `Your room code: ${g.lobby.code}` : '';
  if (isBetween(g)) return matchScreens(g).betweenNews?.(g) ?? '';
  return g.overlay === 'over' ? headline(matchScreens(g).result(g)) : '';
}

/** The line under it that comes and goes. */
function noteNews(g: Game): string {
  // (A guest being taken back into a fight goes through every step of joining again and again: it is told once.)
  if (g.overlay === 'online') return g.lobby.back && !g.lobby.error ? g.lobby.back.why : g.lobby.status;
  if (g.overlay === 'menu') return g.spectating ? watchingNote(g) : '';
  if (g.overlay === 'over' || g.replayed) return g.goingOnline.stranded ? strandedNote(g) : rematchNote(g);
  const { betweenNote } = matchScreens(g);
  if (!isBetween(g) || !betweenNote) return '';
  return g.goingOnline.stranded ? strandedNote(g) : betweenNote(g);
}

/** What Game.sidePage says. `wait`: as SidePage takes it. */
function SidePages({ g, wait }: GameProps & { wait?: ReactNode }) {
  switch (g.sidePage) {
    case 'arena':
      return <ArenaPanel g={g} />;
    case 'customHazards':
      return <CustomHazardsPanel g={g} />;
    case 'leaderboard':
      return <LeaderboardPanel g={g} />;
    case 'settings':
      return <SettingsPage g={g} wait={wait} />;
    case 'keys':
      return <KeysPage g={g} wait={wait} />;
    default:
      return <HowToPlay g={g} wait={wait} />;
  }
}

const LOADING_EDITOR = 'Loading the tweaks editor...';

/** Until the config editor's code has come, the first time it is opened. The editor itself is not part of this UI. */
function LoadingEditor({ g }: GameProps) {
  return (
    <Overlay id="tweaks-loading">
      <p>{LOADING_EDITOR}</p>
      <KeyButton autoFocus g={g} act={g.acts.closeEditor}>
        Close
      </KeyButton>
    </Overlay>
  );
}
