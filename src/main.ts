// The game in its page: the loop, what the keys do in a fight and on each screen, replays, the HUD, drawing and sound. The rules of
// the menu and of matches are in match-flow.ts, which it extends. The page starts it in boot.ts. Importing this
// starts nothing, so the unit tests can run it in Node too (test/bare-game.ts).

import { loadConfig, readJsonWithin } from './config.ts';
import { countFightFiles, tweakedReadJson } from './tweaks.ts';
import { placePointers } from './edge-pointers.ts';
import type { ConfigEditor, ConfigEditorOptions } from './editor.ts';
import { World } from './sim.ts';
import { firstVisit, homeHintClosed, saveHomeHintClosed, saveRoomToReopen, takeRoomToReopen } from './choices.ts';
import { Renderer, type Gpu } from './render.ts';
import { lowDetail, setSetting, settings, type Settings } from './settings.ts';
import { Miniature, type MiniatureHazard } from './miniature.ts';
import { HOLD_SECONDS, Keyboard, watchLookAway, watchTouch } from './input.ts';
import { needsHomeScreen, ScreenLight, watchFullScreen } from './screen.ts';
import { ARROWS, boundKeys } from './key-names.ts';
import { controlsFor, ownKeys, type KeyLayout } from './key-layouts.ts';
import { findLetters } from './key-letters.ts';
import { rebind, slotName, type KeySlot } from './rebind.ts';
import { headingOff, steerToward } from './touch.ts';
import { circleMeetsBox } from './ui-layout.ts';
import { fightColors, starters, teamColors } from './sides.ts';
import { shipAfter, shipsToCome } from './sim/gates.ts';
import { statMultiplier } from './sim/ships.ts';
import { isPowered, modeToTell } from './sim/abilities.ts';
import { angleOf, times, turnIn } from './angles.ts';
import { Sound } from './audio.ts';
import { forgetInvite, OnlineLobby } from './online.ts';
import { MatchStats, NetStats, countEvent, describeDevice, reportDuel, reportedShip, reportError, reportMatch, reportPlayerProblem } from './telemetry.ts';
import { TeamMatch } from './teams.ts';
import { Replay } from './replay.ts';
import { mountUi, netInfoText } from './ui.tsx';
import { holdText } from './campaign-words.ts';
import { canHelp, HELP_KINDS, nextInReserve } from './ark-help.ts';
import { MatchFlow, isBuild, percent, shipToBuild, type HeldAction, type Overlay, type TweakInfo } from './match-flow.ts';
import { COOP_SIDES, type CoopRun } from './coop.ts';
import type { GauntletRun } from './gauntlet.ts';
import { isAgainstComputer } from './modes.ts';
import { actionsAt, END_TURN, hasWorkLeft, mayEndTurn, type MapAction } from './campaign-words.ts';
import { sameHex, type Hex } from './hex.ts';
import { Portraits } from './portraits.ts';
import type { Campaign, FleetShip } from './campaign.ts';
import { tradeShip } from './rival.ts';
import { rampUp } from './curves.ts';
import type { Spot } from './framing.ts';
import { clamp, clock, notDownloaded } from './util.ts';
import { $ } from './element.ts';
import { RANDOM_SHIP } from './picks.ts';
import type { Ui } from './ui.tsx';
import type { Point, SimEvent } from './entities.ts';
import type { ResultCue } from './fight-cues.ts';
import type { Color, Config, ControlsConfig, Input, KeyCode, PlayerKeys, ShipConfig, Slot, TweakFiles } from './types.ts';

/** No ships, for `Renderer.revealCloaked` outside a local pause, and nobody, for `Renderer.steered`. */
const NO_SHIPS: ReadonlySet<number> = new Set(), NOBODY = NO_SHIPS;

/** Change what an element says, only when that is something new. */
const setText = (el: Element | null, text: string): void => { if (el && el.textContent !== text) el.textContent = text; };

/** How long a frame may spend getting a replay to the part it shows, in milliseconds. */
const REPLAY_CATCH_UP_MS = 40;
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

/** Reads config files for the editor: later saves, and online matches, wait for a save to finish, so it can't take for ever. */
const savingReadJson = readJsonWithin(20);

/** The match flow (match-flow.ts) with a page: what draws and sounds it, the keys, and the loop that plays it. */
export class Game extends MatchFlow {
  /** Each player's colour: of the fight on screen or its result if it is a melee, else of the menu. */
  get colors(): readonly Color[] {
    const { render } = this.config.game;
    if (this.fightCrowd && this.world) return fightColors(this.world);
    if (this.inCoop) return teamColors(render, COOP_SIDES);
    return this.inTeams && this.fleets.length ? teamColors(render, this.crowd.map((p) => p.side!)) : render.playerColors;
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
  /** The page's own title, while the tab says something else (notify). */
  ownTitle: string | null = null;
  ui: Ui;
  /** The config editor, once it has been opened: most players never do, so its code is a file of its own. */
  editor: ConfigEditor | undefined;
  /** Fetches that file. */
  loadEditor: () => Promise<Pick<typeof import('./editor.ts'), 'ConfigEditor'>> = () => import('./editor.ts');
  last = 0;
  onStopped?: (err: unknown) => void;
  /** Called once the game runs well enough to be used. */
  onUp?: () => void;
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
  manual = false;
  rendering = true;
  /** The little fights on the page now (How to play). */
  readonly miniatures = new Set<Miniature>();
  /** Pictures of ships and places, for the campaign's screens. */
  readonly portraits = new Portraits(() => this.renderer, () => this.render());
  /** The hex the player looks at on the campaign's map. Null: the ark's. */
  mapCursor: Hex | null = null;
  /** The list in the map's panel: the ships that can be built, what makes the ark better, or the perks of a new ace. */
  list: 'ships' | 'ark' | 'ace' | 'market' | 'rival' | null = null;
  /** The blueprint (ship id) that the player wants from the market's table, while they pick one to give. */
  wanted: string | null = null;
  /** The player is picking a way to send a probe. */
  probing = false;
  /** What a blueprint has just got, for a screen reader. */
  improvedNow = '';
  /** The list of improvements to choose from is open, with this one (id) picked: '' for none yet. Null if it is closed. */
  improving: string | null = null;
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
  /** Playing by touch: show the on-screen flight pad and ability buttons (src/touch.ts). */
  touchUi = false;
  /** Say how an iPhone gets the game full screen. */
  homeHint = needsHomeScreen() && !homeHintClosed();
  /** Keeps the screen lit for a host who waits and for spectators, who touch nothing. (Players do.) */
  screenLight = new ScreenLight();
  /** The frame rate, for whoever has that on: frames drawn in the last half second, per second. */
  fps = { frames: 0, since: 0, text: '' };

  /** `standIns`: for the unit tests, which have neither a GPU nor a page to draw on (test/bare-game.ts). */
  constructor(config: Config, tweaks: TweakInfo = {}, standIns?: { gpu: Gpu; ui: Ui; editor: (options: ConfigEditorOptions) => ConfigEditor }) {
    super(config, tweaks);
    this.renderer = new Renderer($('#view'), config.game, standIns?.gpu);
    this.shippedKeys = config.controls;
    this.config = { ...config, controls: controlsFor(settings(), config.controls) };
    this.keys = new Keyboard(this.config.controls, () => this.fighting);
    this.keys.capture = { wants: () => this.sidePage === 'keys' && !!this.rebinding, take: (code) => this.takeKey(code) };
    findLetters(() => this.render());
    this.touchUi = watchTouch((on) => {
      this.touchUi = on;
      if (!on) this.touchOnly = false; // (a key was pressed; it changes nobody's pilot, so that it does what the menu says)
      this.render();
    });
    this.touchOnly = this.touchUi;
    this.oneHumanByTouch();
    watchFullScreen(() => this.render());
    watchLookAway(() => this.lookedAway());
    this.sound = new Sound(config.sound);
    this.lobby = new OnlineLobby(this);
    this.ui = standIns?.ui ?? mountUi($('#ui'), this);
    this.editor = standIns?.editor(this.editorOptions());
    this.sound.onChange = () => this.render();
    window.addEventListener('pagehide', (e) => {
      if (this.played < 2 && performance.now() - this.last < LEFT_WITHIN_MS) this.isUp(); // (from the second frame on, `frame` knows better)
      this.pageClosing(e.persisted);
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) takeRoomToReopen(); }); // Back to this page: that was no reload
    // Engines, beams and what is building up (a charge, a flare's warning) start again by themselves on return.
    document.addEventListener('visibilitychange', () => { if (this.hidden) this.sound.pageHidden(); else this.seen(); this.online?.sightChanged(); });
    window.addEventListener('online', () => this.leaderboard.resume());
    window.addEventListener('storage', () => this.leaderboard.otherTab());
    this.leaderboard.resume();
    this.render();
  }

