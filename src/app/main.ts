// The game in its page: the loop, what the keys do in a fight and on each screen, drawing and sound. The rules of
// the menu and of matches are in match-flow.ts, which it extends. The page starts it in src/pages/index.ts. Importing this
// starts nothing, so the integration tests can run it in Node too (integration/support/bare-game.ts).

import { loadConfig } from '../config/config.ts';
import { countFightFiles, ownFiles, tweakedFields, tweakedReadJson } from '../config/tweaks.ts';
import { sendOnlineStep, sendUsage } from './usage-sender.ts';
import { OnlineLog, type NotedStep } from '../online/online-log.ts';
import { OnlineSession } from '../online/online.ts';
import type { Channel } from '../online/net.ts';
import { netInfoText } from '../online/net-info.ts';
import type { FromPage, SentMatch } from '../match/match-usage.ts';
import { isCustom } from '../melee/arena-choice.ts';
import { isAgainstComputer } from '../config/modes.ts';
import type { ConfigEditor, ConfigEditorOptions } from '../editor/editor.ts';
import { Fight } from '../sim/fight.ts';
import type { World } from '../sim/world/world.ts';
import {
  firstVisit,
  homeHintClosed,
  saveHomeHintClosed,
  saveRoomToReopen,
  takeRoomToReopen,
} from '../match/choices.ts';
import { Renderer, type Gpu } from '../render/render.ts';
import { DrawPace } from '../render/draw-pace.ts';
import {
  changedSettings,
  lowDetail,
  savingBattery,
  setSetting,
  settings,
  type Settings,
} from '../settings/settings.ts';
import { Miniature, type MiniatureHazard } from '../render/miniature.ts';
import { BackGesture, HOLD_SECONDS, Keyboard, refuseSwipesBack, watchLookAway, watchTouch } from '../settings/input.ts';
import { needsHomeScreen, ScreenLight, watchFullScreen } from '../browser/screen.ts';
import { ARROWS, boundKeys } from '../config/key-names.ts';
import { controlsFor, ownKeys, type KeyLayout } from '../settings/key-layouts.ts';
import { findLetters } from '../settings/key-letters.ts';
import { rebind, slotName, type KeySlot } from '../settings/rebind.ts';
import { headingOff, steerToward } from '../settings/touch.ts';
import { fightColors, teamColors } from '../sim/world/sides.ts';
import { shipAfter } from '../sim/gates/gates.ts';
import { shipsToCome } from '../sim/world/fleets.ts';
import { statMultiplier } from '../sim/ship/engine.ts';
import { times, turnIn } from '../maths/angles.ts';
import { Sound } from '../sound/audio.ts';
import { forgetInvite, OnlineLobby } from '../online/online-lobby.ts';
import type { Release } from '../browser/release.ts';
import {
  MatchStats,
  NetStats,
  countEvent,
  describeDevice,
  leaveTrail,
  reportedShip,
  reportError,
  reportMatch,
  reportPlayerProblem,
  tellOfGame,
  type GameNow,
} from '../telemetry/telemetry.ts';
import { Rewatch } from './rewatch.ts';
import { Updates } from './updates.ts';
import { writeFight } from '../replay/fight-report.ts';
import { MatchFlow, type HeldAction, type Overlay, type TweakInfo } from '../match/match-flow.ts';
import { COOP_SIDES } from '../gauntlet/coop.ts';
import type { GameMode } from '../match/modes/mode.ts';
import { Portraits } from '../render/models/portraits.ts';
import { rampUp } from '../maths/curves.ts';
import type { Spot } from '../sim/world/framing.ts';
import { notDownloaded } from '../maths/util.ts';
import { $ } from '../browser/element.ts';
import type { Hud, Screens, Ui } from './screens.ts';
import type { SimEvent } from '../sim/world/entities.ts';
import type { ResultCue } from '../sim/fight-cues.ts';
import type {
  Color,
  Config,
  ControlsConfig,
  Input,
  KeyCode,
  PlayerKeys,
  ShipConfig,
  TweakFiles,
} from '../config/types.ts';
import type { Drift } from '../render/between-steps.ts';

/** No ships, for `Renderer.revealCloaked` outside a local pause, and nobody, for `Renderer.steered`. */
const NO_SHIPS: ReadonlySet<number> = new Set(),
  NOBODY = NO_SHIPS;

/** Plays the highlights again, on the result screen. */
const HIGHLIGHTS_KEY = 'KeyH';
/** How fast a replay in slow motion plays. */
const SLOW_MOTION = 0.5;

/** The game stops for good once this many frames have failed without STEADY_SECONDS of good ones since. (Not in a row: many a frame does nothing that could fail.) */
const MOST_FAILED_FRAMES = 10;
const STEADY_SECONDS = 1;
/** How long the bar of a button that was let go too early stays. */
const BAR_STAYS_SECONDS = 0.3;
/** What its bar shows at least, even if no frame was played while it was down. */
const LEAST_BAR_SECONDS = 0.05;
/** No more kinds of error than this are reported from failed frames, besides the one that stops the game. */
const MOST_REPORTED = 5;
/** The game is up once a frame comes this soon after the one before, in milliseconds: slower than that, its buttons can hardly be pressed. */
const UP_WITHIN_MS = 1000;
/** Someone who leaves the page this soon after the game started, in milliseconds, wasn't driven away by a page that hung. */
const LEFT_WITHIN_MS = 5000;

/** The screens with ships' pictures on them: stat cards, and the campaign's map and lists. */
const CARD_SCREENS: readonly Overlay[] = ['menu', 'pause', 'gauntlet', 'campaign', 'over'];

