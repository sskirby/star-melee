// The menus, overlays and HUD frame, as React components.
//
// The Game (main.ts) owns all the state. Whenever it changes something the
// player can see, it calls ui.render(), which draws the whole UI again from
// that state; React works out which parts of the page actually changed. So
// there is no "build this screen" + "update this screen" pair to keep in step,
// and text is always escaped.
//
// Two things stay outside React on purpose: what changes every frame, which
// Game.updateHud writes directly (the HUD bars, and what dims the HUD's
// ability labels and dims or hides the touch controls), and the config editor (editor.ts).

import { useLayoutEffect, useRef, useState, useEffect, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { isFunctionKey, isTextBox } from './input.ts';
import { keyLabel } from './key-letters.ts';
import { scoreText, teamScore } from './teams.ts';
import { matchesIn } from './tally.ts';
import { CoopBetween, coopNews, coopResult, pickedNews, PlayersSwitch } from './coop-ui.tsx';
import { DailySwitch, deletingNews, GauntletBetween, GauntletPanel, gauntletNews, gauntletResult, RunLine, RunScore, runScoreNews, sendingNews, TodaysRun, todaysNews, unsentNews } from './gauntlet-ui.tsx';
import { ArkBar, HoldClock, CampaignOver, campaignNews, CampaignPanel, campaignResult, CampaignScreen, keptCampaignNews } from './campaign-ui.tsx';
import { isAgainstComputer } from './modes.ts';
import { roasts } from './roast.ts';
import { cardRows, energyPrice, SLOTS } from './abilities/index.ts';
import { Fleets, meleeResult, OpenSeats, Pilots, rematchCrowdNote, SeatHead, seatName, ShipsLeft, SidesSwitch, sidesOfHud, TeamMark } from './melee-ui.tsx';
import { CAMPAIGN_INTRO, coopHelp, DAILY_HELP, gauntletHelp, HAZARDS_HELP, HowToPlay } from './how-to-play.tsx';
import { nameBoxInUse, PlayerNameBox } from './player-name-box.tsx';
import { RotateNote, TouchControls } from './touch-ui.tsx';
import { pickedCardSide, pickedCardTop, placeShipTip, placeTipLeft, ROOM_FOR_CARDS, scrollToShow } from './ui-layout.ts';
import { canGoFullScreen, goFullScreen, homeScreenSteps } from './screen.ts';
import { settings } from './settings.ts';
import { KeysPage } from './keys-ui.tsx';
import { FrameRate, SettingsGear, SettingsPage, VolumeSlider } from './settings-ui.tsx';
import { HAZARD_LEVELS } from './hazard-level.ts';
import { SKILLS, SKILL_NAMES } from './skill.ts';
import { isFilter, RANDOM_SHIP, SHIP_SORTS } from './picks.ts';
import { TEAM_NAMES, TEAMS } from './sides.ts';
import type { Fleet } from './fleets.ts';
import type { Game } from './main.ts';
import type { TakeOver } from './modes/campaign.ts';
import { MODES, type Mode } from './modes.ts';
import type { OnlineSession } from './online.ts';
import type { TweakStore } from './tweaks.ts';
import { clock, listed, short } from './util.ts';
import type { Ability, Color, PlayerKeys, ShipConfig, Slot } from './types.ts';
import {
  Badge, BAR_BUTTON, Button, Card, CardList, cx, Detail, Float, Hint, HoldButton, Logo, Note, Overlay, Panel, playerColor, Role, SheetBox, Slider, Sub, SwitchButton, SwitchRow, TextInput, Title, useKeysTakeFocus,
} from './ui-kit.tsx';

/** What mountUi gives the game. */
export interface Ui { render(): void }

type GameProps = { g: Game };
type PlayerProps = { g: Game; i: number };

/** What draws into the page's #ui now: the game's UI, or the "could not start" screen in its place. */
let mounted: Root | null = null;

/** Draw the UI for this game into `container`. Call render() after any change to the game's state. */
export function mountUi(container: HTMLElement, game: Game): Ui {
  // React hands an error thrown while drawing to `onUncaughtError`, after taking the UI down, rather than throwing it
  // on to whoever asked for the drawing. render() does that instead, so that an error at startup is seen as one.
  let drawing = false;
  let thrown: { err: unknown } | null = null;
  const root = mounted = createRoot(container, { onUncaughtError: (err) => { if (drawing) thrown ??= { err }; else reportError(err); } });
  const draw = () => {
    drawing = true;
    try { flushSync(() => root.render(<App g={game} />)); } finally { drawing = false; }
    if (thrown) { const { err } = thrown; thrown = null; throw err; }
  };
  const onButton = (e: Event) => !!(e.target as Element | null)?.closest?.('button');
  // Enter presses the button that Tab moved to, but once: held down, it would go on to press what the next screen puts there.
  container.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.repeat && onButton(e)) e.preventDefault(); });
  // The mouse never gives a button the focus (and takes it from where it was), or Enter and Space would press that button again.
  container.addEventListener('mousedown', (e) => { if (onButton(e)) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); } });
  // Screens give a button the focus for the keyboard, and browsers ring it even after a tap or a click. styles.css leaves
  // the ring out while a pointer was used last. A touch screen starts that way: no key has been pressed yet.
  const page = document.documentElement;
  if (window.matchMedia('(pointer: coarse)').matches) page.dataset.pointer = 'touch';
  window.addEventListener('pointerdown', (e) => { page.dataset.pointer = e.pointerType; }, true);
  // A phone's keyboard on the screen sends keys too, to a text box. Only Tab from one says there is a real keyboard.
  const onScreen = (e: KeyboardEvent) => e.key !== 'Tab' && isTextBox(e.target) && ['touch', 'pen'].includes(page.dataset.pointer ?? '');
  window.addEventListener('keydown', (e) => { if (!onScreen(e)) delete page.dataset.pointer; }, true);
  // Once the "could not start" screen has taken over, whatever the game still does draws nothing.
  return { render: () => { if (mounted === root) draw(); } };
}

/** The "could not start" screen (or "the game stopped"), for when there is no game to show. It takes the place of a menu that is already up. */
export function renderFatal(container: HTMLElement, { title, message, store, reload, onReload, onNoTweaks, onReset }: { title: string; message: string; store: TweakStore | null; reload: string; onReload: () => void; onNoTweaks: () => void; onReset: () => void }): void {
  // The game's keys mean nothing here, and would keep Enter from pressing a button.
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => e.stopImmediatePropagation(), { capture: true });
  mounted?.unmount();
  const root = mounted = createRoot(container);
  flushSync(() => root.render((
    <Overlay id="fatal">
      <div role="alert" className="flex flex-col items-center gap-3.5">
        <Title>{title}</Title>
        <pre className="max-w-[80vw] rounded-md border border-danger bg-fatal p-3.5 whitespace-pre-wrap">{message}</pre>
      </div>
      {store && (
        <div className="flex flex-col items-center gap-2">
          <p>Your saved config tweaks may be the cause.</p>
          <Button id="btn-fatal-notweaks" big onClick={onNoTweaks}>Start without tweaks</Button>
          <Button id="btn-fatal-reset" onClick={onReset}>Delete all tweaks</Button>
        </div>)}
      <Button id="btn-fatal-reload" big={!store} onClick={onReload}>{reload}</Button>
    </Overlay>)));
}

// ---------------------------------------------------------------- the whole UI

/** Everything on the screen but the 3D view and the config editor. (Exported for the unit tests, which read its words: test/bare-game.ts.) */
export function App({ g }: GameProps) {
  const ov = g.overlay;
  const hud = !(ov === 'over' && !g.world) && ov !== 'menu' && ov !== 'online' && ov !== 'tweaks' && ov !== 'campaign';
  // A button left with the focus as a fight starts (Leave, the sound button) would take Enter and Space from the players, and the volume slider their arrow keys.
  const { fighting } = g;
  useLayoutEffect(() => { const el = document.activeElement; if (fighting && (el instanceof HTMLButtonElement || el instanceof HTMLInputElement)) el.blur(); }, [fighting]);
  const touchP = g.touchUi ? g.touchPlayer() : null, flying = touchP !== null && !g.onlinePaused;
  const paused = ov === 'pause' || g.onlinePaused, gear = g.maySidePage;
  return (
    <>
      <Announcer g={g} />
      {/* (Behind the config editor, which covers it all, neither Tab nor a screen reader gets to any of it: online, Leave is still there.) */}
      <div className="contents" inert={ov === 'tweaks' && !!g.editor}>
        <Hud g={g} hidden={!hud} low={paused} />
        {g.practice.on && ov === null && <PracticeBar g={g} />}
        {hud && ov === null && (g.shown?.holdOut || !!g.shown?.convoys.length || !!g.shown?.hulks.length || g.shown?.ships.some((s) => s.cfg.flagship) || typeof g.shown?.leaving === 'number') && <HoldClock g={g} />}
        {(g.campaign.mayAskArk || g.campaign.mayRetreat) && ov === null && <ArkBar g={g} />}
        {/* (They would lie over the pause menu, the result and the settings.) */}
        {((ov === null && !g.onlinePaused) || (ov === 'replay' && !g.sidePage)) && <EdgePointers g={g} />}
        {ov === null && g.campaign.takeOvers.length > 0 && <TakingOver g={g} />}
        {ov === null && g.countdown && <StartCountdown g={g} />}
        {g.sidePage ? <SidePages g={g} wait={paused && g.netWaiting() && <NetWait g={g} row className="bottom-0" />} /> : <Screen g={g} paused={paused} />}
        {g.online && !g.online.closed && ov !== 'online' && <NetInfo g={g} flying={flying} />}
        {/* (While paused it has its place on that screen.) */}
        {g.netWaiting() && !g.onlinePaused && <NetWait g={g} leave={flying} className="pointer-events-none top-[40%] z-20 phone:top-18" />}
        {g.toastText && (
          <Float id="toast" at="top" className={cx('flex max-w-[560px] items-center gap-3 border-danger bg-toast px-3.5 py-2', ov === 'menu' && (g.online ? 'phone:top-auto phone:bottom-26' : 'phone:top-auto phone:bottom-14') /* clear of the switches */,
                                                               ov === null && g.touchUi && (g.campaign.mayAskArk || g.campaign.mayRetreat) && 'phone:top-22' /* under the ark's buttons */,
                                                               // While a room code is typed its box is at the top: the toast keeps out of the way, as long as the box is up.
                                                               '[body:has(#join-code[data-typing])_&]:top-auto [body:has(#join-code[data-typing])_&]:bottom-3')}>
            <span className="whitespace-pre-line">{g.toastText}</span>
            {g.toastAction && <Button id="btn-toast-action" className="shrink-0" onClick={g.toastAction.run}>{g.toastAction.label}</Button>}
          </Float>)}
        <div data-keep-clear className="absolute right-3 bottom-3 z-5 flex items-end gap-1.5">
          {gear && <SettingsGear g={g} />}
          {g.sound.status !== 'off' && <SoundToggle g={g} short={gear} />}
        </div>
        <ShipCards g={g} />
        {flying && <TouchControls key={touchP} g={g} p={touchP} />}
        {(ov ? ov === 'replay' : !g.onlinePaused) && <FrameRate className="fixed top-16 left-1/2 z-30 -translate-x-1/2" />}
      </div>
      {/* (It lies over the editor too, and has to stop a finger there.) */}
      <RotateNote />
    </>
  );
}

/** Says which ship a player who lost theirs gets, and then that they fly it. (Below the clock and the frame rate, between the ships' boxes. At the bottom above the clock where there is no room between them, or the ark's buttons are at the top. Said by the Announcer.) */
const TakingOver = ({ g }: GameProps) => (
  <div id="taking-over" className={cx('pointer-events-none absolute left-1/2 z-10 flex -translate-x-1/2 flex-col gap-1.5', g.touchUi ? 'bottom-14 phone:top-24 phone:bottom-auto' : 'top-24 max-[760px]:top-auto max-[760px]:bottom-40')}>
    {g.campaign.takeOvers.map((t) => (
      <div key={t.player} data-keep-clear className="w-max max-w-[max(10rem,calc(100vw-36rem))] self-center phone:max-w-[calc(100vw-22rem)] rounded-md border border-(--pc) bg-space/80 px-3.5 py-1.5 text-center font-semibold phone:text-sm" style={playerColor(g.colors[t.seat])}>
        {takeOverText(g, t)}
      </div>))}
  </div>);
function takeOverText(g: Game, { player, seat, until }: TakeOver): string {
  const { name } = g.world!.ships[seat].cfg, who = g.playersHere().length > 1 ? `Player ${player + 1}` : null;
  return until === null ? `Get ready: ${who ? `${who} takes` : 'you take'} over the ${name}` : `${who ? `${who} flies` : 'You fly'} the ${name} now`;
}

/** How a number of the countdown looks. */
const LAUNCHED_NUMBER = 'absolute -translate-1/2 bg-linear-to-b from-white from-20% via-[color-mix(in_srgb,var(--pc),white_45%)] via-55% to-(--pc) to-85% bg-clip-text font-black whitespace-nowrap text-transparent phone:top-[40%]';

/** Where its middle comes to rest, and its size: in the middle of the screen, or for two at one keyboard one on each side, below their cards even if both are on the left. */
const LAUNCHED_ALONE = 'top-[max(40%,min(285px,83%))] left-1/2 text-[min(230px,18vw,30vh)]/none';
const LAUNCHED_PAIR = ['left-[35%]', 'left-[65%]'].map((left) => `top-[max(40%,min(330px,83%))] ${left} text-[min(180px,13vw,30vh)]/none`);

/**
 * 3, 2, 1, Go! over the arena as a fight begins or goes on after a pause, for each player here, in their colour, or once for whoever only watches. (Out of the way of fingers, and not
 * for the Announcer. Below the HUD's cards in a small window.)
 */
function StartCountdown({ g }: GameProps) {
  const own = g.playersHere(), [one, two] = own.map((p) => g.launchSpot(p));
  if (one && two && one.x - two.x > Math.min(window.innerWidth, window.innerHeight) / 8) own.reverse(); // (each on the side of their ship; one above the other, player 1 is on the left)
  return <div id="countdown" aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">{!own.length && <Launch g={g} p={null} at={LAUNCHED_ALONE} />}{own.map((p, k) => <Launch key={p} g={g} p={p} at={own.length > 1 ? LAUNCHED_PAIR[k] : LAUNCHED_ALONE} />)}</div>;
}

/**
 * One player's numbers: each shoots out of their ship, along a beam and with a trail, and fades out where it stops (`at`). With Go! a wave
 * spreads from the ship. With reduced motion, until the ship has been drawn, or for nobody's ship (null), they are only there.
 */
function Launch({ g, p, at }: GameProps & { p: number | null; at: string }) {
  const { countdown: text } = g, box = useRef<HTMLDivElement>(null), number = useRef<HTMLSpanElement>(null);
  const spot = p === null ? null : g.launchSpot(p), launched = !!spot;
  useLayoutEffect(() => {
    if (!spot || !box.current || !number.current) return;
    const { offsetLeft, offsetTop } = number.current; // (where its middle comes to rest, wherever its animation has it)
    const dx = spot.x - offsetLeft, dy = spot.y - offsetTop;
    const vars = { '--x': `${spot.x}px`, '--y': `${spot.y}px`, '--dx': `${dx}px`, '--dy': `${dy}px`, '--far': `${Math.hypot(dx, dy)}px`, '--turn': `${Math.atan2(-dy, -dx)}rad` };
    for (const [name, value] of Object.entries(vars)) box.current.style.setProperty(name, value);
  }, [text, launched]); // (from where the ship is as the number appears)
  const go = text === 'Go!';
  return (
    <div data-launch={p} ref={box} className="absolute inset-0" style={playerColor(p === null ? 'white' : g.colors[p])}>
      <div key={`${text}${launched}`} className="contents">
        {launched && <>
          <div className={cx('absolute top-(--y) left-(--x) -translate-1/2 rounded-full border-[color-mix(in_srgb,var(--pc),white_40%)] opacity-0 shadow-[0_0_18px_var(--pc),inset_0_0_18px_var(--pc)]',
                             go ? 'size-[200vmax] border-6 motion-safe:animate-launch-wave' : 'size-65 border-4 motion-safe:animate-launch-ring')} />
          <div className="absolute top-(--y) left-(--x) h-[min(190px,18vw)] w-(--far) origin-left -translate-y-1/2 bg-linear-to-r from-[color-mix(in_srgb,var(--pc),white_40%)] to-transparent opacity-0 [clip-path:polygon(0_50%,100%_0,100%_100%)] motion-safe:animate-launch-beam" />
          {[1, 2, 3, 4, 5, 6].map((n) => <div key={n} data-text={text} className={cx(LAUNCHED_NUMBER, at, 'opacity-0 before:content-[attr(data-text)] motion-safe:animate-launch-ghost')} style={{ animationDelay: `${n * 18}ms` }} />)}
        </>}
        <span ref={number} className={cx(LAUNCHED_NUMBER, at, 'drop-shadow-[0_0_14px_var(--pc)]', launched && 'launched', launched && (go ? 'motion-safe:animate-launch-go' : 'motion-safe:animate-launch'))}>{text}</span>
      </div>
    </div>);
}