  /** Redraw the menus, overlays and HUD frame from the game's state (see ui.tsx). */
  render() {
    this.ui.render();
    this.orderShips();
    this.screenLight.keepOn(this.spectating || (this.lobby.role === 'host' && !!this.lobby.pending));
  }

  /** Have the ships that come next built ahead: the next match's while a menu is up, so that it starts without a wait. */
  orderShips(): void {
    const { shipYard } = this.renderer;
    const fighting = this.state === 'playing' || this.state === 'paused' || !!this.replay;
    const world = this.shown, moreToCome = fighting && !!world?.ships.some((s) => shipsToCome(world, s) > 0);
    if (fighting && !moreToCome) { shipYard.stop(); return; }
    if (!world || this.manual || !this.rendering) return; // (the demo comes first)
    // In a fight, each player's next ship: it has to be there the moment its gate lets it out. And those that the first frame is still to take.
    // On the practice range also those a key away.
    const inFight = () => [
      ...world.ships.flatMap((s) => [...(this.renderer.views.has(s.id) ? [] : [s.cfg]), shipAfter(world, s) ?? []].flat()),
      ...(this.practice ? [this.shipBeside(1), this.shipBeside(-1)] : []),
    ];
    shipYard.order(fighting ? inFight() : this.nextShips());
  }