/** The match flow (match-flow.ts) with a page: what draws and sounds it, the keys, and the loop that plays it. */
export class Game extends MatchFlow {
  /** Each player's colour: of the fight on screen or its result if it is a melee, else of the menu. */
  get colors(): readonly Color[] {
    const { render } = this.config.game;
    if (this.fightCrowd && this.world) return fightColors(this.world);
    if (this.coop.isPicked) return teamColors(render, COOP_SIDES);
    return this.seating.inTeams && this.seating.fleets.length
      ? teamColors(
          render,
          this.seating.crowd.map((p) => p.side!),
        )
      : render.playerColors;
  }
  renderer: Renderer;
  keys: Keyboard;
  sound: Sound;
  /** How far between the world's last two steps the picture shows it: 0 to 1 (Renderer.render). It holds still when the game does. */
  stepShare = 1;
  /** Point out the How to play button: on a browser's first visit, until it is pressed. */
  newHere = firstVisit();
  /** The host / join dialog. */
  lobby: OnlineLobby;
  online: OnlineSession | null = null;
  /** What this browser tells of its online games. */
  readonly onlineLog = new OnlineLog((step) => this.sendOnlineStep(step));
  /** The page's own title, while the tab says something else (notify). */
  ownTitle: string | null = null;
  ui: Ui;
  /** The fight that is over, watched again. */
  readonly rewatch = new Rewatch(this);
  /** Loads a newer release of the game, once this tab was left on the menu. */
  readonly updates = new Updates(this);
  /** What changes on the HUD every frame. */
  readonly hud: Hud;
  /** The config editor, once it has been opened: most players never do, so its code is a file of its own. */
  editor: ConfigEditor | undefined;
  /** Fetches that file. */
  loadEditor: () => Promise<Pick<typeof import('../editor/editor.ts'), 'ConfigEditor'>> = () =>
    import('../editor/editor.ts');
  last = 0;
  onStopped?: (err: unknown) => void;
  /** Called once the game runs well enough to be used. */
  onUp?: () => void;
  /** How long the last frame took by the browser's clock, in milliseconds: below 0 if it began before the one before it was done. */
  frameMs = 0;
  /** How many frames have been played to their end. */
  played = 0;
  /** Frames that failed since the last steady spell, and the seconds of good ones since the last of them. */
  failedFrames = 0;
  steady = 0;
  /** What went wrong in frames so far, each reported once. */
  reported = new Set<string>();
  /** A frame failed, perhaps in drawing the UI, which React then takes down: draw it again. */
  redraw = false;
  /** A frame failed while the config editor was open: says so, once the player has finished there. */
  stoppedBehindEditor?: () => void;
  /** The page that the config editor was opened from, the settings, to go back to. */
  private editorFrom: Game['sidePage'] = null;
  manual = false;
  /** The rule about double clicks is off (src/browser/double-clicks.ts): for browser tests, which click faster than anyone could. */
  everyClickCounts = false;
  rendering = true;
  /** The little fights on the page now (How to play). */
  readonly miniatures = new Set<Miniature>();
  /** Pictures of ships and places, for the campaign's screens. */
  readonly portraits = new Portraits(
    () => this.renderer,
    () => this.render(),
  );
  live?: string;
  toastText: string | null = null;
  /** A button on the toast, if it offers one. */
  toastAction: { label: string; run: () => void } | null = null;
  toastTimer?: ReturnType<typeof setTimeout>;
  /** The keys as config/controls.json has them, for a player who hasn't picked others. */
  readonly shippedKeys: ControlsConfig;
  /** The Keys page waits for a new key for this use. */
  rebinding: KeySlot | null = null;
  /** What the Keys page says about the last change. */
  keyNote = '';
  /** Playing by touch: show the on-screen flight pad and ability buttons (src/settings/touch.ts). */
  touchUi = false;
  /** Say how an iPhone gets the game full screen. */
  homeHint = needsHomeScreen() && !homeHintClosed();
  /** Keeps the screen lit for a host who waits and for spectators, who touch nothing. (Players do.) */
  screenLight = new ScreenLight();
  private readonly back = new BackGesture(() => {
    this.keys.tap('Escape');
  });
  /** The frame rate, for whoever has that on: frames drawn in the last half second, per second. */
  fps = { frames: 0, since: 0, text: '' };
  /** Which frames the arena is drawn in. */
  private pace = new DrawPace();