/** What is up over the arena, if anything is. */
function Screen({ g, paused }: GameProps & { paused: boolean }) {
  const BetweenFights = g.coop.run ? CoopBetween : GauntletBetween;
  if (paused) return <><Pause g={g} /><HowToPlayButton g={g} /></>;
  switch (g.overlay) {
    case 'menu': return <Menu g={g} />;
    case 'over': return <Over g={g} />;
    case 'replay': return <ReplayBar g={g} />;
    case 'stopped': return <Stopped g={g} />;
    case 'between': return <Between g={g} />;
    case 'gauntlet': return <BetweenFights g={g} roasts={<Roasts g={g} />} leave={<LeaveRun g={g} />} />;
    case 'campaign': return <CampaignScreen g={g} />;
    case 'online': return <Online g={g} />;
    case 'tweaks': return g.editor ? null : <LoadingEditor g={g} />;
    default: return null;
  }
}

/**
 * What a screen reader reads out as it changes: messages, results, and on the menu each player's pick and, online,
 * whether they are ready. It is always on the page, out of sight, as text that arrives along with its box often goes unread.
 * Text that goes away isn't read, nor text that is the same as before. Leave countdowns out, or every second is read.
 */
function Announcer({ g }: GameProps) {
  const result = g.overlay === 'over' || g.overlay === 'between' || g.overlay === 'gauntlet';
  const lines: Record<string, string | null | undefined> = {
    toast: g.toastText,
    'taking over': g.overlay === null ? g.campaign.takeOvers.map((t) => `${takeOverText(g, t)}.`).join(' ') : '',
    ...waitNews(g),
    screen: screenNews(g),
    tally: g.overlay === 'over' || g.overlay === 'replay' /* or it is read again afterwards */ ? (g.gauntlet.run || g.coop.run ? runScoreNews(g) : tallyNews(g)) : '',
    sending: g.overlay === 'over' || g.overlay === 'replay' ? sendingNews(g) : '',
    unsent: unsentNews(g),
    deleting: g.overlay === 'menu' && g.mode === 'gauntlet' && !g.coop.isPicked ? deletingNews(g) : '',
    picked: g.overlay === 'gauntlet' ? pickedNews(g) : '',
    roasts: result ? roastLines(g).join(' ') : '',
    next: g.overlay === 'between' && !g.parted ? `Next: ${nextShips(g).join(' vs ')}.` : '',
    note: noteNews(g),
    hint: g.overlay === 'between' || g.overlay === 'gauntlet' ? leaveHintNote(g) : g.overlay === 'online' ? watchersNote(g) : '',
  };
  if (g.overlay === 'menu' && g.mode === 'campaign') lines.kept = keptCampaignNews(g);
  else if (g.overlay === 'menu') g.picks.forEach((_, i) => { if (g.mode !== 'gauntlet' || !i || g.coop.isPicked) { lines[`player ${i}`] = pickNews(g, i); lines[`row ${i}`] = rowNews(g, i); } });
  if (g.overlay === 'menu' && g.inTeams) g.fleets.forEach((_, side) => { lines[`team ${side}`] = teamNews(g, side); });
  // (Not atomic: only the line that changed is read, not all of them.)
  return <div id="announcer" role="status" aria-atomic="false" className="sr-only">{Object.entries(lines).map(([key, line]) => <p key={key}>{line}</p>)}</div>;
}

/** Player i's column of the menu, in a few words. An online opponent's pick only once they are ready, not every ship they scroll past. */
function pickNews(g: Game, i: number): string {
  if (g.mode === 'gauntlet' && g.gauntlet.today) return todaysNews(g);
  const pick = g.picks[i], o = g.online, theirs = !!o && (o.watching || i !== o.me);
  if (g.inTeams) return `${seatName(g, i)}: ${[pick.side !== undefined && TEAM_NAMES[pick.side].toLowerCase(), !pick.human && `skill ${SKILL_NAMES[pick.skill]}`, theirs && pick.away && 'switched away', pick.ready && 'ready'].filter(Boolean).join(', ')}.`;
  if (theirs && o.waiting && i === 1) return 'Player 2: nobody yet.'; // the guest left
  const kept = theirs ? [] : g.keptOf(pick);
  const picked = g.withTeams ? `${pick.budget} points, ${pick.team.map((id, at) => `${g.ship(id).name}${kept.includes(at) ? ' (kept)' : ''}`).join(', ')}` : pick.ship === RANDOM_SHIP ? 'Random' : g.shipById(pick.ship)?.name;
  return `${theirs ? o.nameOf(i) : `${g.mode === 'melee' && !pick.human ? 'Computer' : 'Player'} ${i + 1}`}: ${[
    theirs && pick.human && !pick.ready ? 'choosing' : picked,
    o ? !pick.human && `skill ${SKILL_NAMES[pick.skill]}` : g.practising && i === 1 ? 'target' : pick.human || g.mode === 'gauntlet' ? 'human' : `computer (${SKILL_NAMES[pick.skill]})`,
    theirs && !o.watching && (g.mode === 'melee' ? pick.away : o.theirAway) && 'switched away',
    pick.ready && 'ready',
  ].filter(Boolean).join(', ')}.`;
}

/** A team's ships in a melee between two, in a few words. */
function teamNews(g: Game, side: number): string {
  const fleet = g.fleets[side], kept = g.keptOf(fleet);
  return `${TEAM_NAMES[side]}: ${fleet.budget} points, ${fleet.team.map((id, at) => `${g.shipById(id)?.name}${kept.includes(at) ? ' (kept)' : ''}`).join(', ')}.`;
}

/** Where player i's keys are in the team picker, as they move. */
function rowNews(g: Game, i: number): string {
  const pick = g.picks[i], row = g.teamRow(pick);
  if (!g.withTeams || g.touchUi || pick.row === undefined || (g.online && i !== g.online.me)) return '';
  return `Player ${i + 1} is on ${row ? g.ship(g.fleetOf(i).team[row - 1]).name : 'the budget'}.`;
}

/** Why an online match stands still, once it is more than a hiccup, that this can end it, and the box to leave from. */
function waitNews(g: Game): { wait: string; end: string; box: string } {
  const o = g.online, lost = whoIsLost(g);
  const waiting = g.netWaiting() && !!o && (o.longStalled || !!lost);
  const said = g.onlinePaused && !lost && pauseNote(g).startsWith(waitReason(g)); // by the pause's own words
  return {
    wait: waiting && !said ? waitReason(g) : '',
    end: waiting && o.givesUpIn != null ? g.spectating ? 'You leave the game if this takes too long.' : 'The match ends if this takes too long.' : '',
    box: g.waitMenu ? 'Keep waiting, or leave the online game?' : '',
  };
}

/** What the screen that is up says first. */
function screenNews(g: Game): string {
  if (g.practice.on && g.overlay === null) return `You fly the ${g.flownBy(0)?.name}.`;
  if (g.sidePage) return { settings: 'Settings.', keys: `Keys. ${g.keyNote}`, howToPlay: 'How to play.' }[g.sidePage];
  if (g.overlay === 'pause' || g.onlinePaused) return `Paused. ${whoIsLost(g) ? '' /* waitNews says so */ : pauseNote(g)}`;
  if (g.overlay === 'stopped') return `${stoppedTitle(g)}. ${partedNote(g)}`;
  if (g.overlay === 'tweaks' && !g.editor) return LOADING_EDITOR;
  if (g.overlay === 'online') return g.lobby.code ? `Your room code: ${g.lobby.code}` : '';
  if (g.overlay === 'gauntlet') return g.coop.run ? coopNews(g) : gauntletNews(g);
  if (g.overlay === 'campaign') return campaignNews(g);
  const r = g.overlay === 'over' ? matchResult(g) : g.overlay === 'between' ? betweenResult(g) : null;
  return r ? `${r.title}${/\W$/.test(r.title) ? '' : '.'} ${r.sub}` : '';
}

/** The line under it that comes and goes. */
function noteNews(g: Game): string {
  // (A guest being taken back into a fight goes through every step of joining again and again: it is told once.)
  if (g.overlay === 'online') return g.lobby.back && !g.lobby.error ? g.lobby.back.why : g.lobby.status;
  if (g.overlay === 'menu') return g.online && g.editor?.saving ? LOADING_TWEAKS : g.spectating ? watchingNote(g) : '';
  if (g.overlay === 'over' || g.overlay === 'replay') return g.parted ? partedNote(g) : rematchNote(g);
  if (g.overlay === 'between') return g.parted ? partedNote(g) : betweenNote(g);
  if (g.overlay === 'gauntlet') return g.parted ? partedNote(g) : runNote(g);
  return '';
}

/** Who else has the game out of sight, if anyone, as the start of a sentence. */
function whoIsAway(g: Game): string | null {
  const o = g.online;
  if (o?.absent || o?.awaited) return null; // worse than that: whoIsLost
  if (o?.inMelee) return o.theirAway ? o.opponent : null; // (the host: for the others the computer flies)
  if (!o?.watching) return o?.theirAway ? o.opponent : null;
  return o.away.includes(true) ? o.nameOf(o.away.indexOf(true)) : null;
}

/** What to say of a guest who was lost in the middle of the match, if they are still awaited. `short`: where a phone has one line for it. */
function whoIsLost(g: Game, short?: boolean): string | null {
  const o = g.online;
  if (o?.awaited === 'back') return `${o.opponent} is coming back...`;
  if (o?.awaited && o.noWayBack) return o.noWayBack;
  const who = o?.absent ? o.nameOf(1) : o?.awaited ? o.opponent : null;
  return who && `${who} lost connection${short ? '' : '. Waiting for them to come back...'}`;
}

/** Why the match stands still. `short`: see whoIsLost. */
const waitReason = (g: Game, short?: boolean): string =>
  whoIsLost(g, short) ?? (whoIsAway(g) ? `${whoIsAway(g)} switched away` : g.spectating ? 'Waiting for the host...' : g.online?.melee ? `Waiting for ${listed(g.online.lock!.unheard.map((i) => g.online!.nameOf(i))) || 'the others'}...` : `Waiting for ${g.online?.names[g.online.across] || (g.mode === 'melee' ? 'the host' : g.online?.otherIs)}...`);

/** Gauntlets, with the other player gone: this one flies on with a computer in their place. */
const CarryOn = ({ g, ...props }: GameProps & { className?: string; big?: boolean }) => (
  g.online?.mayCarryOn ? <Button id="btn-carry-on" {...props} onClick={() => g.online?.carryOn()}>Carry on with a computer wingman {g.enterCarriesOn && <Shortcut g={g}>Enter</Shortcut>}</Button> : null);

/** What giving up on the other player comes to. */
const stopWaiting = (g: Game): string => (g.coop.run ? 'End the run' : 'Stop waiting');

/**
 * The match stands still for want of the other side's keys: why, how long until we give up on them, and the host's
 * way to do so now. `row`: the last two side by side, in fewer words. `leave`: with a button to leave. Esc makes it a box with a way to leave (Game.waitMenu).
 */
const NetWait = ({ g, className, row, leave }: GameProps & { className: string; row?: boolean; leave?: boolean }) => (
  <div id="net-wait" className={cx('absolute left-1/2 flex w-max max-w-[96vw] -translate-x-1/2 flex-col items-center gap-2 text-center text-2xl font-bold text-gold [text-shadow:0_0_10px_#000]',
                                   g.waitMenu && 'rounded-md border border-edge bg-space/90 px-6 py-4', className)}>
    {/* (Paused, this stands where the pause's own note was, so it also says why Resume is off.) */}
    {waitReason(g, row)}
    {row && g.online?.theirAway && !g.spectating && <div className="text-base font-normal">You can go on once they are back.</div>}
    <div className={cx('flex items-center gap-x-3 gap-y-2', !row && (leave ? 'flex-wrap justify-center' : 'flex-col'))}>
      {g.online?.givesUpIn != null && <div id="net-wait-left" className={cx('text-lg', leave && 'basis-full')}>{g.spectating ? 'Leaving' : row ? 'Ending' : 'Ending the match'} in {g.online.givesUpIn}</div>}
      {!g.waitMenu && !g.sidePage && <CarryOn g={g} className="pointer-events-auto text-base font-normal" />}
      {g.online?.mayStopWaiting && <HoldButton g={g} action="stopWaiting" hotkey={g.sidePage ? undefined /* there Esc goes back */ : 'Esc'} id="btn-stop-waiting" className="pointer-events-auto text-base font-normal">{stopWaiting(g)}</HoldButton>}
      {/* No pause gets through to an opponent gone quiet, so by touch this is the way out. Not at a mere hiccup: a thumb may be coming down there. */}
      {leave && !g.waitMenu /* which has its own */ && g.online?.longStalled && <Button id="btn-wait-leave" className="pointer-events-auto text-base font-normal" onClick={() => g.leaveOnline()}>Leave</Button>}
    </div>
    {g.waitMenu && (
      <div className="pointer-events-auto flex flex-wrap justify-center gap-3 text-base font-normal">
        <Button id="btn-keep-waiting" selected={g.pauseChoice === 0} onClick={() => g.toggleWaitMenu()}>Keep waiting <Shortcut g={g}>Esc</Shortcut></Button>
        <Button id="btn-wait-leave" selected={g.pauseChoice === 1} onClick={() => g.quitMatch()}>Leave online game</Button>
      </div>)}
  </div>);

/** What Game.sidePage says. `wait`: as SidePage takes it. */
const SidePages = ({ g, wait }: GameProps & { wait?: ReactNode }) =>
  (g.sidePage === 'settings' ? <SettingsPage g={g} wait={wait} /> : g.sidePage === 'keys' ? <KeysPage g={g} wait={wait} /> : <HowToPlay g={g} wait={wait} />);

/** Leave online play, or go back to the menu offline: what Quit means on every screen. */
const offlineOnline = <T,>(g: Game, offline: T, online: T): T => (g.online && !g.online.alone ? online : offline);

// ---------------------------------------------------------------- menu

const LOADING_TWEAKS = 'Loading your saved tweaks. No match can start until they have loaded.';

/** What a spectator in the picker can do. */
const watchingNote = (g: Game): string => `You're watching this game. ${g.mode === 'melee' ? 'You play as soon as there is a free seat.' : g.online?.waiting
  ? 'The other player left: take their place, or stay and watch whoever does.'
  : 'The match starts when both players are ready.'}`;