  /** The ships the next match (or the next duel of a team battle) will be between, as far as this browser knows. */
  nextShips(): ShipConfig[] {
    if (this.gauntlet && this.state === 'between') return [this.gauntlet.ship, this.gauntlet.fight.ship];
    if (this.coopRun && this.state === 'between') return this.coopRun.start.seats.map((s) => s.ship);
    if (this.mode === 'campaign') return this.keptCampaign?.wing ?? [];
    if (this.mode === 'gauntlet' && this.today) return this.todaysShips ? [this.todaysShips.ship, this.todaysShips.opponents[0]] : [];
    if (this.inCoop) return [0, 1].map((i) => this.ship(this.upcoming(i)));
    if (this.mode === 'gauntlet') return [this.ship(this.upcoming(0))]; // (who comes is drawn as the run starts)
    // (On the way back to the menu, the battle is gone before the state changes.)
    if (this.state === 'between' && this.teamMatch) return this.teamMatch.nextDuel().map(({ id }) => this.ship(id));
    if (this.inTeams && this.fleets.length) return starters(this.fleets.map((f) => f.team), this.crowd.map((p) => p.side!)).flatMap((id) => (id ? [this.ship(id)] : [])); // (a guest may be waiting for the host's)
    if (this.withTeams) return this.picks.flatMap((p) => p.team.slice(0, 1).map((id) => this.ship(id)));
    // Online the host draws for Random, so nobody else knows what it will be.
    const known = this.picks.map((p, i) => (p.ship !== RANDOM_SHIP || !this.online || this.online.me === 0 ? this.upcoming(i) : null));
    return known.filter((id) => id !== null).map((id) => this.ship(id));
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
  get modeKey(): string | undefined { return this.unlessFlown(this.config.controls.mode, this.withTeams ? [] : ['primary']); }

  /** The key that starts the result screen's replay: none if a player flies with it, as they may still be pressing it when the fight ends, or if tweaks from before it came gave it another use. */
  get replayKey(): string | undefined {
    const { replay, pause, mute, mode } = this.config.controls;
    return [pause, mute, mode].includes(replay) ? undefined : this.unlessFlown(replay);
  }

  /** The key that calls the ark in a battle of the campaign: none if a player flies with it, or it does something else. */
  get arkKey(): string | undefined {
    const { ark, pause, mute, mode } = this.config.controls;
    return [pause, mute, mode].includes(ark) ? undefined : this.unlessFlown(ark);
  }
  /** The key that is held to call for a way out of a battle of the campaign: none if a player flies with it, or it does something else. */
  get retreatKey(): string | undefined {
    const { ark, retreat, pause, mute, mode } = this.config.controls;
    return [ark, pause, mute, mode].includes(retreat) ? undefined : this.unlessFlown(retreat);
  }
  /** The key for what the ark can do at this place in the list, while it is up. */
  helpKey(i: number): string | undefined {
    const { ark, pause, mute, mode } = this.config.controls, key = `Digit${i + 1}`;
    return [ark, pause, mute, mode].includes(key) ? undefined : this.unlessFlown(key);
  }

  /** The key that does what the gear in the corner does: none if a player flies with it, or it does something else, if only on this screen. */
  get settingsKey(): string | undefined {
    const { settings: key, pause, mute, mode, replay, ark } = this.config.controls;
    const here = this.replay ? ['Space', 'KeyH'] : this.campaign && this.choosing ? ['Space'] : []; // (see tick and campaignKeys)
    return [pause, mute, mode, replay, ark, ...here].includes(key) ? undefined : this.unlessFlown(key);
  }

  /** The key, unless a player has it for one of their own uses, `except` these. */
  private unlessFlown(key: string | undefined, except: string[] = []): string | undefined {
    return this.config.controls.players.some((keys) => boundKeys(keys).some(([use, flown]) => flown === key && !except.includes(use))) ? undefined : key;
  }

  /** The keys on the practice range for the ship before and the next one: none for one that player 1 flies with, or that does something else. */
  get stepKeys(): { before?: string; next?: string } {
    const { pause, mute, mode, settings: settingsKey, players: [one] } = this.config.controls, taken = [pause, mute, mode, settingsKey, ...boundKeys(one).map(([, key]) => key)];
    const free = (key: string) => (taken.includes(key) ? undefined : key);
    return { before: free('KeyB'), next: free('KeyN') };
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
  leaveSidePage(): void { this.openSidePage(this.sidePage === 'keys' ? 'settings' : null); }

  /** The gear in the corner, or its key: open the settings, or close them. */
  toggleSettings(): void { this.openSidePage(this.sidePage === 'settings' ? null : 'settings'); }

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
    const { controls, note } = code === 'Escape' && slot.use !== 'pause' ? { note: '' } : rebind(this.config.controls, slot, code);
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

  private keysChanged(): void { this.useKeys(); this.render(); }

  /** The keys that move the highlight on a screen that has one: every player's, and those of the arrows that have no other use. */
  get steering(): Partial<PlayerKeys>[] {
    const { players, pause, mute, mode, replay, ark, retreat, settings: settingsKey } = this.config.controls;
    const taken = new Set<KeyCode | undefined>([pause, mute, mode, replay, ark, retreat, settingsKey, ...players.flatMap((k) => boundKeys(k).map(([, key]) => key))]);
    return [...players, Object.fromEntries(Object.entries(ARROWS).filter(([, key]) => !taken.has(key)))];
  }

  /** The player sets something on the Settings page. It counts at once. */
  changeSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
    setSetting(key, value);
    this.useKeys(); // (which another tab may have changed: it comes along)
    if (key === 'letters' && !this.rebinding) this.keyNote = ''; // (it says the old names)
    // How finely to draw is settled as a renderer is made.
    if (lowDetail() !== this.renderer.lowPower) {
      const rocks = this.renderer.brokenRocks(), world = this.shown;
      this.renewRenderer();
      this.renderer.rockPieces = rocks;
      if (world) this.dressArena(world);
      this.matchStats?.changeQuality(this.renderer.lowPower ? 'low' : 'high');
      describeDevice();
    }
    this.render();
  }

  setOverlay(name: Overlay): void {
    $('#tweaks').hidden = name !== 'tweaks' || !this.editor; // the config editor is drawn by editor.ts, not ui.tsx (but for LoadingEditor)
    if (name === 'campaign') { this.mapCursor = null; this.probing = false; this.improvedNow = ''; this.list = this.campaign?.newAce ? 'ace' : null; this.improving = this.campaign?.choices.length && !this.campaign.battle ? '' : null; }
    if (name === 'pause') this.renderer.revealCloaked = this.playersShips(); // for the pause screen's first look, before the next frame
    super.setOverlay(name);
  }

  // ---------------------------------------------------------------- config tweaks

  /** What the config editor needs of the game. */
  editorOptions(): ConfigEditorOptions {
    return {
      root: $('#tweaks'),
      readJson: savingReadJson,
      ships: this.ownConfig.ships,
      apply: (files) => this.applyTweaks(files),
      // The 'online' overlay: hosting or joining, perhaps with a connection on its way.
      mayReload: () => !this.online && this.state === 'menu' && this.overlay !== 'online',
      onClose: () => this.editorClosed(),
      onFailed: (reason) => this.saveFailed(reason),
      onSettled: () => { this.online?.maybeStart(); this.render(); },
    };
  }

  /** The editor could not save or apply its tweaks. If it has closed, the game says so, and the host is not ready: it expected the new rules. */
  saveFailed(reason: string): void {
    if (this.overlay === 'tweaks') return;
    if (this.online?.me === 0) { this.picks[0].ready = false; this.online.sendPick(); }
    this.toast(`Your tweaks were not applied. ${reason}`, 15000);
  }

  /** The config editor. Online only the host has it (in the picker), and saving there applies the tweaks without reloading. */
  openEditor() {
    if (this.online && this.online.me !== 0) return;
    // Online, no match starts while the host edits, or until what it saved applies (OnlineSession.maybeStart). Its "ready" is off until it's back in the picker.
    if (this.online) { this.picks[0].ready = false; this.online.sendPick(); }
    this.setOverlay('tweaks');
    if (this.editor) this.showEditor(this.editor);
    else void this.firstOpenEditor();
  }

  private showEditor(editor: ConfigEditor): void {
    editor.edits.live = !!this.online;
    void editor.open();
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
      this.toast(!missing ? 'Something went wrong in the config editor, so it could not open.'
        : `Could not load the config editor. Check your internet connection, ${this.online ? 'and after this room, ' : ''}reload the page and try again.`, 15000, missing && !this.online);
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
    else this.showMenu();
  }

  /**
   * Play with newly saved tweaks without reloading (that would drop an online game, or a match started
   * since they were saved); an online host sends them to the guest and spectators. Returns what happened, for the editor to say.
   * They take time to load, and the host may have closed the editor or left the game meanwhile: then
   * a match it plays on its own, or a game it joined as a guest, goes on as it is, and they apply after it.
   */
  async applyTweaks(files: TweakFiles): Promise<string> {
    const loaded = await loadConfig(tweakedReadJson(savingReadJson, files));
    const n = Object.keys(files).length;
    this.tweaks = { ...this.tweaks, files, tweaked: n, tweaksOff: false, saved: n };
    this.ownConfig = { game: loaded.game, ships: loaded.ships, teams: loaded.teams, gauntlet: loaded.gauntlet, campaign: loaded.campaign, tweaks: countFightFiles(files) };
    const hosting = this.online?.me === 0;
    if (hosting || (!this.online && this.state === 'menu')) {
      this.useGameConfig(this.ownConfig);
      if (this.overlay !== 'tweaks') this.startDemo(); // the editor has closed: the menu shows a demo again
    }
    if (this.editor) this.editor.edits.ships = loaded.ships;
    // Sounds and connection settings are set up once, as the page loads.
    const later = (['sound', 'net'] as const).some((k) => JSON.stringify(loaded[k]) !== JSON.stringify(this.config[k]));
    if (later && this.overlay !== 'tweaks') this.toast('Your changes to sound or online play take effect when you next load the page.'); // the editor is not there to say it
    this.online?.configChanged();
    return (hosting ? `Sent to your ${this.online?.otherIs ?? 'opponent'} and anyone watching.` : 'They apply from the next match.')
      + (later ? ' Changes to sound or online play take effect when you next load the page.' : '');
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

  pointOut(): void { this.showOwn(); }

  /** Which ships are those of whoever plays here, for the camera, the rings and the sounds: also one that they are about to take over. */
  private showOwn(): void {
    const { renderer } = this, here = this.playersHere(), next = this.takeOvers.flatMap((t) => (t.until === null ? [t.seat] : [])), own = renderer.ownSeats = this.sound.ownSeats = new Set([...here, ...next]);
    renderer.followed = here.length === 1 ? next[0] ?? here[0] : null;
    renderer.people = new Set([...this.people().filter((i) => i !== this.online?.wingman), ...next]); // (for good: a replay may come once the session with a wingman is over)
    renderer.pointedOut = this.campaign && own.size ? own : null; // (a battle has up to six ships: with a bright ring on each, none stands out)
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

  happened(ev: SimEvent, world: World): void { this.sound.onEvent(ev, world); }
  playResult(cue: ResultCue): void { this.sound.result(cue); }
  silence(): void { this.sound.reset(); }

  /** A match starts (here or online): count it, and start measuring how smoothly it draws. */
  trackMatch(): void {
    if (this.matchStats) reportMatch(this.matchStats, 'quit');
    const humans = this.inCoop ? 2 : isAgainstComputer(this.mode) ? (this.campaign ? this.playersHere().length : 1) : this.picks.filter((p) => p.human).length;
    const who = this.practising ? 'practice' : this.online ? (this.online.watching ? 'watching' : 'online') : ['ai-vs-ai', 'vs-ai', 'two-players'][humans];
    const quality = this.renderer.lowPower ? 'low' : 'high';
    countEvent(`match/${this.mode}${this.inTeams ? '-teams' : ''}/${who}`);
    this.matchStats = new MatchStats({
      mode: this.mode,
      players: who,
      quality,
      tweaked: this.fightTweaked,
      ...(this.mode === 'duel' && !this.practising /* where they change */ ? { ships: this.picks.map((p) => reportedShip(p.ship)).join(' vs ') } : {}),
    }, who === 'online' ? new NetStats() : undefined);
  }

  /** A duel was fought to the end: report its ships, crew and winner. Online only the host reports, so a duel counts once. */
  duelOver(world: World, crewStart: number[]): void {
    if (this.fightCrowd || (this.online && this.online.me !== 0)) return; // (they are for the balance of duels)
    const { crew } = TeamMatch.resultOf(world); // crew back aboard from drones counts
    reportDuel({
      ships: world.ships.map((s) => reportedShip(s.cfg.id)),
      crewStart,
      crewEnd: world.ships.map((s, i) => percent(crew[i], s.cfg.crew)),
      winner: world.winners()[0] ?? -1,
      seconds: world.time,
      // Who flew each ship: wins by a person against the computer say little about balance on their own.
      pilots: this.online ? ['human', 'human'] : this.controllers.map((c) => ('ai' in c ? (c.ai.skill === 'normal' ? 'ai' : `ai-${c.ai.skill}`) : 'human')),
      info: { ...this.matchStats?.info ?? { mode: this.mode, tweaked: this.fightTweaked }, ...(this.gauntlet ? this.runInfo(this.gauntlet) : {}) },
    });
  }

  /** What sets a fight of the gauntlet apart from a duel between the same ships. (Upgrades of a player's own go unnamed.) */
  private runInfo({ fight, upgrades }: GauntletRun): Record<string, string> {
    return { gauntlet_fight: String(fight.number), upgrades: this.fightTweaked === 'yes' ? String(upgrades.length) : upgrades.map((u) => u.id).join(' ') };
  }

  /** The match being measured is over: send its numbers. */
  endTracking(how: 'finished' | 'quit'): void {
    if (this.matchStats) reportMatch(this.matchStats, how);
    this.matchStats = null;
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
   * into left / right for ship `ship` (see src/touch.ts). `turnsQueued`: online,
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
    const aim = this.keys.touch[i]?.aim, world = this.shown, s = world?.ships[ship];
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
    return this.fightNames[p] || (this.you === null || this.fightCrowd ? `Player ${this.playerAt(p) + 1}` : this.online ? 'Your opponent' : 'The computer');
  }

  togglePause(): void {
    const paused = this.state === 'paused';
    super.togglePause();
    if (paused) this.last = performance.now(); // none of the pause counts as time gone by
  }

  /** Sounds stop where they are while the fight, or its replay, stands still, and go on with it. */
  holdSound(): void { this.sound.hold(this.state === 'paused' || this.onlinePaused || this.resuming || !!this.replay && (this.replay.still || !!this.sidePage)); }

  /** Whoever plays here can't just now (see watchLookAway): a local match, or a replay, waits until they say to go on. */
  lookedAway(): void {
    if (this.replay) {
      this.replay.held = false; // (letting go of the timeline may go unnoticed)
      if (!this.replay.paused) this.pauseReplay();
      return;
    } // (online too: it is this player's own)
    if ((this.online && !this.online.alone) || !this.controllers.some((c) => 'human' in c)) return;
    if (this.state === 'playing') this.togglePause();
    else if (this.state === 'between') { this.countdownPaused = true; this.hold = null; this.render(); }
    else if (this.state !== 'paused') return;
    this.keys.clearPressed(); // an Esc pressed just before must not end the pause
  }

  /** How far Esc, Enter or a button has been held towards this, 0 to 1. */
  holdProgress(action: HeldAction): number { return this.hold?.action === action ? rampUp(this.hold.seconds, HOLD_SECONDS) : 0; }

  /** The ids of the ships people fly here (not the computer's): a local pause shows them even when cloaked. */
  playersShips(): ReadonlySet<number> {
    const people = this.people();
    return new Set(this.world?.ships.filter((_, i) => people.includes(i)).map((s) => s.id));
  }

  /** The page is out of sight: another tab or app is in front, or the phone sleeps. */
  get hidden(): boolean { return document.visibilityState === 'hidden'; }

  /** Something happened that a player looking elsewhere waits for: the tab's title says so until they look, or it is so no more (null). */
  notify(text: string | null): void {
    if (text === null) { this.seen(); return; }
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
  get fighting(): boolean { return this.state === 'playing' && !this.onlinePaused; }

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
    if (choice !== this.pauseChoice) { this.pauseChoice = choice; this.render(); }
  }

  /**
   * Whether Enter takes a gauntlet's offer to fly on without the other player. Not in a pause where it is for the highlighted
   * button, or where they are only slow to answer or looking elsewhere: for a guest there is no way back from it.
   */
  get enterCarriesOn(): boolean { return !this.onlinePaused || (this.pauseChoice === 0 && !!this.online?.awaited); }

  /** The highlight moves with either player's keys, and Enter takes what is under it. Not the fire keys: the last fight may have ended with one held. */
  gauntletKeys(run: GauntletRun): void {
    const last = Math.max(0, run.offers.length - 1);
    const enter = this.keys.consumeEnter(); // first, as in pauseKeys
    let choice = this.gauntletChoice;
    for (const k of this.steering) {
      if (this.keys.consume(k.left) || this.keys.consume(k.thrust)) choice = Math.max(0, choice - 1);
      if (this.keys.consume(k.right) || (k.down && this.keys.consume(k.down))) choice = Math.min(last, choice + 1);
    }
    if (choice !== this.gauntletChoice) { this.gauntletChoice = choice; this.render(); }
    if (enter) this.chooseOffer(choice);
  }

  /**
   * Two players choose at once, each with their own keys (or on their own screen), and their fire key settles it. A fight may have ended under a finger
   * on that, so it only counts once the screen has been up for a moment, and the same key takes a pick back as long as the other hasn't made theirs.
   */
  coopKeys(run: CoopRun): void {
    const { online } = this;
    this.config.controls.players.forEach((k, keys) => {
      const i = online ? online.me : keys; // (online either set of keys is yours)
      if (i < 0) return; // a spectator's
      const { [i]: was } = this.coopChoice, fire = this.keys.consumeForScreen(k.primary) && this.dialogGrace <= 0;
      let choice = was;
      if (this.keys.consume(k.left) || this.keys.consume(k.thrust)) choice = Math.max(0, choice - 1);
      if (this.keys.consume(k.right) || (k.down && this.keys.consume(k.down))) choice = Math.min(run.offers(i).length - 1, choice + 1);
      if (run.picked[i] === null && choice !== was) { this.coopChoice[i] = choice; this.render(); }
      if (fire) this.chooseCoop(i, this.coopChoice[i]);
    });
  }

  /** On the practice range a key changes ships. */
  practiceKeys(): void {
    const { before, next } = this.stepKeys;
    if (next && this.keys.consume(next)) this.stepShip(1);
    if (before && this.keys.consume(before)) this.stepShip(-1);
  }

  // ---------------------------------------------------------------- campaign

  /** What the buttons for the ark's help showed last. */
  private arkShown = '';
  private helpKeys(): void {
    const { world } = this, shown = [this.mayAskArk, ...HELP_KINDS.map((kind) => canHelp(world!, kind) && (kind !== 'reserve' || nextInReserve(world!)!.id))].join();
    if (shown !== this.arkShown) { this.arkShown = shown; this.render(); } // (a ship of the reserve has come in, or it is decided)
    if (this.keys.consume(this.arkKey)) this.askArk();
    if (this.help !== 'asked') return;
    const kind = HELP_KINDS.find((_, i) => this.keys.consume(this.helpKey(i)));
    if (kind) this.callArk(kind);
  }

  /** The hex that the map's panel is about. */
  get cursor(): Hex { return this.mapCursor ?? this.campaign!.state.ark; }

  pointAt(h: Hex): void {
    this.mapCursor = h;
    this.list = null;
    this.improving = null;
    this.render();
  }

  /** Have the player pick a way for a probe, or not after all. */
  aimProbe(on: boolean): void {
    this.probing = on;
    if (on && sameHex(this.cursor, this.campaign!.state.ark)) this.mapCursor = this.campaign!.probeWay(0)[0] ?? this.campaign!.probeWay(3)[0]; // (one it can go to)
    this.render();
  }

  showList(list: typeof this.list): void {
    this.wanted = null;
    this.list = list;
    this.render();
  }

  /** Open the list of improvements to choose from, with this one picked ('' for none yet), or close it (null). */
  showImprovements(picked: string | null): void {
    this.improving = picked;
    this.render();
  }

  /** Give this ship's blueprint the improvement that is picked, and go on to the next choice if there is one. */
  improve(ship: string): void {
    const { campaign, improving } = this;
    if (!campaign || !improving || !campaign.canImprove(ship, improving)) return;
    const name = (one: { name: string } | undefined) => one?.name ?? '';
    const news = `The ${name(this.shipById(ship))} has ${name(campaign.choices.find((i) => i.id === improving))} now.`;
    this.onMap((c) => { this.improvedNow = news; c.improve(ship, improving); this.improving = c.choices.length ? '' : null; });
  }

  /** Buy a part of the ark. */
  buyPart(id: string): void {
    const one = this.campaign?.knownRefits.find((r) => r.id === id);
    if (one && this.campaign!.canRefit(id)) this.onMap((c) => { this.improvedNow = `The ark has this now: ${one.name}.`; return c.refit(id); });
  }

  /** Give the new ace this perk (id), and go on to the next ace if there is one. */
  choosePerk(perk: string): void {
    const { ship, perks } = this.campaign?.newAce ?? {}, one = perks?.find((p) => p.id === perk);
    if (!ship || !one) return;
    this.onMap((c) => { c.choosePerk(perk); this.improvedNow = `${ship.name} has ${one.name} now.`; this.list = c.newAce ? 'ace' : null; });
  }

  /** Pick a blueprint on the market's table (ship id), to choose which of the ark's goes for it, or none (null). */
  wantPlans(id: string | null): void {
    this.wanted = id;
    this.render();
  }

  /** Give the captain that the ark has met this ship of the fleet for theirs. */
  tradeShip(ship: FleetShip): void {
    this.onMap((c) => { this.list = null; return tradeShip(c, ship); });
  }

  /** Do what a button of the map does. */
  doOnMap(a: MapAction): void {
    if (a.opens) this.showList(a.opens); // (which leaves what the map says as it is)
    else this.onMap(a.run);
  }

  onMap(what: (campaign: Campaign) => unknown, crewFlies = this.crewFlies): void {
    const at = this.campaign?.state.ark;
    this.improvedNow = '';
    this.wanted = null;
    this.probing = false;
    this.hold = null; // what it was held for may be different now
    super.onMap((c) => {
      const came = what(c);
      if (c.state.ark !== at || c.state.battle) this.mapCursor = null; // on to where the ark is now, or who caught it
      return came;
    }, crewFlies);
  }

  /** The same for the buttons of the fleet. What the map says above them stays, so that they don't move away from under the finger. */
  onFleet(what: (campaign: Campaign) => unknown): void {
    const { improvedNow, campaignNews } = this;
    this.onMap((c) => { what(c); this.improvedNow = improvedNow; return campaignNews; });
  }

  /** On the campaign's map: either player's keys move the cursor, Space does the first thing there is to do there, and Enter ends the turn: apart, so that nobody ends one by mistake. While the ark could still do something where it is, Enter has to be held. */
  campaignKeys(campaign: Campaign): void {
    const act = this.keys.consumeForScreen('Space'), end = this.keys.consumeEnter(); // first, as in pauseKeys
    const listed = this.list || this.improving !== null /* which have buttons of their own */, { width, height } = campaign.rules.map;
    let { row, col } = this.cursor;
    for (const k of this.steering) {
      if (this.keys.consumeRepeating(k.left)) col--;
      if (this.keys.consumeRepeating(k.right)) col++;
      if (this.keys.consumeRepeating(k.thrust)) row--;
      if (k.down && this.keys.consumeRepeating(k.down)) row++;
    }
    const to = { row: clamp(row, 0, height - 1), col: clamp(col, 0, width - 1) };
    if (!sameHex(to, this.cursor)) this.pointAt(to);
    else if (!listed && act) { const [first] = actionsAt(campaign, this.cursor, this.probing); if (first) this.doOnMap(first); }
    else if (end && this.mayDo('endTurn')) this.hold = { action: 'endTurn', by: 'Enter', seconds: 0 };
    else if (!listed && !this.probing && end && mayEndTurn(campaign)) this.onMap(END_TURN.run);
  }

  // ---------------------------------------------------------------- replay

  /** The result screen can show the fight again. */
  get canReplay(): boolean { return this.state === 'over' && !!this.recording?.complete; }

  /** Watch the end of the fight again. It starts within a few frames (playReplay). */
  watchReplay(): void {
    if (!this.canReplay || this.replay) return; // (it may be getting ready)
    countEvent('replay');
    const { match } = this.config.game;
    this.replay = new Replay(this.recording!, match.replaySeconds + match.endDelay);
  }

  /** Go to another moment of the fight, from 0 (its start) to 1 (its end). Within a few frames too, if it hasn't been played that far. */
  seekReplay(position: number): void {
    if (!this.replay) return;
    this.replay.seek(position);
    this.render();
  }

  /** The replay's timeline was taken hold of, or let go. */
  holdReplay(held: boolean): void {
    if (!this.replay) return;
    this.replay.held = held;
    this.holdSound();
    if (!held && !this.replay.jumped) this.waitAtEnd();
  }

  /** Sent to the very end, a replay stops there: the result screen would take the timeline away from whoever is using it. */
  waitAtEnd(): void {
    if (this.replay?.over && !this.replay.paused) this.pauseReplay();
  }

  /** Back to the result screen, as it was. */
  endReplay(): void {
    const result = this.resultWorld;
    this.replay = this.resultWorld = null;
    this.showHands(Infinity);
    if (result) this.switchWorld(result);
    this.setOverlay('over');
  }

  clearFight(): void { this.renderer.reset(); }

  /** Show another world of the same match. */
  switchWorld(world: World): void {
    this.world = world;
    this.acc = 0;
    this.renderer.reset();
    this.renderer.updateCamera(world, 0, true);
    this.sound.newFight(this.renderer.ownSeats); // (it is the same fight)
  }

  pauseReplay(): void {
    if (!this.replay) return;
    this.replay.paused = !this.replay.paused;
    this.holdSound();
    this.render();
  }

  slowReplay(): void {
    if (!this.replay) return;
    this.replay.slow = !this.replay.slow;
    this.render();
  }

  showHands(step: number): void {
    const before = this.controllers;
    super.showHands(step);
    if (this.controllers !== before) this.showOwn();
  }

  /** `dt` seconds of the replay. */
  playReplay(replay: Replay, dt: number): void {
    const { world } = replay;
    if (replay.jumped) {
      replay.catchUp(REPLAY_CATCH_UP_MS);
      if (!replay.ready) return; // the screen stays as it is until then (see `show`)
      if (this.world !== world) {
        world.onEvent = (ev, w) => { if (ev.type !== 'over') this.sound.onEvent(ev, w); };
        this.resultWorld = this.world;
        this.switchWorld(world);
        this.setOverlay('replay');
      } else this.sound.newFight(this.renderer.ownSeats);
      this.renderer.cut(world, replay.rockOrigins);
      replay.land(this.rendering ? (dt) => this.renderer.runOn(world, dt) : undefined);
      this.acc = 0;
      this.showHands(replay.at);
      this.renderer.updateCamera(world, 0, true);
      if (!replay.held) this.waitAtEnd();
      return;
    }
    if (replay.still) return;
    for (this.acc += dt; this.acc >= world.dt && !replay.over; this.acc -= world.dt) replay.advance();
    this.showHands(replay.at);
    if (replay.over) this.endReplay();
  }

  // ---------------------------------------------------------------- HUD

  updateHud() {
    if (settings().frameRate) { const el = document.getElementById('fps'); if (el) el.textContent = this.fps.text; }
    if (!this.world || this.state === 'menu') return;
    this.updateTouchControls(); // (first: it measures the page, which is slow after a change to it)
    this.updateAbilityLabels();
    this.world.ships.forEach((s, i) => {
      const p = document.querySelector(`#hud .p${i}`);
      if (!p) return;
      const part = (sel: string) => p.querySelector<HTMLElement>(sel)!; // drawn by ui.tsx's HUD frame
      part('.crew .fill').style.width = `${(100 * s.crew) / s.cfg.crew}%`;
      part('.crew .label').textContent = `Crew ${s.crew}`;
      const { energy } = this.shown!.ships[i]; // (crew are lost once the host says so, but what we use is gone at once)
      part('.energy .fill').style.width = `${(100 * energy) / s.cfg.energy.max}%`;
      part('.energy .label').textContent = `Energy ${Math.floor(energy)}`;
      const boost = part('.boost');
      boost.hidden = !s.alive || !s.boost;
      if (s.boost) { boost.textContent = `${s.boost.what.name} ${Math.ceil(s.boost.t)}`; boost.style.color = s.boost.what.color; }
      p.classList.toggle('dead', !s.alive);
    });
    const holdClock = document.getElementById('hold-clock');
    if (holdClock) { holdClock.textContent = holdText(this.shown); holdClock.hidden = !holdClock.textContent; }
    this.updateEdgePointers();
    const timeline = this.replay && document.querySelector<HTMLInputElement>('#replay-timeline');
    if (timeline) {
      const { position, length } = this.replay!;
      timeline.value = String(Math.round(position * Number(timeline.max)));
      const at = clock(position * length);
      document.getElementById('replay-time')!.textContent = at;
      timeline.ariaValueText = `${at} of ${clock(length)}`;
    }
  }

  /** Show which way a power-up, a transport, a wreck or a gate is that is out of view, and each ship (EdgePointers in ui.tsx), clear of what is marked `data-keep-clear`. */
  updateEdgePointers() {
    const world = this.shown, out = world ? this.renderer.outOfView(world) : [], pointers: { el: HTMLElement; way: Point }[] = [];
    const fill = (id: string, at: (typeof out)[number] | undefined, color = '', name = '') => {
      const el = document.getElementById(id), way = at?.way;
      if (!el) return;
      el.hidden = !way;
      if (!way) return;
      el.style.color = color;
      const label = el.querySelector('.name')!;
      if (label.textContent !== name) label.textContent = name;
      el.querySelector<HTMLElement>('.arrow')!.style.transform = `rotate(${angleOf(way.x, way.y)}rad)`;
      pointers.push({ el, way });
    };
    const sent = out.find((p) => p.what), transport = out.find((p) => p.transport), wayOut = out.find((p) => p.wayOut !== undefined), goal = out.find((p) => p.goal !== undefined), wreck = out.find((p) => p.wreck);
    fill('power-up-pointer', sent, sent?.what!.color, sent?.what!.name);
    fill('transport-pointer', transport, transport?.transport, 'Transport');
    fill('gate-pointer', wayOut ?? goal, this.colors[wayOut?.wayOut ?? goal?.goal ?? 0], 'Gate');
    fill('wreck-pointer', wreck, wreck?.wreck, 'Wreck');
    world?.ships.forEach((_, i) => fill(`ship-pointer-${i}`, out.find((p) => p.player === i), this.colors[i], this.pointerName(i)));
    if (!pointers.length) return;
    // Measure everything first and move the pointers after, so that the page is laid out once.
    const taken = [...document.querySelectorAll('[data-keep-clear]')].map((el) => el.getBoundingClientRect()).filter((box) => box.width > 0);
    const spots = placePointers(pointers.map(({ el, way }) => ({ way, width: el.offsetWidth, height: el.offsetHeight })), { width: window.innerWidth, height: window.innerHeight }, taken);
    pointers.forEach(({ el }, i) => { el.style.transform = `translate(${spots[i].x}px, ${spots[i].y}px) translate(-50%, -50%)`; });
  }

  /** What to call player i in the little room there is at the edge of the screen. */
  pointerName(i: number): string { return i === this.you ? 'You' : this.fightNames[i] || `P${this.playerAt(i) + 1}`; }

  /** Dim the HUD's label of each ability there isn't the energy for (AbilityLabel in ui.tsx). */
  updateAbilityLabels() {
    const world = this.shown;
    if (!world) return;
    for (const label of document.querySelectorAll<HTMLElement>('#hud .ability')) {
      const s = world.ships[Number(label.dataset.player)];
      if (!s) continue;
      const slot = label.dataset.slot as Slot, mode = modeToTell(s, slot);
      label.toggleAttribute('data-no-energy', !isPowered(world, s, slot));
      // (Without a mode to tell too: the ship before may have had one, and React only looks at what it wrote itself.)
      if (mode !== undefined) setText(label.querySelector('.name'), `${s.cfg[slot]!.name || 'Special'}${mode && `: ${mode}`}`);
    }
  }

  /** Dim each on-screen ability button there isn't the energy for, name the mode on one that switches between two, and hide the resting stick from over a ship (see touch-ui.tsx). */
  updateTouchControls() {
    const world = this.shown, s = world?.ships[this.playersHere()[0]];
    if (!world || !s) return;
    const rest = document.getElementById('touch-rest');
    if (rest) {
      const box = rest.getBoundingClientRect();
      // (Your own cloaked ship counts, anyone else's would be given away.)
      rest.toggleAttribute('data-over-ship', this.renderer.shipSpots(world, new Set([s.id])).some((spot) => circleMeetsBox(spot, box)));
    }
    for (const slot of ['primary', 'secondary'] as const) {
      const button = document.getElementById(`touch-${slot}`), mode = modeToTell(s, slot);
      button?.setAttribute('aria-disabled', String(!isPowered(world, s, slot)));
      if (mode !== undefined) setText(button, mode || s.cfg[slot]!.name || 'Special');
    }
  }

  // ---------------------------------------------------------------- loop

  /** `at`: when the browser says this frame began. That can be before the last thing here to look at the clock, and time never runs backwards. */
  frame(at: number): void {
    const now = Math.max(at, this.last);
    if (this.played && now - this.last < UP_WITHIN_MS) this.isUp();
    if (this.matchStats && this.fighting && this.startsIn <= 0) this.matchStats.frame(now - this.last);
    const passed = (now - this.last) / 1000, dt = Math.min(0.1, passed);
    if (this.online) this.online.asleep += passed - dt;
    this.last = now;
    const f = this.fps;
    f.frames++;
    if (now - f.since >= 500) {
      f.text = `${Math.round((f.frames * 1000) / (now - f.since))} fps`;
      f.frames = 0;
      f.since = now;
    }
    try {
      if (this.redraw) { this.render(); this.redraw = false; }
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
        this.online.playable(() => { throw err; }); // reports it, and leaves with a message
        return true;
      } catch (leaving) { err = leaving; }
    }
    const what = String(err), stopped = this.failedFrames >= MOST_FAILED_FRAMES;
    if (!this.reported.has(what) && (stopped || this.reported.size < MOST_REPORTED)) {
      this.reported.add(what);
      globalThis.reportError(err); // to the browser, as if nobody had caught it
    }
    if (!stopped) return true;
    this.sound.reset();
    const stop = () => { this.online?.close(); this.onStopped?.(err); };
    if (this.overlay === 'tweaks' && this.editor) this.stoppedBehindEditor = stop; // there may be unsaved edits in it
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
  setManual(on = true) { this.manual = on; this.isUp(); }

  /** Have a little fight with this hazard play on `picture`. Returns how to end it. */
  addMiniature(picture: HTMLCanvasElement, hazard: MiniatureHazard): () => void {
    try {
      const m = new Miniature(picture, this.config, hazard, () => this.renderer);
      this.miniatures.add(m);
      return () => { this.miniatures.delete(m); m.handOver(); };
    } catch (err) { // the page does without it
      globalThis.reportError(err);
      return () => {};
    }
  }

  /** Skip drawing (tests that only check game state run much faster without it). */
  setRendering(on = true) { this.rendering = on; }

  /** The pause key was pressed, or Esc: the buttons say "(Esc)" whatever the pause key is. */
  pausePressed(): boolean {
    return this.keys.consume(this.config.controls.pause) || this.keys.consume('Escape');
  }

  /** Can this be done now? */
  private mayDo(action: HeldAction): boolean {
    if (isBuild(action)) return this.choosing && this.list === 'ships' && !!this.campaign?.canBuild(shipToBuild(action));
    switch (action) {
      case 'stopWaiting': return !!this.online?.mayStopWaiting; // the opponent isn't back, or given up on
      // Also if the next duel started meanwhile (online the other player may start it).
      case 'leave': return this.state === 'between' || this.state === 'playing';
      case 'newCampaign': return this.overlay === 'menu' && this.mode === 'campaign';
      case 'deleteRuns': return this.overlay === 'menu' && this.mode === 'gauntlet'; // (its button is still there)
      case 'retreat': return this.mayRetreat;
      case 'endTurn': return this.choosing && !this.sidePage && !this.list && this.improving === null && !this.probing && !!this.campaign && hasWorkLeft(this.campaign);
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
   * Esc, Enter or a button, once it has been held long enough, does what it is held for. Esc let go sooner was a tap: between
   * duels that pauses the countdown or lets it go on, and in a match that stands still it opens the box to leave from.
   */
  holdOn(dt: number): void {
    const { hold } = this;
    if (!hold) return;
    const { action, by } = hold;
    if (!this.mayDo(action)) { this.hold = null; return; }
    if (hold.letGo !== undefined) {
      hold.letGo += dt;
      if (hold.letGo >= BAR_STAYS_SECONDS) this.hold = null;
      return;
    }
    const keys = [this.config.controls.pause, 'Escape'];
    if (by === 'button' || (by === 'Enter' ? this.keys.enterHeld : by === 'key' ? this.keys.isDown(this.retreatKey) : keys.some((k) => this.keys.isDown(k)))) {
      hold.seconds += dt;
      if (this.holdProgress(action) < 1) return;
      this.hold = null;
      if (isBuild(action)) this.onMap((c) => { if (c.build(shipToBuild(action))) this.sound.built(); });
      else switch (action) {
        case 'stopWaiting': this.online!.stopWaiting(); break;
        case 'leave': this.quitMatch(); break;
        case 'deleteRuns': this.deleteRuns(); break;
        case 'newCampaign': this.newCampaign(); break;
        case 'retreat': this.retreat(); break;
        case 'endTurn': this.onMap(END_TURN.run); break;
      }
      return;
    }
    if (by === 'Enter' || by === 'key') { this.letGo(hold); return; }
    this.hold = null;
    if (this.choosing) return; // no countdown to stop
    if (!keys.some((k) => k !== undefined && this.keys.released.has(k))) return; // cut short, not let go
    if (action === 'stopWaiting') {
      if (this.state !== 'between') this.pauseOrWait();
      return;
    }
    if (this.state !== 'between') return;
    if (this.online) this.leaveHint = true;
    else this.countdownPaused = !this.countdownPaused;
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
    if (this.replay) {
      const shown = this.overlay === 'replay'; // (not still getting ready)
      if (this.keys.consume('Space') && shown) this.pauseReplay();
      if (this.keys.consume('KeyH') && shown) this.slowReplay();
      this.keys.consumeEnter(); // not a rematch, from here
    }
    if (this.campaign && this.choosing) { this.dialogGrace -= dt; this.campaignKeys(this.campaign); } // (Space too, whatever pauses a fight)
    if (this.parted && !this.replay) this.partedKeys(dt); // (in a replay, Esc goes back to the result first)
    if (this.waitMenu && (this.onlinePaused || !this.netWaiting())) { this.waitMenu = false; this.render(); }
    if (this.online?.mayCarryOn && !this.parted && !this.waitMenu) { // the match stands still
      if (this.state === 'playing') this.dialogGrace -= dt; // (else coopKeys does)
      if (this.enterCarriesOn && this.keys.consumeEnter() && this.dialogGrace <= 0) this.online.carryOn();
    }
    if (this.pausePressed()) {
      if (this.online?.mayStopWaiting) this.hold = { action: 'stopWaiting', by: 'Esc', seconds: 0 };
      else if (this.state === 'playing' || this.state === 'paused') this.pauseOrWait();
      else if (this.replay) this.endReplay();
      else if (this.state === 'over') this.showMenu();
      else if (this.state === 'between' && this.campaign && this.list) this.showList(null);
      else if (this.state === 'between' && this.campaign && this.probing) this.aimProbe(false);
      else if (this.state === 'between' && this.campaign && this.improving !== null) this.showImprovements(null);
      else if (this.state === 'between' && this.campaign) this.showMenu(); // (nothing is lost: it is kept)
      else if (this.state === 'between') this.hold = { action: 'leave', by: 'Esc', seconds: 0 };
    }
    if (this.state === 'paused' || this.onlinePaused || this.waitMenu) this.pauseKeys();
    if (this.gauntlet && this.choosing) { this.dialogGrace -= dt; this.gauntletKeys(this.gauntlet); }
    if (this.coopRun && this.choosing && !this.parted) { this.dialogGrace -= dt; this.coopKeys(this.coopRun); }
    if (this.state === 'menu' || this.state === 'over') { if (this.keys.consumeEnter()) this.startMatch(); }
    else if (this.state === 'between' && this.keys.consumeEnter()) this.nextDuelPressed();
    if (this.keys.consume(this.modeKey) && this.state === 'menu') this.setMode(this.nextMode);
    if (this.canReplay && !this.replay && this.keys.consume(this.replayKey)) this.watchReplay();
    if (this.practice) this.practiceKeys();
    if (this.help && this.state === 'playing') this.helpKeys();
    if (this.mayRetreat && this.keys.consume(this.retreatKey)) {
      if (this.help === 'asked') this.askArk(); // (the list goes, as it is in the place of the button that shows how far it is)
      this.hold = { action: 'retreat', by: 'key', seconds: 0 };
    }
    if (this.state === 'menu' && this.mode === 'gauntlet' && this.today) this.daily.keepUp();
    this.holdOn(dt);
    this.countDown(dt);
    const muteKey = this.config.controls.mute;
    if (muteKey && this.keys.consume(muteKey)) this.sound.muteKey();
    if (this.keys.consume(this.settingsKey)) this.toggleSettings(); // (openSidePage leaves a fight alone)
    if (this.state === 'menu') this.menuKeys();
    this.keys.clearPressed();

    if (this.replay?.slow) dt *= SLOW_MOTION;
    const running = !(this.replay && (this.replay.still || this.sidePage)) && this.running;
    this.advance(dt);

    if (this.online) this.online.playable(() => this.show(dt, running));
    else this.show(dt, running);
  }

  playWorld(dt: number): void {
    if (this.replay) { if (!this.sidePage) this.playReplay(this.replay, dt); }
    else super.playWorld(dt);
  }

  /** Draw the world, play its sounds and bring the HUD up to date. `running`: time passes in this state. */
  show(dt: number, running: boolean): void {
    if (this.replay?.jumped && this.overlay === 'replay') return; // it is between two moments: keep the picture of the last
    // A paused picture holds still, the camera too (and a shake would go on where it stands, never dying away),
    // so the ships stay where the pause screen leaves them clear. One waiting for an opponent gone quiet
    // moves only as far as the match does.
    const standstill = this.onlinePaused || this.netWaiting();
    const passed = (!running && !this.choosing /* the last explosion still fades */) || this.onlinePaused || this.resuming ? 0 : standstill ? this.online!.played : dt;
    if (!passed) this.renderer.shake = 0;
    this.renderer.revealCloaked = this.state === 'paused' ? this.playersShips() : NO_SHIPS;
    this.renderer.wingman = this.online?.wingman ?? null;
    this.renderer.steered = this.state === 'playing' || this.state === 'paused' ? this.renderer.ownSeats : NOBODY;
    this.renderer.waited = this.overlay === 'replay' || this.state === 'menu' ? 0 : this.waited; // (neither a replay nor the demo has a countdown)
    // What is left over of a step says how far between the last two to draw. (Online, waiting for keys can leave more.)
    const world = this.shown, ahead = world !== this.world ? this.online!.ahead! : null;
    if (passed && this.world) this.stepShare = ahead ? ahead.share : rampUp(this.acc, this.world.dt);
    if (this.rendering && this.mode === 'campaign' && (this.overlay === 'campaign' || this.overlay === 'menu')) this.portraits.work();
    if (this.rendering && this.overlay !== 'campaign' /* which hides the arena */) {
      for (const m of this.miniatures) { // (first: they draw where the frame then goes)
        try { m.show(dt); } catch (err) { this.miniatures.delete(m); globalThis.reportError(err); } // the game does without it
      }
      this.renderer.render(world, passed, dt, this.stepShare, ahead?.drift);
    }
    this.sound.setAmbient(this.state === 'menu');
    this.holdSound();
    if (this.onlinePaused || this.resuming) { /* the sound is held */ }
    else if (standstill || this.choosing) this.sound.reset();
    else if (running) {
      const v = this.renderer.view;
      this.sound.update(world, v && { x: v.x, width: v.h * (this.renderer.aspect ?? 16 / 9) }, this.world?.ships, this.replay?.slow ? SLOW_MOTION : 1);
    }
    this.updateHud();
    // Redraw the UI when something that changes on its own does: which ship each player has, the countdown to a fight, what is held (Esc, Enter or a button), the countdown between duels, the one for a silent opponent, the online status line. And once an online pause's first picture is drawn, whose ships the pause screen leaves clear.
    const live = [this.world?.ships.map((s) => s.id), this.mayRetreat, this.countdown, this.onlinePaused, this.hold && this.holdProgress(this.hold.action), this.state === 'between' && [Math.ceil(this.betweenTimer), this.online?.absence && this.online.givesUpIn, this.countdownPaused, this.leaveHint], this.online && netInfoText(this.online), this.netWaiting() && [this.online!.givesUpIn, this.online!.longStalled]].join('|');
    if (live !== this.live) { this.live = live; this.render(); }
  }

  // ---------------------------------------------------------------- online (see online.ts)

  /** The other side is gone: Enter goes on (for a host whose room is open, to wait for someone else), Esc to the menu. */
  partedKeys(dt: number): void {
    this.dialogGrace -= dt;
    const esc = this.pausePressed(), enter = this.keys.consumeEnter();
    if (this.dialogGrace > 0) return;
    if (enter && this.online?.mayCarryOn) this.online.carryOn();
    else if (enter && this.online?.waiting) this.waitForNext();
    else if (enter && this.parted?.rejoin) this.rejoinParted();
    else if (enter || esc) this.leaveParted();
  }

  /**
   * The tab is closing or going to another page: say goodbye now, as the other side can't tell that from a
   * bad connection. A page the browser keeps (`kept`), to show again on Back, leaves the online game properly.
   * A guest in the middle of a match may only be reloading: the host is told so, and the invite leads back to it.
   */
  pageClosing(kept: boolean): void {
    const room = this.parted?.reopen ?? this.lobby.roomToReopen ?? this.lobby.again;
    if (room) saveRoomToReopen(room);
    if (!this.online || this.online.alone) return; // (one who flies on alone has nobody to tell, and keeps the run)
    if (this.online.me >= 1 && this.online.inMatch) {
      this.online.close(true);
      if (kept) this.leaveOnline({ keepInvite: true });
      return;
    }
    if (kept) this.leaveParted(); // (with the invite, if it still leads to a room we lost touch with)
    else this.online.close();
  }

  dropInvite(): void { forgetInvite(); }

  toast(text: string, ms = 6000, offerReload = false): void {
    this.toastText = text;
    this.toastAction = offerReload ? { label: 'Reload', run: () => location.reload() } : null;
    this.render();
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { this.toastText = null; this.toastAction = null; this.render(); }, ms);
  }
}