  /** `standIns`: for the integration tests, which have neither a GPU nor a page to draw on (integration/support/bare-game.ts). */
  constructor(
    config: Config,
    screens: Screens,
    tweaks: TweakInfo = {},
    standIns?: { gpu: Gpu; editor: (options: ConfigEditorOptions) => ConfigEditor },
  ) {
    super(config, tweaks);
    tellOfGame(() => this.now());
    this.renderer = new Renderer($('#view'), config.game, standIns?.gpu);
    this.shippedKeys = config.controls;
    this.config = { ...config, controls: controlsFor(settings(), config.controls) };
    this.keys = new Keyboard(this.config.controls, () => this.fighting);
    this.keys.capture = {
      wants: () => this.sidePage === 'keys' && !!this.rebinding,
      take: (code) => this.takeKey(code),
    };
    findLetters(() => this.render());
    this.touchUi = watchTouch((on) => {
      this.touchUi = on;
      if (!on) this.touchOnly = false; // (a key was pressed; it changes nobody's pilot, so that it does what the menu says)
      this.render();
    });
    this.touchOnly = this.touchUi;
    this.oneHumanByTouch();
    watchFullScreen(() => {
      this.render();
      if (this.touchUi && !document.fullscreenElement) this.lookedAway(); // Android's first Back in a browser only ends full screen
    });
    watchLookAway(() => this.lookedAway());
    refuseSwipesBack(() => this.leavingLoses);
    this.sound = new Sound(config.sound);
    this.lobby = new OnlineLobby(this);
    this.hud = screens.hud(this);
    this.ui = screens.menus(this);
    this.editor = standIns?.editor(this.editorOptions());
    this.sound.onChange = () => this.render();
    window.addEventListener('pagehide', (e) => {
      if (this.played < 2 && performance.now() - this.last < LEFT_WITHIN_MS) this.isUp(); // (from the second frame on, `frame` knows better)
      this.endUsage(false, { mayGoOn: e.persisted });
      this.pageClosing(e.persisted);
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) takeRoomToReopen();
    }); // Back to this page: that was no reload
    // Engines, beams and what is building up (a charge, a flare's warning) start again by themselves on return.
    document.addEventListener('visibilitychange', () => {
      if (this.hidden) this.sound.pageHidden();
      else this.seen();
      this.online?.sightChanged();
    });
    window.addEventListener('online', () => this.gauntlet.leaderboard.resume());
    window.addEventListener('storage', () => this.gauntlet.leaderboard.otherTab());
    this.gauntlet.leaderboard.resume();
    this.render();
  }

  /** Would leaving the page lose a match, a run or a place in an online room? (Between its battles a campaign is saved.) */
  get leavingLoses(): boolean {
    return (
      !!this.online ||
      !!this.lobby.openRoom ||
      (this.state !== 'menu' && !(this.state === 'between' && this.current === this.campaign))
    );
  }

  /** Redraw the menus, overlays and HUD frame from the game's state (see ui.tsx). */
  render() {
    this.ui.render();
    this.orderShips();
    this.screenLight.keepOn(this.spectating || (this.lobby.role === 'host' && !!this.lobby.pending));
    this.back.answer(this.touchUi && (this.state === 'playing' || this.state === 'paused') && !this.spectating);
  }

  /** Have the ships that come next built ahead: the next match's while a menu is up, so that it starts without a wait. */
  orderShips(): void {
    const { shipYard } = this.renderer;
    const fighting = this.state === 'playing' || this.state === 'paused' || !!this.rewatch.replay;
    const world = this.shown,
      moreToCome = fighting && !!world?.ships.some((s) => shipsToCome(world, s) > 0);
    if (fighting && !moreToCome) {
      shipYard.stop();
      return;
    }
    if (!world || this.manual || !this.rendering) return; // (the demo comes first)
    // In a fight, each player's next ship: it has to be there the moment its gate lets it out. And those that the first frame is still to take.
    // On the practice range also those a key away.
    const inFight = () => [
      ...world.ships.flatMap((s) =>
        [...(this.renderer.views.has(s.id) ? [] : [s.cfg]), shipAfter(world, s) ?? []].flat(),
      ),
      ...(this.current?.shipsBeside() ?? []),
    ];
    shipYard.order(fighting ? inFight() : this.nextShips());
  }

  /** The ships the next match (or the next fight of the one that is on) will be between, as far as this browser knows. */
  nextShips(): ShipConfig[] {
    // (On the way back to the menu, the match is gone before the state changes.)
    return this.current && this.state === 'between' ? this.current.shipsToCome() : this.picked.shipsToStart();
  }

  /** Run, starting with the menu's demo. `onStopped`: frames kept failing, the last with this error, and no more will come. */
  start(onStopped: (err: unknown) => void, onUp?: () => void) {
    this.onStopped = onStopped;
    this.onUp = onUp;
    this.startDemo();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- menu

  /** The key that switches between the modes: none if a player's key does something else here. (Their primary ability's does nothing, but for keeping a ship of their team.) */
  get modeKey(): string | undefined {
    return this.unlessFlown(this.config.controls.mode, this.mode === 'melee' ? [] : ['primary']);
  }

  /** The key that starts the result screen's replay: none if a player flies with it, as they may still be pressing it when the fight ends, or if tweaks from before it came gave it another use. */
  get replayKey(): string | undefined {
    const { replay, pause, mute, mode } = this.config.controls;
    return [pause, mute, mode].includes(replay) ? undefined : this.unlessFlown(replay);
  }

  /** The key that does what the gear in the corner does: none if a player flies with it, or it does something else, if only on this screen. */
  get settingsKey(): string | undefined {
    const { settings: key, pause, mute, mode, replay, ark } = this.config.controls;
    const here = this.rewatch.replay ? ['Space', 'KeyH'] : this.current?.keysFirst && this.choosing ? ['Space'] : []; // (see tick and CampaignMode.choosingKeys)
    return [pause, mute, mode, replay, ark, ...here].includes(key) ? undefined : this.unlessFlown(key);
  }

  closeHomeHint(): void {
    this.homeHint = false;
    saveHomeHintClosed();
    this.render();
  }

  openSidePage(page: Game['sidePage']): void {
    if (page === 'howToPlay') this.newHere = false;
    this.rebinding = null;
    this.keyNote = '';
    if (page && this.maySidePage) this.hold = null; // or what it is held for would happen behind the page
    super.openSidePage(page);
  }

  /** Go back from the page that is up: from the keys to the settings they belong to. */
  leaveSidePage(): void {
    this.openSidePage(this.sidePage === 'keys' ? 'settings' : null);
  }

  /** The gear in the corner, or its key: open the settings, or close them. */
  toggleSettings(): void {
    this.openSidePage(this.sidePage === 'settings' ? null : 'settings');
  }

  /** Play with another set of keys. A custom one starts out as the keys in use. */
  pickKeyLayout(layout: KeyLayout): void {
    setSetting('keyLayout', layout); // (first, as it also reads what another tab has saved)
    if (layout === 'custom' && !settings().customKeys) setSetting('customKeys', ownKeys(this.config.controls));
    this.rebinding = null;
    this.keyNote = layout === 'custom' ? 'Click a key to change it.' : '';
    this.keysChanged();
  }

  /** The Keys page: the next key pressed is for this use. */
  askForKey(slot: KeySlot): void {
    this.rebinding = slot;
    this.keyNote = `${slotName(slot)}: press the new key. ${slot.use === 'pause' ? '' : 'Esc cancels.'}`.trim();
    this.render();
  }

  /** The key that the Keys page was waiting for. */
  takeKey(code: string): void {
    const slot = this.rebinding;
    if (!slot) return;
    this.rebinding = null;
    const { controls, note } =
      code === 'Escape' && slot.use !== 'pause' ? { note: '' } : rebind(this.config.controls, slot, code);
    this.keyNote = note;
    if (controls) {
      const { keyLayout, customKeys } = settings();
      if (keyLayout !== 'custom' && customKeys) this.keyNote += ' These replace your earlier custom keys.';
      setSetting('keyLayout', 'custom');
      setSetting('customKeys', ownKeys(controls));
      this.keysChanged();
    } else this.render();
  }

  private useKeys(): void {
    this.config.controls = controlsFor(settings(), this.shippedKeys);
    this.keys.use(this.config.controls);
  }

  private keysChanged(): void {
    this.useKeys();
    this.render();
  }

  /** The keys that move the highlight on a screen that has one: every player's, and those of the arrows that have no other use. */
  get steering(): Partial<PlayerKeys>[] {
    const { players, pause, mute, mode, replay, ark, retreat, settings: settingsKey } = this.config.controls;
    const taken = new Set<KeyCode | undefined>([
      pause,
      mute,
      mode,
      replay,
      ark,
      retreat,
      settingsKey,
      ...players.flatMap((k) => boundKeys(k).map(([, key]) => key)),
    ]);
    return [...players, Object.fromEntries(Object.entries(ARROWS).filter(([, key]) => !taken.has(key)))];
  }

  /** The player sets something on the Settings page. It counts at once. */
  changeSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    const drawnAs = this.drawnAs(),
      saving = savingBattery();
    setSetting(key, value);
    this.useKeys(); // (which another tab may have changed: it comes along)
    if (key === 'letters' && !this.rebinding) this.keyNote = ''; // (it says the old names)
    if (savingBattery() !== saving) this.renderer.resize();
    // The rest of how finely to draw is settled as a renderer is made.
    if (lowDetail() !== this.renderer.lowPower) {
      const rocks = this.renderer.brokenRocks(),
        world = this.shown;
      this.renewRenderer();
      this.renderer.rockPieces = rocks;
      if (world) this.dressArena(world);
      describeDevice();
      leaveTrail('draw quality changed', { quality: this.drawnAs() });
    }
    if (this.drawnAs() !== drawnAs) this.matchStats?.changeQuality(this.drawnAs());
    this.render();
  }

  setOverlay(name: Overlay): void {
    $('#tweaks').hidden = name !== 'tweaks' || !this.editor; // the config editor is drawn by editor.ts, not ui.tsx (but for LoadingEditor and "Reset all tweaks")
    if (name === 'pause') this.renderer.revealCloaked = this.playersShips(); // for the pause screen's first look, before the next frame
    super.setOverlay(name);
  }

  // ---------------------------------------------------------------- config tweaks

  /** What the config editor needs of the game. */
  editorOptions(): ConfigEditorOptions {
    return {
      root: $('#tweaks'),
      readJson: (path) => this.readJson(path),
      ships: this.ownConfig.ships,
      apply: (files) => this.applyTweaks(files),
      isOpen: () => this.overlay === 'tweaks',
      onClose: () => this.editorClosed(),
    };
  }

  /** The config editor. Online only the host has it (in the picker), and saving there applies the tweaks without reloading. */
  openEditor() {
    if (this.online && this.online.me !== 0) return;
    this.editorFrom = this.sidePage;
    if (this.sidePage === 'settings') this.gauntlet.nameGiven(); // (as when they are closed)
    // Online, no match starts while the host edits (OnlineSession.maybeStart). Its "ready" is off until it's back in the picker.
    if (this.online) {
      this.picks[0].ready = false;
      this.online.sendPick();
    }
    this.setOverlay('tweaks');
    if (this.editor) this.showEditor(this.editor);
    else void this.firstOpenEditor();
  }

  private showEditor(editor: ConfigEditor): void {
    editor.edits.live = !!this.online;
    editor.open();
  }

  /** A screen of the UI's says that the editor is loading (LoadingEditor) until it has come. */
  private async firstOpenEditor(): Promise<void> {
    try {
      const code = await this.loadEditor();
      this.editor ??= new code.ConfigEditor(this.editorOptions());
    } catch (cause) {
      const missing = notDownloaded(cause); // or the editor has a bug
      if (missing) reportPlayerProblem(new Error('The config editor did not load', { cause }), {});
      else reportError(cause, { where: 'config editor' });
      if (this.overlay !== 'tweaks') return;
      this.closeEditor();
      // (The file is gone, too, once a new release has replaced the one this page is from.)
      this.toast(
        !missing
          ? 'Something went wrong in the tweaks editor, so it could not open.'
          : `Could not load the tweaks editor. Check your internet connection, ${this.online ? 'and after this room, ' : ''}reload the page and try again.`,
        15000,
        missing && !this.online,
      );
      return;
    }
    if (this.overlay !== 'tweaks') return; // the player has gone elsewhere meanwhile
    this.render();
    this.showEditor(this.editor);
  }

  /** Close the editor, or stop waiting for it. */
  closeEditor(): void {
    if (this.editor) this.editor.close();
    else this.editorClosed();
  }

  private editorClosed(): void {
    if (this.stoppedBehindEditor) this.stoppedBehindEditor();
    else {
      const { leaderboard } = this.gauntlet,
        { leftAt } = leaderboard;
      this.showMenu();
      this.openSidePage(this.editorFrom); // (null: it was opened from the menu itself)
      if (this.editorFrom) leaderboard.leftAt = leftAt; // (the way back from there is still to that run)
    }
  }

  /**
   * An online host has saved these tweaks: play with them without reloading, which would drop the connection, and
   * send them to the guest and spectators. Returns what happened, for the editor to say.
   */
  applyTweaks(files: TweakFiles): string {
    const loaded = loadConfig(tweakedReadJson(this.readJson, files));
    const n = Object.keys(files).length;
    this.tweaks = { ...this.tweaks, files, tweaked: n, tweaksOff: false, saved: n };
    this.ownConfig = {
      game: loaded.game,
      ships: loaded.ships,
      teams: loaded.teams,
      gauntlet: loaded.gauntlet,
      campaign: loaded.campaign,
      missions: loaded.missions,
      tweaks: countFightFiles(files),
    };
    this.useGameConfig(this.ownConfig);
    if (this.editor) this.editor.edits.ships = loaded.ships;
    this.online!.configChanged();
    // Sounds and connection settings are set up once, as the page loads.
    const later = (['sound', 'net'] as const).some((k) => JSON.stringify(loaded[k]) !== JSON.stringify(this.config[k]));
    return (
      `Sent to your ${this.online!.otherIs} and anyone watching.` +
      (later ? ' Changes to sound or online play take effect when you next load the page.' : '')
    );
  }

  // ---------------------------------------------------------------- matches

  /** The renderer is rebuilt because arena, central body and backdrop come from the game config. */
  rulesChanged(): void {
    this.portraits.clear();
    this.renewRenderer();
  }

  /** A new renderer in place of this one, whose GPU context it keeps. */
  private renewRenderer(): void {
    this.renderer = new Renderer(this.renderer.canvas, this.config.game, this.renderer.handOver());
  }

  fightReady(world: World): void {
    this.renderer.reset();
    this.dressArena(world);
    this.sound.newFight(this.renderer.ownSeats);
  }

  pointOut(): void {
    this.showOwn();
  }

  /** Which ships are those of whoever plays here, for the camera, the rings and the sounds: also one that they are about to take over. */
  showOwn(): void {
    const { renderer } = this,
      here = this.playersHere(),
      next = this.campaign.takeOvers.flatMap((t) => (t.until === null ? [t.seat] : [])),
      own = (renderer.ownSeats = this.sound.ownSeats = new Set([...here, ...next]));
    renderer.followed = this.rewatch.seat ?? (here.length === 1 ? (next[0] ?? here[0]) : null);
    renderer.people = new Set([...this.people().filter((i) => i !== this.online?.gauntlet.wingman), ...next]); // (for good: a replay may come once the session with a wingman is over)
    renderer.pointedOut = (this.campaign.run || this.melee.mission) && own.size ? own : null; // (a battle has up to six ships: with a bright ring on each, none stands out)
  }

  /** Have the renderer show this world, with the camera on its ships. */
  private dressArena(world: World): void {
    this.renderer.setTheme(world.theme);
    this.showOwn();
    this.renderer.updateCamera(world, 0, true);
  }

  startDemo(): void {
    super.startDemo();
    this.orderShips();
  }

  happened(ev: SimEvent, world: World): void {
    this.sound.onEvent(ev, world);
  }
  shipBuilt(): void {
    this.sound.built();
  }
  playResult(cue: ResultCue): void {
    this.sound.result(cue);
  }
  silence(): void {
    this.sound.reset();
  }

  /** How finely, for the reports. */
  private drawnAs(): string {
    return savingBattery() ? 'saving battery' : this.renderer.lowPower ? 'low' : 'high';
  }

  /** What goes on, for the reports of errors. */
  private now(): GameNow {
    const { online, world, matchStats, matchId } = this,
      fight = world !== this.demo,
      differs = online?.differsIn(this.recording);
    return {
      tags: {
        mode: this.mode,
        state: this.state,
        screen: this.sidePage ?? this.overlay ?? 'none',
        online: online ? online.role : 'no',
        tweaked: this.fightTweaked,
        ...(matchId && { match: matchId }),
      },
      details: {
        ...matchStats?.info,
        ...(fight && this.current?.reportInfo()),
        frames_played: this.played,
        last_frame_ms: Math.round(this.frameMs * 10) / 10,
        // (On the menu computers fight in the background, and on the campaign's map until there has been a battle.)
        ...(world && {
          [fight ? 'fight_seconds' : 'background_seconds']: Math.round(world.time * 100) / 100,
          [fight ? 'in_fight' : 'in_background']: world.ships
            .map((s) => `${reportedShip(s.cfg.id)}${s.alive ? '' : ' (destroyed)'}`)
            .join(', '),
        }),
        ...(this.rewatch.replay && { watching: 'a replay' }),
        ...(online && {
          paused: online.hostTicks?.paused ? 'yes' : 'no',
          other_release: online.mixed ? String((online.mixed as Partial<Release>).id).slice(0, 40) : 'the same',
        }),
        ...(differs && {
          differs_after_steps: differs.step,
          our_fingerprint: differs.ours,
          host_fingerprint: differs.hosts,
        }),
      },
      ...(this.recording && {
        fight: () =>
          this.fightTweaked === 'yes'
            ? { without: 'its rules are tweaked' }
            : writeFight(this.recording!, this.config.ships, differs),
      }),
    };
  }

  /** A match starts (here or online): count it, and start measuring how smoothly it draws. */
  trackMatch(): void {
    this.endTracking('quit');
    const mode = this.current!,
      humans = mode.people();
    const who = this.practice.on
      ? 'practice'
      : this.online
        ? this.online.watching
          ? 'watching'
          : 'online'
        : ['ai-vs-ai', 'vs-ai', 'two-players'][humans];
    const quality = this.drawnAs();
    countEvent(
      `match/${this.mode}${this.seating.inMission ? '-pve' : this.seating.hasGoal ? `-${this.seating.goal.kind}` : this.seating.inTeams ? '-teams' : ''}/${who}`,
    );
    if (!isAgainstComputer(this.mode)) {
      if (isCustom(this.arena.hazards)) countEvent('arena/custom');
      const rule = this.reportedRule(this.arena.rule);
      if (rule !== 'none') countEvent(`arena/rule/${rule}`);
      if (this.arena.changing && this.mayChangeBody) countEvent('arena/changing');
    }
    this.matchStats = new MatchStats(
      {
        mode: this.mode,
        players: who,
        quality,
        tweaked: this.fightTweaked,
        ...(isAgainstComputer(this.mode)
          ? {}
          : {
              hazards: isCustom(this.arena.hazards) ? 'custom' : this.arena.hazards,
              rule: this.reportedRule(this.arena.rule),
            }),
        ...mode.startInfo(),
      },
      who === 'online' ? new NetStats() : undefined,
    );
  }

  /** The match being measured is over: send its numbers. */
  endTracking(how: 'finished' | 'quit'): void {
    if (this.matchStats) {
      reportMatch(this.matchStats, how);
      leaveTrail(`match ${how}`);
    }
    this.matchStats = null;
    this.endUsage(how === 'finished');
  }

  usageFromPage(): FromPage {
    const { volume, muted } = this.sound,
      files = this.online?.me ? ownFiles(this.tweaks.files) : this.tweaks.files;
    return {
      changed_settings_json: {
        ...changedSettings(),
        ...(volume !== 1 && { volume: Math.round(volume * 100) / 100 }),
        ...(muted && { muted }),
      },
      tweaked_field_names_json: tweakedFields(files, this.readJson),
    };
  }

  sendUsage(match: SentMatch): void {
    sendUsage(match);
  }
  /** Tells the usage service a step of what happened in an online game. */
  sendOnlineStep(step: NotedStep): void {
    sendOnlineStep(step);
  }
  newRoom(link: Channel, me: number, code: string): OnlineSession {
    return new OnlineSession(this, link, me, code);
  }

  /**
   * Which player the touch controls fly: online your own ship (either set of
   * keys does), offline the first human. Null when nobody here is flying.
   */
  touchPlayer(): number | null {
    if (this.state !== 'playing' || this.spectating) return null;
    if (this.online) return 0; // OnlineSession.localInput reads both players' keys
    const [first] = this.playersHere();
    return first === undefined ? null : this.playerAt(first);
  }

  /**
   * Player i's keys for the next tick, with the touch stick's heading turned
   * into left / right for ship `ship` (see src/settings/touch.ts). `turnsQueued`: online,
   * the input applies a few ticks from now, after turns already sent
   * (left = +1, right = -1 each), so steer from where those leave the ship.
   */
  humanInput(i: number, keys = this.keys.player(i), ship = i, turnsQueued = 0): Input {
    const aim = this.touchAim(i, ship, turnsQueued);
    if (!aim) return keys;
    const turn = steerToward(aim.off, aim.step);
    return { ...keys, left: keys.left || turn.left, right: keys.right || turn.right };
  }

  /**
   * How far ship `ship` is from player i's touch-stick heading (radians,
   * anticlockwise positive), after `turnsQueued` turns still to come, and how
   * far one tick turns it. Null while the stick points nowhere.
   */
  touchAim(i: number, ship = i, turnsQueued = 0): { off: number; step: number } | null {
    const aim = this.keys.touch[i]?.aim,
      world = this.shown,
      s = world?.ships[ship];
    if (aim == null || !world || !s) return null;
    const step = turnIn(times(s.cfg.turnRate, statMultiplier(s, 'turnMultiplier')), world.dt);
    return { off: headingOff(aim, s.angle, step, turnsQueued), step };
  }

  /** The player to speak to as "you": the only one flying from this screen. Null if two do, or nobody. */
  get you(): number | null {
    const here = this.playersHere();
    return here.length === 1 ? here[0] : null;
  }

  playerName(p: number): string {
    if (p === this.you) return 'You';
    return (
      this.fightNames[p] ||
      (this.you === null || this.fightCrowd
        ? `Player ${this.playerAt(p) + 1}`
        : this.online
          ? 'Your opponent'
          : 'The computer')
    );
  }

  togglePause(): void {
    const paused = this.state === 'paused';
    super.togglePause();
    if (paused) this.last = performance.now(); // none of the pause counts as time gone by
  }

  /** Sounds stop where they are while the fight, or its replay, stands still, and go on with it. */
  holdSound(): void {
    this.sound.hold(
      this.state === 'paused' ||
        this.onlinePaused ||
        this.resuming ||
        (!!this.rewatch.replay && (this.rewatch.replay.still || !!this.sidePage)),
    );
  }

  /** Whoever plays here can't just now (see watchLookAway): a local match, or a replay, waits until they say to go on. */
  lookedAway(): void {
    if (this.rewatch.reel || this.skipping) return; // (it is soon over, and nobody flies in it)
    if (this.rewatch.replay) {
      this.rewatch.replay.held = false; // (letting go of the timeline may go unnoticed)
      if (!this.rewatch.replay.paused) this.rewatch.pause();
      return;
    } // (online too: it is this player's own)
    if ((this.online && !this.online.gauntlet.alone) || !this.controllers.some((c) => 'human' in c)) return;
    if (this.state === 'playing') this.togglePause();
    else if (this.state === 'between') {
      this.hold = null;
      this.render();
    } else if (this.state !== 'paused') return;
    this.keys.clearPressed(); // an Esc pressed just before must not end the pause
  }

  /** How far Esc, Enter or a button has been held towards this, 0 to 1. */
  holdProgress(action: HeldAction): number {
    return this.hold?.action === action ? rampUp(this.hold.seconds, HOLD_SECONDS) : 0;
  }

  /** The ids of the ships people fly here (not the computer's): a local pause shows them even when cloaked. */
  playersShips(): ReadonlySet<number> {
    const people = this.people();
    return new Set(this.world?.ships.filter((_, i) => people.includes(i)).map((s) => s.id));
  }

  /** The page is out of sight: another tab or app is in front, or the phone sleeps. */
  get hidden(): boolean {
    return document.visibilityState === 'hidden';
  }

  /** Something happened that a player looking elsewhere waits for: the tab's title says so until they look, or it is so no more (null). */
  notify(text: string | null): void {
    if (text === null) {
      this.seen();
      return;
    }
    if (!this.hidden) return;
    this.ownTitle ??= document.title;
    document.title = text;
  }

  /** The player looks at the page again, or has nothing left to look for. */
  seen(): void {
    if (this.ownTitle !== null) document.title = this.ownTitle;
    this.ownTitle = null;
  }

  /** Host: someone has taken the other seat. */
  opponentJoined(): void {
    this.notify(this.online!.joinedNews);
    this.sound.joined();
  }

  /** Where this player's ship is on the screen: the countdown's numbers come out of it. Null until it has been drawn, or once it is lost. */
  launchSpot(player: number): Spot | null {
    const ship = this.world?.ships[player];
    return ship?.alive && this.rendering ? this.renderer.spotOf(ship) : null;
  }

  /** A fight is on, and nobody has paused it. */
  get fighting(): boolean {
    return this.state === 'playing' && !this.onlinePaused;
  }

  /** Either player moves the pause menu's highlight (or that of the box while waiting) with their up / down keys; Enter presses it. */
  pauseKeys() {
    const enter = this.keys.consumeEnter(); // first, or it only moves the highlight for a player who flies with it
    let choice = this.pauseChoice;
    for (const k of this.steering) {
      if (this.keys.consume(k.thrust)) choice = 0;
      if (k.down && this.keys.consume(k.down)) choice = 1;
    }
    if (enter) {
      if (choice === 0) this.resume();
      else this.quitMatch();
      return;
    }
    if (choice !== this.pauseChoice) {
      this.pauseChoice = choice;
      this.render();
    }
  }

  /**
   * Whether Enter takes a gauntlet's offer to fly on without the other player. Not in a pause where it is for the highlighted
   * button, or where they are only slow to answer or looking elsewhere: for a guest there is no way back from it.
   */
  get enterCarriesOn(): boolean {
    return !this.onlinePaused || (this.pauseChoice === 0 && !!this.online?.awaited);
  }

  private choosingKeys(mode: GameMode, dt: number): void {
    this.dialogGrace -= dt;
    mode.choosingKeys();
  }

  // ---------------------------------------------------------------- watching a fight again (src/app/rewatch.ts)

  /** A replay is on screen, or the highlights. */
  get replayed(): boolean {
    return this.overlay === 'replay' || this.overlay === 'highlights';
  }

  /** The key that plays the highlights again from the result screen: H, unless it is used for something else, or a player flies with it. */
  get highlightsKey(): string | undefined {
    const { replay, pause, mute, mode, ark, settings } = this.config.controls;
    return [replay, pause, mute, mode, ark, settings].includes(HIGHLIGHTS_KEY)
      ? undefined
      : this.unlessFlown(HIGHLIGHTS_KEY);
  }

  showHighlights(then: () => void, skipped: boolean): boolean {
    return this.rewatch.showHighlights(then, skipped);
  }
  skippedTo(world: World): void {
    world.drainEvents();
    this.renderer.cut(world, new Map());
    this.renderer.updateCamera(world, 0, true);
    this.sound.newFight(this.renderer.ownSeats); // (or what went on unheard would sound now)
  }
  forgetReplay(): void {
    this.rewatch.forget();
  }

  clearFight(): void {
    this.renderer.reset();
  }

  /** Show another world of the same match. */
  switchWorld(world: Fight): void {
    this.world = world;
    this.acc = 0;
    this.renderer.reset();
    this.renderer.updateCamera(world, 0, true);
    this.sound.newFight(this.renderer.ownSeats); // (it is the same fight)
  }

  showHands(step: number): void {
    const before = this.controllers;
    super.showHands(step);
    if (this.controllers !== before) this.showOwn();
  }

  // ---------------------------------------------------------------- loop

  /** `at`: when the browser says this frame began. That can be before the last thing here to look at the clock, and time never runs backwards. */
  frame(at: number): void {
    const now = Math.max(at, this.last);
    if (this.played && now - this.last < UP_WITHIN_MS) this.isUp();
    if (this.matchStats && this.fighting && this.startsIn <= 0 && !this.skipping)
      this.matchStats.frame(now - this.last);
    this.frameMs = at - this.last;
    const passed = (now - this.last) / 1000,
      dt = Math.min(0.1, passed);
    if (this.online) this.online.pace.asleep += passed - dt;
    this.last = now;
    const f = this.fps;
    if (now - f.since >= 500) {
      f.text = `${Math.round(Math.min((f.frames * 1000) / (now - f.since), this.mostPictures))} fps`;
      f.frames = 0;
      f.since = now;
    }
    try {
      if (this.renderer.followWindow()) this.redraw = true;
      if (this.redraw) {
        this.render();
        this.redraw = false;
      }
      if (!this.manual) this.tick(dt);
      this.played++;
      this.steady += dt;
      if (this.steady >= STEADY_SECONDS) this.failedFrames = 0;
    } catch (err) {
      if (!this.goesOn(err)) return;
    }
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * A frame failed with this error. One can go wrong without harm to the next, so the game goes on, but not with
   * an online match: its step may be half done, and the two sides no longer in step. False if too many
   * have failed, so that the game has stopped.
   */
  goesOn(err: unknown): boolean {
    this.failedFrames++;
    this.steady = 0;
    this.redraw = true;
    this.keys.clearPressed(); // a key whose action fails doesn't get to do it again
    if (this.online && this.state !== 'menu') {
      try {
        this.online.playable(() => {
          throw err;
        }); // reports it, and leaves with a message
        return true;
      } catch (leaving) {
        err = leaving;
      }
    }
    const what = String(err),
      stopped = this.failedFrames >= MOST_FAILED_FRAMES;
    if (!this.reported.has(what) && (stopped || this.reported.size < MOST_REPORTED)) {
      this.reported.add(what);
      globalThis.reportError(err); // to the browser, as if nobody had caught it
    }
    if (!stopped) return true;
    this.sound.reset();
    const stop = () => {
      this.online?.close();
      this.onStopped?.(err);
    };
    if (this.overlay === 'tweaks' && this.editor)
      this.stoppedBehindEditor = stop; // there may be unsaved edits in it
    else {
      if (this.overlay === 'tweaks') this.overlay = 'menu'; // or it would still open once it has come (not drawn: that may be what fails)
      stop();
    }
    return false;
  }

  /** The game can be used now. */
  isUp(): void {
    this.onUp?.();
    this.onUp = undefined;
  }

  /**
   * Stop the real-time loop; the caller drives time with tick(dt). Used to
   * record replays at a steady frame rate however slow the machine is.
   */
  setManual(on = true) {
    this.manual = on;
    this.isUp();
  }

  /** Have a little fight with this hazard play on `picture`. Returns how to end it. */
  addMiniature(picture: HTMLCanvasElement, hazard: MiniatureHazard): () => void {
    try {
      const m = new Miniature(picture, this.config, hazard, () => this.renderer);
      this.miniatures.add(m);
      return () => {
        this.miniatures.delete(m);
        m.handOver();
      };
    } catch (err) {
      // the page does without it
      globalThis.reportError(err);
      return () => {};
    }
  }

  /** Skip drawing (tests that only check game state run much faster without it). */
  setRendering(on = true) {
    this.rendering = on;
  }

  /** The pause key was pressed, or Esc: the buttons say "(Esc)" whatever the pause key is. */
  pausePressed(): boolean {
    return this.keys.consume(this.config.controls.pause) || this.keys.consume('Escape');
  }

  /** Can this be done now? */
  private mayDo(action: HeldAction): boolean {
    switch (action) {
      case 'stopWaiting':
        return !!this.online?.mayStopWaiting; // the opponent isn't back, or given up on
      // Also if the next fight started meanwhile (online the other player may start it).
      case 'leave':
      case 'hangUp':
        return this.state === 'between' || this.state === 'playing';
      case 'resetTweaks':
        return this.overlay === 'tweaks';
      default:
        return (this.current ?? this.picked).mayHold(action);
    }
  }

  /** The button that does this is pressed, and may be held from now on. False if it can't be. */
  holdButton(action: HeldAction): boolean {
    if (this.choosing && this.dialogGrace > 0) return false; // the screen came up under a thumb that was flying
    if (!this.mayDo(action)) return false;
    this.hold = { action, by: 'button', seconds: 0 };
    return true;
  }

  /** The button that does this is let go (not another, which may be held by now). If that was too early its bar stays a moment, so that a mere tap shows it too. */
  releaseButton(action: HeldAction): void {
    if (this.hold?.by === 'button' && this.hold.action === action) this.letGo(this.hold);
  }

  private letGo(hold: NonNullable<Game['hold']>): void {
    hold.letGo ??= 0;
    hold.seconds = Math.max(hold.seconds, LEAST_BAR_SECONDS);
  }

  /**
   * Esc, Enter or a button, once it has been held long enough, does what it is held for. Esc let go sooner was a tap: in
   * a match that stands still that opens the box to leave from.
   */
  holdOn(dt: number): void {
    const { hold } = this;
    if (!hold) return;
    const { action, by } = hold;
    if (!this.mayDo(action)) {
      this.hold = null;
      return;
    }
    if (hold.letGo !== undefined) {
      hold.letGo += dt;
      if (hold.letGo >= BAR_STAYS_SECONDS) this.hold = null;
      return;
    }
    const keys = [this.config.controls.pause, 'Escape'];
    if (
      by === 'button' ||
      (by === 'Enter'
        ? this.keys.enterHeld
        : by === 'key'
          ? this.keys.isDown(this.campaign.retreatKey)
          : keys.some((k) => this.keys.isDown(k)))
    ) {
      hold.seconds += dt;
      if (this.holdProgress(action) < 1) return;
      this.hold = null;
      switch (action) {
        case 'stopWaiting':
          this.online!.stopWaiting();
          break;
        case 'leave':
        case 'hangUp':
          this.quitMatch();
          break;
        case 'resetTweaks':
          this.editor!.edits.reset();
          break;
        default:
          (this.current ?? this.picked).held(action);
      }
      return;
    }
    if (by === 'Enter' || by === 'key') {
      this.letGo(hold);
      return;
    }
    this.hold = null;
    if (!keys.some((k) => k !== undefined && this.keys.released.has(k))) return; // cut short, not let go
    if (action === 'stopWaiting' && this.state !== 'between') this.pauseOrWait();
  }

  tick(dt: number): void {
    // The config editor owns the keyboard (it closes itself on Esc).
    if (this.overlay === 'tweaks') {
      if (this.pausePressed()) this.closeEditor();
      this.keys.clearPressed();
    }
    if (this.overlay === 'online' && !this.sidePage) {
      // The host / join dialog owns the keyboard: Esc closes it, the mute key still mutes, the settings still open,
      // nothing else reaches the picker. (Of what is typed in the room-code field, only Esc and the function keys get here.)
      this.dialogGrace -= dt;
      if (this.pausePressed() && this.dialogGrace <= 0) this.leaveOnline();
      if (this.keys.consume(this.config.controls.mute)) this.sound.muteKey();
      if (this.keys.consume(this.settingsKey)) this.toggleSettings();
      this.keys.clearPressed();
    }
    if (this.sidePage) {
      // Nor does anything here reach the picker or the pause behind it: Esc and Enter go back, the mute key still mutes, and the settings' own key opens or closes them.
      if (this.pausePressed() || this.keys.consumeEnter()) this.leaveSidePage();
      if (this.keys.consume(this.config.controls.mute)) this.sound.muteKey();
      if (this.keys.consume(this.settingsKey)) this.toggleSettings();
      this.keys.clearPressed();
    }
    // Before the keys of controls.json, which may be the same: the replay's buttons name these.
    if (this.rewatch.replay) {
      const shown = this.overlay === 'replay'; // (not still getting ready)
      if (this.keys.consume('Space') && shown) this.rewatch.pause();
      if (this.keys.consume('KeyH') && shown) this.rewatch.slow();
      if (this.keys.consumeEnter() /* not a rematch, from here */) this.rewatch.skip();
    }
    if (this.current?.keysFirst && this.choosing) this.choosingKeys(this.current, dt);
    if (this.parted && !this.rewatch.replay) this.partedKeys(dt); // (in a replay, Esc goes back to the result first)
    if (this.waitMenu && (this.onlinePaused || !this.netWaiting())) {
      this.waitMenu = false;
      this.render();
    }
    if (this.online?.gauntlet.mayCarryOn && !this.parted && !this.waitMenu) {
      // the match stands still
      if (this.state === 'playing') this.dialogGrace -= dt; // (else it is done with choosingKeys)
      if (this.enterCarriesOn && this.keys.consumeEnter() && this.dialogGrace <= 0) this.online.gauntlet.carryOn();
    }
    if (this.pausePressed()) {
      if (this.optionsOpen) this.showOptions(false);
      else if (this.online?.mayStopWaiting) this.hold = { action: 'stopWaiting', by: 'Esc', seconds: 0 };
      else if (this.state === 'playing' || this.state === 'paused') this.pauseOrWait();
      else if (this.rewatch.reel) this.rewatch.skip();
      else if (this.rewatch.replay) this.rewatch.end();
      else if (this.state === 'over') this.showMenu();
      else if (this.state === 'between' && !this.current?.back())
        this.hold = { action: 'leave', by: 'Esc', seconds: 0 };
    }
    if (this.state === 'paused' || this.onlinePaused || this.waitMenu) this.pauseKeys();
    if (this.current && !this.current.keysFirst && this.choosing && !this.parted) this.choosingKeys(this.current, dt);
    if (this.state === 'menu' || this.state === 'over') {
      this.resultGrace -= dt;
      if (this.keys.consumeEnter() && (this.state === 'menu' || this.resultGrace <= 0)) this.startMatch();
    }
    if (this.keys.consume(this.modeKey) && this.state === 'menu') this.setMode(this.nextMode);
    if (this.rewatch.possible && !this.rewatch.replay && this.keys.consume(this.replayKey)) this.rewatch.watch();
    if (this.rewatch.hasHighlights && !this.rewatch.replay && this.keys.consume(this.highlightsKey))
      this.rewatch.watchHighlights();
    if (this.state === 'playing') this.current?.fightKeys();
    if (this.state === 'menu' && this.mode === 'gauntlet' && this.runMode.today) this.runMode.daily.keepUp();
    if (this.sidePage === 'leaderboard' && this.gauntlet.board.today) this.gauntlet.boardMode.daily.keepUp();
    this.holdOn(dt);
    const muteKey = this.config.controls.mute;
    if (muteKey && this.keys.consume(muteKey)) this.sound.muteKey();
    if (this.keys.consume(this.settingsKey)) this.toggleSettings(); // (openSidePage leaves a fight alone)
    if (this.state === 'menu') this.menuKeys();
    this.keys.clearPressed();

    const real = dt;
    if (this.rewatch.replay?.slow) dt *= SLOW_MOTION;
    const running = !(this.rewatch.replay && (this.rewatch.replay.still || this.sidePage)) && this.running;
    this.advance(dt);

    if (this.online) this.online.playable(() => this.show(dt, running, real));
    else this.show(dt, running, real);
  }

  playWorld(dt: number): void {
    const { rewatch } = this;
    if (!rewatch.replay || (!this.sidePage && rewatch.play(dt))) super.playWorld(dt);
  }

  /**
   * How much time the arena's next picture has to move on by, or null if this frame needs none (src/render/draw-pace.ts).
   * `real`: seconds since the last frame. `passed`: those that the arena moved on. `settling`: the last picture was not yet of a pause at rest. `drift`: how far from its place each ship is drawn.
   */
  private pictureDue(
    real: number,
    passed: number,
    settling: boolean,
    drift?: ReadonlyMap<number, Drift>,
  ): { real: number; passed: number } | null {
    const r = this.renderer,
      world = this.shown;
    // Ships can still move though no time passes: in an online pause a guest's glide to where they really were.
    const places = passed
      ? ''
      : world?.ships
          .map((s) => {
            const d = drift?.get(s.id);
            return [s.x + (d?.x ?? 0), s.y + (d?.y ?? 0), 100 * (s.angle + (d?.angle ?? 0))].map((n) => n.toFixed(1));
          })
          .join();
    const due = this.pace.due({
      real,
      passed,
      most: this.mostPictures,
      arriving: settling || r.arriving || this.miniatures.size > 0, // (they draw on the arena's canvas)
      on: [r, r.sized, world],
      looks: [world?.time, places, r.waited, [...r.revealCloaked].join(), settings()],
    });
    if (due || this.pace.still) this.fps.frames++; // (a picture that stands still is as good as drawn)
    return due;
  }

  /** The most pictures of the arena drawn a second. */
  private get mostPictures(): number {
    return savingBattery() ? this.config.game.render.batterySaver.maxFramesPerSecond : Infinity;
  }

  /** Draw the world, play its sounds and bring the HUD up to date. `running`: time passes in this state. */
  show(dt: number, running: boolean, real = dt): void {
    if (this.rewatch.replay?.jumped && this.replayed && this.world === this.rewatch.replay.world) return; // it is between two moments: keep the picture of the last
    // A paused picture holds still, the camera too (and a shake would go on where it stands, never dying away),
    // so the ships stay where the pause screen leaves them clear. One waiting for an opponent gone quiet
    // moves only as far as the match does.
    const standstill = this.onlinePaused || this.netWaiting();
    const passed =
      (!running && !this.choosing) /* the last explosion still fades */ || this.onlinePaused || this.resuming
        ? 0
        : standstill
          ? this.online!.played
          : dt;
    const settling = !passed && this.renderer.shake !== 0;
    if (!passed) this.renderer.shake = 0;
    this.renderer.revealCloaked = this.state === 'paused' ? this.playersShips() : NO_SHIPS;
    this.renderer.wingman = this.online?.gauntlet.wingman ?? null;
    this.renderer.severalFly = this.severalFly;
    this.renderer.steered = this.state === 'playing' || this.state === 'paused' ? this.renderer.ownSeats : NOBODY;
    this.renderer.waited = this.replayed || this.state === 'menu' ? 0 : this.waited; // (neither a replay nor the demo has a countdown)
    // What is left over of a step says how far between the last two to draw. (Online, waiting for keys can leave more.)
    const world = this.shown,
      ahead = world !== this.world ? this.online!.ahead! : null;
    if (passed && this.world) this.stepShare = ahead ? ahead.share : rampUp(this.acc, this.world.dt);
    if (
      this.rendering &&
      (CARD_SCREENS.includes(this.overlay) || this.onlinePaused) /* (its pause screen is up over no overlay) */
    )
      this.portraits.work(); // (the pictures that these screens asked for)
    // (The campaign's map hides the arena. While a fight is worked out unseen the last picture stays, but a pause is drawn.)
    const drawing = this.rendering && this.overlay !== 'campaign' && !(this.skipping && this.state === 'playing');
    const due = drawing ? this.pictureDue(real, passed, settling, ahead?.drift) : null;
    if (!drawing) this.fps.frames++;
    if (due) {
      for (const m of this.miniatures) {
        // (first: they draw where the frame then goes)
        try {
          m.show(due.real);
        } catch (err) {
          this.miniatures.delete(m);
          globalThis.reportError(err);
        } // the game does without it
      }
      this.renderer.render(world, due.passed, due.real, this.stepShare, ahead?.drift);
    }
    this.sound.setAmbient(this.state === 'menu');
    this.holdSound();
    if (this.onlinePaused || this.resuming) {
      /* the sound is held */
    } else if (standstill || this.choosing || this.skipping) this.sound.reset();
    else if (running) {
      const v = this.renderer.view;
      this.sound.update(
        world,
        v && { x: v.x, width: v.h * (this.renderer.aspect ?? 16 / 9) },
        this.world?.ships,
        this.rewatch.replay?.slow ? SLOW_MOTION : 1,
      );
    }
    this.hud.update();
    this.updates.look();
    // Redraw the UI when something that changes on its own does: which ship each player has or has coming back, the countdown to a fight, what is held (Esc, Enter or a button), the countdown for a silent opponent, the online status line. And once a pause's first picture is drawn, whose ships the pause screen leaves clear.
    const live = [
      this.world?.ships.map((s) => (s.returns ? 'back' : s.id)),
      this.rewatch.toldMoment?.at,
      this.campaign.mayRetreat,
      this.countdown,
      this.melee.out.join(),
      this.melee.grounded,
      this.skipping,
      this.newRule?.id,
      this.onlinePaused,
      (this.state === 'paused' || this.onlinePaused) && this.pace.still,
      this.hold && this.holdProgress(this.hold.action),
      this.state === 'between' && this.online?.absence && this.online.givesUpIn,
      this.online && netInfoText(this.online),
      this.netWaiting() && [this.online!.givesUpIn, this.online!.longStalled],
    ].join('|');
    if (live !== this.live) {
      this.live = live;
      this.render();
    }
  }

  // ---------------------------------------------------------------- online (see online.ts)

  /** The other side is gone: Enter goes on (for a host whose room is open, to wait for someone else), Esc to the menu. */
  partedKeys(dt: number): void {
    this.dialogGrace -= dt;
    const esc = this.pausePressed(),
      enter = this.keys.consumeEnter();
    if (this.dialogGrace > 0) return;
    if (enter && this.online?.gauntlet.mayCarryOn) this.online.gauntlet.carryOn();
    else if (enter && this.online?.waiting) this.waitForNext();
    else if (enter && this.parted?.rejoin) this.rejoinParted();
    else if (enter || esc) this.leaveParted();
  }

  /**
   * The tab is closing or going to another page: say goodbye now, as the other side can't tell that from a
   * bad connection. A page the browser keeps (`kept`), to show again on Back, leaves the online game properly.
   * A guest in the middle of a match may only be reloading: the host is told so, and the invite leads back to it. So may a
   * host: the others are told so too, and the room, with the match in it, is kept for the page that comes back.
   */
  pageClosing(kept: boolean): void {
    const room =
      this.parted?.reopen ??
      this.lobby.roomToReopen ??
      this.lobby.again ??
      (kept ? null : this.online ? this.online.roomToReopen : this.lobby.openRoom);
    const back = !!room && saveRoomToReopen({ ...room, id: this.onlineLog.room ?? undefined });
    if (this.online && !this.online.closed) this.online.note('left', { reason: 'page-closed' });
    if (!kept) this.lobby.givesUp('page-closed');
    if (!this.online || this.online.gauntlet.alone) return; // (one who flies on alone has nobody to tell, and keeps the run)
    if (this.online.me >= 1 && this.online.inMatch) {
      this.online.close(true);
      if (kept) this.leaveOnline({ keepInvite: true });
      return;
    }
    if (kept)
      this.leaveParted(); // (with the invite, if it still leads to a room we lost touch with)
    else this.online.close(back);
  }

  dropInvite(): void {
    forgetInvite();
  }

  toast(text: string, ms = 6000, offerReload = false): void {
    this.toastText = text;
    this.toastAction = offerReload ? { label: 'Reload', run: () => location.reload() } : null;
    this.render();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.closeToast(), ms);
  }

  closeToast(): void {
    clearTimeout(this.toastTimer);
    this.toastText = this.toastAction = null;
    this.render();
  }
}