function Menu({ g }: GameProps) {
  const team = g.withTeams, melee = g.mode === 'melee', gauntlet = g.mode === 'gauntlet', campaign = g.mode === 'campaign';
  const note = tweaksNote(g);
  return (
    <Overlay id="menu" dim="dark" bar={!!g.online} dense>
      <HowToPlayButton g={g} />
      {/* On a phone the name, the switches and the full-screen button share one row, beside the How to play button. */}
      <div className="contents phone:flex phone:w-full phone:shrink-0 phone:items-center phone:justify-center phone:gap-3 phone:max-[850px]:gap-2 phone:pr-2 phone:pl-13 phone:max-[660px]:[&_button]:text-xs">
        <Logo />
        <div className="flex max-w-[96vw] flex-wrap items-center justify-center gap-x-10 gap-y-2 max-[1436px]:gap-x-4 phone:flex-nowrap phone:gap-x-3 phone:max-[740px]:gap-x-2">
          {/* (Narrower, and without the hint, where the window has only just room for the picked ships' cards.) */}
          <div id="mode-tabs" className={cx('flex items-center [--pc:var(--color-gold)] max-[481px]:w-auto max-[481px]:text-xs max-[481px]:[&>button]:px-1.5 phone:w-auto phone:[&>button]:px-2 phone:max-[850px]:[&>button]:px-1.5 phone:max-[740px]:[&>button]:px-1', g.touchUi ? 'w-108' : 'w-108 min-[1436px]:w-128 min-[960px]:max-[1110px]:w-92 min-[960px]:max-[1110px]:[&>button]:px-2' /* room for the key hint */)}>
            {g.modes.map((mode) => (
              <SwitchButton key={mode} pressed={g.mode === mode} disabled={!g.mayPickMode} onClick={() => g.setMode(mode)}>{MODE_NAMES[mode]}</SwitchButton>))}
            <span className="ml-2.5 text-xs whitespace-nowrap opacity-60 empty:[display:none] max-[1436px]:[display:none]">{g.modeKey && !g.touchUi && g.mayPickMode ? `${keyLabel(g.modeKey)} switches` : ''}</span>
          </div>
          {/* (Each fight of the gauntlet has its own hazards. The picker keeps its room there, so the tabs stay under the finger.) */}
          <div className="grid items-center [&>*]:col-start-1 [&>*]:row-start-1"><HazardPicker g={g} />{gauntlet && !g.touchOnly && !g.online && <PlayersSwitch g={g} />}</div>
        </div>
        <FullScreenButton g={g} className="absolute top-3 right-3 phone:static" />
      </div>
      {/* Fixed heights here and for what is under it, whatever the mode, so the menu doesn't jump when the mode or budget changes. In a window too short for it all, only what scrolls in there gives way: the ship lists, and the campaign's box. */}
      {/* No online match starts until the host's save is done (OnlineSession.maybeStart): say so, as it can take a while on a slow connection. */}
      {g.online && g.editor?.saving
        ? <p className="saving m-0 h-14 w-[760px] max-w-[96vw] shrink-0 text-center text-sm font-bold text-gold short:lg:h-10 short:lg:w-[960px] phone:h-auto">{LOADING_TWEAKS}</p>
        : melee
        ? (
          // (The switch is beside the words where there is no room for it above them. Above them it starts at the top, so it stays put however many lines they take.)
          <div className="flex h-14 w-[960px] max-w-[96vw] shrink-0 items-center justify-center gap-x-5 gap-y-1 narrow:flex-col narrow:justify-start narrow:gap-0 short:lg:h-10 min-[1000px]:not-short:flex-col min-[1000px]:not-short:justify-start phone:h-auto">
            <SidesSwitch g={g} />
            <p className="intro m-0 text-center text-sm opacity-75 max-[1000px]:text-xs narrow:leading-[14px] phone:[display:none]">{g.twoTeams
              ? 'One fleet of random ships for each team. Whoever loses a ship flies the next one in the list. The last team with ships left wins.'
              : 'Everyone for themselves, each with random ships that fit their budget. When one is lost, the next comes in through a gate. The last with ships left wins.'}</p>
          </div>)
        : <p className={cx('intro m-0 w-[760px] max-w-[96vw] shrink-0 text-center text-sm opacity-75 narrow:text-xs narrow:leading-[14px] phone:[display:none] h-14 short:lg:h-10', gauntlet ? 'min-[960px]:max-w-[calc(100vw-338px)]' /* between the picked ships' cards, the tall ones of which reach up beside it */ : 'short:lg:w-[960px]')}>{team
        ? 'Each player gets a random team of ships whose balance scores fit their budget. Keep the ships you like, and New team redraws the rest. The winner of each duel stays in, with the crew it has left, and faces the other team\'s next ship.'
        : campaign ? CAMPAIGN_INTRO
        : g.coop.isPicked ? coopHelp(g.config.gauntlet.fights.length)
        : gauntlet ? g.gauntlet.today ? DAILY_HELP : gauntletHelp(g.config.gauntlet.fights.length)
        : g.practising ? 'Try out a ship on a target that never shoots back. A new one comes for each that you destroy.'
        : 'One ship each, one fight. Each player picks a ship; the number on each ship is its balance score.'}</p>}
      <div id="players" className={cx('flex max-w-[96vw] gap-7 narrow:gap-3 min-[960px]:max-[1435px]:gap-3 phone:min-h-(--phone-least)! phone:w-full phone:max-w-none phone:flex-1 phone:gap-2 phone:px-2', melee && 'max-[1435px]:gap-3 max-[900px]:overflow-x-auto' /* four don\'t fit a small phone or window */)} style={{ height: pickerHeight(g), minHeight: pickerHeight(g, 'min(46vh, 180px)'), '--phone-least': leastPhonePickerHeight(g) } as CSSProperties}>{melee
        ? <>{g.inTeams ? g.fleets.map((_, side) => <SideColumn key={side} g={g} side={side} />) : g.picks.map((_, i) => <SeatColumn key={i} g={g} i={i} />)}<OpenSeats g={g} /></>
        : campaign ? <CampaignPanel g={g} />
        : g.picks.map((_, i) => (gauntlet && i && !g.coop.isPicked ? <GauntletPanel key="gauntlet" g={g} /> : <PlayerColumn key={i} g={g} i={i} />))}</div>
      {/* On a phone the buttons are always at the bottom, with the notes to their left and as much room for the gear and the sound button to their right. */}
      {/* (In a narrow window there is no room beside those, so they stay above them.) */}
      <div id="menu-bar" className={cx('flex shrink-0 flex-col items-center gap-3.5 phone:sticky phone:bottom-0 phone:z-1 phone:bg-veil/90 phone:grid phone:w-full phone:grid-cols-[1fr_auto_1fr] phone:gap-3 phone:px-3', !g.touchUi && !g.online && 'max-[1040px]:pb-8 phone:pb-0!' /* (a phone with a keyboard) */)}>
        <div className="flex items-center gap-3 phone:col-start-2">
          {!g.spectating && <Button id="btn-fight" big className={cx(BAR_BUTTON, 'max-[481px]:px-4 aria-disabled:opacity-50')} aria-disabled={(gauntlet && g.gauntlet.today && !g.gauntlet.todaysShips) || (campaign && g.campaign.unfit) || undefined} onClick={() => g.startMatch()}><SteadyLabel g={g} widest={offlineOnline(g, 'Continue', 'Not ready')}>{offlineOnline(g, campaign ? g.campaign.unfit || (g.campaign.kept && !g.campaign.kept.state.over) ? 'Continue' : 'Set off' : 'Fight!', g.online && g.picks[g.online.me]?.ready ? 'Not ready' : 'Ready!')}</SteadyLabel></Button>}
          <TakeSeat g={g} className={BAR_BUTTON} />
          {!g.online && <Button id="btn-online" className="phone:py-2" onClick={() => g.lobby.open()}>Play online</Button>}
          {/* Online, the host's tweaks are everyone's: only the host changes them. A phone has no room for the editor. */}
          {(!g.online || g.online.me === 0) && <Button id="btn-tweaks" className="phone:[display:none]" onClick={() => g.openEditor()}>Tweak config</Button>}
        </div>
        <div className="contents phone:col-start-1 phone:row-start-1 phone:block phone:text-2xs phone:leading-tight">
          {note && (
            <Note id="tweaks-note" className="opacity-90 phone:min-h-0">{note}
              {/* Tweaks saved on a phone need a way back out. */}
              {!!g.tweaks.saved && (!g.online || g.online.me === 0) && <Button id="btn-tweaks-saved" className="ml-1.5 px-2 py-0.5 [display:none] phone:[display:inline-block]" onClick={() => g.openEditor()}>Change</Button>}
            </Note>)}
          {/* (A phone has room for one of the two, or the bar would grow over the lists.) */}
          <div className={cx('contents', note && 'phone:[display:none]')}>
            {g.homeHint && !g.online
              ? <HomeScreenHint g={g} />
              : g.spectating
              ? <Hint className="spectating">{watchingNote(g)}</Hint>
              : g.online?.me === 0 && !melee && g.online.watcherCount > 0
              ? <Hint className="to-melee">Someone is watching. In a Melee, up to four can play at once.</Hint>
              : g.online
              ? <Hint>{!g.touchUi ? 'Online: pick with either set of keys' : team ? 'Online: keep the ships you like' : 'Online: tap your ship'}, then press ready. {melee ? 'The match starts when everyone is.' : 'The match starts when you both are.'}</Hint>
              : g.touchUi
              ? <Hint className={cx('hint main', campaign && 'invisible' /* it holds the room */)}>{team ? 'Tap a ship to see its stats. Keep the ones you like, and New team redraws the rest.' : gauntlet && g.gauntlet.today ? 'Tap a ship to see its stats.' : 'Tap a ship to pick it and see its stats.'}</Hint>
              : null}
          </div>
        </div>
      </div>
    </Overlay>);
}

/** What the big button says, and its key, with the room of the `widest` it can say (but on a phone), so that the buttons beside it stay where they are. */
const SteadyLabel = ({ g, widest, children }: GameProps & { widest: string; children: ReactNode }) => (
  <span data-widest={g.touchUi ? widest : `${widest} (Enter)`} className={cx('inline-grid justify-items-center whitespace-nowrap after:invisible after:h-0 after:content-[attr(data-widest)] phone:after:[display:none]', !g.touchUi && 'after:text-lg' /* (between the size of the words and that of the key) */)}>
    <span>{children} <Shortcut g={g}>Enter</Shortcut></span>
  </span>);

/** For a spectator, once a player has left: play in their place. */
const TakeSeat = ({ g, className }: GameProps & { className?: string }) => (g.spectating && g.online?.waiting
  ? <Button id="btn-take-seat" big className={className} onClick={() => g.online?.askForSeat()}>Take Player 2's place</Button>
  : null);

/** In the menu's top left corner, and pointed out to someone who has never been here. Where the corner has little room, as on a phone, it is a question mark. */
const HowToPlayButton = ({ g }: GameProps) => (
  <Button id="btn-how" className={cx('absolute top-3 left-3 phone:top-1.5 phone:left-2 phone:w-9 phone:px-0', g.newHere && 'border-gold text-gold motion-safe:animate-nudge')} onClick={() => g.openSidePage('howToPlay')}>
    {g.newHere && <span className="max-[860px]:[display:none] phone:[display:none]">New here? </span>}
    <span className="max-[700px]:sr-only phone:sr-only">How to play</span><span aria-hidden="true" className="[display:none] max-[700px]:inline phone:inline">?</span>
  </Button>);

/** By touch, while the page could be full screen and isn't: a button for it. `children`: words beside its icon. */
const FullScreenButton = ({ g, className, children }: GameProps & { className?: string; children?: ReactNode }) => (g.touchUi && canGoFullScreen()
  ? (
    <Button className={cx('btn-fullscreen flex shrink-0 items-center gap-2 px-2', className)} aria-label="Full screen" title="Full screen" onClick={goFullScreen}>
      <svg className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
      </svg>
      {children}
    </Button>)
  : null);

/** An iPhone has no full-screen button, so say how to get it, until the player closes this. */
const HomeScreenHint = ({ g }: GameProps) => (g.homeHint
  ? (
    <p className="home-hint m-0 flex items-center gap-1.5 text-gold phone:max-[680px]:max-w-64" /* clear of the sound button */>
      <span>For full screen: {homeScreenSteps()}</span>
      <Button aria-label="Close this hint" className="shrink-0 border-transparent bg-transparent px-2.5" onClick={() => g.closeHomeHint()}>✕</Button>
    </p>)
  : null);

/** How many hazards the arena has: low, normal or high (game.json hazardMultipliers). */
const HazardPicker = ({ g }: GameProps) => (
  <SwitchRow id="hazard-level" label="Hazards" title={HAZARDS_HELP} className={cx('w-80 phone:w-auto phone:gap-2 phone:max-[900px]:[&>span]:[display:none]', !g.touchUi && 'min-[960px]:max-[1110px]:w-52 min-[960px]:max-[1110px]:[&>span]:[display:none]', isAgainstComputer(g.mode) && 'invisible')}>
    {HAZARD_LEVELS.map((level) => (
      <SwitchButton key={level} data-level={level} pressed={g.hazardLevel === level} disabled={!g.maySetHazards}
                    onClick={() => g.setHazardLevel(level)}>{level[0].toUpperCase() + level.slice(1)}</SwitchButton>))}
  </SwitchRow>);

const MODE_NAMES: Readonly<Record<Mode, ReactNode>> = { duel: 'Duel', team: <>Team<span className="phone:max-[830px]:[display:none]"> battle</span></>, melee: 'Melee', gauntlet: 'Gauntlet', campaign: 'Campaign' };

function tweaksNote(g: Game): string {
  const { tweaked, tweaksOff, saved } = g.tweaks;
  const o = g.online;
  if (o?.hostTweaks) return 'Playing with the host\'s config tweaks for this game.';
  if (o && o.me !== 0 && g.config.game !== g.ownConfig.game) return 'Playing with the host\'s config (no tweaks).';
  if (tweaksOff && saved) return 'Your config tweaks are off for this visit.';
  if (tweaked) return `Playing with your config tweaks (${tweaked} file${tweaked === 1 ? '' : 's'}).`;
  return '';
}

