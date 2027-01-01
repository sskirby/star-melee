// The menus and overlays, as React components, with the HUD's frame (hud-ui.tsx) and the ships' stat sheets (ship-cards.tsx) among them.
//
// The Game (main.ts) owns all the state. Whenever it changes something the
// player can see, it calls ui.render(), which draws the whole UI again from
// that state; React works out which parts of the page actually changed. So
// there is no "build this screen" + "update this screen" pair to keep in step,
// and text is always escaped.
//
// What only one way to play has on its screens is in the mode's own *-ui.tsx, listed in mode-screens.ts.
//
// Two things stay outside React on purpose: what changes every frame, which
// HudUpdates (hud.ts) writes directly (the HUD bars, and what dims the HUD's
// ability labels and dims or hides the touch controls), and the config editor (editor.ts), all but its buttons to hold.

import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createPortal, flushSync } from 'react-dom';
import { LEADER } from '../ai/arena-results.ts';
import { isFunctionKey, isTextBox } from '../settings/input.ts';
import { keyLabel } from '../settings/key-letters.ts';
import {
  CarryOn,
  isLong,
  offlineOnline,
  othersName,
  PartedButtons,
  partedNote,
  stopWaiting,
  waitingForThem,
  waitReason,
  whoIsAway,
  whoIsLost,
} from './kit/between-ui.tsx';
import { PracticeBar } from '../melee/ui/duel-ui.tsx';
import { EdgePointers, Hud, playerTag } from './hud-ui.tsx';
import { practiceName } from './hud.ts';
import { fitPauseSheets, ShipCards, ShipSheet } from './ship-cards.tsx';
import { matchScreens, menuScreens } from './mode-screens.ts';
import { ModeTabs, optionsUp, TAB_ON } from './mode-tabs.tsx';
import type { HighlightKind } from '../replay/highlights.ts';
import { headline } from './kit/mode-ui.ts';
import { settings } from '../settings/settings.ts';
import { pickerHeight, SHIP_TAP_HINT } from './kit/picker-ui.tsx';
import { pickedNews } from '../gauntlet/ui/coop-ui.tsx';
import { boardNews, LeaderboardPanel } from '../gauntlet/ui/leaderboard-ui.tsx';
import { deletingNews, listsUp, sendingNews, unsentNews } from '../gauntlet/ui/gauntlet-ui.tsx';
import { ArkBar, HoldClock } from '../campaign/ui/campaign-ui.tsx';
import { guardClicks } from '../browser/double-clicks.ts';
import { outNews, OutNote, rematchCrowdNote } from '../melee/ui/melee-ui.tsx';
import { HowToPlay } from './how-to-play.tsx';
import { nameBoxInUse, PlayerNameBox } from './kit/player-name-box.tsx';
import { PauseButton, RotateNote, TouchControls } from './touch-ui.tsx';
import { canGoFullScreen, goFullScreen, homeScreenSteps } from '../browser/screen.ts';
import { KeysPage } from './keys-ui.tsx';
import { FrameRate, SettingsGear, SettingsPage, VolumeSlider } from './settings-ui.tsx';
import { ArenaPanel, CustomHazardsPanel } from '../melee/ui/arena-panel.tsx';
import type { Game } from '../app/main.ts';
import type { TakeOver } from '../match/modes/campaign.ts';
import type { TweakStore } from '../config/tweaks.ts';
import { clock } from '../maths/util.ts';
import {
  BAR_BUTTON,
  Button,
  cx,
  Float,
  Hint,
  HoldButton,
  KeyButton,
  KeyOf,
  Logo,
  makerColor,
  Note,
  Overlay,
  playerColor,
  SheetBox,
  Slider,
  Sub,
  TextInput,
  Title,
  useKeysTakeFocus,
  useTooHigh,
  whenLifted,
} from './kit/ui-kit.tsx';
import type { Ui } from '../app/screens.ts';
import type { Spot } from '../sim/world/framing.ts';
import type { Point } from '../sim/space/motion.ts';
import { connectionText, netInfoText, pingText, roomText } from '../online/net-info.ts';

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

// ---------------------------------------------------------------- the whole UI

type SidePageName = Game['sidePage'];

/** The side page that one is opened over, where there is one. */
const OVER: Partial<Record<NonNullable<SidePageName>, SidePageName>> = { keys: 'settings' };

/** The page that was opened over what is up now, if `before` is being closed and `now` is the way back. Else null. */
function closedOver(before: SidePageName, now: SidePageName): SidePageName {
  let closed = before;
  while (closed && (OVER[closed] ?? null) !== now) closed = OVER[closed] ?? null;
  return closed;
}

/** Give the focus back to what had it. (The mode's options, where that was, may have closed: then to their tab.) */
const focusAgain = (id: string): void =>
  (document.getElementById(id) ?? document.querySelector<HTMLElement>(TAB_ON))?.focus();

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

/** Do the ships' boxes show? (Not on a screen of its own, nor at a result without a fight.) */
const showsHud = ({ overlay, world }: Game): boolean =>
  overlay === 'over' ? !!world : overlay === null || !['menu', 'online', 'tweaks', 'campaign'].includes(overlay);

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

/** Is the fight one with a clock, or something else that HoldClock tells? */
const hasClock = (world: Game['shown']): boolean =>
  !!world &&
  (!!world.holdOut ||
    !!world.convoys.length ||
    !!world.wrecks.length ||
    world.ships.some((s) => s.cfg.flagship) ||
    typeof world.leaving === 'number');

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
    who = g.playersHere().length > 1 ? `Player ${player + 1}` : null;
  return until === null
    ? `Get ready: ${who ? `${who} takes` : 'you take'} over the ${name}`
    : `${who ? `${who} flies` : 'You fly'} the ${name} now`;
}

/** How a number of the countdown looks. */
const LAUNCHED_NUMBER =
  'absolute -translate-1/2 bg-linear-to-b from-white from-20% via-[color-mix(in_srgb,var(--pc),white_45%)] via-55% to-(--pc) to-85% bg-clip-text font-black whitespace-nowrap text-transparent phone:top-[40%]';