/** (A lone ' or ; is easy to miss, so signs have a box.) */
const Key = ({ code }: { code: string }) => { const name = keyLabel(code); return <b className={cx(/^[!-/:-@[-`]$/.test(name) && 'rounded-sm border border-edge px-1')}>{name}</b>; };

/** A button's keyboard shortcut, "(Enter)". Not on a touch screen, where there are no keys. */
const Shortcut = ({ g, children }: GameProps & { children: ReactNode }) => (g.touchUi ? null : <small>({children})</small>);

/** One player's column of the picker: human or computer (or for player 2 a target to practise on), then a ship (duel) or a budget and team (team battle). */
function PlayerColumn({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const o = g.online;
  const mine = !o || i === o.me;
  const gauntlet = g.mode === 'gauntlet', coop = g.coop.isPicked, target = g.practising && i === 1, human = pick.human || gauntlet;
  const keys = 'm-0 mb-2 text-xs';
  return (
    <Panel color={g.colors[i]} data-player={i} className={cx('player flex w-[380px] flex-col px-3.5 py-3 narrow:min-w-0 narrow:px-2.5 phone:min-w-0 phone:flex-1 phone:px-2.5 phone:py-1.5', !g.touchUi && 'min-[960px]:max-[1110px]:w-[calc(50vw-175px)]' /* room for the cards; in both modes, so that switching moves nothing */, pick.ready && 'shadow-[0_0_24px_-6px_var(--pc)]')}>
      {/* On a phone these share a row. On one too narrow for that the skill has its own, which goes to the list while a person plays. */}
      <div className="phone:mb-1.5 phone:flex phone:shrink-0 phone:flex-wrap phone:items-center phone:gap-x-2 phone:gap-y-1">
        {/* Online your name goes beside it, in no more height than it takes offline. (A long name is cut short, rather than what is said of its player, which is less beside the READY tag.) */}
        <div className={cx('flex gap-2', o && 'w-0 min-w-full' /* so that no name makes the column wider */, o && !o.watching ? 'mb-1 h-8 items-center phone:mb-0' : cx('mb-2', !o && 'phone:contents'), o && pick.ready && 'pr-[88px]' /* the READY tag */)}>
          <h2 className={cx('m-0 flex min-w-0 text-lg whitespace-pre text-(--pc) phone:text-sm', o && 'max-[800px]:text-sm', mine && 'shrink-0')}><span className="name truncate">{gauntlet && !coop ? 'Your ship' : mine ? `Player ${i + 1}` : o.nameOf(i)}</span><span className="shrink-0">{!o || o.watching ? '' : mine ? (pick.ready ? '' : ' (you)') : o.theirAway ? (pick.ready ? ' (away)' : ' (online, switched away)') : ' (online)'}</span></h2>
          {o && mine && <PlayerNameBox g={g} id="picker-name" className="h-full min-w-0 flex-1 py-0" />}
        </div>
        {!o && (
          <>
            {/* (Two in the gauntlet have nothing to switch: their lists take the room.) */}
            {!coop && <div className="mb-1.5 flex narrow:[&>button]:px-1 max-[481px]:[&>button]:px-0! narrow:text-xs max-[481px]:text-2xs! phone:mb-0 phone:flex-1 phone:text-xs phone:[&>button]:px-2">
              {gauntlet ? <DailySwitch g={g} /> : (
                <>
                  <SwitchButton pressed={pick.human} onClick={() => g.setHuman(i, true)}>Human</SwitchButton>
                  <SwitchButton pressed={!pick.human && !target} onClick={() => g.setHuman(i, false)}>Computer</SwitchButton>
                  {i === 1 && g.mode === 'duel' && <SwitchButton pressed={target} onClick={() => g.setTarget()}>Target</SwitchButton>}
                </>)}
            </div>}
            {!g.touchUi && (
              // Every line that can stand here is in this one place, so that its height never changes, however long the names of the keys.
              <div className={cx(keys, 'grid opacity-80 phone:basis-full')}>
                {g.config.controls.players.flatMap((_, p) => [...MODES, 'budget' as const].map((at) => (
                  <p key={`${p} ${at}`} className="col-start-1 row-start-1 m-0" style={{ visibility: p === i && at === (g.mode === 'team' && !g.teamRow(pick) ? 'budget' : g.mode) ? 'visible' : 'hidden' }}><PickerKeys g={g} i={p} at={at} /></p>)))}
              </div>)}
          </>)}
        {/* (Out of sight for a person or a target, to hold the room, so that switching to the computer moves nothing.) */}
        {!coop && <div className={cx('grid items-center phone:flex-1 phone:max-[800px]:basis-full', g.touchUi && (human || target || o) && 'phone:max-[800px]:[display:none]')}>
          {!o && <SkillPicker g={g} i={i} hidden={human || target} />}
        </div>}
      </div>
      {o && <ReadyTag shown={!!pick.ready} />}
      {g.mode === 'team' ? <OwnTeam g={g} i={i} /> : gauntlet && g.gauntlet.today ? <TodaysRun g={g} className={LIST_HEIGHT} /> : <ShipList g={g} i={i} />}
    </Panel>);
}

/** One player of a melee: who they are, what their team may cost and their ships. Your own is wider, as it has more to press. */
function SeatColumn({ g, i }: PlayerProps) {
  const pick = g.picks[i], mine = g.mayKeep(i);
  return (
    <Panel color={g.colors[i]} data-player={i} className={cx('player seat flex flex-col px-3 py-3 phone:px-2 phone:py-1.5', mine ? 'flex-[1.35] min-w-[230px] phone:min-w-[200px]' : 'flex-1 min-w-[190px] phone:min-w-[160px]', pick.ready && 'shadow-[0_0_24px_-6px_var(--pc)]')}>
      <SeatHead g={g} i={i} skill={<SkillPicker g={g} i={i} hidden={false} bare />} keys={!g.touchUi && <PickerKeys g={g} i={i} at={g.teamRow(pick) ? 'melee' : 'budget'} />} />
      <ReadyTag shown={!!pick.ready} />
      <OwnTeam g={g} i={i} />
    </Panel>);
}

/** One team of a melee: who is in it, and the ships they take turns to fly. */
function SideColumn({ g, side }: GameProps & { side: number }) {
  const here = g.crowd.flatMap((p, i) => (p.side === side ? [i] : [])), byKeys = g.touchUi ? [] : here.filter((i) => (g.online ? i === g.online.me : g.crowd[i].human));
  return (
    <Panel color={g.config.game.render.teamColors[TEAMS[side]][0]} data-side={side} className="team-side flex w-[480px] min-w-[270px] flex-1 flex-col px-3.5 py-3 phone:min-w-[220px] phone:px-2 phone:py-1.5">
      <div className="mb-2 flex shrink-0 flex-col gap-1.5 phone:mb-1 phone:gap-1">
        <h2 className="m-0 flex items-center gap-2 text-lg text-(--pc) phone:text-sm"><TeamMark side={side} />{TEAM_NAMES[side]}</h2>
        <Pilots g={g} side={side} />
        {!g.online && byKeys.map((i) => <p key={i} className="keys m-0 text-xs opacity-75">{byKeys.length > 1 && `Player ${i + 1}: `}<PickerKeys g={g} i={i} at={g.teamRow(g.crowd[i]) ? 'melee' : 'budget'} /></p>)}
      </div>
      <TeamPick g={g} fleet={g.fleets[side]} rows={byKeys.map((i) => g.teamRow(g.crowd[i]))} narrow budgets={g.mayBudgetTeams} draws={g.mayDraw(side)} keeps={g.mayKeepIn(side)} brief
                onStep={(dir) => g.stepSideBudget(side, dir)} onDraw={() => g.redrawSide(side)} onKeep={(at) => g.toggleKeepIn(side, at)}
                label={(at) => (here[at] === undefined ? <span className="opacity-60">Next {at - here.length + 1}</span> : <span style={{ color: g.colors[here[at]] }}>{g.online?.me === here[at] ? <>You<span className="phone:[display:none]"> start in</span></> : <>{seatName(g, here[at])}<span className="phone:[display:none]"> starts in</span></>}</span>)} />
    </Panel>);
}

/** Player i's own team, in a team battle or a melee without teams. */
function OwnTeam({ g, i }: PlayerProps) {
  const melee = g.mode === 'melee', keeps = g.mayKeep(i);
  return (
    <TeamPick g={g} fleet={g.picks[i]} rows={keeps && !g.touchUi ? [g.teamRow(g.picks[i])] : []} narrow={melee} budgets={g.mayBudget(i) || !melee} draws={g.mayPick(i) || !melee} keeps={keeps} brief={melee && !keeps}
              onStep={(dir) => g.stepBudget(i, dir)} onDraw={() => g.reroll(i)} onKeep={(at) => g.toggleKeep(i, at)} />);
}

/** How well the computer flies for player i: easy, normal or hard (src/skill.ts). */
const SkillPicker = ({ g, i, hidden, bare }: PlayerProps & { hidden: boolean; bare?: boolean }) => (
  <div className={cx('skill col-start-1 row-start-1 flex items-center gap-2.5', bare ? 'min-w-0 flex-1' : 'mb-2 phone:mb-0')} style={{ visibility: hidden ? 'hidden' : 'visible' }}>
    {!bare && <span className="text-xs opacity-75 phone:[display:none]">Skill</span>}
    <div className={cx('flex flex-1', bare ? 'min-w-0 [&>button]:min-w-0 [&>button]:flex-auto [&>button]:px-0.5 phone:text-2xs phone:[&>button]:py-0.5' : 'narrow:[&>button]:px-1 phone:text-xs phone:[&>button]:px-2', !g.touchUi && 'text-xs [&>button]:py-0.5')}>
      {SKILLS.map((skill) => (
        <SwitchButton key={skill} data-skill={skill} pressed={g.picks[i].skill === skill} onClick={() => g.setSkill(i, skill)}>{SKILL_NAMES[skill]}</SwitchButton>))}
    </div>
  </div>);

/** What player i's keys do in their column of the picker, in this mode, or on the budget of a team battle. */
function PickerKeys({ g, i, at }: PlayerProps & { at: Mode | 'budget' }) {
  const k = g.config.controls.players[i], down = k.down ?? k.right;
  const teams = at === 'team' || at === 'melee';
  if (at === 'gauntlet' && g.gauntlet.today) return <><Key code={k.secondary} /> to pick a ship of your own</>;
  return (
    <>
      {teams || at === 'budget'
        // (Enter starts the match, whoever fires with it.)
        ? <><Key code={k.thrust} />{k.down && <>/<Key code={k.down} /></>} move · {teams && !g.keys.isEnter(k.primary) && <><Key code={k.primary} /> keep · </>}<Key code={k.left} />/<Key code={k.right} /> {teams ? 'new team' : 'budget'}</>
        : <>Pick: <Key code={k.thrust} /> up, <Key code={down} /> down</>}
      {g.inTeams && <> · <Key code={k.secondary} /> other team</>}
      {/* (Two in the gauntlet have no use for that key, but the line stays as high.) */}
      {g.mode !== 'melee' && <span className={cx(g.coop.isPicked && 'invisible')}> · <Key code={k.secondary} /> {at === 'gauntlet' ? 'today\'s run' : at === 'duel' && i === 1 && g.picks[0].human ? 'human/CPU/target' : 'human/CPU'}</span>}
    </>);
}

/** Online, pops up in the corner of a player's column once they're ready. */
function ReadyTag({ shown }: { shown: boolean }) {
  return (
    <div aria-hidden={!shown} className={cx('ready-tag pointer-events-none absolute top-3 right-3.5 phone:top-1 rounded-sm bg-(--pc) px-2.5 py-0.5 font-extrabold tracking-[2px] text-black transition-all duration-150',
                       shown ? 'scale-100 opacity-100' : 'scale-80 opacity-0')}>
      READY
    </div>);
}

/** A column's ship list or team: it fills what the rows over it leave of the picker's height (pickerHeight). */
const LIST_HEIGHT = 'min-h-0 flex-1';

/**
 * How high the picker is: the same in every mode. `list` is what that leaves in a duel for a ship list, with the row over it (filter and sort).
 * In a short window it gives way down to a `list` of 180 px, so that the buttons under it stay on screen. In a window shorter still the menu scrolls.
 */
function pickerHeight(g: Game, list = '46vh'): string {
  const rest = 61 + (g.online ? 0 : 39 /* Human / Computer */ + (g.touchUi ? 42 /* Skill */ : 56 /* a line about the keys, and Skill */));
  return `calc(${list} + ${rest}px)`;
}

/** Is the window wide enough for the picked ships' cards beside the columns (ShipCards)? (On a phone the columns take the whole width: `phone` in styles.css.) */
const roomQuery = window.matchMedia(`(min-width: ${ROOM_FOR_CARDS}px) and (not ((pointer: coarse) and (max-height: 500px)))`);
const useRoomForCards = () => useSyncExternalStore(
  (changed) => { roomQuery.addEventListener('change', changed); return () => roomQuery.removeEventListener('change', changed); },
  () => roomQuery.matches, () => roomQuery.matches);

/** On a phone, whose lists take what is left: enough for the switches and two cards (and the lines about the keys). */
const leastPhonePickerHeight = (g: Game): string => `${160 + (g.touchUi ? 0 : 90)}px`;

/** The duel picker: a filter box and the ways to sort, over the ships. All but the biggest phones, with no height to spare, show the ships alone. */
function ShipList({ g, i }: PlayerProps) {
  const pick = g.picks[i];
  const mine = !g.online || i === g.online.me;
  const ids = g.duelChoices(pick);
  const selected = useRef<HTMLLIElement>(null);
  const ships = useRef<HTMLUListElement>(null);
  const showFirst = () => { if (ships.current) ships.current.scrollTop = 0; };
  const drawn = useRef<string | null>(null);
  // Shows the picked ship by scrolling its list alone, so the menu opens at its top and a tap doesn't move it.
  // With the keys, the menu scrolls too if it has to: in a short window the card may be below the edge.
  // With a filter on, the first ship found shows instead, as that is the one Enter picks, unless the pick has just moved.
  useLayoutEffect(() => {
    if (isFilter(pick.filter) && (drawn.current === null || drawn.current === pick.ship)) { drawn.current = pick.ship; showFirst(); return; }
    const card = selected.current, list = ships.current;
    if (card && list) list.scrollTop += scrollToShow(card.getBoundingClientRect(), list.getBoundingClientRect());
    if (drawn.current !== null && drawn.current !== pick.ship && mine && !g.touchUi) card?.scrollIntoView({ block: 'nearest' });
    drawn.current = pick.ship;
  }, [pick.ship, pick.sort, pick.filter]);
  return (
    <div className={cx('flex flex-col gap-2', LIST_HEIGHT)}>
      {/* (A tablet's keyboard can leave the page as low as a phone's. Then the row must not go while someone uses it, or it takes the box away, or moves the list under a tap: most tablets are wider than 960 px, and the rest keep it for a box in use.) */}
      <div className={cx('find-row flex items-center gap-2', !isFilter(pick.filter) && 'phone:max-[960px]:not-focus-within:[display:none]')}>
        <TextInput type="search" className="find w-0 flex-1 py-[3px] narrow:px-1.5" placeholder="Find a ship" aria-label={`Find a ship for player ${i + 1}`}
                   autoComplete="off" spellCheck="false" maxLength={40} value={pick.filter} onFocus={() => { if (isFilter(pick.filter)) showFirst(); }}
                   onChange={(e) => g.setFilter(i, e.target.value)} onKeyDown={(e) => filterKey(g, i, e)} />
        <span className="text-xs opacity-75 max-[700px]:hidden">Sort</span>
        <div className="sort flex text-xs [&>button]:px-2 [&>button]:py-1 narrow:[&>button]:px-1.5">
          {SHIP_SORTS.map((sort) => (
            <SwitchButton key={sort} data-sort={sort} pressed={pick.sort === sort} onClick={() => g.setSort(i, sort)}>{sort[0].toUpperCase() + sort.slice(1)}</SwitchButton>))}
        </div>
      </div>
      <CardList ref={ships} className="ships min-h-0 flex-1">
        {ids.map((id) => {
          const sel = id === pick.ship;
          const s = id === RANDOM_SHIP ? null : g.shipById(id);
          return (
            <Card key={id} ref={sel ? selected : null} data-id={id} data-tip-ship={s?.id} selected={sel}
                  className={mine ? 'cursor-pointer' : ''} onClick={() => g.choose(i, id)}>
              {s ? <ShipCard s={s} /> : <RandomCard run={g.mode === 'gauntlet'} />}
            </Card>);
        })}
        {!ids.length && <li className="none px-2.5 py-2 text-sm opacity-70">No ship's name, role or abilities match.</li>}
      </CardList>
    </div>);
}

/** Typing in a filter box presses none of the game's keys. Enter picks the first ship found, and Esc shows them all again; both leave the box. */
function filterKey(g: Game, i: number, e: ReactKeyboardEvent<HTMLInputElement>) {
  if (isFunctionKey(e.code)) return;
  e.stopPropagation();
  // (229: Safari's Enter that accepts what an input method composed.)
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || (e.key !== 'Enter' && e.key !== 'Escape')) return;
  e.preventDefault();
  if (e.key === 'Enter') g.chooseFiltered(i); else g.setFilter(i, '');
  e.currentTarget.blur();
}

/** Words left out in the windows where a player's column is narrow. */
const ROOMY = 'max-[800px]:[display:none] min-[960px]:max-[1110px]:[display:none]';

/** A line of words of which only those show that there is room for, whole: the others wrap to a second line, out of sight. */
const RoomLine = ({ words }: { words: string[] }) => (
  <span className="room-line flex h-4 flex-wrap overflow-hidden leading-4 whitespace-pre"><span className="h-4 w-0" /* (or the first would never wrap) */ />{words.map((w) => <span key={w} className="word">{w}</span>)}</span>);

interface TeamPickProps {
  fleet: Fleet;
  /** Those that the keys of players at this screen are on: 0 the budget, 1 the first ship, ... */
  rows: number[];
  /** With little room: everything is smaller. `brief`: a line for each ship. */
  narrow: boolean;
  brief: boolean;
  /** What of it is this browser's to change. */
  budgets: boolean;
  draws: boolean;
  keeps: boolean;
  onStep: (dir: 1 | -1) => void;
  onDraw: () => void;
  onKeep: (at: number) => void;
  /** Something to say before a ship's name. */
  label?: (at: number) => ReactNode;
}

/** A budget, and the random ships drawn for it. */
function TeamPick({ g, fleet, rows, narrow: melee, brief, budgets, draws, keeps: mine, onStep, onDraw, onKeep, label }: GameProps & TeamPickProps) {
  const n = fleet.team.length, kept = mine ? g.keptOf(fleet) : [];
  const ships = useRef<HTMLUListElement>(null);
  // As in ShipList: the list scrolls to the row, and once the keys move the menu does too, if it has to.
  const budget = useRef<HTMLDivElement>(null), drawn = useRef(rows);
  useLayoutEffect(() => {
    const moved = rows.find((row, k) => row !== drawn.current[k]), at = ships.current?.children[(moved ?? rows[0]) - 1]; // (of two partners' rows, the one that moved)
    if (at) ships.current!.scrollTop += scrollToShow(at.getBoundingClientRect(), ships.current!.getBoundingClientRect());
    if (moved !== undefined) (at ?? budget.current)?.scrollIntoView({ block: 'nearest' });
    drawn.current = rows;
  }, [String(rows)]);
  return (
    <div className={cx('flex flex-col gap-2', LIST_HEIGHT)}>
      <div ref={budget} className={cx('budget flex items-center gap-2 rounded-md outline-offset-2 phone:gap-1.5', rows.includes(0) && 'on outline-2 outline-focus', melee ? 'phone:gap-1' : 'max-[700px]:gap-1.5 narrow:gap-1! min-[960px]:max-[1110px]:gap-1.5')}>
        {budgets && <Button className={cx('phone:px-2.5', melee ? 'min-w-7 px-2 phone:min-w-7 phone:px-1.5!' : 'min-w-[34px] narrow:min-w-6 narrow:px-1.5 phone:min-w-8 min-[960px]:max-[1110px]:min-w-7 min-[960px]:max-[1110px]:px-2')} title="Smaller budget" onClick={() => onStep(-1)}>−</Button>}
        <span className={cx('val text-center phone:min-w-9 phone:text-xl font-extrabold text-(--pc)', melee ? 'min-w-9 text-2xl phone:min-w-8!' : 'min-w-14 text-3xl narrow:min-w-8 narrow:text-xl')}>{fleet.budget}</span>
        {budgets && <Button className={cx('phone:px-2.5', melee ? 'min-w-7 px-2 phone:min-w-7 phone:px-1.5!' : 'min-w-[34px] narrow:min-w-6 narrow:px-1.5 phone:min-w-8 min-[960px]:max-[1110px]:min-w-7 min-[960px]:max-[1110px]:px-2')} title="Bigger budget" onClick={() => onStep(1)}>+</Button>}
        <span className={cx('h-8 min-w-0 flex-1 text-xs opacity-70', melee && 'phone:[display:none]')}>
          <RoomLine words={[`${scoreText(teamScore(fleet.team, (id) => g.shipById(id)))} pts`, ...(melee ? [] : [' spent'])]} />
          <RoomLine words={[`${n} ship${n === 1 ? '' : 's'}`]} />
        </span>
        {draws && <Button className={cx('phone:px-2.5', melee ? 'ml-auto px-2.5 phone:px-1.5! phone:text-xs' : 'narrow:px-1.5 narrow:text-xs min-[960px]:max-[1110px]:px-2.5')} title={kept.length ? 'Draw new ships for those you don\'t keep' : 'Draw a new random team'} onClick={onDraw}>New<span className={melee ? '[display:none]' : ROOMY}> team</span></Button>}
      </div>
      <CardList ref={ships} className="team-list min-h-0 flex-1">
        {fleet.team.map((id, j) => (
          // (A finger's tap on the card opens its sheet, and a pen's, so only the button keeps the ship.)
          <Card key={j} data-tip-ship={id} selected={kept.includes(j)} aria-current={rows.includes(j + 1) || undefined}
                onClick={g.touchUi || !mine ? undefined : (e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'pen') onKeep(j); }}
                className={cx('relative', mine && !g.touchUi && 'cursor-pointer', rows.includes(j + 1) && 'on -outline-offset-2 outline-2 outline-focus')}>
            <ShipCard s={g.ship(id)} brief={brief} label={label?.(j)}>{mine && <KeepButton inline={brief} kept={kept.includes(j)} name={g.ship(id).name} onClick={() => onKeep(j)} />}</ShipCard>
          </Card>))}
      </CardList>
    </div>);
}

/** On a ship of your team: keep it when a new team is drawn. */
const KeepButton = ({ kept, name, inline, onClick }: { kept: boolean; name: string; inline: boolean; onClick: () => void }) => (
  <Button data-no-tip aria-pressed={kept} aria-label={`Keep ${name}`} onClick={(e) => { e.stopPropagation(); onClick(); }}
          className={cx('keep cursor-pointer rounded-sm border px-2 py-0 text-2xs leading-4 font-bold after:absolute after:-inset-x-2.5 after:-top-1.5 after:-bottom-2', inline ? 'relative flex-none' : 'absolute right-2.5 bottom-[7px] phone:bottom-1', kept ? 'border-(--pc) bg-(--pc) text-black' : 'border-edge bg-btn text-ink')}>
    {kept ? 'Kept' : 'Keep'}
  </Button>);

/** A ship's row in the duel picker and the team lists: the same card in both modes. `children`: something small at the end of its last line. */
const ShipCard = ({ s, brief, label, children }: { s: ShipConfig; brief?: boolean; label?: ReactNode; children?: ReactNode }) => (brief ? <CardHead name={s.name} role={s.role} score={s.score} label={label} brief>{children}</CardHead> :
  <>
    <CardHead name={s.name} role={s.role} score={s.score} />
    <Detail>Crew {s.crew} · Energy {s.energy.max} (+{s.energy.regenPerSecond}/s) · Turn {s.turnRate}°/s · Thrust {s.thrust}</Detail>
    <div className={children ? 'pr-14' : ''}><Detail>{s.primary?.name ?? '-'} · {s.secondary?.name ?? '-'}</Detail></div>
    {children}
  </>
);

/** The duel picker's Random card, shaped like a ship card. */
function RandomCard({ run }: { run: boolean }) {
  return (
    <>
      <CardHead name="Random" role="surprise me" score="?" />
      <Detail>{run ? 'A different ship is drawn for every run' : 'A different ship is drawn for every fight, rematches too'}</Detail>
      <Detail>? · ?</Detail>
    </>
  );
}

/** A card's first line: the name and role, and the balance score at the right. A long role wraps
 *  under the name; the score stays one line tall at the top, rather than stretching beside it. */
const CardHead = ({ name, role, score, label, brief, children }: { name: string; role?: string; score: number | string; label?: ReactNode; brief?: boolean; children?: ReactNode }) => (
  <div className="flex items-start justify-between gap-2">
    {label ? ( // (on one line: the role shows if there is room for all of it)
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="name min-w-0 font-semibold wrap-anywhere phone:text-xs"><span className="mr-2 text-xs phone:text-2xs">{label}</span>{name}</span>
        {role && <span className="flex h-lh min-w-0 flex-1 basis-0 flex-wrap items-baseline overflow-hidden whitespace-nowrap phone:[display:none]"><i aria-hidden="true">{'\u200b'}</i><Role>{role}</Role></span>}
      </span>)
    : <span className={cx('name min-w-0 font-semibold wrap-anywhere', brief && 'phone:text-xs')}>{name}{role && <span className={brief ? 'phone:[display:none]' : undefined}> <Role>{role}</Role></span>}</span>}
    {children}
    <Badge title="Balance score" className={cx('flex-none', typeof score === 'number' ? '' : 'opacity-70')}>{score}</Badge>
  </div>);

// ---------------------------------------------------------------- overlays

function Pause({ g }: GameProps) {
  const ships = g.world?.ships ?? [];
  // The ships show through the pause screen's dimming, so players can find theirs: the holes follow the window's size.
  const [, resized] = useState(0);
  useEffect(() => {
    const onResize = () => resized((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return (
    <Overlay id="pause" bar={!!g.online} clear={g.shown ? g.renderer.shipSpots(g.shown) : []}>
      {/* The menu in the middle, each fighting ship's full sheet beside it on its player's side; on a narrower screen (with room for a scrollbar) the sheets go side by side below it. */}
      <div className="flex max-w-full flex-wrap items-start justify-center gap-x-6 gap-y-3.5 px-3">
        <div className={cx('flex basis-full flex-col items-center gap-3.5', ships.length < 3 && 'xl:basis-auto')}>
          <PauseMenu g={g} />
        </div>
        {ships.map((s, i) => !s.onCall && (
          <SheetBox key={i} color={g.colors[i]} seeThrough className={cx('pause-ship', `p${i}`, 'text-left', ships.length < 3 ? 'w-[300px]' : 'w-[280px]', i === 0 && ships.length < 3 && 'xl:-order-1')}>
            <div className="mb-1 text-2xs font-bold tracking-wide text-(--pc) uppercase">{practiceName(g, i) || othersName(g, i) || `Player ${g.playerAt(i) + 1}`}{playerTag(g, i)}</div>
            <ShipSheet s={g.flownBy(i) ?? s.cfg} />
          </SheetBox>))}
      </div>
    </Overlay>);
}

/** Online: who paused the match, and why if they only looked away. */
function pauseNote(g: Game): string {
  const o = g.online, by = o?.pausedBy;
  if (!o?.lock || by === undefined) return '';
  const what = o.wentAway[by] ? 'switched away, so the game is paused.' : 'paused the game.';
  if (o.watching) return o.resumed ? `${o.nameOf(1)} is back. The game goes on once a player resumes it.` : `${o.nameOf(by)} ${what}`;
  if (o.theirAway) return `${o.opponent} switched away. You can go on once they are back.`;
  if (o.inMelee) return `${by === o.me ? 'You' : o.nameOf(by)} ${what} Any player can resume.`;
  if (o.resumed) return `${o.me === 0 ? `${o.opponent} is back.` : 'You are back in the fight.'} Either of you can resume.`;
  return `${by === o.me ? 'You' : o.opponent} ${what} Either of you can resume.`;
}

/** The pause screen's title and buttons. */
function PauseMenu({ g }: GameProps) {
  const players = g.config.controls.players;
  const keys = (codes: (string | undefined)[]) => codes.filter((c): c is string => !!c).map(keyLabel).join(' / ');
  const up = keys(players.map((k) => k.thrust)), down = keys(players.map((k) => k.down));
  const choose = (choice: number) => { if (g.pauseChoice !== choice) { g.pauseChoice = choice; g.render(); } };
  useKeysTakeFocus(g.steering.flatMap((k) => [k.thrust, k.down]));
  return (
    <>
      {/* A stalled match says so in place of these: it comes and goes, and must not move the buttons under anyone's finger. */}
      <div className="relative">
        <div className={cx('flex flex-col items-center gap-3.5', g.netWaiting() && 'invisible')}>
          <Title>Paused</Title>
          {pauseNote(g) && <Sub>{pauseNote(g)}</Sub>}
        </div>
        {g.netWaiting() && <NetWait g={g} row className="bottom-0" />}
      </div>
      {!g.spectating && <Button id="btn-resume" big className="disabled:opacity-50" disabled={g.online?.theirAway || !!g.online?.awaited /* not until they are back */} selected={g.pauseChoice === 0} onFocus={() => choose(0)} onClick={() => g.togglePause()}>Resume <Shortcut g={g}>Esc</Shortcut></Button>}
      {/* (The full-screen button goes once pressed, and must not bring Quit under the finger.) */}
      <div className={g.touchUi ? 'grid min-h-9.5 grid-cols-[1fr_auto_1fr] items-center gap-3' : 'flex gap-3'}>
        <Button id="btn-quit" className="col-start-2" selected={g.pauseChoice === 1} onFocus={() => choose(1)} onClick={() => g.quitMatch()}>{(g.gauntlet.run || g.coop.run) && offlineOnline(g, true, false) ? 'End the run' : g.campaign.run ? 'Leave the battle' : offlineOnline(g, 'Quit to menu', 'Leave online game')}</Button>
        <FullScreenButton g={g} className="whitespace-nowrap">Full screen</FullScreenButton>
      </div>
      <HomeScreenHint g={g} />
      {!g.spectating && !g.touchUi && <Hint>{up} and {down} choose, Enter confirms.</Hint>}
    </>);
}

/** The labels of the keys that do `action` for player i's ship. Online, either set of keys flies your own ship; offline, each player has their own. */
function keysFor(g: Game, i: number, action: keyof PlayerKeys): string[] {
  const { players } = g.config.controls;
  const codes = (g.online ? players : [players[g.playerAt(i)]]).map((k) => k[action]).filter((c): c is string => !!c);
  return [...new Set(codes)].map(keyLabel);
}

/** An ability's name, or which key it is on if it has none. */
const abilityName = (ship: ShipConfig, slot: Slot): string => ship[slot]?.name || (slot === 'primary' ? 'Primary' : 'Special');

/** Why the other side is gone, and whether someone else can still come. */
const partedNote = (g: Game): string => `${g.parted?.reason ?? ''}${g.online?.waiting ? ` ${g.lobby.roomNote}` : g.parted?.returns ? ` ${g.lobby.returnNote}` : ''}`;

/** This player is ready, and the other is not. */
const waitingForThem = (o: OnlineSession): string => `Waiting for ${o.theOpponent}${o.theirAway ? ', who switched away' : ''}...`;

/** Online, after a match: whom or what the next one waits for. */
function rematchNote(g: Game): string {
  const o = g.online;
  if (!o) return '';
  if (o.inMelee) return rematchCrowdNote(g);
  if (o.watching) return o.waiting ? 'The other player left: take their place, or stay and watch whoever does.' : 'Waiting for the players to start the next match...';
  if (g.picks[o.me].ready) return waitingForThem(o);
  if (!o.matches) return `${o.names[1 - o.me] || 'Someone else'} has joined, and is in the picker.`;
  // (After a melee it may have been someone who only watches now.)
  if (!o.sameAgain) return o.themInPicker ? `${o.opponent} is back in the picker, and has changed the next match.` : 'Another player has changed the next match.';
  if (g.picks[1 - o.me].ready) return `${o.opponent} wants ${g.coop.run ? 'another run' : 'a rematch'}.`;
  if (o.theirAway) return `${o.opponent} switched away.`;
  return o.themInPicker ? `${o.opponent} is back in the picker.` : '';
}

/** What to do once the other side is gone: a host's room is open for someone else. `why`: say first that they are gone, and how. */
function PartedButtons({ g, why }: GameProps & { why?: boolean }) {
  const open = !!g.online?.waiting, run = !!g.online?.mayCarryOn; // (then Enter does that)
  return (
    // Always in view, as on a phone big teams are taller than the screen (so it can stand over their lists).
    <div className={cx('sticky bottom-0 z-1 flex flex-col items-center gap-2', why && 'rounded-md bg-space/85 px-3 py-2')}>
      {why && <Note className="text-center">{partedNote(g)}</Note>}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <CarryOn g={g} big />
        {open && <Button id="btn-wait-next" big onClick={() => g.waitForNext()}>Wait for someone else <Shortcut g={g}>Enter</Shortcut></Button>}
        {g.parted?.rejoin && <Button id="btn-parted-rejoin" big onClick={() => g.rejoinParted()}>Join again {!run && <Shortcut g={g}>Enter</Shortcut>}</Button>}
        {g.parted?.reload && <Button id="btn-parted-reload" big onClick={() => location.reload()}>Reload</Button>}
        <Button id="btn-parted-menu" big={!open && !run && !g.parted?.reload && !g.parted?.rejoin} onClick={() => g.leaveParted()}>{run ? 'End the run' : 'Back to menu'} <Shortcut g={g}>{open || run || g.parted?.rejoin ? 'Esc' : 'Enter'}</Shortcut></Button>
      </div>
    </div>);
}

const stoppedTitle = (g: Game): string => (g.online?.mayCarryOn ? 'The run waits' : 'Match ended');

/** Over an online fight that stopped halfway because the other side is gone. */
const Stopped = ({ g }: GameProps) => (
  <Overlay id="stopped" bar={!g.online?.closed}>
    <Title>{stoppedTitle(g)}</Title>
    <Sub>{partedNote(g)}</Sub>
    <PartedButtons g={g} />
  </Overlay>);

function Over({ g }: GameProps) {
  const r = matchResult(g), run = g.gauntlet.run ?? g.coop.run;
  if (!r) return null;
  const again = !g.online || g.online.sameAgain;
  return (
    <Overlay id="over" bar={!!g.online} dense={!!run /* with a run to send, there is more on it */}>
      <Title small={isLong(r.title) || !!run} color={r.color}>{r.title}</Title>
      {/* (Side by side on a phone, to leave more of its low screen to the buttons.) */}
      <div className="flex flex-col items-center gap-3.5 phone:flex-row phone:flex-wrap phone:justify-center phone:gap-x-6 phone:gap-y-1">
        <Sub>{r.sub}</Sub>
        {run ? <RunScore g={g} /> : g.campaign.run ? <CampaignOver g={g} /> : <TallyLine g={g} />}
      </div>
      <Roasts g={g} />
      <Teams g={g} />
      {!run && <Fleets g={g} />}
      {/* (Just above the big button, which stays in view: what pressing it did shows only here. So it can lie over the teams.) */}
      {!g.parted && <Note className={cx(g.online && !g.spectating && 'sticky bottom-14 z-1 rounded-sm text-center not-empty:bg-space/85 not-empty:px-3')}>{rematchNote(g)}</Note>}
      <TakeSeat g={g} />
      {/* (Named after the match that ended: online, the other player may have switched the mode since.) */}
      {g.parted ? <PartedButtons g={g} why /> : !g.spectating && (
        <>
          {/* (Always in view, as on a phone big teams are taller than the screen. Smaller in a narrow window, to stop short of the sound button, which lies over this row in a small one.) */}
          {again && <Button id="btn-rematch" big className="sticky bottom-0 z-1 max-[640px]:px-4 max-[640px]:text-md" onClick={() => g.startMatch()}>{g.campaign.run ? g.campaign.run.state.over ? 'New campaign' : 'To the map' : <>{run ? g.gauntlet.runOf ? 'Try again' : 'New run' : 'Rematch'}{g.teamsPlayed && !run && ' with the same teams'}</>} <Shortcut g={g}>Enter</Shortcut></Button>}
          {again
            ? <Button id="btn-menu" onClick={() => g.showMenu()}>{g.campaign.run ? 'To the menu' : g.coop.run ? 'Change ships' : g.teamsPlayed ? 'Change teams' : g.gauntlet.run ? g.gauntlet.runOf ? 'To the menu' : 'Change ship' : 'Change ships'} <Shortcut g={g}>Esc</Shortcut></Button>
            : <Button id="btn-menu" big className="sticky bottom-0 z-1" onClick={() => g.showMenu()}>To the picker <Shortcut g={g}>Enter</Shortcut></Button>}
        </>)}
      {g.canReplay && <Button id="btn-replay" onClick={() => g.watchReplay()}>Watch replay{g.teamBattle.match ? ' of the last duel' : run && ' of the last fight'} {g.replayKey && <Shortcut g={g}>{keyLabel(g.replayKey)}</Shortcut>}</Button>}
    </Overlay>);
}

/** The controls of a replay, along the bottom of the screen. */
function ReplayBar({ g }: GameProps) {
  const r = g.replay;
  if (!r) return null;
  const note = g.parted ? partedNote(g) : rematchNote(g);
  return (
    // (Above the online status line, and the buttons in the corner if the window is too narrow for both.)
    <div id="replay" className={cx('absolute inset-x-0 flex flex-col items-center gap-1.5', g.online ? 'bottom-14' : 'bottom-12 min-[800px]:bottom-3')}>
      {note && <div data-keep-clear><Note>{note}</Note></div>}
      {/* (In one row where it fits, to cover little of the arena. Wide enough to drag in, and short of those buttons.) */}
      <div data-keep-clear className="flex w-4xl max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-2 rounded-md border border-line bg-space/65 px-3 py-2 min-[800px]:max-w-[calc(100%-14.5rem)]">
        <span className="mr-1 font-bold tracking-wide text-gold uppercase max-[900px]:hidden">Replay</span>
        {/* (As wide with either word, or the timeline would shift under the pointer.) */}
        <Button id="btn-replay-pause" className={g.touchUi ? 'min-w-18' : 'min-w-31'} onClick={() => g.pauseReplay()}>{r.paused ? 'Play' : 'Pause'} <Shortcut g={g}>Space</Shortcut></Button>
        {/* The whole fight, with where the replay is in it. Game.updateHud moves it along. */}
        <div className="flex min-w-64 flex-1 items-center phone:min-w-56 gap-2 text-sm tabular-nums">
          <span id="replay-time">{clock(r.position * r.length)}</span>
          <Slider id="replay-timeline" aria-label="Moment of the fight" aria-valuetext={`${clock(r.position * r.length)} of ${clock(r.length)}`} className="min-w-0 flex-1 touch-none"
                  value={r.position} max={Math.max(1, Math.round(r.length * 10))} step={1}
                  onChange={(at) => g.seekReplay(at)} onStart={(how) => { if (how === 'pointer') g.holdReplay(true); }} onSettle={() => g.holdReplay(false)} />
          <span>{clock(r.length)}</span>
        </div>
        <Button id="btn-replay-slow" aria-pressed={r.slow} selected={r.slow} onClick={() => g.slowReplay()}>Half speed <Shortcut g={g}>H</Shortcut></Button>
        <Button id="btn-replay-back" onClick={() => g.endReplay()}>Back <Shortcut g={g}>Esc</Shortcut></Button>
      </div>
    </div>);
}

/** The result screen's headline. */
export interface Result { title: string; sub: string; color?: Color }
/** A headline with a long name in it is smaller on a phone, or it would push the buttons off the screen. */
const isLong = (title: string): boolean => title.length > 20;

const matchResult = (g: Game): Result | null => (g.gauntlet.run ? gauntletResult(g) : g.coop.run ? coopResult(g) : g.campaign.run ? campaignResult(g) : g.teamBattle.match ? teamResult(g) : g.fightCrowd ? meleeResult(g) : duelResult(g));

function duelResult(g: Game): Result | null {
  const { world } = g, w = world?.winners()[0];
  if (!world || world.winner === null) return null;
  if (w === undefined) return { title: 'Mutual destruction', sub: 'Nobody made it home.' };
  const title = w === g.you ? 'You win!' : g.you === null || othersName(g, w) ? `${g.playerName(w)} wins!` : 'You lose';
  return { title, color: g.colors[w], sub: `${world.ships[w].cfg.name} with ${g.crewLeft[w]} crew left` };
}

function teamResult(g: Game): Result | null {
  const tm = g.teamBattle.match;
  const w = tm?.winner;
  if (!tm || w == null) return null;
  if (w < 0) return { title: 'Both teams destroyed', sub: 'The last two ships took each other out.' };
  const title = w === g.you ? 'Your team wins!' : g.you === null || othersName(g, w) ? `${g.playerName(w)}'s team wins!` : 'Your team lost';
  const left = tm.teams[w].filter((e) => !e.lost);
  const lead = left[0], more = left.length - 1, n = tm.duels.length;
  const sub = `${g.ship(lead.id).name}${lead.crew != null ? ` with ${lead.crew} crew` : ''}${more ? ` and ${more} more ship${more === 1 ? '' : 's'}` : ''} left, after ${n} duel${n === 1 ? '' : 's'}.`;
  return { title, color: g.colors[w], sub };
}

/** How many matches were drawn, as the end of a running score. */
const drawsNote = (draws: number): string => (!draws ? '' : `, ${draws} draw${draws === 1 ? '' : 's'}`);

/** The running score over rematches, for a screen reader. */
const tallyNews = (g: Game): string => (matchesIn(g.tally) && !g.fightCrowd
  ? `Score: ${g.playerName(0)} ${g.tally.wins[0]}, ${g.playerName(1)} ${g.tally.wins[1]}${drawsNote(g.tally.draws)}.` : '');

/** The running score over rematches. Nothing if there is none: someone else has taken the seat across. */
function TallyLine({ g }: GameProps) {
  const { tally } = g;
  if (!matchesIn(tally) || g.fightCrowd /* it is of duels and team battles */) return null;
  const side = (i: number) => <bdi style={{ color: g.colors[i] }}>{g.playerName(i)}</bdi>; // (a name in a script that runs the other way must not swap the numbers)
  return (
    <p id="tally" className="m-0 text-lg tabular-nums">
      {side(0)} <b>{tally.wins[0]} – {tally.wins[1]}</b> {side(1)}<span className="opacity-60">{drawsNote(tally.draws)}</span>
    </p>);
}

/** How the last duel of a team battle ended. */
function betweenResult(g: Game): Result | null {
  const duel = g.teamBattle.match?.duels.at(-1);
  if (!duel) return null;
  const names = duel.ships.map((id) => g.ship(id).name), w = duel.winner;
  if (w < 0) return { title: 'Both ships destroyed', sub: `${names[0]} and ${names[1]} are gone.` };
  const repaired = g.config.teams.survivorKeepsCrew === false ? ' and is repaired' : '';
  return { title: `${g.playerName(w)} won the duel`, color: g.colors[w], sub: `${names[w]} survives with ${duel.crew[w]} crew${repaired}. ${names[1 - w]} is lost.` };
}

/** Between duels: what the next one waits for, if not just the countdown. */
function betweenNote(g: Game): string {
  const o = g.online;
  if (!o) return !g.countdownPaused ? '' : g.touchUi ? 'Countdown paused.' : 'Countdown paused. Tap Esc to go on.';
  const lost = whoIsLost(g);
  if (lost) return lost;
  if (o.watching) return 'Waiting for the players...';
  if (o.next?.me) return waitingForThem(o);
  if (o.next?.them) return `${o.opponent} is ready.`;
  return o.theirAway ? `${o.opponent} switched away.` : '';
}

/** The ships of the next duel of a team battle. */
const nextShips = (g: Game): string[] => g.teamBattle.match?.nextDuel().map(({ id }) => g.ship(id).name) ?? [];

/** Between duels online: that Esc, just tapped, has to be held. */
const leaveHintNote = (g: Game): string => (g.online && g.leaveHint && !g.parted && !g.online.mayStopWaiting ? 'Hold Esc to leave.' : '');

/** Between two duels of a team battle: how the last one ended and who fights next. */
function Between({ g }: GameProps) {
  const tm = g.teamBattle.match, o = g.online, r = betweenResult(g);
  if (!tm || !r) return null;
  const next = nextShips(g);
  const left = g.countdownPaused ? 'paused' : `${Math.max(0, Math.ceil(g.betweenTimer))}s`;
  return (
    <Overlay id="between" bar={!!g.online}>
      <Title small={isLong(r.title)} color={r.color}>{r.title}</Title>
      <Sub>{r.sub}</Sub>
      <Roasts g={g} />
      {/* Above the teams: below them, a phone's Next battle button would cover it. */}
      {!g.parted && <p className="m-0 text-lg">Next: <b style={{ color: g.colors[0] }}>{next[0]}</b> vs <b style={{ color: g.colors[1] }}>{next[1]}</b></p>}
      <Teams g={g} />
      {!g.parted && <Note>{betweenNote(g)}{o?.absence === 'gone' && ` ${o.givesUpIn}`}
        {leaveHintNote(g) && ` ${leaveHintNote(g)}`}</Note>}
      {/* Always in view: on a phone, big teams are taller than the screen, and a paused countdown waits for this. */}
      {!o?.watching && !g.parted && <Button id="btn-next" big className="sticky bottom-0 z-1" onClick={() => g.nextDuelPressed()}>Next battle {g.touchUi
        ? !o?.next?.me && <small>({left})</small>
        : <small>(Enter{o?.next?.me ? '' : `, ${left}`})</small>}</Button>}
      {o?.mayStopWaiting && <HoldButton g={g} action="stopWaiting" hotkey="Esc" id="btn-stop-waiting">Stop waiting</HoldButton>}
      {g.parted ? <PartedButtons g={g} why />
        : <HoldButton g={g} action="leave" hotkey={o?.mayStopWaiting ? undefined : 'Esc' /* (which stops the wait) */} id="btn-between-quit">{offlineOnline(g, 'Quit to menu', 'Leave online game')}</HoldButton>}
    </Overlay>);
}

/** Between two fights of a gauntlet online: who is missed. */
const runNote = (g: Game): string => whoIsLost(g) ?? (whoIsAway(g) ? `${whoIsAway(g)} switched away.` : g.spectating ? 'Waiting for the players...' : '');

/** Between two fights of a gauntlet: the way out of it, and online what has become of the other player. */
function LeaveRun({ g }: GameProps) {
  const o = g.online;
  if (g.parted) return <PartedButtons g={g} why />;
  return (
    <>
      {o && <Note>{[runNote(g), leaveHintNote(g)].filter(Boolean).join(' ')}</Note>}
      <CarryOn g={g} big />
      {o?.mayStopWaiting && <HoldButton g={g} action="stopWaiting" hotkey="Esc" id="btn-stop-waiting">{stopWaiting(g)}</HoldButton>}
      <HoldButton g={g} action="leave" hotkey={o?.mayStopWaiting ? undefined : 'Esc'} id="btn-between-quit">{offlineOnline(g, 'End the run', 'Leave online game')}</HoldButton>
    </>);
}

/** A joke about each ship of the duel that just ended that crashed itself to death (src/roast.ts). */
const roastLines = (g: Game): string[] => (g.world && settings().roasts ? roasts(g.world, g.config.game.roasts) : []);
function Roasts({ g }: GameProps) {
  return <>{roastLines(g).map((line, i) => <Note key={i} className="roast max-w-[560px] text-center italic">{line}</Note>)}</>;
}

/** Whose team p is. */
const teamName = (g: Game, p: number): string => (p === g.you ? 'Your team' : othersName(g, p) ? `${othersName(g, p)}'s team`
  : g.you === null ? `Player ${p + 1}` : g.online ? 'Their team' : 'The computer\'s team');

/** Both teams as two lists: lost ships struck out, the ship in the fight highlighted with its crew. */
function Teams({ g }: GameProps) {
  const tm = g.teamBattle.match;
  if (!tm) return null;
  return (
    <div className="teams flex gap-[18px]">
      {tm.teams.map((team, p) => (
        <Panel key={p} color={g.colors[p]} className="side min-w-[230px] px-3 py-2">
          <h3 className="m-0 mb-1.5 text-md wrap-anywhere text-(--pc)">{teamName(g, p)} · {tm.remaining(p)} left</h3>
          <ol className="m-0 list-decimal pl-5 text-sm leading-[1.6]">
            {team.map((e, i) => {
              const s = g.ship(e.id);
              return (
                <li key={i} data-tip-ship={s.id}
                    className={cx('cursor-help', e.lost ? 'lost line-through opacity-40' : i === tm.next[p] && 'font-bold text-(--pc)')}>
                  {s.name}{!e.lost && e.crew != null && <> <span className="text-xs font-normal opacity-70">{e.crew}/{s.crewMax ?? s.crew} crew</span></>}
                </li>);
            })}
          </ol>
        </Panel>))}
    </div>);
}

/** A room whose last guest left keeps its spectators. */
function watchersNote(g: Game): string {
  const n = g.online?.watcherCount;
  return !n ? '' : n === 1 ? '1 person is still watching.' : `${n} people are still watching.`;
}

const LOADING_EDITOR = 'Loading the config editor...';

/** Until the config editor's code has come, the first time it is opened. The editor itself is not part of this UI. */
function LoadingEditor({ g }: GameProps) {
  return (
    <Overlay id="tweaks-loading">
      <p>{LOADING_EDITOR}</p>
      <Button autoFocus onClick={() => g.closeEditor()}>Close <Shortcut g={g}>Esc</Shortcut></Button>
    </Overlay>);
}

/** Host a game or join one by its room code. The first button takes the focus, for the keyboard (unless an invite link is being followed, or the dialog came up by itself). */
function Online({ g }: GameProps) {
  const u = g.lobby;
  const copy = async () => {
    try { await navigator.clipboard.writeText(u.link); u.setStatus('Link copied.'); }
    catch { document.querySelector<HTMLInputElement>('#invite-link')?.select(); }
  };
  const share = async () => {
    const { status } = u;
    try { await navigator.share({ title: 'Star Melee', text: 'Fight me in Star Melee!', url: u.link }); }
    catch (err) {
      const closed = err instanceof DOMException && (err.name === 'AbortError' || err.name === 'InvalidStateError' /* it is up already */);
      if (!closed && u.status === status /* or there is worse news */) u.setStatus('Could not share the link. Copy it instead.', true);
    }
  };
  // A phone's keyboard covers the lower half or more of the screen, and the page can't count on being moved out of
  // its way. So while the code is typed the dialog scrolls the box to the top (the spacer at its end gives the room).
  const [typing, setTyping] = useState(false);
  const box = useRef<HTMLInputElement>(null), down = useRef<ReturnType<typeof setTimeout>>(undefined);
  useLayoutEffect(() => { if (typing) box.current?.scrollIntoView({ block: 'start' }); }, [typing]);
  // A box that goes (hosting went through while it had the focus) says no blur.
  if (typing && u.code) setTyping(false);
  return (
    <Overlay id="online" dense>
      <Title small>Play online</Title>
      <label className="flex shrink-0 items-center gap-2">Your name <PlayerNameBox g={g} id="lobby-name" className="w-[190px]" placeholder="Optional" /></label>
      {u.code
        ? (
          <div className="flex flex-col items-center gap-1.5">
            <Sub>Your room code</Sub>
            <div id="room-code" className="text-5xl font-black tracking-[12px] text-gold select-all [text-shadow:0_0_16px_#ff9a3a]">{u.code}</div>
            <Sub>Send your friend the code, or this link:</Sub>
            <div className="flex gap-1.5">
              <TextInput id="invite-link" className="w-[340px] text-xs" readOnly value={u.link} />
              <Button id="btn-copy-link" autoFocus={g.dialogGrace <= 0 /* one that comes up unasked would get an Enter meant for the match */ && !nameBoxInUse()} onClick={copy}>Copy</Button>
              {'share' in navigator && <Button id="btn-share-link" onClick={share}>Share</Button>}
            </div>
          </div>)
        : u.again && u.pending ? null /* our room from before a reload is being opened again */ : (
          <div className="flex flex-col items-center gap-2.5">
            {u.roomToReopen
              ? <Button key="reload" id="btn-lobby-reload" big autoFocus={g.dialogGrace <= 0} onClick={() => location.reload()}>Reload</Button>
              : !u.back?.reload && <Button key="host" id="btn-host" big autoFocus={!u.joinCode} onClick={() => u.host()}>Host a game</Button>}
            <p className="m-0 mt-1.5 opacity-70">{u.back?.reload ? 'Or join with another code' : "or join a friend's game"}</p>
            <form id="online-join" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); u.submit(); }}>
              <TextInput id="join-code" ref={box} data-typing={typing || undefined} className="w-[150px] scroll-mt-2 text-center tracking-[3px] uppercase" placeholder="Room code" autoComplete="off" spellCheck="false" value={u.joinCode}
                     onChange={(e) => u.setJoinCode(e.target.value)}
                     onFocus={() => { clearTimeout(down.current); setTyping(window.matchMedia('(pointer: coarse)').matches); }}
                     // Not at once: a tap on Join or Cancel takes the focus first, and its button must not move from under the finger.
                     onBlur={() => { down.current = setTimeout(() => setTyping(false), 300); }}
                     onKeyDown={(e) => { if (e.code !== 'Escape' && !isFunctionKey(e.code)) e.stopPropagation(); /* typing a code must not press the game's keys; Esc still cancels */ }} />
              <Button type="submit">Join</Button>
            </form>
          </div>)}
      <p id="online-status" className={cx('m-0 min-h-5 max-w-[520px] shrink-0 text-center', u.error ? 'text-error' : 'opacity-85')}>{u.status}</p>
      {watchersNote(g) && <p id="room-watchers" className="m-0 opacity-80">{watchersNote(g)}</p>}
      <Button id="btn-online-cancel" onClick={() => g.leaveOnline()}>Cancel <Shortcut g={g}>Esc</Shortcut></Button>
      {typing && <div className="h-full shrink-0" />}
    </Overlay>);
}

const pingText = (rtt: number) => `${Math.round(rtt)} ms ping`;

export function netInfoText(o: OnlineSession): string {
  const parts = [`${o.watching ? 'Watching' : 'Online'}${o.code && !(o.melee && o.codeGone) ? ` · room ${o.code}` : ''}`];
  if (o.rtt != null) parts.push(pingText(o.rtt));
  // Host: how long after a key press it takes effect. A guest sees its own at once (src/foresight.ts).
  if (o.lock && !o.lock.watching && o.me === 0) parts.push(`${Math.round(o.lock.delayTicks * o.lock.world.dt * 1000)} ms delay`);
  const n = o.watcherCount;
  if (n) parts.push(`${n} watching`);
  if (o.lock?.resyncs) parts.push(`resynced ${o.lock.resyncs}×`);
  return parts.join(' · ');
}

/**
 * The online status line. While you fly by touch it is only the ping: a stray thumb on Leave would end the match for
 * both players, and the pause screen has that button. So has the screen between duels, which comes up under the thumbs.
 */
function NetInfo({ g, flying }: GameProps & { flying: boolean }) {
  if (!g.online) return null;
  const { rtt } = g.online;
  if (flying) return rtt == null ? null : <Float id="net-info" at="bottom" className="border-line bg-space/65 px-2.5 py-1 text-xs">{pingText(rtt)}</Float>;
  return (
    // One line if it fits between the screen's edge and the buttons in the corner, so that they and Leave never overlap.
    <Float id="net-info" at="bottom" className="flex w-max max-w-[calc(100vw-22rem)] max-[620px]:max-w-[calc(100vw-15rem)] items-center gap-2 border-line bg-space/65 py-1 pr-1.5 pl-2.5 text-xs">
      <span>{netInfoText(g.online)}</span> {!(g.touchUi && (g.overlay === 'between' || g.overlay === 'gauntlet') && !g.spectating) && <Button id="btn-leave" className="px-2 py-0.5 text-xs" onClick={() => g.leaveOnline()}>Leave</Button>}
    </Float>);
}

// ---------------------------------------------------------------- HUD and sound

/** Online, what the other player of this fight, or either one to a spectator, calls themselves; '' if nothing, or if it is this one. */
const othersName = (g: Game, i: number): string => (i === g.you ? '' : g.fightNames[i]);

/** On the practice range, what the two sides are called. */
const practiceName = (g: Game, i: number): string => (g.practice.on ? ['You', 'Target'][i] : '');

/** On the practice range: fly another ship, in the order of the menu's list. By touch it is under the pause button, away from both thumbs. */
const PracticeBar = ({ g }: GameProps) => {
  const { before, next } = g.practice.stepKeys, look = 'bg-space/60 px-3 py-1.5';
  return (
    <div id="practice-bar" data-keep-clear role="group" aria-label="Ship" className={cx('absolute left-1/2 z-11 flex -translate-x-1/2 items-center gap-2', g.touchUi ? 'top-26 phone:top-16' /* under the panels, with a power-up's line, which are small on a phone */ : 'bottom-3')}
         // (A click leaves no focus on them, or Space and Enter would press them in the fight.)
         onMouseDown={(e) => e.preventDefault()}>
      <Button id="btn-ship-before" className={look} aria-label="Previous ship" onClick={() => g.practice.stepShip(-1)}>‹{!g.touchUi && <> Previous ship {before && <small>({keyLabel(before)})</small>}</>}</Button>
      {g.touchUi && <span className="text-xs opacity-80" aria-hidden="true">Ship</span>}
      <Button id="btn-ship-next" className={look} aria-label="Next ship" onClick={() => g.practice.stepShip(1)}>{!g.touchUi && <>Next ship {next && <small>({keyLabel(next)})</small>} </>}›</Button>
    </div>);
};

/** Who flies player i's ship, after its name: " (CPU)", or its skill if not normal (no longer than CPU: with a long name it must fit the panel), or online " (you)" / " (online)". */
function playerTag(g: Game, i: number) {
  const c = g.controllers[i], seat = g.fightCrowd?.[i];
  if (seat) return !seat.human ? (seat.skill === 'normal' ? '' : ` (${SKILL_NAMES[seat.skill]})`) : seat.lost ? ' (CPU)' : i === g.you ? ' (you)' : '';
  return c && 'ai' in c ? ` (${c.ai.skill === 'normal' ? 'CPU' : SKILL_NAMES[c.ai.skill]})` : g.online && !g.spectating ? (i === g.online.me ? ' (you)' : ' (online)') : '';
}

/**
 * The two players' HUD panels. Only the frame is drawn here: the crew and energy
 * bars, the dimmed ability labels and the "dead" fade change every frame, so
 * Game.updateHud writes those straight into the page and React leaves them alone.
 */
/** `low`: under the How to play button, which the pause screen has in the corner. */
function Hud({ g, hidden, low }: GameProps & { hidden: boolean; low: boolean }) {
  // New labels come up dimmed if they should be, not a frame later.
  useLayoutEffect(() => g.updateAbilityLabels());
  // Only for whoever flies by keyboard here: the touch buttons have the names on them, and in a replay the keys do nothing.
  const labelled = g.touchUi || g.replay ? [] : g.playersHere();
  if (g.fightCrowd && g.world) return <CrowdHud g={g} hidden={hidden} low={low} labelled={labelled} />;
  return (
    <div id="hud" className={cx('pointer-events-none absolute inset-x-2.5 flex items-start justify-between', besideArk(g), low ? 'top-15 phone:top-13' : 'top-2.5')} hidden={hidden}>
      {[0, 1].map((i) => {
        const ship = g.world?.ships[i];
        const tag = ship ? playerTag(g, i) : '';
        return (
          <HudPanel key={i} i={i} color={g.colors[i]}>
            <div className="wrap-anywhere phone:text-2xs"><span className="font-bold text-(--pc)">{practiceName(g, i) || (ship && othersName(g, i)) || `P${i + 1}`}</span> <span className="ship">{g.flownBy(i)?.name}<span className="phone:[display:none]">{tag}</span></span></div>
            <HudBar kind="crew" right={i > 0} />
            <HudBar kind="energy" right={i > 0} />
            {/* The power-up that is working for this ship, and its seconds left (Game.updateHud). */}
            <div className="boost mt-1 text-2xs leading-4 font-bold" hidden></div>
            {ship && labelled.includes(i) && SLOTS.map((slot) => <AbilityLabel key={slot} g={g} i={i} slot={slot} ship={g.flownBy(i) ?? ship.cfg} right={i > 0} />)}
          </HudPanel>);
      })}
      <RunLine g={g} />
    </div>);
}

/** In a battle of the campaign the boxes leave room on a phone for the ark's buttons beside the pause button (ArkBar): for as long as it is fought, so that they don't change as those go. */
const besideArk = (g: Game) => g.touchUi && (g.overlay === null || g.overlay === 'pause') && !!(g.setup?.help || g.world?.wayOut) && 'phone:[--least:130px] phone:[--widest:max(130px,min(50vw-10rem,11rem))]';

/** The boxes of a melee: those of whoever flies from this screen as in a duel, the others small under one another on the right. A spectator has two small ones on each side. */
function CrowdHud({ g, hidden, low, labelled }: GameProps & { hidden: boolean; low: boolean; labelled: number[] }) {
  const { ships } = g.world!, own = g.playersHere(), [left, right] = sidesOfHud(g, own);
  const { teamed } = g.world!, box = (i: number, onRight: boolean, first: boolean) => {
    const ship = ships[i], small = !own.includes(i);
    return (
      <HudPanel key={i} i={i} color={g.colors[i]} right={onRight} small={small} spare={!!g.world!.seats[i].joins}>
        <div className="flex items-baseline gap-x-1.5 phone:text-2xs">
          <span className={cx('min-w-0 flex-1 truncate', onRight && 'order-2')}><span className="font-bold text-(--pc)">{othersName(g, i) || `P${g.playerAt(i) + 1}`}{small && playerTag(g, i)}</span> <span className={cx('ship', small && 'text-2xs phone:[display:none]')}>{ship.cfg.name}</span>{!small && <span className="phone:[display:none]">{playerTag(g, i)}</span>}</span>
          {(!teamed || first) && <ShipsLeft g={g} i={i} />}
        </div>
        <HudBar kind="crew" right={onRight} small={small} />
        <HudBar kind="energy" right={onRight} small={small} />
        <div className="boost mt-1 text-2xs leading-4 font-bold" hidden></div>
        {labelled.includes(i) && SLOTS.map((slot) => <AbilityLabel key={slot} g={g} i={i} slot={slot} ship={ship.cfg} right={onRight} />)}
      </HudPanel>);
  };
  return (
    <div id="hud" className={cx('pointer-events-none absolute inset-x-2.5 flex items-start justify-between', besideArk(g), low ? 'top-15 phone:top-13' : 'top-2.5')} hidden={hidden}>
      <div className="flex flex-col items-start gap-1.5 phone:gap-1">{left.map((i, k) => box(i, false, !k))}</div>
      <div className="flex flex-col items-end gap-1.5 phone:gap-1">{right.map((i, k) => box(i, true, !k))}</div>
      <RunLine g={g} />
    </div>);
}

/** At the edge of the screen: the name of a power-up, a transport, a wreck or a gate that is out of view, or of the player whose ship is, and an arrow the way it is. Game.updateEdgePointers moves them, clear of whatever is marked `data-keep-clear`: mark anything new that stays on screen in a fight. They are over a phone's controls, which have the edges there, and let touches through. */
const EdgePointers = ({ g }: GameProps) => <><EdgePointer id="power-up-pointer" /><EdgePointer id="transport-pointer" /><EdgePointer id="gate-pointer" /><EdgePointer id="wreck-pointer" />{g.world?.ships.map((_, i) => <EdgePointer key={i} id={`ship-pointer-${i}`} brief />)}</>;

/** A `brief` one is only the arrow on a phone, where a name would cover much of the fight. */
const EdgePointer = ({ id, brief }: { id: string; brief?: boolean }) => (
  <div id={id} className="pointer-events-none absolute top-0 left-0 z-15 flex items-center gap-1.5 rounded-md border border-current bg-space/85 px-2 py-0.5 text-2xs font-bold whitespace-nowrap" hidden>
    <span className={cx('name max-w-40 truncate', brief && 'phone:[display:none]')}></span><span className="arrow leading-none">➤</span>
  </div>);

/** One player's HUD box, mirrored for Player 2. On a phone it is small (and clear of the pause button), just the name and two thin bars, so that it covers less of the fight. A `spare` one has no room on a low screen. Game.updateHud finds it as `.p0` / `.p1` and adds `dead`. */
function HudPanel({ i, color, right = i > 0, small, spare, children }: { i: number; color: Color; right?: boolean; small?: boolean; spare?: boolean; children: ReactNode }) {
  const edge = right ? 'border-r-3 border-r-(--pc) text-right' : 'border-l-3 border-l-(--pc)';
  return (
    <div data-keep-clear className={cx(`p${i} rounded-md border border-line bg-space/60 px-2 ${small ? 'w-[230px] py-1 phone:w-[130px]' : 'w-[260px] py-1.5 phone:w-max phone:max-w-(--widest,calc(50vw-36px)) phone:min-w-(--least,150px)'} phone:wrap-anywhere phone:py-1 transition-opacity duration-500 [&.dead]:opacity-35`, edge, spare && '[@media(max-height:600px)]:[display:none]')}
         style={playerColor(color)}>
      {children}
    </div>);
}

/** A crew or energy bar. Game.updateHud sets its `.fill` width and `.label` text every frame. */
function HudBar({ kind, right, small }: { kind: 'crew' | 'energy'; right: boolean; small?: boolean }) {
  const colors = kind === 'crew' ? 'from-[#2f9e5a] to-crew' : 'from-[#2a5fb8] to-energy';
  return (
    <div className={cx(kind, 'relative overflow-hidden rounded-[3px] bg-track text-2xs phone:mt-0.5 phone:h-1.5', small ? 'mt-0.5 h-1.5' : 'mt-1 h-3.5 leading-3.5')}>
      {/* Dark at the label's end, on both sides. */}
      <div className={cx('fill absolute inset-y-0 transition-[width] duration-100 ease-linear', right ? 'right-0 bg-linear-to-l' : 'left-0 bg-linear-to-r', colors)}></div>
      <span className={cx('label relative px-1.5 [text-shadow:0_1px_2px_#000] phone:[display:none]', small && '[display:none]')}></span>
    </div>);
}

/** One of a player's abilities under their energy bar: its key, name and energy cost. Game.updateAbilityLabels sets `data-no-energy`, which dims it. */
function AbilityLabel({ g, i, slot, ship, right }: PlayerProps & { slot: Slot; ship: ShipConfig; right: boolean }) {
  const ab = ship[slot];
  if (!ab) return null;
  return (
    <div className={cx('ability mt-1 flex items-start gap-1.5 text-2xs leading-4 data-no-energy:opacity-45 phone:[display:none]', right && 'flex-row-reverse')} data-player={i} data-slot={slot}>
      {/* (Two long key names go one above the other, or they would leave no room for the ability's.) */}
      <span className={cx('flex max-w-1/2 flex-none flex-wrap gap-1', right && 'justify-end')}>
        {keysFor(g, i, slot).map((key) => <span key={key} className="key min-w-4 rounded-[3px] border border-edge px-1 text-center leading-3.5 font-bold">{key}</span>)}
      </span>
      <span className="name min-w-0 flex-1 wrap-anywhere">{abilityName(ship, slot)}</span>
      <span className="cost flex-none font-bold text-energy">{energyPrice(ab)}</span>
    </div>);
}

/** Milliseconds to wait for the click of a press that has lifted. */
const CLICK_WAIT = 400;

/**
 * Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. Its volume slider shows above it
 * while the mouse is over it. By touch, once sound is on, the first tap opens the slider and the next one mutes, except
 * in a fight, where the fire buttons are over that corner: there a tap mutes, and the slider waits for a pause.
 */
function SoundToggle({ g, short }: GameProps & { short: boolean }) {
  const st = g.sound.status;
  const muteKey = g.config.controls.mute && !g.touchUi ? ` (${keyLabel(g.config.controls.mute)})` : '';
  // A press can let sound start before it lifts. The label, and so the size of this button and the place of the gear beside
  // it, stays until the press is over, or a click on either lands on whatever is behind where it was.
  const [pressed, setPressed] = useState(false);
  const shown = pressed && st === 'on' ? 'locked' : st;
  const label = shown === 'muted' ? `Muted${muteKey}` : shown === 'locked' ? (g.touchUi ? 'Tap for sound' : 'Press any key for sound') : '';
  const press = ({ pointerId, target }: PointerEvent) => {
    if (g.sound.status !== 'locked' || !box.current!.parentElement!.contains(target as Node)) return;
    setPressed(true);
    // The click comes just after the finger lifts, if it comes at all.
    const lifted = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return; // a thumb resting elsewhere may lift first
      for (const type of ['pointerup', 'pointercancel'] as const) window.removeEventListener(type, lifted);
      setTimeout(() => setPressed(false), CLICK_WAIT);
    };
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, lifted);
  };
  useEffect(() => {
    window.addEventListener('pointerdown', press, true); // (first of all, before it lets sound start)
    return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  const box = useRef<HTMLDivElement>(null);
  const [tapped, setTapped] = useState(false);
  const inFight = () => g.touchPlayer() !== null && !g.onlinePaused, fighting = inFight();
  useEffect(() => { if (fighting) setTapped(false); }, [fighting]);
  useEffect(() => {
    if (!tapped) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setTapped(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);
  // The press or key that first lets the browser play sound does only that: by the time it is a click, sound is on, and it would mute it again.
  const unlocking = useRef(false);
  const click = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const byKey = e.detail === 0;
    g.sound.unlock();
    setPressed(false);
    if (unlocking.current) { if (!byKey) unlocking.current = false; return; } // (a held key clicks again and again)
    if (g.touchUi && !tapped && !inFight()) { setTapped(true); return; }
    if (g.sound.ready || g.sound.muted) g.sound.toggleMute();
  };
  return (
    <div ref={box} className="group relative">
      <Button id="sound-toggle" title={st === 'muted' ? `Sound is muted: click to unmute${muteKey}` : `Click to mute${muteKey}`}
              className={cx('flex items-center gap-1.5 bg-space/65 px-2.5 py-[5px] text-xs',
                            st === 'muted' && 'border-danger text-muted', st === 'locked' && 'motion-safe:animate-nudge text-gold')}
              onPointerDown={() => { unlocking.current = st === 'locked'; }} onClick={click} onKeyDown={(e) => { if (!e.repeat) unlocking.current = st === 'locked'; }}>
        <svg className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" viewBox="0 0 24 24" aria-hidden="true">
          <path className="fill-current" d="M4 9h4l5-4v14l-5-4H4z" />
          {st === 'muted'
            ? <path d="M16 9l6 6M22 9l-6 6" />
            : <path className={st === 'locked' ? 'opacity-35' : ''} d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />}
        </svg>
        {/* (The smallest phones and windows have no room for the words beside the gear.) */}
        <span className={cx(g.online && g.touchUi && shown === 'locked' && 'max-[760px]:sr-only' /* nor beside the online status line */, short && (shown === 'locked' && !g.touchUi ? 'max-[900px]:sr-only' /* or, online, the gear is over Leave */ : 'max-[620px]:sr-only'))}>{label}</span>
      </Button>
      {/* The gap below it is padding, so the mouse can cross to it without leaving. */}
      {/* (Enter presses nothing on a slider, so on the pause screen it is the menu's: to go on, not to quit.) */}
      <div id="volume" onFocus={() => { if (g.pauseChoice && !g.spectating) { g.pauseChoice = 0; g.render(); } }}
           className={cx('absolute right-0 bottom-full pb-1.5 group-hover:visible group-focus-within:visible', !tapped && 'invisible')}>
        <div className="rounded-md border border-edge bg-space/90 px-2.5 py-1"><VolumeSlider g={g} /></div>
      </div>
    </div>);
}

// ---------------------------------------------------------------- ship stat card

/**
 * The stat sheets on screen. The ship each player has picked for a duel has its own beside their
 * column, if the window has room. Hovering any ship in a list shows that ship's beside the list, or
 * in place of the picked one's. A finger can't hover: tapping a ship shows its sheet, and the next tap
 * anywhere else (the sheet itself too) closes it. A mouse on a touch screen still hovers.
 */
function ShipCards({ g }: GameProps) {
  const [hover, setHover] = useState<{ id: string; el: HTMLElement; tapped?: boolean } | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLElement | null>(null), byTap = useRef(false);
  const show = (el: HTMLElement | null, tapped = false) => {
    shown.current = el;
    byTap.current = tapped;
    setHover(el && { id: el.dataset.tipShip ?? '', el, tapped });
  };
  const hide = () => show(null);
  useEffect(() => {
    // A finger taps and a mouse hovers. A pen does both: it taps as a finger does when it presses, and hovers as a mouse does above the screen.
    let touch = false, pen = false; // (`touch`: the last pointer tapped. A tap also fires mouseover, which must not open the card.)
    const pointer = (e: PointerEvent) => {
      // Coming over something counts only for a press, which a pen is first heard of that way, before the mouseover. The browser
      // makes up the rest when the page changes under a still pointer, after a tap has closed a card for one.
      if (e.type === 'pointerover' && !(e.pointerType === 'touch' || (e.buttons & 1) > 0 && e.pointerType === 'pen')) return;
      pen = e.pointerType === 'pen';
      touch = e.pointerType === 'touch' || (pen && (e.type === 'pointerdown' || (e.buttons & 1) > 0)); // (1 is the tip: the button on its side still hovers)
    };
    // A card the mouse opened lets a finger through to what's under it. A tap on the card only closes it, as on any other.
    const onMouseCard = (e: MouseEvent) => {
      const card = touch && !byTap.current ? tip.current?.getBoundingClientRect() : undefined;
      return !!card && e.clientX >= card.left && e.clientX < card.right && e.clientY >= card.top && e.clientY < card.bottom;
    };
    const press = (e: MouseEvent) => { if (onMouseCard(e)) e.preventDefault(); }; // (or a text box under it takes the focus)
    // A tap that closes a card keeps it closed while a stylus stays above the ship under it.
    let closed: Element | null = null;
    const shut = ({ clientX, clientY }: MouseEvent) => {
      const under = pen ? document.elementsFromPoint(clientX, clientY).find((n) => n.matches('[data-tip-ship]')) : null;
      hide();
      closed = under ?? null;
    };
    // After a click or a key press the mouse counts again once it moves: until then, only the page may be changing, under it.
    let mouse = '', resting = false;
    const tap = (e: MouseEvent) => {
      if (!touch) { resting = true; return; }
      const on = e.target as Element | null;
      const el = on?.closest?.('[data-no-tip]') ? null : on?.closest?.<HTMLElement>('[data-tip-ship]') ?? null;
      // But a stylus hovers on its way to a tap, over the card it is opening: on that ship's own row, the tap is the ship's.
      if (!(pen && el === shown.current) && onMouseCard(e)) { e.stopPropagation(); shut(e); return; }
      if (!el || (el === shown.current && byTap.current)) { shut(e); return; }
      show(el, true);
    };
    const over = (e: MouseEvent) => {
      const at = `${e.screenX} ${e.screenY}`;
      if (at !== mouse) resting = false;
      mouse = at;
      // (A pen on its way to tap a card shut mustn't close it first, and leave the tap to what's under it.)
      if (touch || resting || (pen && byTap.current && tip.current?.contains(e.target as Node))) return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip-ship]') ?? null;
      if (el !== closed) closed = null;
      else if (pen && el) return;
      if (el === shown.current) return;
      show(el);
    };
    for (const type of ['pointerover', 'pointerdown', 'pointermove'] as const) document.addEventListener(type, pointer, true);
    document.addEventListener('mousedown', press, true);
    document.addEventListener('click', tap, true);
    const key = () => { resting = true; hide(); };
    for (const type of ['mouseover', 'mousemove'] as const) document.addEventListener(type, over);
    document.addEventListener('keydown', key, true); // (before a filter box keeps it from the game)
    // The wheel moves the list under a still mouse on purpose.
    const wheel = () => { resting = false; };
    document.addEventListener('wheel', wheel, { passive: true });
    const leave = () => { closed = null; hide(); };
    document.documentElement.addEventListener('mouseleave', leave);
    return () => {
      for (const type of ['pointerover', 'pointerdown', 'pointermove'] as const) document.removeEventListener(type, pointer, true);
      document.removeEventListener('mousedown', press, true);
      document.removeEventListener('click', tap, true);
      for (const type of ['mouseover', 'mousemove'] as const) document.removeEventListener(type, over);
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('wheel', wheel);
      document.documentElement.removeEventListener('mouseleave', leave);
    };
  }, []);
  // A redraw can take the row away (the next duel of a team battle starts) or give it another ship (a new team): its card goes too.
  useLayoutEffect(() => { if (hover && (!hover.el.isConnected || hover.el.dataset.tipShip !== hover.id)) hide(); });
  const roomy = useRoomForCards();
  const picking = roomy && !g.touchUi && g.overlay === 'menu' && !g.sidePage && !g.withTeams && g.mode !== 'campaign';
  const hovered = picking && hover ? Number(hover.el.closest<HTMLElement>('.player')?.dataset.player) : null;
  const sheets = picking ? g.picks.slice(0, g.mode === 'gauntlet' && !g.coop.isPicked ? 1 : 2).map((p, i) => ({ i, s: g.shipById(i === hovered && hover ? hover.id : g.mode === 'gauntlet' && g.gauntlet.today ? g.gauntlet.todaysShips?.ship.id ?? '' : p.ship) })) : [];
  // Beside the player's column, level with the row (placeShipTip); measured after drawing, since that's when the card has a size.
  useLayoutEffect(() => {
    if (!hover || !tip.current) return;
    const card = tip.current, map = hover.el.closest('#map-panel');
    const boxes = () => ({
      card: card.getBoundingClientRect(),
      row: hover.el.getBoundingClientRect(),
      column: (map ?? hover.el.closest('.player, .side') ?? hover.el).getBoundingClientRect(),
      screen: { width: window.innerWidth, height: window.innerHeight },
    });
    const put = (at: Record<string, number>) => { for (const [k, px] of Object.entries(at)) card.style.setProperty(k === 'maxHeight' ? 'max-height' : k, `${px}px`); };
    card.removeAttribute('style');
    delete card.dataset.brief;
    if (!map) { put(placeShipTip(boxes())); return; }
    // One that is too tall for the room there is keeps to the numbers. (If they don't fit either, it scrolls.)
    const { width, maxHeight } = placeTipLeft(boxes());
    put({ width, maxHeight });
    if (card.scrollHeight > card.clientHeight) card.dataset.brief = '';
    put(placeTipLeft(boxes()));
  }, [hover]);
  // (Of the ark's own ships: as it builds them.)
  const ark = hover?.el.dataset.tipOwn !== undefined ? g.campaign.run ?? g.campaign.kept : null;
  const own = ark?.state.fleet[Number(hover?.el.dataset.tipOwn || NaN)], perk = own && own.id === hover?.id ? ark?.perkOf(own) : undefined;
  const s = hover && (g.shipById(hover.id) && (own?.id === hover.id ? ark?.builtAs(own) : ark?.builtOf(hover.id)) || g.shipById(hover.id));
  const top = !ark || !s ? [] : [own?.id === s.id && own.name && g.shipById(s.id)!.name, perk?.name, ...ark.improvementsOf(s.id).map((one) => one.name)].filter(Boolean);
  if (picking) return sheets.map(({ i, s }) => s && <PickedSheet key={i} g={g} i={i} s={s} hovered={i === hovered} />);
  if (!s) return null;
  return (
    <SheetBox id="ship-tip" ref={tip}
         className={cx('fixed z-20 max-h-[calc(100dvh-24px)] w-[300px] overflow-y-auto',
           // One a tap opened takes the next tap, to close. One the mouse is showing lets the mouse through to the ship under it,
           // on a touch screen too: a card that took the pointer would close, open again and eat the click.
           !hover.tapped && 'pointer-events-none')}>
      {hover.tapped && <div className="-mt-1 mb-0.5 text-right text-2xs opacity-60">Tap to close ✕</div>}
      {top.length > 0 && <p className="m-0 mb-1 text-gold">{top.join(', ')}</p>}
      <ShipSheet s={s} />
    </SheetBox>);
}

/** The sheet that stays beside player i's column: of the ship they picked, or the one the mouse is on. */
function PickedSheet({ g, i, s, hovered }: PlayerProps & { s: ShipConfig; hovered: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // After every drawing, as the column moves with whatever else the menu shows.
  const place = () => {
    const el = box.current, column = document.querySelector(`.player[data-player="${i}"]`)?.getBoundingClientRect();
    if (!el || !column) return;
    const screen = { width: window.innerWidth, height: window.innerHeight };
    const { left, width } = pickedCardSide({ column, screen });
    Object.assign(el.style, { left: `${left}px`, width: `${width}px` });
    // One too tall for the window keeps to the numbers. (If they don't fit either, it scrolls.)
    delete el.dataset.brief;
    if (el.scrollHeight > el.clientHeight) el.dataset.brief = '';
    el.style.top = `${pickedCardTop({ height: el.offsetHeight, column, screen, i })}px`;
  };
  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true); // the menu's, in a window too short for it
    return () => { window.removeEventListener('resize', place); document.removeEventListener('scroll', place, true); };
  }, []);
  return (
    <SheetBox ref={box} color={g.colors[i]} data-ship={s.id} className={cx('picked-sheet fixed z-4 max-h-[calc(100dvh-68px)] overflow-y-auto', `p${i}`, hovered && 'hovered')}>
      <div className="@container"><ShipSheet s={s} /></div>
    </SheetBox>);
}

// What each ability type's stat sheet shows: [field, label, unit]. Zero / false values are left out.
const fmt = (v: unknown, unit = '') => (v === true ? 'yes' : `${typeof v === 'number' ? short(v) : v}${unit}`);
/** How many characters fit on one line of a stat sheet's column. */
const COLUMN_CHARS = 18;
/** A stat: its label and value in one column, or across both when they are too long for that. A long value is text to read, so it isn't bold. */
function Stat({ label, v, unit }: { label: string; v: unknown; unit?: string }) {
  const value = fmt(v, unit);
  return (
    <div className={cx('stat flex justify-between gap-x-2 border-b border-rule leading-[18px] @max-[240px]:flex-wrap', label.length + value.length > COLUMN_CHARS && 'col-span-2 @max-[240px]:col-span-1')}>
      <span className="opacity-65">{label}</span>
      <span className={cx('ml-auto min-w-0 text-right wrap-anywhere', value.length <= COLUMN_CHARS && 'font-bold', value.length <= 6 && 'flex-none' /* beside a long label, the label wraps instead */)}>{value}</span>
    </div>);
}
/** Dense: a short stat moves up into the gap that a full-width one leaves beside the stat before it. A narrow card (PickedSheet, the only one that is a container) has one column. */
const STATS = 'grid grid-flow-dense grid-cols-2 gap-x-3.5 @max-[240px]:grid-cols-1';