/** Where its middle comes to rest, and its size: in the middle of the screen, or for two at one keyboard one on each side, below their cards even if both are on the left. */
const LAUNCHED_ALONE = 'top-[max(40%,min(285px,83%))] left-1/2 text-[min(230px,18vw,30vh)]/none';
const LAUNCHED_PAIR = ['left-[35%]', 'left-[65%]'].map(
  (left) => `top-[max(40%,min(330px,83%))] ${left} text-[min(180px,13vw,30vh)]/none`,
);

/** Is the one to the right of the other, and not just above or below it? */
const isRightOf = (one: Spot, other: Spot): boolean =>
  one.x - other.x > Math.min(window.innerWidth, window.innerHeight) / 8;

/**
 * 3, 2, 1, Go! over the arena as a fight begins or goes on after a pause, for each player here, in their colour, or once for whoever only watches. (Out of the way of fingers, and not
 * for the Announcer. Below the HUD's cards in a small window.)
 */
function StartCountdown({ g }: GameProps) {
  const own = g.playersHere(),
    [one, two] = own.map((p) => g.launchSpot(p));
  if (one && two && isRightOf(one, two)) own.reverse(); // (each on the side of their ship; one above the other, player 1 is on the left)
  return (
    <div id="countdown" aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
      {!own.length && <Launch g={g} p={null} at={LAUNCHED_ALONE} />}
      {own.map((p, k) => (
        <Launch key={p} g={g} p={p} at={own.length > 1 ? LAUNCHED_PAIR[k] : LAUNCHED_ALONE} />
      ))}
    </div>
  );
}

/** For the styles of a number that shoots out of a ship: where that is, and how far off and which way it is from where the number comes to rest. */
function wayOfLaunch(ship: Point, rest: Point): Record<`--${string}`, string> {
  const dx = ship.x - rest.x,
    dy = ship.y - rest.y;
  return {
    '--x': `${ship.x}px`,
    '--y': `${ship.y}px`,
    '--dx': `${dx}px`,
    '--dy': `${dy}px`,
    '--far': `${Math.hypot(dx, dy)}px`,
    '--turn': `${Math.atan2(-dy, -dx)}rad`,
  };
}

/**
 * One player's numbers: each shoots out of their ship, along a beam and with a trail, and fades out where it stops (`at`). With Go! a wave
 * spreads from the ship. With reduced motion, until the ship has been drawn, or for nobody's ship (null), they are only there.
 */
function Launch({ g, p, at }: GameProps & { p: number | null; at: string }) {
  const { countdown: text } = g,
    box = useRef<HTMLDivElement>(null),
    number = useRef<HTMLSpanElement>(null);
  const spot = p === null ? null : g.launchSpot(p),
    launched = !!spot;
  useLayoutEffect(() => {
    if (!spot || !box.current || !number.current) return;
    const { offsetLeft, offsetTop } = number.current; // (where its middle comes to rest, wherever its animation has it)
    const way = wayOfLaunch(spot, { x: offsetLeft, y: offsetTop });
    for (const [name, value] of Object.entries(way)) box.current.style.setProperty(name, value);
  }, [text, launched]); // (from where the ship is as the number appears)
  const go = text === 'Go!';
  return (
    <div data-launch={p} ref={box} className="absolute inset-0" style={playerColor(p === null ? 'white' : g.colors[p])}>
      <div key={`${text}${launched}`} className="contents">
        {launched && (
          <>
            <div
              className={cx(
                'absolute top-(--y) left-(--x) -translate-1/2 rounded-full border-[color-mix(in_srgb,var(--pc),white_40%)] opacity-0 shadow-[0_0_18px_var(--pc),inset_0_0_18px_var(--pc)]',
                go
                  ? 'size-[200vmax] border-6 motion-safe:animate-launch-wave'
                  : 'size-65 border-4 motion-safe:animate-launch-ring',
              )}
            />
            <div className="absolute top-(--y) left-(--x) h-[min(190px,18vw)] w-(--far) origin-left -translate-y-1/2 bg-linear-to-r from-[color-mix(in_srgb,var(--pc),white_40%)] to-transparent opacity-0 [clip-path:polygon(0_50%,100%_0,100%_100%)] motion-safe:animate-launch-beam" />
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                data-text={text}
                className={cx(
                  LAUNCHED_NUMBER,
                  at,
                  'opacity-0 before:content-[attr(data-text)] motion-safe:animate-launch-ghost',
                )}
                style={{ animationDelay: `${n * 18}ms` }}
              />
            ))}
          </>
        )}
        <span
          ref={number}
          className={cx(
            LAUNCHED_NUMBER,
            at,
            'drop-shadow-[0_0_14px_var(--pc)]',
            launched && 'launched',
            launched && (go ? 'motion-safe:animate-launch-go' : 'motion-safe:animate-launch'),
          )}
        >
          {text}
        </span>
      </div>
    </div>
  );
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
  const waiting = g.netWaiting() && !!o && (o.longStalled || !!lost);
  const said = g.onlinePaused && !lost && pauseNote(g).startsWith(waitReason(g)); // by the pause's own words
  return {
    wait: waiting && !said ? waitReason(g) : '',
    end:
      waiting && o.givesUpIn != null
        ? (g.spectating ? 'You leave the game' : 'The match ends') + ' if this takes too long.'
        : '',
    box: g.waitMenu ? 'Keep waiting, or leave the online game?' : '',
  };
}

/** Two fights of a match have a screen between them, and it is up. */
const isBetween = (g: Game): boolean => g.overlay === 'gauntlet' || g.overlay === 'campaign';

/** What the screen that is up says first. */
function screenNews(g: Game): string {
  if (g.practice.on && g.overlay === null) return `You fly the ${g.flownBy(0)?.name}.`;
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
  if (g.overlay === 'stopped') return `${stoppedTitle(g)}. ${partedNote(g)}`;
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
  if (g.overlay === 'over' || g.replayed) return g.parted ? partedNote(g) : rematchNote(g);
  const { betweenNote } = matchScreens(g);
  if (!isBetween(g) || !betweenNote) return '';
  return g.parted ? partedNote(g) : betweenNote(g);
}

/**
 * The match stands still for want of the other side's keys: why, how long until we give up on them, and the host's
 * way to do so now. `row`: the last two side by side, in fewer words. `leave`: with a button to leave. Esc makes it a box with a way to leave (Game.waitMenu).
 */
function NetWait({ g, className, row, leave }: GameProps & { className: string; row?: boolean; leave?: boolean }) {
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
        {g.online?.givesUpIn != null && (
          <div id="net-wait-left" className={cx('text-lg', leave && 'basis-full')}>
            {g.spectating ? 'Leaving' : ending} in {g.online.givesUpIn}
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
        {leave && !g.waitMenu /* which has its own */ && g.online?.longStalled && (
          <Button
            id="btn-wait-leave"
            className="pointer-events-auto text-md font-normal"
            onClick={() => g.leaveOnline()}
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

/** What a spectator hears once a player has left. */
const SEAT_IS_FREE = 'The other player left: take their place, or stay and watch whoever does.';

/** What a screen reader hears of what a spectator in the picker can do. On screen the players' picks show it, and the button for a free seat. */
const watchingNote = (g: Game): string => `You're watching this game. ${whenToPlay(g)}`;
function whenToPlay(g: Game): string {
  if (g.mode === 'melee') return 'You play as soon as there is a free seat.';
  return g.online?.waiting ? SEAT_IS_FREE : 'The match starts when both players are ready.';
}

function Menu({ g }: GameProps) {
  const room = useRef<HTMLDivElement>(null),
    tooLow = useTooHigh(() => room.current);
  const { intro, introClass, columns, columnsClass } = menuScreens(g);
  return (
    <Overlay id="menu" dim="dark" dense>
      <HowToPlayButton g={g} />
      <MenuHead g={g} />
      {/* Fixed heights here and for what is under it, whatever the mode, so the menu doesn't jump when the mode or budget changes. In a window too short for it all, only what scrolls in there gives way: the ship lists, and the campaign's box. */}
      {/* (The options, which lie over a part of them, say them too.) */}
      <p
        className={cx(
          'intro m-0 w-[760px] max-w-[calc(96*var(--vw))] shrink-0 text-center text-sm opacity-75 narrow:text-xs narrow:leading-[14px] phone:[display:none] h-14 short:lg:h-10',
          introClass ?? 'short:lg:w-[960px]',
          optionsUp(g) && 'invisible',
        )}
      >
        {intro(g)}
      </p>
      {/* On a phone too low for the columns (online, with a large team) they scroll in here, so that nothing goes under the buttons. (Only then, as what scrolls cuts off their glow.) */}
      <div
        id="players-room"
        ref={room}
        className={cx(
          'contents phone:flex phone:min-h-0 phone:w-full phone:flex-1 phone:flex-col',
          tooLow && 'phone:overflow-y-auto',
        )}
      >
        <div
          id="players"
          className={cx(
            'flex max-w-[calc(96*var(--vw))] gap-7 outline-none narrow:gap-3 min-[960px]:max-[1435px]:gap-3 phone:min-h-(--phone-least)! phone:w-full phone:max-w-none phone:flex-1 phone:gap-2 phone:px-2',
            columnsClass,
          )}
          style={
            {
              height: pickerHeight(g),
              minHeight: pickerHeight(g, 'min(46vh, 176px)'),
              '--phone-least': leastPhonePickerHeight(g),
            } as CSSProperties
          }
        >
          {columns(g)}
        </div>
      </div>
      <MenuBar g={g} />
    </Overlay>
  );
}

/** On a phone the name, the tabs and the full-screen button share one row, beside the How to play button. */
const MenuHead = ({ g }: GameProps) => (
  <div className="contents phone:flex phone:w-full phone:shrink-0 phone:items-center phone:justify-center phone:gap-3 phone:max-[850px]:gap-2 phone:px-13 phone:max-[660px]:[&_button]:text-xs">
    <Logo />
    {/* Any mode but the campaign can be played online, so the way there stands beside the tabs, and once you are, how the connection is. They share one place: on a phone the tabs take what that leaves. */}
    <div className="relative flex items-center gap-3 phone:min-w-0 phone:gap-2">
      <ModeTabs g={g} />
      {g.online ? <MenuNetInfo g={g} /> : <PlayOnlineButton g={g} />}
    </div>
    <FullScreenButton g={g} className="absolute top-3 right-3 phone:top-1.5 phone:right-2 phone:h-9 phone:w-9" />
  </div>
);

/** The big buttons and the notes. On a phone the buttons are always at the bottom, with the notes to their left and as much room for the gear and the sound button to their right. (In a narrow window there is no room beside those, so they stay above them.) */
function MenuBar({ g }: GameProps) {
  const { Beside } = menuScreens(g);
  return (
    <div
      id="menu-bar"
      className={cx(
        'relative flex w-full shrink-0 flex-col items-center gap-3.5 phone:grid phone:w-full phone:grid-cols-[1fr_auto_1fr] phone:gap-3 phone:px-3',
        'max-[960px]:pb-10 phone:pb-0' /* (there the corners reach under the buttons) */,
      )}
    >
      <div className="relative flex items-center gap-3 phone:col-start-2">
        {!g.spectating && <FightButton g={g} />}
        <TakeSeat g={g} className={BAR_BUTTON} />
        {Beside && <Beside g={g} />}
        {/* (A spectator has no button until a seat is free: its room is kept, so that the ships' lists stay clear of the corner and nothing moves once it comes.) */}
        {g.spectating && !g.online?.waiting && (
          <span aria-hidden="true" className={cx('seat-room invisible border px-8 py-2.5 text-xl', BAR_BUTTON)}>
            &nbsp;
          </span>
        )}
      </div>
      <div className="contents phone:col-start-1 phone:row-start-1 phone:block phone:text-2xs phone:leading-tight">
        <ArenaLink g={g} className={g.homeHint ? 'phone:[display:none]' : 'phone:block'} />
        <MenuHint g={g} />
      </div>
    </div>
  );
}

/** To start, or to say online that you are ready, or not yet. */
function FightButton({ g }: GameProps) {
  const { go, notYet } = menuScreens(g),
    ready = !!g.online && g.picks[g.online.me]?.ready;
  return (
    <Button
      id="btn-fight"
      big
      className={cx(BAR_BUTTON, 'max-[481px]:px-4 aria-disabled:opacity-50')}
      aria-disabled={notYet?.(g) || undefined}
      onClick={() => g.startMatch()}
    >
      <SteadyLabel g={g} widest={offlineOnline(g, 'Continue', 'Not ready')}>
        {offlineOnline(g, go?.(g) ?? 'Fight!', ready ? 'Not ready' : 'Ready!')}
      </SteadyLabel>
    </Button>
  );
}

/** By touch: how to have the full screen, or what a tap on a ship does. */
function MenuHint({ g }: GameProps) {
  const { tapHint } = menuScreens(g);
  if (g.homeHint && !g.online) return <HomeScreenHint g={g} />;
  if (!g.touchUi) return null;
  return (
    <Hint
      className={cx(
        'hint main phone:[display:none]' /* (the link has its place) */,
        (!tapHint || g.online) && 'invisible' /* it holds the room */,
      )}
    >
      {tapHint?.(g) ?? SHIP_TAP_HINT}
    </Hint>
  );
}

/** Hosting or joining a game online. As high as the mode tabs, which it stands beside. */
const PlayOnlineButton = ({ g }: GameProps) => (
  <Button
    id="btn-online"
    className="flex h-10.5 short:h-9 shrink-0 items-center gap-2 border-accent-edge bg-accent px-4 py-0 font-semibold whitespace-nowrap phone:h-8.5 phone:gap-1.5 phone:px-2.5 phone:text-sm"
    onClick={() => g.lobby.open()}
  >
    <svg className="size-5 fill-none stroke-current stroke-2 phone:size-4" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18" />
    </svg>
    Play online
  </Button>
);

/** What the big button says, and its key, with the room of the `widest` it can say (but on a phone), so that it keeps its size. */
const SteadyLabel = ({ g, widest, children }: GameProps & { widest: string; children: ReactNode }) => (
  <span
    data-widest={g.touchUi ? widest : `${widest} (Enter)`}
    className={cx(
      'inline-grid justify-items-center whitespace-nowrap after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-widest)] phone:after:[display:none]',
      !g.touchUi && 'after:text-lg' /* (between the size of the words and that of the key) */,
    )}
  >
    <span>
      {children}
      <KeyOf g={g} act={g.acts.start} />
    </span>
  </span>
);

/**
 * The way to the pilot arena's page, with the best of its models where there is room. In the bottom left corner, level with the gear and the sound button in
 * the other. On a phone beside the big buttons. Not online, as it leaves the game.
 */
const ArenaLink = ({ g, className }: GameProps & { className?: string }) =>
  g.online ? null : (
    <a
      id="arena-link"
      href="arena.html"
      className={cx(
        'fixed bottom-3 left-3 flex h-8 items-center gap-2 rounded-md border border-edge bg-btn px-3 text-xs text-ink no-underline hover:border-edge-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus max-[420px]:[display:none]',
        'phone:static phone:h-auto phone:w-fit phone:px-2.5 phone:py-1 phone:text-2xs',
        className,
      )}
    >
      <span className="font-bold phone:block">AI pilot arena</span>{' '}
      <span className="truncate opacity-75 max-[1200px]:[display:none] phone:block">
        <span className={cx('mr-1.5 inline-block size-2 rounded-full', makerColor(LEADER))} />
        {LEADER.name} leads
      </span>
    </a>
  );

/** For a spectator, once a player has left: play in their place. */
const TakeSeat = ({ g, className }: GameProps & { className?: string }) =>
  g.spectating && g.online?.waiting ? (
    <Button id="btn-take-seat" big className={className} onClick={() => g.online?.askForSeat()}>
      Take Player 2's place
    </Button>
  ) : null;

/** In the menu's top left corner, and pointed out to someone who has never been here. Where the corner has little room, as on a phone, it is a question mark. */
const HowToPlayButton = ({ g }: GameProps) => (
  <Button
    id="btn-how"
    className={cx(
      'absolute top-3 left-3 phone:top-1.5 phone:left-2 phone:w-9 phone:px-0',
      g.newHere && 'border-gold text-gold motion-safe:animate-nudge',
    )}
    onClick={() => g.openSidePage('howToPlay')}
  >
    {g.newHere && <span className="max-[860px]:[display:none] phone:[display:none]">New here? </span>}
    <span className="max-[700px]:sr-only phone:sr-only">How to play</span>
    <span aria-hidden="true" className="[display:none] max-[700px]:inline phone:inline">
      ?
    </span>
  </Button>
);

/** By touch, while the page could be full screen and isn't: a button for it. `children`: words beside its icon. */
const FullScreenButton = ({ g, className, children }: GameProps & { className?: string; children?: ReactNode }) =>
  g.touchUi && canGoFullScreen() ? (
    <Button
      className={cx('btn-fullscreen flex shrink-0 items-center gap-2 px-2', className)}
      aria-label="Full screen"
      title="Full screen"
      onClick={goFullScreen}
    >
      <svg
        className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
      </svg>
      {children}
    </Button>
  ) : null;

/** An iPhone has no full-screen button, so say how to get it, until the player closes this. */
const HomeScreenHint = ({ g }: GameProps) =>
  g.homeHint ? (
    <p
      className="home-hint m-0 flex items-center gap-1.5 text-gold phone:max-[680px]:max-w-64" /* clear of the sound button */
    >
      <span>For full screen: {homeScreenSteps()}</span>
      <Button
        aria-label="Close this hint"
        className="shrink-0 border-transparent bg-transparent px-2.5"
        onClick={() => g.closeHomeHint()}
      >
        ✕
      </Button>
    </p>
  ) : null;

/** On a phone, whose lists take what is left: enough for the switches and two cards (and the lines about the keys, and those with the names of a melee's team). */
const leastPhonePickerHeight = (g: Game): string => {
  const largest = g.seating.inTeams
    ? Math.max(...g.seating.crowd.map((p) => g.seating.crowd.filter((other) => other.side === p.side).length))
    : 0;
  return `${160 + (g.touchUi ? 0 : 90) + 28 * (Math.max(0, largest - 2) + (g.online && largest ? 1 : 0))}px`;
};

// ---------------------------------------------------------------- overlays

/** Draw this again whenever the window changes its size. */
function useRedrawOnResize(): void {
  const [, resized] = useState(0);
  useEffect(() => {
    const onResize = () => resized((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
}

function Pause({ g }: GameProps) {
  const ships = g.world?.ships ?? [];
  useRedrawOnResize(); // (the ships show through the pause screen's dimming, so players can find theirs: the holes follow the window's size)
  useLayoutEffect(() => {
    const screen = document.querySelector<HTMLElement>('#pause');
    if (screen) fitPauseSheets(screen);
  });
  return (
    <Overlay
      id="pause"
      bar={!!g.online || ships.length > 2 /* (the last sheets reach the corner of the gear) */}
      clear={g.shown ? g.renderer.shipSpots(g.shown) : []}
    >
      {/* The menu in the middle, each fighting ship's full sheet beside it on its player's side; on a narrower screen (with room for a scrollbar) the sheets go side by side below it. */}
      <div className="flex max-w-full flex-wrap items-start justify-center gap-x-6 gap-y-3.5 px-3">
        <div
          className={cx(
            'flex basis-full flex-col items-center gap-3.5 phone:gap-1.5',
            ships.length < 3 && 'xl:basis-auto',
          )}
        >
          <PauseMenu g={g} />
        </div>
        {ships.map(
          (s, i) =>
            !s.onCall && (
              <SheetBox
                key={i}
                color={g.colors[i]}
                seeThrough
                className={cx(
                  'pause-ship',
                  `p${i}`,
                  'text-left',
                  ships.length < 3 ? 'w-[300px]' : 'w-[280px]',
                  i === 0 && ships.length < 3 && 'xl:-order-1',
                )}
              >
                <div className="mb-1 text-2xs font-bold tracking-wide text-(--pc) uppercase">
                  {practiceName(g, i) || othersName(g, i) || `Player ${g.playerAt(i) + 1}`}
                  {playerTag(g, i)}
                </div>
                <ShipSheet g={g} s={g.flownBy(i) ?? s.cfg} />
              </SheetBox>
            ),
        )}
      </div>
    </Overlay>
  );
}

/** Online: who paused the match, and why if they only looked away. */
function pauseNote(g: Game): string {
  const o = g.online,
    by = o?.pausedBy;
  if (!o?.hostTicks || by === undefined) return '';
  const what = o.wentAway[by] ? 'switched away, so the game is paused.' : 'paused the game.';
  if (o.watching)
    return o.resumed ? `${o.nameOf(1)} is back. The game goes on once a player resumes it.` : `${o.nameOf(by)} ${what}`;
  if (o.theirAway) return `${o.opponent} switched away. You can go on once they are back.`;
  if (o.inMelee) return `${by === o.me ? 'You' : o.nameOf(by)} ${what} Any player can resume.`;
  if (o.resumed)
    return `${o.me === 0 ? `${o.opponent} is back.` : 'You are back in the fight.'} Either of you can resume.`;
  return `${by === o.me ? 'You' : o.opponent} ${what} Either of you can resume.`;
}

/** What these keys are called, one after the other. */
const keyNames = (codes: (string | undefined)[]): string =>
  codes
    .filter((c): c is string => !!c)
    .map(keyLabel)
    .join(' / ');

/** Highlight this button of the pause screen: 0 to go on, 1 to quit. */
function highlight(g: Game, choice: Game['pauseChoice']): void {
  if (g.pauseChoice === choice) return;
  g.pauseChoice = choice;
  g.render();
}

/** The pause screen's title and buttons. */
function PauseMenu({ g }: GameProps) {
  const { players } = g.config.controls;
  useKeysTakeFocus(g.steering.flatMap((k) => [k.thrust, k.down]));
  const quit = {
    id: 'btn-quit',
    className: 'col-start-2',
    selected: g.pauseChoice === 1,
    onFocus: () => highlight(g, 1),
    children: offlineOnline(g, matchScreens(g).quit ?? 'Quit to menu', 'Leave online game'),
  };
  return (
    <>
      {/* A stalled match says so in place of these: it comes and goes, and must not move the buttons under anyone's finger. */}
      <div className="relative">
        <div className={cx('flex flex-col items-center gap-3.5', g.netWaiting() && 'invisible')}>
          <Title>Paused</Title>
          {pauseNote(g) && <Sub>{pauseNote(g)}</Sub>}
          {g.fightRule && (
            <Sub>
              {g.fightRule.name}: {g.fightRule.text}
            </Sub>
          )}
        </div>
        {g.netWaiting() && (
          <NetWait
            g={g}
            row
            className={cx(
              'bottom-0',
              g.spectating &&
                !!(whoIsAway(g) ?? whoIsLost(g)) &&
                'xl:max-w-58' /* (a name may be long, and the ships' sheets are close there) */,
            )}
          />
        )}
      </div>
      {!g.spectating && (
        <KeyButton
          id="btn-resume"
          big
          className="disabled:opacity-50"
          disabled={g.online?.theirAway || !!g.online?.awaited /* not until they are back */}
          selected={g.pauseChoice === 0}
          onFocus={() => highlight(g, 0)}
          g={g}
          act={g.acts.resume}
        >
          Resume
        </KeyButton>
      )}
      {/* (The full-screen button goes once pressed, and must not bring Quit under the finger.) */}
      <div className={g.touchUi ? 'grid min-h-9.5 grid-cols-[1fr_auto_1fr] items-center gap-3' : 'flex gap-3'}>
        {g.current?.holdsToQuit() ? (
          <HoldButton g={g} action="leave" {...quit} />
        ) : (
          <Button {...quit} onClick={() => g.quitMatch()} />
        )}
        <FullScreenButton g={g} className="whitespace-nowrap">
          Full screen
        </FullScreenButton>
      </div>
      <HomeScreenHint g={g} />
      {!g.spectating && !g.touchUi && (
        <Hint>
          {keyNames(players.map((k) => k.thrust))} and {keyNames(players.map((k) => k.down))} choose, Enter confirms.
        </Hint>
      )}
    </>
  );
}

/** Online, after a match: whom or what the next one waits for. */
function rematchNote(g: Game): string {
  const o = g.online;
  if (!o) return '';
  if (o.inMelee) return rematchCrowdNote(g);
  if (o.watching) return o.waiting ? SEAT_IS_FREE : 'Waiting for the players to start the next match...';
  if (g.picks[o.me].ready) return waitingForThem(o);
  if (!o.matches && o.me) return `${o.opponent} is back, and is in the picker.`; // the host has reloaded
  if (!o.matches) return `${o.names[1 - o.me] || 'Someone else'} has joined, and is in the picker.`;
  // (After a melee it may have been someone who only watches now.)
  if (!o.sameAgain)
    return o.themInPicker
      ? `${o.opponent} is back in the picker, and has changed the next match.`
      : 'Another player has changed the next match.';
  if (g.picks[1 - o.me].ready) return `${o.opponent} wants ${g.coop.run ? 'another run' : 'a rematch'}.`;
  if (o.theirAway) return `${o.opponent} switched away.`;
  return o.themInPicker ? `${o.opponent} is back in the picker.` : '';
}

const stoppedTitle = (g: Game): string => (g.online?.gauntlet.mayCarryOn ? 'The run waits' : 'Match ended');

/** Over an online fight that stopped halfway because the other side is gone. */
const Stopped = ({ g }: GameProps) => (
  <Overlay id="stopped" bar={!g.online?.closed}>
    <Title>{stoppedTitle(g)}</Title>
    <Sub>{partedNote(g)}</Sub>
    <PartedButtons g={g} />
  </Overlay>
);

function Over({ g }: GameProps) {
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
      {!g.parted && (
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
      {g.parted ? (
        <PartedButtons g={g} why />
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
        {!g.parted && !g.spectating && (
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
function ReplayBar({ g }: GameProps) {
  const r = g.rewatch.replay;
  if (!r) return null;
  const note = g.parted ? partedNote(g) : rematchNote(g);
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

const HIGHLIGHT_NAMES: Readonly<Record<HighlightKind, string>> = {
  crash: 'Crash',
  close: 'Close call',
  snipe: 'Long shot',
  trade: 'Double loss',
  streak: 'On a roll',
  mismatch: 'One-sided',
  final: 'The last blow',
};

/** The best moments of a fight, along the bottom of the screen before its result: which one is on, and what is said of it once it has happened. */
function Highlights({ g }: GameProps) {
  const { reel, toldMoment: told } = g.rewatch;
  if (!reel) return null;
  const note = g.parted ? partedNote(g) : rematchNote(g);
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

/** A room whose last guest left keeps its spectators. */
function watchersNote(g: Game): string {
  const n = g.online?.watcherCount;
  if (!n) return '';
  return n === 1 ? '1 person is still watching.' : `${n} people are still watching.`;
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

/** Copy the link to the room, or where the browser won't, select it for the player to copy. */
async function copyLink(lobby: Game['lobby']): Promise<void> {
  try {
    await navigator.clipboard.writeText(lobby.link);
    lobby.setStatus('Link copied.');
  } catch {
    document.querySelector<HTMLInputElement>('#invite-link')?.select();
  }
}

async function shareLink(lobby: Game['lobby']): Promise<void> {
  const { status } = lobby;
  try {
    await navigator.share({ title: 'Star Melee', text: 'Fight me in Star Melee!', url: lobby.link });
  } catch (err) {
    const closed =
      err instanceof DOMException &&
      (err.name === 'AbortError' || err.name === 'InvalidStateError') /* it is up already */;
    if (!closed && lobby.status === status /* or there is worse news */)
      lobby.setStatus('Could not share the link. Copy it instead.', true);
  }
}

/** Is this a key that would put something in a text box? */
const types = ({ key, code }: { key: string; code: string }): boolean =>
  !['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(key) && !isFunctionKey(code);

/** The code of the room that is open, and the link to it. */
const RoomCode = ({ g }: GameProps) => (
  <div className="flex flex-col items-center gap-1.5 phone:gap-0.5">
    <Sub>Your room code</Sub>
    <div
      id="room-code"
      className="text-5xl font-black tracking-[12px] text-gold select-all phone:text-4xl phone:leading-none [text-shadow:0_0_16px_var(--color-code-glow)]"
    >
      {g.lobby.code}
    </div>
    <Sub>Send your friend the code, or this link:</Sub>
    <div className="flex gap-1.5">
      <TextInput id="invite-link" className="w-[340px] text-xs" readOnly value={g.lobby.link} />
      <Button
        id="btn-copy-link"
        autoFocus={
          g.dialogGrace <= 0 /* one that comes up unasked would get an Enter meant for the match */ && !nameBoxInUse()
        }
        onClick={() => void copyLink(g.lobby)}
      >
        Copy
      </Button>
      {'share' in navigator && (
        <Button id="btn-share-link" onClick={() => void shareLink(g.lobby)}>
          Share
        </Button>
      )}
    </div>
  </div>
);

/** Host a game or join one by its room code. The first button takes the focus, for the keyboard (unless an invite link is being followed, or the dialog came up by itself). */
function Online({ g }: GameProps) {
  const u = g.lobby;
  // A phone's keyboard covers the lower half or more of the screen, and the page can't count on being moved out of
  // its way. So while the code is typed the dialog scrolls the box to the top (the spacer at its end gives the room).
  const [typing, setTyping] = useState(false);
  // A box that goes (hosting went through while it had the focus) says no blur.
  if (typing && u.code) setTyping(false);
  const reopening = u.again && u.pending; // (our room from before a reload)
  return (
    <Overlay id="online" dense>
      <Title small>Play online</Title>
      <label className="flex shrink-0 items-center gap-2">
        Your name <PlayerNameBox g={g} id="lobby-name" className="w-[190px]" placeholder="Optional" />
      </label>
      {u.code ? <RoomCode g={g} /> : !reopening && <HostOrJoin g={g} typing={typing} setTyping={setTyping} />}
      <p
        id="online-status"
        className={cx(
          'm-0 min-h-5 max-w-[520px] shrink-0 text-center select-text phone:max-w-[600px] phone:text-xs',
          u.error ? 'text-error' : 'opacity-85',
        )}
      >
        {u.status}
      </p>
      {watchersNote(g) && (
        <p id="room-watchers" className="m-0 opacity-80 phone:text-xs">
          {watchersNote(g)}
        </p>
      )}
      <KeyButton id="btn-online-cancel" g={g} act={g.acts.cancelOnline}>
        Cancel
      </KeyButton>
      {typing && <div className="h-full shrink-0" />}
    </Overlay>
  );
}

interface TypingProps extends GameProps {
  /** Whether a room code is being typed on a phone. */
  typing: boolean;
  setTyping: (typing: boolean) => void;
}

/** The ways into a room: one of our own (or ours from before, by a reload), or a friend's by its code. */
function HostOrJoin({ g, typing, setTyping }: TypingProps) {
  const u = g.lobby;
  return (
    <div className="flex flex-col items-center gap-2.5">
      {u.roomToReopen ? (
        <Button key="reload" id="btn-lobby-reload" big autoFocus={g.dialogGrace <= 0} onClick={() => location.reload()}>
          Reload
        </Button>
      ) : (
        !u.back?.reload && (
          <Button key="host" id="btn-host" big autoFocus={!u.joinCode} onClick={() => u.host()}>
            Host a game
          </Button>
        )
      )}
      <p className="m-0 mt-1.5 opacity-70">
        {u.back?.reload ? 'Or join with another code' : "or join a friend's game"}
      </p>
      <JoinForm g={g} typing={typing} setTyping={setTyping} />
    </div>
  );
}

function JoinForm({ g, typing, setTyping }: TypingProps) {
  const u = g.lobby;
  const box = useRef<HTMLInputElement>(null),
    down = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => {
    if (typing) box.current?.scrollIntoView({ block: 'start' });
  }, [typing]);
  return (
    <form
      id="online-join"
      tabIndex={-1}
      className="flex gap-2 outline-none"
      onSubmit={(e) => {
        e.preventDefault();
        if (typing) e.currentTarget.focus(); /* a phone's keyboard goes, which would cover what comes of it */
        u.submit();
      }}
      // Whoever types on after that has a keyboard of their own: it goes in the box, and presses none of the game's keys.
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || !types(e)) return;
        e.stopPropagation();
        if (!e.repeat) box.current?.focus(); // (a return key still held would send the code over and over)
      }}
    >
      <TextInput
        id="join-code"
        ref={box}
        data-typing={typing || undefined}
        className="w-[150px] scroll-mt-2 text-center tracking-[3px] uppercase"
        placeholder="Room code"
        autoComplete="off"
        spellCheck="false"
        value={u.joinCode}
        onChange={(e) => u.setJoinCode(e.target.value)}
        onFocus={() => {
          clearTimeout(down.current);
          setTyping(window.matchMedia('(pointer: coarse)').matches);
        }}
        // Not at once: a tap on Join or Cancel takes the focus first, and its button must not move from under the finger.
        onBlur={() => {
          down.current = setTimeout(() => setTyping(false), 300);
        }}
        onKeyDown={(e) => {
          if (e.code !== 'Escape' && !isFunctionKey(e.code))
            e.stopPropagation(); /* typing a code must not press the game's keys; Esc still cancels */
        }}
      />
      <Button type="submit">Join</Button>
    </form>
  );
}

/** The way out of the room. While a fight is on, or between two, it has to be held, as there is no way back into the match. */
const LeaveButton = ({ g, className }: GameProps & { className: string }) => (
  <HoldButton
    g={g}
    action="hangUp"
    atOnce={g.state === 'playing' || g.state === 'between' ? undefined : g.acts.hangUp}
    id="btn-leave"
    className={className}
  >
    Leave
  </HoldButton>
);

/** The online status on the menu, in the place of the button to play online and as high. Always as wide, so that the tabs stay where they are as the ping changes. */
const MenuNetInfo = ({ g }: GameProps) =>
  !g.online || g.online.closed ? null : (
    <div
      id="net-info"
      className="flex h-10.5 short:h-9 w-58 shrink-0 items-center gap-2 rounded-md border border-line bg-space/65 pr-1.5 pl-2.5 phone:h-8.5 phone:w-54 phone:gap-1.5 phone:pr-1 phone:pl-2"
    >
      <div className="min-w-0 flex-1 text-xs leading-tight whitespace-nowrap select-text phone:text-2xs phone:leading-tight">
        <div className="truncate">{roomText(g.online)}</div>{' '}
        <div className="min-h-[1lh] truncate tabular-nums opacity-75">{connectionText(g.online)}</div>
      </div>
      <LeaveButton g={g} className="shrink-0 px-2 py-0.5 text-xs" />
    </div>
  );

/**
 * The online status line, on every screen but the menu. While you fly by touch it is only the ping: a stray thumb on Leave would end the match for
 * both players, and the pause screen has that button. So has the screen between two fights, which comes up under the thumbs.
 */
function NetInfo({ g, flying }: GameProps & { flying: boolean }) {
  if (!g.online) return null;
  const { rtt } = g.online;
  if (flying)
    return rtt == null ? null : (
      <Float id="net-info" at="bottom" className="border-line bg-space/65 px-2.5 py-1 text-xs">
        {pingText(rtt)}
      </Float>
    );
  return (
    // One line if it fits between the screen's edge and the buttons in the corner, so that they and Leave never overlap.
    <Float
      id="net-info"
      at="bottom"
      className="flex w-max max-w-[calc(100*var(--vw)-22rem)] max-[620px]:max-w-[calc(100*var(--vw)-15rem)] items-center gap-2 border-line bg-space/65 py-1 pr-1.5 pl-2.5 text-xs"
    >
      <span className="select-text">{netInfoText(g.online)}</span>{' '}
      {!(g.touchUi && g.overlay === 'gauntlet' && !g.spectating) && (
        <LeaveButton g={g} className="px-2 py-0.5 text-xs" />
      )}
    </Float>
  );
}

// ---------------------------------------------------------------- sound

/** Milliseconds to wait for the click of a press that has lifted. */
const CLICK_WAIT = 400;

/**
 * Whether a press is on, or its click is still to come, that began while sound waited for one. It can let sound start before it lifts. The label of SoundToggle, and so its size and the place of the gear beside
 * it, stays until the press is over, or a click on either lands on whatever is behind where it was.
 */
function usePressedWhileLocked(g: Game, box: RefObject<HTMLDivElement | null>) {
  const state = useState(false),
    [, setPressed] = state;
  useEffect(() => {
    const press = ({ pointerId, target }: PointerEvent) => {
      if (g.sound.status !== 'locked' || !box.current!.parentElement!.contains(target as Node)) return;
      setPressed(true);
      const until = new AbortController();
      const lifted = () => {
        until.abort();
        setTimeout(() => setPressed(false), CLICK_WAIT); // (the click comes just after the finger lifts, if it comes at all)
      };
      whenLifted(pointerId, lifted, until.signal); // (a thumb resting elsewhere may lift first)
    };
    window.addEventListener('pointerdown', press, true); // (first of all, before it lets sound start)
    return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  return state;
}

/** Whether a tap has opened the volume slider in the box. A press anywhere else closes it, and so does a fight. */
function useOpenedByTap(box: RefObject<HTMLDivElement | null>, fighting: boolean) {
  const state = useState(false),
    [tapped, setTapped] = state;
  useEffect(() => {
    if (fighting) setTapped(false);
  }, [fighting]);
  useEffect(() => {
    if (!tapped) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);
  return state;
}

/** What the sound button says beside its icon. */
function soundLabel(g: Game, shown: Game['sound']['status'], muteKey: string): string {
  // (Beside a replay and the highlights without its key, whose name can be long: the title has it.)
  if (shown === 'muted') return `Muted${g.replayed ? '' : muteKey}`;
  if (shown === 'locked') return g.touchUi ? 'Tap for sound' : 'Press any key for sound';
  return '';
}

/** In which windows the words beside the gear have no room, and only a screen reader has them. */
function noRoomBesideGear(g: Game, shown: Game['sound']['status']): string {
  if (shown === 'muted' && g.overlay === 'replay' && !g.online /* (there the bar is above these) */)
    return 'max-[620px]:sr-only min-[800px]:max-[1279px]:sr-only'; // or the gear is over the replay's Back, once its bar is beside them
  if (shown === 'locked' && !g.touchUi) return 'max-[900px]:sr-only'; // or, online, the gear is over Leave
  return 'max-[620px]:sr-only'; // (the smallest phones and windows)
}

/** Crossed out while muted, its waves faint until sound may play. */
const SpeakerIcon = ({ status }: { status: Game['sound']['status'] }) => (
  <svg
    className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path className="fill-current" d="M4 9h4l5-4v14l-5-4H4z" />
    {status === 'muted' ? (
      <path d="M16 9l6 6M22 9l-6 6" />
    ) : (
      <path className={status === 'locked' ? 'opacity-35' : ''} d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
    )}
  </svg>
);

/**
 * Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. Its volume slider shows above it
 * while the mouse is over it. By touch, once sound is on, the first tap opens the slider and the next one mutes, except
 * in a fight, where the fire buttons are over that corner: there a tap mutes, and the slider waits for a pause.
 */
function SoundToggle({ g, short }: GameProps & { short: boolean }) {
  const st = g.sound.status;
  const key = g.acts.nameFor(g.acts.mute),
    muteKey = key ? ` (${key})` : '';
  const box = useRef<HTMLDivElement>(null),
    [pressed, setPressed] = usePressedWhileLocked(g, box);
  const inFight = () => g.touchPlayer() !== null && !g.onlinePaused,
    [tapped, setTapped] = useOpenedByTap(box, inFight());
  const shown = pressed && st === 'on' ? 'locked' : st;
  // The press or key that first lets the browser play sound does only that: by the time it is a click, sound is on, and it would mute it again.
  const unlocking = useRef(false);
  const locked = () => g.sound.status === 'locked'; // (asked at the press: sound may be on before the button is drawn again)
  const click = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const byKey = e.detail === 0;
    g.sound.unlock();
    setPressed(false);
    if (unlocking.current) {
      if (!byKey) unlocking.current = false;
      return;
    } // (a held key clicks again and again)
    if (g.touchUi && !tapped && !inFight()) {
      setTapped(true);
      return;
    }
    if (g.sound.ready || g.sound.muted) g.sound.toggleMute();
  };
  return (
    <div ref={box} className="group relative">
      <Button
        id="sound-toggle"
        title={st === 'muted' ? `Sound is muted: click to unmute${muteKey}` : `Click to mute${muteKey}`}
        className={cx(
          'flex items-center gap-1.5 bg-space/65 px-2.5 py-[5px] text-xs',
          st === 'muted' && 'border-danger text-muted',
          st === 'locked' && 'motion-safe:animate-nudge text-gold',
        )}
        onPointerDown={() => {
          unlocking.current = locked();
        }}
        onClick={click}
        onKeyDown={(e) => {
          if (!e.repeat) unlocking.current = locked();
        }}
      >
        <SpeakerIcon status={st} />
        <span
          className={cx(
            g.online &&
              g.touchUi &&
              shown === 'locked' &&
              'max-[760px]:sr-only' /* nor beside the online status line */,
            short && noRoomBesideGear(g, shown),
          )}
        >
          {soundLabel(g, shown, muteKey)}
        </span>
      </Button>
      {/* The gap below it is padding, so the mouse can cross to it without leaving. */}
      {/* (Enter presses nothing on a slider, so on the pause screen it is the menu's: to go on, not to quit.) */}
      <div
        id="volume"
        onFocus={() => {
          if (!g.spectating) highlight(g, 0);
        }}
        className={cx(
          'absolute right-0 bottom-full pb-1.5 group-hover:visible group-focus-within:visible',
          !tapped && 'invisible',
        )}
      >
        <div className="rounded-md border border-edge bg-space/90 px-2.5 py-1">
          <VolumeSlider g={g} />
        </div>
      </div>
    </div>
  );
}