function AbilitySheet({ slot, ab }: { slot: string; ab: Ability | undefined }) {
  if (!ab) return null;
  return (
    <>
      <h4 className="mt-2 mb-0.5 text-xs text-gold">
        {slot}: {ab.name ?? ab.type} <small className="font-normal text-ink opacity-50 in-data-brief:[display:none]">{ab.type}</small>
      </h4>
      <div className={STATS}>
        <Stat label="Energy" v={ab.energyCost} />
        {cardRows(ab).map(([label, v, unit]) => <Stat key={label} label={label} v={v} unit={unit} />)}
      </div>
    </>
  );
}

/** The full stat sheet of a ship. */
function ShipSheet({ s }: { s: ShipConfig }) {
  return (
    <>
      <h3 className="m-0 flex items-center justify-between gap-2 text-md @max-[170px]:gap-1 @max-[170px]:text-sm @max-[170px]:tracking-tight"><span className="min-w-0 wrap-anywhere">{s.name}</span> <Badge className="flex-none font-semibold">{s.score}</Badge></h3>
      <p className="mt-0.5 opacity-60 in-data-brief:[display:none]">{[s.role, s.inspiration].filter(Boolean).join(' · ')}</p>
      {s.description && <p className="about mt-1.5 opacity-85 in-data-brief:[display:none]">{s.description}</p>}
      <div className={cx(STATS, 'mt-1.5')}>
        <Stat label="Crew" v={s.crewMax ?? s.crew} /><Stat label="Energy" v={s.energy.max} />
        <Stat label="Regen" v={s.energy.regenPerSecond} unit="/s" /><Stat label="Turn" v={s.turnRate} unit="°/s" />
        <Stat label="Thrust" v={s.thrust} /><Stat label="Top speed" v={s.maxSpeed} />
        <Stat label="Mass" v={s.mass} /><Stat label="Size" v={s.radius} />
      </div>
      <AbilitySheet slot="Primary" ab={s.primary} />
      <AbilitySheet slot="Special" ab={s.secondary} />
    </>
  );
}
