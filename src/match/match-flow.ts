// What happens around the fights: the picker, who is ready, starting and ending matches, pausing,
// the result, going back to the menu, and joining and leaving online play. It draws and plays nothing and never
// touches the page, so it runs in Node too, as many at a time as a test likes (unit/src/online/fakes/game.ts). The Game
// (main.ts) is one of these with a page: it runs the clock, and draws and sounds what happens here.
//
// A rule about what may happen, or what it changes, goes here. What only a player sees or hears of it goes in
// main.ts, called through one of the abstract methods if it can't wait for the next frame.

import { AIPilot } from '../ai/ai.ts';
import { leaveTrail, reportError } from '../telemetry/telemetry.ts';
import {
  loadArena,
  loadLocalChoices,
  loadName,
  saveArena,
  saveLocalChoices,
  saveName,
  type LocalChoices,
  type PlayerChoice,
  type RoomToReopen,
} from './choices.ts';
import { resultCue, type ResultCue } from '../sim/fight-cues.ts';
import {
  checkArena,
  isCustom,
  ownArena,
  ruleOf,
  sameArena,
  underRule,
  type ArenaChoice,
} from '../melee/arena-choice.ts';
import type { CustomHazards } from '../sim/world/custom-hazards.ts';
import { isAgainstComputer, isMode, isOnlineMode, tabOf, TABS, type Mode, type Tab } from '../config/modes.ts';
import { CampaignMode } from './modes/campaign.ts';
import { CoopMode } from './modes/coop.ts';
import { DuelMode, PracticeMode } from './modes/duel.ts';
import { GauntletMode } from './modes/gauntlet.ts';
import { MeleeMode } from './modes/melee.ts';
import { MeleeSeating, type MeleeSides } from '../melee/melee-seating.ts';
import { holdText } from '../campaign/fight-words.ts';
import { goalText } from '../melee/goals.ts';
import type { GameMode } from './modes/mode.ts';
import { DIALOG_GRACE_SECONDS, type BrokerState, type Link, type Lobby, type OnlineRoom } from './online-room.ts';
import { ReadyKeys } from './ready-keys.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { isFilter, listShips, stepPick } from './picks.ts';
import { isShipSort } from '../melee/ship-sort.ts';
import { RELEASE, type Release } from '../browser/release.ts';
import { packInput } from '../replay/packed-input.ts';
import { Recording, type FightSetup } from '../replay/replay.ts';
import { Fight } from '../sim/fight.ts';
import { MAX_THINGS, type World, type WorldOptions } from '../sim/world/world.ts';
import { isSkill } from '../config/skill.ts';
import { forThese, NO_TALLY, withResult, type Tally } from './tally.ts';
import { type Seat, shipNumber, type ShipNumber } from '../sim/world/seats.ts';
import { resultOf } from '../fight-setup/teams.ts';
import type { MatchStats } from '../telemetry/telemetry.ts';
import { newId } from '../maths/util.ts';
import { MatchUsage, type FromPage, type SentMatch } from './match-usage.ts';
import { countFightFiles, tweaksCampaign, tweaksMissions } from '../config/tweaks.ts';
import type { Ship, SimEvent } from '../sim/world/entities.ts';
import type { ActionCue } from '../sound/audio.ts';
import type { Keyboard } from '../settings/input.ts';
import { boundKeys } from '../config/key-names.ts';
import { cleanName, NO_NAMES } from '../settings/player-name.ts';
import type { ArkHelp } from '../fight-setup/ark-help.ts';
import type {
  ArenaRule,
  Config,
  Input,
  PlayerKeys,
  ReadJson,
  ShipConfig,
  TweakFiles,
  HazardLevel,
  Skill,
} from '../config/types.ts';
import type { Act } from './screen-keys.ts';
import { chance, newSeed } from '../maths/chance.ts';
import { readShipped } from '../config/shipped-config.ts';
import { RANDOM_SHIP, SURPRISE } from '../config/reserved-ids.ts';
import { fightTheme, hazardsWith, type FightSetting } from '../fight-setup/fight-setting.ts';
import { BOTH_PLAYERS, HOST, PLAYER_1, PLAYER_2, type PlayerNumber, playerNumber } from '../config/players.ts';

/**
 * What takes holding a button (HoldButton) or its key, as it can't be undone: build a ship (its id) in a campaign, leave a gauntlet run (also from the pause screen) or a campaign's map, leave an online fight by the status line (`hangUp`, apart from 'leave' as both buttons may be on a screen), give up on a silent opponent, as the host of a match that stands still, delete this browser's runs from the leaderboard, give up a campaign for a new one, end a
 * campaign's turn while the ark could still do something, drop all config tweaks, or close their editor with unsaved changes.
 */
export type HeldAction =
  | 'leave'
  | 'hangUp'
  | 'stopWaiting'
  | 'deleteRuns'
  | 'newCampaign'
  | 'endTurn'
  | 'retreat'
  | 'resetTweaks'
  | 'closeEditor'
  | `build ${string}`
  | `take out ${string}`;

/** 'stopped': an online fight that stands still for good, as the other side is lost. */
export type GameState = 'menu' | 'playing' | 'paused' | 'between' | 'over' | 'stopped';
export type Overlay =
  | 'menu'
  | 'pause'
  | 'over'
  | 'replay'
  | 'highlights'
  | 'gauntlet'
  | 'campaign'
  | 'online'
  | 'tweaks'
  | 'stopped'
  | null;

/** Saved config tweaks in use this visit. */
export interface TweakInfo {
  files?: TweakFiles;
  tweaked?: number;
  tweaksOff?: boolean;
  saved?: number;
}

/** What a player may do about an online game that ended. */
export interface Leaving {
  /** The invite link still leads to the room. */
  keepInvite?: boolean;
  /** Reload: this copy of the game is an old one... */
  reload?: boolean;
  /** ...and it is the host's: the reload opens this room again. */
  reopen?: RoomToReopen;
  /** Wait for the host to reload, and join this room again. */
  rejoin?: string;
  /** We are trying to get back in by ourselves already (OnlineLobby.returnNote). */
  returns?: boolean;
}

/** Who flies a ship: the person with the keys of player `human`, or the computer. A target is flown by nobody, and neither is a ship that a player lost and won't get another for. */
export type Controller = { human: PlayerNumber } | { ai: AIPilot } | { target: true };
/** `tweaks`: how many tweaked files they come from (countFightFiles). */
export type GameFiles = Pick<Config, 'game' | 'ships' | 'teams'> &
  Partial<Pick<Config, 'gauntlet' | 'campaign' | 'missions'>> & { tweaks?: number };

/** What else a fight starts with than who sits where. */
export interface FightStart extends Omit<WorldOptions, 'seed' | 'hazardLevel' | 'theme' | 'endless' | 'maxThings'> {
  /** (Default: as the menu has them, with its special rule.) */
  hazards?: HazardLevel;
  /** What is special about the arena, in a fight of the campaign, and what the ark's help does. */
  setting?: FightSetting;
  help?: ArkHelp;
  /** The practice range: it never ends, and whoever isn't a person is a target. */
  practice?: boolean;
}

/** What a player flies who has never picked a ship: one that takes some hits and is easy to aim. */
const FIRST_SHIP = 'concord_explorer';
/** How many seconds of a fight its special rule stays on screen, after the countdown. */
const RULE_SECONDS = 4;
/** How many seconds "Go!" stays once a counted-down fight has begun. */
const GO_SECONDS = 0.8;
/** A frame plays no more steps than this of a fight on screen: on a page that can't keep up, the fight goes slower. */
const MOST_STEPS_A_FRAME = 30;
/** How long a frame may spend on a fight that is worked out unseen (MeleeMode.skip), in milliseconds: the page stays responsive. */
const SKIP_FRAME_MS = 30;

export abstract class MatchFlow {
  /** Which release this page runs, as the other player of an online game is told. (A field for the tests, which set it.) */
  release: Release = RELEASE;
  /** Reads the game's own config files. (A field for the tests, which give a page others.) */
  readJson: ReadJson = readShipped;
  config: Config;
  tweaks: TweakInfo;
  ownConfig: GameFiles;
  /** How many tweaked files the rules, ships and teams in use come from (online, the host's). */
  tweaksInUse: number;
  state: GameState = 'menu';
  world: Fight | null = null;
  controllers: Controller[] = [];
  /** Whether two or more people fly in this fight, here or online. It is kept for the result and the replay, when the online session may be over. */
  severalFly = false;
  /** Seconds that have passed but are not played yet: less than a step. */
  acc = 0;
  /** The two columns of the menu. */
  readonly pair: PlayerPick[];
  /** Those who fly in the melee on screen, or flew in it: the room may have changed since. Null if it is another kind of fight. */
  fightCrowd: PlayerPick[] | null = null;
  /** What the menu was last set to for local play: remembered in this browser, and put back after playing online. */
  localChoices: LocalChoices = loadLocalChoices();
  /** The ship each player gets next if they picked Random, drawn ahead so that it can be built ahead too. */
  drawn: string[];
  mode: Mode = 'duel';
  /** What the melee's tab goes back to: a duel, or a melee of other sides. */
  private lastFight: 'duel' | 'melee' = 'duel';
  /** Who sits down for a melee, on which side and with what. */
  readonly seating = new MeleeSeating(this);
  /** Only touch has been used on this phone or tablet, and its one aiming stick flies one ship: only player 1 can be human. A key press shows that there is a keyboard. */
  touchOnly = false;
  /** The hazards and the special rule (picked on the menu, remembered in this browser; online, both players share them). */
  arena: ArenaChoice = loadArena().arena;
  /** The hazards last picked one by one here, for when they are wanted again. */
  customHazards: CustomHazards = loadArena().custom;
  /** The special rule of the fight that is on, if it has one. */
  fightRule: ArenaRule | null = null;
  /** The ways to play (src/match/modes/)... */
  readonly duel = new DuelMode(this);
  readonly practice = new PracticeMode(this);
  readonly melee = new MeleeMode(this);
  readonly gauntlet = new GauntletMode(this);
  readonly coop = new CoopMode(this);
  readonly campaign = new CampaignMode(this);
  /** ...and the one that is on, or whose result is on screen: null for the menu. */
  current: GameMode | null = null;
  /** Who flew what in this fight, from each step on that a player took over a ship: a replay shows it as it was then. */
  private hands: ({ step: number } & Pick<MatchFlow, 'controllers' | 'fightNames' | 'fightCrowd'>)[] = [];
  /** The screen that is up. */
  overlay: Overlay = 'menu';
  /** This is up in place of whichever screen that is (`overlay` stays as it was). */
  sidePage: 'howToPlay' | 'settings' | 'keys' | 'arena' | 'customHazards' | 'leaderboard' | null = null;
  /** Are the options of the mode open, under its tab on the menu? */
  optionsOpen = false;
  /** Which part of How to play is up: what every fight needs, or what each way to play adds. */
  howTab: 'basics' | 'modes' = 'basics';
  /** The connection to the other browser, while playing online. */
  abstract online: OnlineRoom | null;
  /** Seconds for which Esc still does nothing in the online dialog, after it came up unasked (keepRoom), nor any key for `stranded`. The dialog takes no focus then either. */
  dialogGrace = 0;
  /** Online, the other side is lost (`reason`) but the fight, or its result, stays on screen until the player moves on. */
  stranded: ({ reason: string } & Leaving) | null = null;
  /** Online, while the match stands still: Esc has opened the box to leave from. */
  waitMenu = false;
  /** The highlighted pause-menu button: 0 Resume, 1 Quit to menu (or Leave online game). */
  pauseChoice = 0;
  /** Each ship's crew when the result came up, boarders still flying home included. The fight goes on behind that screen, so it isn't worked out again. */
  crewLeft: number[] = [];
  /** Who won how many matches since others last played (GameMode.contenders), or the first guest's place was taken online (also by them, if they reload between two matches of a duel). A match someone leaves counts for nobody. */
  tally: Tally = NO_TALLY;
  /** What this browser's player calls themselves ('' if nothing): shown to the others in online play. Two at one keyboard are Player 1 and Player 2. */
  myName = loadName();
  /** The names of the players of the online match on screen, '' for one who has none. Kept with its result, even once someone else has the seat. */
  fightNames: readonly string[] = NO_NAMES;
  /** Seconds until the fight on screen begins, or goes on after a pause. The ships stand still until then. For GO_SECONDS after that it goes on below 0, for the "Go!". */
  startsIn = -GO_SECONDS;
  /** Seconds counted down so far, less those that the fight had gone on for before: with its own clock, how long it is since the countdown started. */
  waited = 0;
  /** Who here is ready for the fight to begin before its countdown is over. */
  readonly readyKeys = new ReadyKeys();
  /** What Esc, Enter or a button is being held for, and for how many seconds so far. `letGo`: Enter or a button was let go too early, so many seconds ago. `tap`: what Esc does if it is let go at once. */
  hold: {
    action: HeldAction;
    by: 'Esc' | 'Enter' | 'key' | 'button';
    seconds: number;
    letGo?: number;
    tap?: Act;
  } | null = null;
  /** How smoothly the match being played draws, reported when it ends (src/telemetry/telemetry.ts). Null in the menu's demo. */
  matchStats: MatchStats | null = null;
  /** What is being pressed in this world's fight, to watch it again. */
  recording: Recording | null = null;
  /** The fight between computers behind the menu: the last one there was. */
  demo: Fight | null = null;
  /** What made this world, to make another like it. */
  setup: FightSetup | null = null;
  /** The world the result screen is about, while a replay's is shown. */
  resultWorld: Fight | null = null;
  /** The rest of the fight on screen is being worked out unseen, to get to its result (MeleeMode.skip). */
  skipping = false;
  /** Seconds for which Enter still starts no rematch, on a result that it could have skipped to (MeleeMode.fightOver). */
  resultGrace = 0;

  constructor(config: Config, tweaks: TweakInfo = {}) {
    this.config = config;
    this.tweaks = tweaks;
    this.tweaksInUse = countFightFiles(tweaks.files);
    this.ownConfig = {
      game: config.game,
      ships: config.ships,
      teams: config.teams,
      gauntlet: config.gauntlet,
      campaign: config.campaign,
      missions: config.missions,
      tweaks: this.tweaksInUse,
    }; // put back after playing with the host's tweaks
    this.pair = BOTH_PLAYERS.map((i) => ({ ...this.firstChoice(i), team: [], filter: '' }));
    this.drawn = this.picks.map(() => this.randomShip());
    this.restoreChoices();
    this.campaign.read();
  }

  // ---------------------------------------------------------------- what the page does (main.ts; never called while the constructor runs)

  /** The host / join dialog. */
  abstract readonly lobby: Lobby;
  /** A session of online play over this connection, for `online`. `me` as in connectOnline. */
  abstract newRoom(link: Link, me: PlayerNumber, code: string): OnlineRoom;
  /** The keys held down, and those pressed since the last frame. */
  abstract readonly keys: Pick<
    Keyboard,
    'player' | 'consume' | 'consumeRepeating' | 'consumeEnter' | 'consumeForScreen' | 'clearPressed'
  >;
  /** The keys that move the highlight on a screen that has one. */
  abstract readonly steering: Partial<PlayerKeys>[];
  /** The page is out of sight: another tab or app is in front, or the phone sleeps. */
  abstract readonly hidden: boolean;
  /** Something a screen shows has changed: draw the menus and overlays again. */
  abstract render(): void;
  /** Other rules or ships are in use (`config`). */
  abstract rulesChanged(): void;
  /** The world to draw and hear: online, a guest's screen is ahead of what the host has told it (src/online/foresight.ts). */
  get shown(): World | null {
    const ahead = this.online?.ahead;
    return ahead && ahead.truth === this.world ? ahead.world : this.world;
  }
  /** What stands over the fight, if it is about more than beating the others: a goal, a mission or a fight of the campaign. */
  get clockText(): string {
    const { shown } = this;
    const here = this.playersHere();
    if (!shown || !(this.melee.goal || shown.convoys[0]?.wins)) return holdText(shown, here);
    const sides = new Set(here.map((i) => shown.sides[i]));
    return goalText(shown, sides.size === 1 ? [...sides][0] : null, here);
  }
  /** `world` is a new fight, about to be shown. */
  abstract fightReady(world: World): void;
  /** A player here is about to fly a ship that was the computer's (CampaignMode.takeOvers): show them which it is. */
  abstract pointOut(): void;
  /** Take the last fight off the screen: what comes has none. */
  abstract clearFight(): void;
  /** Something happened in the fight on screen. */
  abstract happened(ev: SimEvent, world: World): void;
  /** A match starts, here or online. */
  abstract trackMatch(): void;
  /** The match that started last, if it is still going, is over. */
  abstract endTracking(how: 'finished' | 'quit'): void;
  /** What the page knows of how it is set up, for the usage service. */
  abstract usageFromPage(): FromPage;
  /** A match has ended, or was left: tell the usage service how it was played. */
  abstract sendUsage(match: SentMatch): void;
  /** How the match that is on is being played, from its first fight on. */
  usage: MatchUsage | null = null;
  /** The last fight that was begun in this mode (`enter`), and the id of its match. */
  private begun: { world: Fight; id: string } | null = null;
  /** The id of the match that is on, or whose last fight is still on screen. */
  get matchId(): string | null {
    return this.usage?.id ?? (this.begun?.world === (this.resultWorld ?? this.world) ? this.begun!.id : null);
  }
  /** Sound what the player has done between two fights. */
  abstract acted(cue: ActionCue): void;
  /** Sound how a fight or match ended. */
  abstract playResult(cue: ResultCue): void;
  /** Sounds stop where they are while the fight stands still, and go on with it. */
  abstract holdSound(): void;
  /** End every sound. */
  abstract silence(): void;
  /** Player i's input for the next tick: `keys`, or else their own, with the touch stick's turns (Game.humanInput). */
  abstract humanInput(i: PlayerNumber, keys?: Input, ship?: ShipNumber, turnsQueued?: number): Input;
  /** Something happened that a player looking elsewhere waits for, or it is so no more (null). */
  abstract notify(text: string | null): void;
  /** Host: someone has taken the other seat. */
  abstract opponentJoined(): void;
  /** Say this for `ms`, perhaps with a button that reloads the page. */
  abstract toast(text: string, ms?: number, options?: { offerReload?: boolean }): void;
  /** The invite link leads nowhere any more (forgetInvite). */
  abstract dropInvite(): void;

  // ---------------------------------------------------------------- what is going on

  /** What each player has picked, in this mode. */
  get picks(): PlayerPick[] {
    return this.mode === 'melee' ? this.seating.crowd : this.pair;
  }

  /** Whether the central body may change during the fight: only if all there is to do is to outlast the others, as a wreck or a convoy goes by where the body is. */
  get mayChangeBody(): boolean {
    return this.mode === 'melee' && !this.seating.inMission && !this.seating.hasGoal;
  }

  /** What is on the menu. */
  get picked(): GameMode {
    if (this.coop.isPicked) return this.coop;
    if (this.practising) return this.practice;
    return { duel: this.duel, melee: this.melee, gauntlet: this.gauntlet, campaign: this.campaign }[this.mode];
  }

  /** What is played is up to this page, and it counts how that went: offline, or as the host of an online room. */
  get decides(): boolean {
    return !this.online || this.online.isHost;
  }

  /** Online, only watching: someone who joined after the other player. */
  get spectating(): boolean {
    return !!this.online?.watching;
  }

  /** The players flying from this screen: every human offline, only you online, nobody for a spectator or in the menu's demo. */
  playersHere(): ShipNumber[] {
    return this.controllers
      .flatMap((c, i) =>
        'human' in c && (!this.online || (!this.spectating && i === this.online.flies)) ? [shipNumber(i)] : [],
      )
      .sort((a, b) => this.playerAt(a) - this.playerAt(b));
  }

  /** Which player flies ship i, and so has the keys and the name: number i, but for one who has taken over a ship in a campaign. */
  playerAt(i: ShipNumber): PlayerNumber {
    const c = this.controllers[i];
    return c && 'human' in c ? c.human : playerNumber(i);
  }

  /** The players that people fly, here or elsewhere: not the computer's, nor a target to practise on. One who is lost from an online gauntlet counts, though the computer flies on for them (OnlineGauntlet.wingman). */
  people(): ShipNumber[] {
    // (Online the computers' ships take their keys as people's do, from the host.)
    const pilots = this.online?.start?.pilots;
    return this.controllers.flatMap((c, i) =>
      'human' in c &&
      !((this.coop.run && i > 1) /* (online its computers' keys come from the host) */) &&
      (!pilots || !!pilots[i]?.human)
        ? [shipNumber(i)]
        : [],
    );
  }

  /** Counts again who flies in this fight (`severalFly`): as it starts, and when the computer takes over from someone who is lost, or gives the ship back (OnlineGauntlet.wingman). */
  countPeople(): void {
    this.severalFly = this.people().filter((i) => i !== this.online?.gauntlet.wingman).length > 1;
  }

  /** An online match paused by either player. */
  get onlinePaused(): boolean {
    return !!this.online?.paused && this.state === 'playing';
  }

  /** A fight, or how it ended, is on screen: it stays there should the other player leave. */
  get showsMatch(): boolean {
    return this.state === 'playing' || this.state === 'between' || this.state === 'over' || this.state === 'stopped';
  }

  /** Online, the other browser has gone quiet for a while mid-match. */
  netWaiting() {
    return !!this.online && this.state === 'playing' && this.online.pace.waitShown > 0;
  }

  /** For reports: whether the rules, ships or teams played with are tweaked, or those of the campaign in one. */
  get fightTweaked(): 'yes' | 'no' {
    const {
      tweaks: { files },
      mode,
      online,
      seating: { inMission, hasGoal },
    } = this;
    // (A guest's own tweaks aren't in use.)
    return this.tweaksInUse ||
      (mode === 'campaign' && tweaksCampaign(files)) ||
      ((inMission || hasGoal) && (online && !online.isHost ? online.hostTweaks : tweaksMissions(files)))
      ? 'yes'
      : 'no';
  }

  /** A ship id that is known to exist (picked from this config's own list). */
  ship(id: string): ShipConfig {
    const cfg = this.shipById(id);
    if (!cfg) throw new Error(`no ship "${id}"`);
    return cfg;
  }

  shipById(id: string): ShipConfig | undefined {
    return this.config.ships.find((s) => s.id === id);
  }

  /** The choices in a player's duel list, top to bottom, as they sorted and filtered it. */
  duelChoices(pick: PlayerPick): string[] {
    return listShips(this.config.ships, pick);
  }

  randomShip(): string {
    const ships = this.config.ships;
    return ships[Math.floor(chance() * ships.length)].id;
  }

  /** The ship player `i` will fly in the next duel. */
  upcoming(i: PlayerNumber): string {
    const { ship } = this.picks[i];
    if (ship !== RANDOM_SHIP) return ship;
    // (Changed tweaks may have taken away the ship that was drawn.)
    if (!this.shipById(this.drawn[i])) this.drawn[i] = this.randomShip();
    return this.drawn[i];
  }

  /** The duel picks as real ship ids, for a match that starts now: Random draws a ship anew for each match. */
  resolveShips(): string[] {
    const ids = this.picks.map((_, i) => this.upcoming(playerNumber(i)));
    this.drawn = this.picks.map(() => this.randomShip());
    return ids;
  }

  /** The duel picked on the menu is for practising, against a target. */
  get practising(): boolean {
    return this.mode === 'duel' && !this.online && !!this.picks[1].target;
  }

  // ---------------------------------------------------------------- menu

  /** Player i's column as it is before anyone has chosen anything. */
  firstChoice(i: PlayerNumber): PlayerChoice & { budget: number } {
    const { ships } = this.config,
      ship = (i === PLAYER_1 && this.shipById(FIRST_SHIP)) || ships[i] || ships[0];
    return {
      ship: ship.id,
      human: i === PLAYER_1,
      skill: i === PLAYER_1 ? 'normal' : 'easy',
      budget: this.seating.withinBudgets(this.config.teams.defaultBudget),
      sort: 'score',
    };
  }

  /** The menu was changed here: remember it for the next visit, unless it is for playing online. */
  rememberChoices(): void {
    if (this.online) return;
    this.localChoices = {
      mode: this.mode,
      ...(this.modeOf('melee') === 'melee' && { melee: true }),
      ...this.seating.toRemember,
      ...(this.gauntlet.todayPicked && { today: true }),
      ...this.coop.toRemember,
      players: this.pair.map(({ ship, human, target, skill, sort }) => ({
        ship,
        human,
        ...(target ? { target } : {}),
        skill,
        sort,
      })),
    };
    // With the player's tweaks off for this visit, a ship of theirs may be missing from the menu: that is no reason to forget it.
    if (!(this.tweaks.tweaksOff && this.tweaks.saved)) saveLocalChoices(this.localChoices);
  }

  /** Put the menu back to what it was last set to for local play. What was never chosen, or isn't in this config, is as on a first visit. */
  restoreChoices(): void {
    const { mode, melee = false, today = false, players } = this.localChoices;
    this.mode = mode ?? 'duel';
    this.closeBoard();
    this.lastFight = melee ? 'melee' : 'duel';
    this.optionsOpen = false;
    this.seating.restore(this.localChoices);
    this.gauntlet.todayPicked = today;
    this.coop.restore(this.localChoices);
    this.pair.forEach((pick, i) => this.restorePick(pick, this.firstChoice(playerNumber(i)), players[i] ?? {}));
    if (this.pair[1].target) {
      this.pair[0].human = true;
      this.pair[1].human = false;
    }
    this.oneHumanByTouch();
  }

  /** One player's column as it was `left`, or as at `first` where that says nothing. */
  private restorePick(pick: PlayerPick, first: PlayerChoice, left: Partial<PlayerChoice>): void {
    const { ship = first.ship, human = first.human, skill = first.skill, sort = first.sort, target } = left;
    Object.assign(pick, {
      ship: ship === RANDOM_SHIP || this.shipById(ship) ? ship : first.ship,
      human,
      target,
      skill,
      sort,
      filter: '',
    });
  }

  /** A person was remembered as player 2 where only player 1 can be one: alone they change places with the computer, of two the computer takes player 2, and the gauntlet is for one, unless a computer has the other seat. */
  protected oneHumanByTouch(): void {
    if (!this.touchOnly) return;
    if (this.coop.secondSeat === 'player') this.coop.secondSeat = 'empty';
    if (this.pair[1].human) {
      if (!this.pair[0].human && this.mode !== 'gauntlet' /* (which flies player 1's ship) */) this.pair.reverse();
      this.pair[0].human = true;
      this.pair[1].human = false;
    }
    if (!this.online && this.seating.crowd[1]) this.seating.crowd[1].human = false;
  }

  /** The gauntlet that is on, or else the one on its menu: for one player or for two. */
  get runMode(): GauntletMode | CoopMode {
    return this.coop.run || (!this.gauntlet.run && this.coop.isPicked) ? this.coop : this.gauntlet;
  }

  /** The menu may be of another mode now, which has no leaderboard. */
  private closeBoard(): void {
    if (this.mode === 'gauntlet') return;
    this.gauntlet.leaderboard.leftAt = null;
    if (this.sidePage === 'leaderboard') this.sidePage = null;
  }

  setMode(mode: unknown, { fromNet = false } = {}): void {
    if (!isMode(mode) || (this.online && !isOnlineMode(mode))) return;
    if (mode !== this.mode) {
      if (!fromNet) {
        if (!this.mayPickMode) return;
        if (this.online && !this.decides && (mode === 'melee' || this.mode === 'melee')) {
          this.online.askMode(mode);
          return;
        }
      }
      this.switchTo(mode);
      if (!fromNet) this.online?.settingChanged('mode');
      this.rememberChoices();
    }
    this.render();
  }

  /** The menu is of this mode from here on, and nobody is ready for it yet. */
  private switchTo(mode: Mode): void {
    if (tabOf(mode) !== tabOf(this.mode)) this.optionsOpen = false;
    this.lastFight = this.modeOf('melee');
    this.mode = mode;
    if (mode === 'melee') this.seating.open();
    if (isAgainstComputer(mode) && this.pickingArena) this.sidePage = null; // (it has none to pick; online the other player may do this)
    this.closeBoard();
    for (const p of this.picks) p.ready = false;
  }

  /** The tabs there are to pick from here. */
  get tabs(): readonly Tab[] {
    return TABS.filter((tab) => !this.online || isOnlineMode(tab));
  }

  /** The mode that this tab stands for: the melee's for the sides that it last had. */
  modeOf(tab: 'melee'): 'duel' | 'melee';
  modeOf(tab: Tab): Mode;
  modeOf(tab: Tab): Mode {
    if (tab !== 'melee') return tab;
    return this.mode === 'duel' || this.mode === 'melee' ? this.mode : this.lastFight;
  }

  /** Who fights whom, of all there is to pick on the melee's tab. */
  get sides(): MeleeSides | 'duel' {
    return this.mode === 'duel' ? 'duel' : this.seating.sides;
  }

  /** ...picked. Online any player may, as with the mode. */
  pickSides(sides: MeleeSides | 'duel'): void {
    if (sides === 'duel') {
      this.setMode('duel');
      return;
    }
    if (!this.mayPickMode) return;
    if (this.mode !== 'melee' && this.online && !this.decides) {
      this.online.askMode('melee', { sides });
      return;
    }
    if (this.mode !== 'melee') this.setMode('melee');
    this.seating.setSides(sides);
  }

  /** Whether the mode is this browser's to change: online any player's. */
  get mayPickMode(): boolean {
    return !this.spectating;
  }

  /** ...and the arena, which in a melee is the host's. */
  get maySetArena(): boolean {
    return this.decides || (!this.spectating && this.mode !== 'melee');
  }

  /** The mode that the key goes on to. */
  get nextMode(): Mode {
    return this.modeOf(this.tabs[(this.tabs.indexOf(tabOf(this.mode)) + 1) % this.tabs.length]);
  }

  /** Whether player i's column is this browser's to change: online its own, and in a melee the host's the computers' too. */
  mayPick(i: PlayerNumber): boolean {
    return (
      !this.online || i === this.online.me || (this.online.isHost && this.mode === 'melee' && !this.picks[i].human)
    );
  }

  /** Pick the hazards, the special rule or both: here, or from the other player online (which isn't saved as this browser's own choice). */
  setArena(change: unknown, { fromNet = false } = {}): void {
    const arena = checkArena(fromNet ? change : { ...this.arena, ...(change as Partial<ArenaChoice>) });
    if (!arena || (!fromNet && !this.maySetArena)) return;
    if (!sameArena(arena, this.arena)) {
      const was = this.arena;
      this.showArena(arena);
      for (const p of this.picks) p.ready = false;
      if (!fromNet) {
        this.rememberArena(was, arena);
        this.online?.settingChanged('arena');
      }
    }
    this.render();
  }

  /** The player here has changed the arena `was` into `now`: remember what they changed for the next visit. */
  private rememberArena(was: ArenaChoice, now: ArenaChoice): void {
    const own = ownArena({ arena: this.online ? loadArena().arena : was, custom: this.customHazards }, was, now);
    this.customHazards = own.custom;
    saveArena(own.arena, own.custom);
  }

  private showArena(arena: ArenaChoice): void {
    this.arena = arena;
    if (!isCustom(arena.hazards) && this.sidePage === 'customHazards') this.sidePage = null; // (that panel shows hazards picked one by one, which these aren't)
  }

  /** Is the panel with the special rules up, or the one for each hazard? */
  get pickingArena(): boolean {
    return this.sidePage === 'arena' || this.sidePage === 'customHazards';
  }

  /** Is a panel up that lies over the menu? */
  get overMenu(): boolean {
    return this.pickingArena || this.sidePage === 'leaderboard';
  }

  /** This player typed a name. It is saved as it is typed; the other side hears of it once it is done (OnlineSession.sayName). */
  setMyName(text: string): void {
    const name = cleanName(text);
    if (name === this.myName) return;
    this.myName = name;
    saveName(name);
    this.render();
  }

  // ---------------------------------------------------------------- picker actions (mouse, keys or the network)

  /** A player clicked a ship in the duel picker. (Their own again too: online that takes a ready back.) */
  choose(i: PlayerNumber, id: string): void {
    if (!this.mayPick(i)) return; // the other player picks their own ship
    this.picks[i].ship = id;
    this.pickChanged(this.picks[i]);
  }

  /** A ship of the player's own was saved in the tweaks editor: player 1 has it picked as soon as the game has the ship. */
  pickNewShip(id: string): void {
    if (this.online) {
      this.choose(PLAYER_1, id); // (the new tweaks are on already)
      return;
    }
    // The page is about to load afresh. Until then the ship is not in the config, so the menu can't show it.
    // Nor does this page's menu count: another tab may have saved a newer one, and with the tweaks off it lacks the player's own ships.
    const saved = loadLocalChoices(),
      [first, ...others] = saved.players;
    saveLocalChoices({ ...saved, players: [{ ...first, ship: id }, ...others] });
  }

  /** Whether a person can fly for player i of a duel here: by touch alone only for player 1. */
  mayBeHuman(i: PlayerNumber): boolean {
    return i === PLAYER_1 || !this.touchOnly;
  }

  /** Human or Computer was clicked. */
  choosePilot(i: PlayerNumber, pilot: 'human' | 'computer'): void {
    const isHuman = pilot === 'human';
    if (isHuman && !this.mayBeHuman(i)) return;
    if (isHuman === this.picks[i].human && !(this.practising && i === PLAYER_2)) return;
    this.setPilots(i, pilot);
    this.pickChanged(this.picks[i]);
  }

  /** Target was clicked, for player 2. */
  setTarget(): void {
    if (this.online) return;
    this.setPilots(PLAYER_2, 'target');
    this.pickChanged(this.picks[1]);
  }

  /** Let this fly player i's ship. Only a person practises, so a target makes one of player 1, and goes once the computer flies for them. */
  private setPilots(i: PlayerNumber, pilot: 'human' | 'computer' | 'target'): void {
    const [one, two] = this.picks,
      pick = this.picks[i];
    pick.human = pilot === 'human';
    pick.target = pilot === 'target';
    if (pick.target) one.human = true;
    else if (!one.human) two.target = false;
  }

  /** Whoever comes next in player i's column: the key for it goes round them all, but for a target while the computer flies for player 1. */
  nextPilot(i: PlayerNumber): void {
    const mayPractise = i === PLAYER_2 && this.mode === 'duel' && this.picks[0].human;
    if (this.picks[i].human) this.setPilots(i, mayPractise ? 'target' : 'computer');
    else this.setPilots(i, this.practising && i === PLAYER_2 ? 'computer' : 'human');
  }

  /** How well the computer flies for player i, if it does: as a wingman, or else as an opponent. */
  skillOf(i: PlayerNumber): Skill {
    return (i === PLAYER_2 && this.coop.wingmanPicked) || this.picks[i].skill;
  }

  /** Easy, Normal or Hard was clicked, for a player the computer flies. */
  setSkill(i: PlayerNumber, skill: unknown): void {
    if ((this.online && !(this.mayPick(i) && i !== this.online.me)) || !isSkill(skill) || skill === this.skillOf(i))
      return;
    if (i === PLAYER_2 && this.coop.wingmanPicked) this.coop.wingmanSkill = skill;
    else this.picks[i].skill = skill;
    this.pickChanged(this.picks[i]);
  }

  /** Sort player i's ship list. Neither this nor the filter changes the pick, so a player who is ready still is. */
  setSort(i: PlayerNumber, sort: unknown): void {
    if (!isShipSort(sort) || sort === this.picks[i].sort) return;
    this.picks[i].sort = sort;
    this.rememberChoices();
    this.render();
  }

  /** Show only the ships that match `filter` in player i's list. */
  setFilter(i: PlayerNumber, filter: string): void {
    this.picks[i].filter = filter;
    this.render();
  }

  /** Enter in the filter box: pick the first ship listed, and list them all again. */
  chooseFiltered(i: PlayerNumber): void {
    const pick = this.picks[i],
      first = this.duelChoices(pick)[0];
    if (!isFilter(pick.filter) || first === undefined) return;
    pick.filter = '';
    this.choose(i, first);
    this.render(); // (`choose` does nothing in an online opponent's column)
  }

  /** A player changed their pick in the menu. Online they are no longer ready, and the other side hears about it. */
  pickChanged(pick: PlayerPick): void {
    pick.ready = false;
    this.online?.sendPick();
    this.rememberChoices();
    this.render();
  }

  /** The key, unless a player has it for one of their own uses, `except` these. */
  unlessFlown(key: string | undefined, except: string[] = []): string | undefined {
    return this.config.controls.players.some((keys) =>
      boundKeys(keys).some(([use, flown]) => flown === key && !except.includes(use)),
    )
      ? undefined
      : key;
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    const { players } = this.config.controls;
    let changed = false;
    this.picks.forEach((pick, i) => {
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) {
        if (i === this.online.me) changed = this.online.menuKeys(pick);
      } else changed = this.picked.columnKeys(playerNumber(i), pick, players[i]) || changed;
    });
    if (!changed) return;
    this.rememberChoices();
    this.render();
    this.online?.sendPick();
  }

  /** The keys that change a pick, in any mode, locally and online. Returns whether they changed anything. */
  pickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    return this.mode === 'melee' ? this.seating.teamPickKeys(pick, k) : this.duelPickKeys(pick, k);
  }

  /** Duel picker keys: thrust / left go up the list as it is shown, down / right go down it. */
  duelPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    let changed = false;
    const move = (dir: 1 | -1) => {
      const ship = stepPick(this.duelChoices(pick), pick.ship, dir);
      if (ship === pick.ship) return;
      pick.ship = ship;
      pick.ready = false;
      changed = true;
    };
    if (this.keys.consumeRepeating(k.thrust) || this.keys.consumeRepeating(k.left)) move(-1);
    if (this.keys.consumeRepeating(k.down) || this.keys.consumeRepeating(k.right)) move(1);
    return changed;
  }

  // ---------------------------------------------------------------- screens and rules

  showMenu() {
    if (this.state !== 'menu') for (const p of this.picks) p.filter = ''; // back from a fight: every ship is listed again
    this.endTracking('quit');
    this.stranded = null;
    this.waitMenu = false;
    this.enter(null);
    // Online, only this player goes back to the picker: the other may be ready already, and still is.
    this.picks.forEach((p, i) => {
      if (!this.online || i === this.online.me) p.ready = false;
    });
    if (this.online) this.online.hostTicks = this.online.ahead = null;
    this.setOverlay('menu');
    this.startDemo();
    this.online?.sendPick(); // last: it tells spectators which screen the host is on
  }

  setOverlay(name: Overlay): void {
    if (name !== 'menu' || this.overlay !== 'menu' || (this.pickingArena && isAgainstComputer(this.mode)))
      this.sidePage = null; // (the host's new tweaks, or the other player leaving, close it under no one who reads it)
    if (name !== 'menu') this.optionsOpen = false;
    this.overlay = name;
    this.render();
  }

  showOptions(open: boolean): void {
    this.optionsOpen = open;
    this.render();
  }

  /** This screen comes up unasked, under the thumbs that were flying: nothing on it counts for a moment. */
  showUnasked(name: Overlay): void {
    this.dialogGrace = DIALOG_GRACE_SECONDS;
    this.setOverlay(name);
  }

  /** May How to play or the settings be up? Not over a fight, nor the config editor. */
  get maySidePage(): boolean {
    if (!this.overlay) return this.onlinePaused;
    return this.overlay !== 'tweaks';
  }

  /** Open How to play or the settings in place of the screen that is up, or go back (null). Online no match starts under someone reading: they are not ready until they say so again. */
  openSidePage(asked: MatchFlow['sidePage']): void {
    if (asked && !this.maySidePage) return;
    if (this.sidePage === 'settings' && asked !== 'settings') this.gauntlet.nameGiven(); // (the box for it is there)
    const page = this.pageToOpen(asked);
    this.sidePage = page;
    if (page && !this.pickingArena) this.optionsOpen = false; // (the arena is one of them)
    // From the menu of a way to play that has rules of its own, open on those. A pause is for looking up the flying.
    if (page === 'howToPlay') this.howTab = this.overlay === 'menu' && this.mode !== 'duel' ? 'modes' : 'basics';
    if (page) this.takeBackReady();
    this.render();
  }

  /** The page to open when `page` is asked for: whoever went from a run on the leaderboard to the settings, for another name, goes back to it. */
  private pageToOpen(page: MatchFlow['sidePage']): MatchFlow['sidePage'] {
    const { leaderboard } = this.gauntlet;
    if (this.overlay !== 'menu' || leaderboard.leftAt === null) return page;
    if (!page && this.sidePage === 'settings') return 'leaderboard';
    const onTheWay = (p: typeof page) => p === 'settings' || p === 'keys';
    if (!onTheWay(page) || (this.sidePage !== 'leaderboard' && !onTheWay(this.sidePage))) leaderboard.leftAt = null;
    return page;
  }

  /** Online, this player isn't ready after all, nor settled on a choice between two fights. */
  private takeBackReady(): void {
    const mine = this.online && this.picks[this.online.me]; // (a spectator has none)
    if (mine?.ready) {
      mine.ready = false;
      this.online!.sendPick();
    }
    const settledOn = this.choosing && mine ? this.coop.run?.picked[this.online!.me] : null;
    if (settledOn != null) this.online!.gauntlet.choose(settledOn); // (takes it back)
  }

  /** Switch the game rules and ships (online guests play with the host's tweaks). */
  useGameConfig({
    game,
    ships,
    teams,
    gauntlet = this.config.gauntlet,
    campaign = this.config.campaign,
    missions = this.config.missions,
    tweaks = 0,
  }: GameFiles): void {
    if (
      game === this.config.game &&
      ships === this.config.ships &&
      teams === this.config.teams &&
      gauntlet === this.config.gauntlet &&
      campaign === this.config.campaign &&
      missions === this.config.missions
    )
      return;
    this.config = { ...this.config, game, ships, teams, gauntlet, campaign, missions };
    this.tweaksInUse = tweaks;
    this.rulesChanged();
    this.world = null;
    this.recording = this.resultWorld = null;
    this.forgetReplay();
    this.enter(null); // its ships may not exist in this config
    if (!this.online) this.campaign.read();
    for (const p of [...this.pair, ...this.seating.crowd])
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
    this.seating.configChanged();
    this.render();
  }

  // ---------------------------------------------------------------- matches

  newWorld(seats: Seat[], seed = newSeed(), start: FightStart = {}): void {
    const { practice = false } = start;
    this.fightNames = seats.map((s) => s.name ?? '');
    this.fightCrowd = null; // (a mode with more than two in it sets it)
    this.fightRule = start.hazards === undefined ? this.pickedRule(seed) : null;
    const setup = this.setUpFight(seats, seed, start),
      world = new Fight(setup.game, setup.seats, { ...setup.options, seed });
    this.takeUp(world, setup, practice);
    world.onEvent = (ev, w) => this.tellOf(ev, w);
    this.controllers = world.ships.map((ship, i) => this.pilotOf(world, ship, shipNumber(i), practice));
    this.countPeople();
    this.acc = 0;
    this.fightReady(world);
  }

  /** The special rule on the menu, as a fight with this seed has it. */
  private pickedRule(seed: number): ArenaRule | null {
    return ruleOf(this.config.game.arenaRules, this.arena.rule, seed) ?? null;
  }

  /** What a fight between these seats is made from, by its special rule (`fightRule`). */
  private setUpFight(
    seated: Seat[],
    seed: number,
    { hazards, setting, practice = false, help, ...rules }: FightStart,
  ): FightSetup {
    const hazardLevel = hazardsWith(hazards ?? this.arena.hazards, setting);
    const { seats, teamFleets } = this.fightRule
      ? underRule(this.fightRule, seated, rules.teamFleets)
      : { seats: seated, teamFleets: rules.teamFleets };
    const theme = fightTheme(this.config.game, hazardLevel, seed, setting);
    return {
      game: this.config.game,
      seats,
      help,
      options: {
        ...rules,
        teamFleets,
        endless: practice,
        hazardLevel,
        theme,
        maxThings: this.online ? MAX_THINGS : undefined,
      },
    };
  }

  /** This fight takes the place of the last one, of which nothing is kept. */
  private takeUp(world: Fight, setup: FightSetup, practice: boolean): void {
    this.world = world;
    this.setup = setup;
    this.recording = practice ? null : new Recording(setup, world); // (it has no result screen to be shown on, and could go on for hours)
    this.resultWorld = null;
    this.forgetReplay();
    this.hands = [];
    this.skipping = false;
  }

  /** Something happened in this fight: tell whoever counts it, and show it, unless the screen was ahead of it or it is worked out unseen. */
  private tellOf(ev: SimEvent, world: World): void {
    if (ev.type === 'over' && this.state !== 'playing') return; // the menu's demo counts for nothing
    this.usage?.happened(ev, world);
    const ahead = this.online?.ahead;
    if (ahead?.truth === world) ahead.confirmed(ev);
    else if (!this.skipping) this.happened(ev, world);
  }

  /** Who flies ship `i` of a fight that begins: a person, or else the computer, but at the practice range nobody. */
  private pilotOf(world: Fight, ship: Ship, i: ShipNumber, practice: boolean): Controller {
    const { human, skill } = this.setup!.seats[i];
    if (human) return { human: playerNumber(i) };
    return practice ? { target: true } : { ai: new AIPilot(world, ship, skill) };
  }

  /** AI vs AI fight playing behind the menu. */
  startDemo() {
    const start = () => {
      this.state = 'menu';
      this.newWorld([{ ship: this.ship(this.randomShip()) }, { ship: this.ship(this.randomShip()) }]);
    };
    // Online it leaves a game whose rules ask for too much, and that starts a demo of its own.
    try {
      if (this.online) this.online.playable(start);
      else start();
    } finally {
      this.demo = this.world;
    } // (also if it fails, which is reported)
  }

  /** Start a match from the menu picks, or from explicit ship ids (e.g. for replays: same seed, same fight). */
  startMatch({
    ships,
    humans,
    skills,
    seed,
  }: {
    ships?: string[];
    humans?: boolean[];
    skills?: Skill[];
    seed?: number;
  } = {}): void {
    if (this.online && !ships) {
      this.pressReady(this.online);
      return;
    }
    if (ships) this.pickDuel(ships, humans, skills);
    if (!this.picked.mayStart()) return;
    for (const p of this.picks) p.ready = false;
    this.enter(null);
    this.picked.start(seed);
  }

  /** Online, Ready! / Rematch / Enter means "I'm ready"; the host starts once both are. In the picker, a second press takes it back. */
  private pressReady(online: OnlineRoom): void {
    const mine = this.picks[online.me]; // (a spectator has none)
    // From the result screen it is for the same match again. If the other player has changed something, go and see.
    if (this.state === 'over' && !online.watching && !online.sameAgain) this.showMenu();
    else if (this.state === 'menu' && mine?.ready) this.pickChanged(mine);
    else online.setReady();
  }

  /** The menu is set to a duel between these ships. */
  private pickDuel(ships: string[], humans: boolean[] = [], skills: Skill[] = []): void {
    this.mode = 'duel';
    ships.forEach((ship, i) =>
      Object.assign(this.picks[i], {
        ship,
        human: humans[i] ?? false,
        target: false,
        skill: skills[i] ?? 'normal',
      }),
    );
  }

  /** This mode is on from here, or none: whatever was before is over. */
  enter(mode: GameMode | null): void {
    if (this.current !== mode) this.current?.clear();
    this.current = mode;
    this.begun = null;
  }

  /** The running score goes on, if those who are about to play are the same as before. */
  beginScore(): void {
    const who = this.current!.contenders();
    if (who) this.tally = forThese(this.tally, who);
  }

  /** A seat of this keyboard's next fight, for whoever is in column i of the menu. */
  seatFor(i: PlayerNumber, seat: Seat): Seat {
    const { human, skill } = this.picks[i];
    return { ...seat, human, skill };
  }

  /** The first ship of everyone's team, where there is one. */
  firstOfTeams(): ShipConfig[] {
    return this.picks.flatMap((p) => p.team.slice(0, 1).map((id) => this.ship(id)));
  }

  /** The ship that player i flies. */
  flownBy(i: ShipNumber): ShipConfig | undefined {
    const { world } = this;
    return world ? (this.current?.flown(world, i) ?? world.ships[i]?.cfg) : undefined;
  }

  /** How many seconds are counted down before the fight on screen begins, or goes on after a pause, or with a player in another ship (CampaignMode): for whoever flies here to get ready and find their ship. Online it is the host's, for everyone. */
  private get countdownSeconds(): number {
    if (this.online) return this.online.start!.countdown * this.world!.dt;
    return this.playersHere().length ? this.config.campaign.countdown : 0;
  }

  /** The special rule of this fight, as long as its players are told. */
  get newRule(): ArenaRule | null {
    return this.state === 'playing' && (this.shown?.time ?? Infinity) < RULE_SECONDS ? this.fightRule : null;
  }

  /** On to the fight, after its countdown if it has one. */
  beginPlaying() {
    this.countIn();
    this.state = 'playing';
    if (this.usage) this.usage.nextFight();
    else this.usage = new MatchUsage(this, newId(), this.usageFromPage());
    this.begun = { world: this.world!, id: this.usage.id };
    this.setOverlay(null);
    this.keys.clearPressed();
  }

  /** What the reports call a special rule. (Never by an id that a player made up, here or online, which may be there still once the tweak is gone.) */
  reportedRule(rule: string | null): string {
    if (rule === null || rule === SURPRISE) return rule ?? 'none';
    if (this.fightTweaked === 'yes') return 'tweaked';
    return this.config.game.arenaRules.some((r) => r.id === rule) ? rule : 'none';
  }

  /** The match that was on, if one was, has ended or is left, so tell how it was played. `mayGoOn`: Back may bring this page back, but what follows then goes untold, as a match is told once. */
  endUsage({ finished, mayGoOn = false }: { finished: boolean; mayGoOn?: boolean }): void {
    const { usage } = this;
    if (!mayGoOn) this.usage = null;
    if (!usage || usage.told) return;
    usage.told = true;
    this.sendUsage(usage.end(finished));
  }

  /** The countdown starts, if there is one. */
  countIn(): void {
    const all = this.skipping ? 0 : this.countdownSeconds,
      { time } = this.shown!;
    this.startsIn = all || -GO_SECONDS;
    this.readyKeys.startAfresh();
    if (all || !time) this.waited = -time;
  }

  /** It has come to this many seconds before the fight on screen moves. */
  goesOnIn(seconds: number): void {
    const all = this.countdownSeconds;
    if (!all) return;
    if (seconds > this.startsIn) this.readyKeys.startAfresh(); // (it starts anew)
    if (seconds > 0) this.waited = all - seconds - this.shown!.time; // (not once it is over, which may be early)
    this.startsIn = seconds;
  }

  /** A fight under way is about to go on: everything in it still stands as in the pause. */
  get resuming(): boolean {
    return this.state === 'playing' && this.startsIn > 0 && !!this.shown?.time;
  }

  /** What the countdown to the fight says: the whole seconds left, then "Go!" as it begins. Empty if there is none, or it stands still for want of the other player. */
  get countdown(): string {
    if (this.state !== 'playing' || this.onlinePaused || this.netWaiting() || this.startsIn <= -GO_SECONDS) return '';
    return this.startsIn > 0 ? `${Math.ceil(this.startsIn)}` : 'Go!';
  }

  /** The player is choosing between two fights, or on the map of a campaign, for as long as they like: the last fight stands still behind it. */
  get choosing(): boolean {
    return this.state === 'between';
  }

  /** From the next step of this fight on, others fly its ships. */
  changeHands(to: Pick<MatchFlow, 'controllers' | 'fightNames' | 'fightCrowd'>): void {
    const keep = (step: number) => {
      const { controllers, fightNames, fightCrowd } = this;
      this.hands.push({ step, controllers, fightNames, fightCrowd });
    };
    if (!this.hands.length) keep(0);
    ({ controllers: this.controllers, fightNames: this.fightNames, fightCrowd: this.fightCrowd } = to);
    keep(this.recording!.steps);
  }

  /** The fight on screen is a replay, at this step (Infinity: it is the real one again): show who flew what then. */
  showHands(step: number): void {
    const then = this.hands.findLast((h) => h.step <= step);
    if (!then || then.controllers === this.controllers) return;
    ({ controllers: this.controllers, fightNames: this.fightNames, fightCrowd: this.fightCrowd } = then);
    this.render();
  }

  // ---------------------------------------------------------------- going on

  showResult() {
    const skipped = this.skipping;
    this.skipping = false;
    this.resultGrace = 0;
    if (skipped) this.catchUpWith(this.world!);
    this.endTracking('finished');
    this.crewLeft = this.world ? resultOf(this.world).crew : [];
    const mode = this.current!,
      winners = mode.winners();
    this.addToTally(mode, winners);
    this.state = 'over';
    const cue = resultCue(winners, this.playersHere()),
      show = () => {
        this.setOverlay('over');
        this.playResult(cue);
      };
    this.recording?.noteLosses();
    if (!this.showHighlights(show, skipped)) show();
  }

  /** The running score, with who has just won: a draw if it is nobody. */
  private addToTally(mode: GameMode, winners: readonly ShipNumber[]): void {
    if (!mode.contenders() || this.world?.winner == null /* (what a host sent as the end may be none) */) return;
    this.tally = withResult(this.tally, winners.length ? mode.placeOf(winners[0]) : -1);
  }

  /** Play the best of the fight that has just ended, and `then` show its result. Returns whether there is anything to play. (Only the page can.) `skipped`: the player asked for the result, so they are only there to be asked for. */
  showHighlights(_then: () => void, _skipped: boolean): boolean {
    return false;
  }
  /** Nothing of the last fight is watched again any more. */
  forgetReplay(): void {}
  /** The fight on screen has been worked out unseen, up to here: what is drawn of it is behind. */
  catchUpWith(_world: World): void {}

  /** Time passes in this state. */
  get running(): boolean {
    return this.state === 'playing' || this.state === 'menu' || this.state === 'over';
  }

  /** `dt` seconds go by: play the match on, or whatever else is on screen. */
  advance(dt: number): void {
    const hostTicks = this.online?.hostTicks;
    // The match is over here, but the guest may have lost our word on the last ticks and still be
    // playing towards the end: keep sending it until it says it has it.
    if (hostTicks && this.state === 'over') hostTicks.flush();
    this.noteReadyKeys();
    if (hostTicks && this.state === 'playing') this.online!.step(hostTicks, dt);
    else this.playWorld(dt);
  }

  /** Play the fight on screen, outside an online match: a local one, the menu's demo, or ships drifting on after the end. */
  playWorld(dt: number): void {
    const world = this.world;
    if (!this.running || !world) return;
    this.countDown(dt);
    if (this.state === 'playing' && this.startsIn > 0) return;
    const play = () => {
      if (this.skipping) this.playUnseen(world);
      else this.playFrame(world, dt);
    };
    if (this.online) this.online.playable(() => this.online!.work.run(play));
    else play();
    if (this.world!.over && this.state === 'playing') this.current!.fightOver(resultOf(this.world!));
    if (this.world!.over && this.state === 'menu') this.startDemo();
  }

  /** The countdown to the fight goes on by `dt` seconds, or ends at once if everyone is ready, and then the "Go!", if there is one. */
  private countDown(dt: number): void {
    if (this.state !== 'playing' || this.startsIn <= -GO_SECONDS) return;
    const ready = this.startsIn > 0 && this.readyKeys.areReady(this.playersToCountIn());
    this.goesOnIn(ready ? 0 : this.startsIn - dt);
  }

  /** What the players here press while it counts down, which may make them ready. (Online the host says if it did, by the keys it is sent: HostTicks.) */
  private noteReadyKeys(): void {
    if (!this.countdown || this.startsIn <= 0) return;
    for (const ship of this.playersToCountIn()) this.readyKeys.note(ship, packInput(this.inputHere(ship)));
  }

  /** The players here who have a ship to begin with: the countdown is for them. */
  private playersToCountIn(): ShipNumber[] {
    return this.playersHere().filter((i) => this.shown!.ships[i].alive);
  }

  /** Whether the player here who flies this ship is ready, while the countdown still goes on. */
  readyInCountdown(ship: ShipNumber): boolean {
    if (this.startsIn <= 0) return false;
    return this.online?.hostTicks?.ready.has(ship) ?? this.readyKeys.isReady(ship);
  }

  /** What a player here, who flies this ship, asks of it now. */
  private inputHere(ship: ShipNumber): Input {
    return this.online ? this.online.localInput() : this.humanInput(this.playerAt(ship), undefined, ship);
  }

  /** Work the fight out for as long as a frame may take: nobody watches. */
  private playUnseen(world: Fight): void {
    for (const until = performance.now() + SKIP_FRAME_MS; !world.over && performance.now() < until; )
      this.playStep(world);
    world.drainEvents(); // what happened on the way is not for showing
    this.acc = 0;
  }

  /** The steps of one frame, `dt` seconds after the last. */
  private playFrame(world: Fight, dt: number): void {
    this.acc += dt;
    let steps = 0;
    while (this.acc >= world.dt && steps++ < MOST_STEPS_A_FRAME) {
      if (!this.playStep(world)) {
        this.acc = 0;
        break;
      }
      this.acc -= world.dt;
      // The result is that of the step that ended the fight, however many steps this frame has, or a replay would come to another.
      if (world.over && this.state === 'playing') break;
      this.online?.work.check();
    }
    this.coastAhead(world, dt);
    if (steps >= MOST_STEPS_A_FRAME) this.acc = 0;
  }

  /** Online, a guest's screen was ahead of the fight as it ended: what it shows drifts on from there. */
  private coastAhead(world: Fight, dt: number): void {
    if (!this.online?.ahead) return;
    this.online.ahead.coast(dt, () => this.online?.work.check());
    world.drainEvents(); // (what it shows is what happens now)
  }

  /** Play one step of the fight on screen. False if the fight waits for a countdown instead. */
  private playStep(world: Fight): boolean {
    // (Before the pilots look, as in a replay.)
    if (this.current && this.state === 'playing') {
      this.current.beforeStep(world);
      if (this.startsIn > 0) return false;
    }
    const inputs = this.stepInputs();
    if (this.state !== 'over') this.recording?.addInputs(inputs); // (the menu's demo too: an error in it is reported with it)
    if (this.state === 'playing') this.usage?.step();
    if (!world.over) this.current?.played(inputs as Input[]);
    world.step(inputs);
    return true;
  }

  /** What each ship's pilot does in the next step. */
  private stepInputs(): Partial<Input>[] {
    const { online, state } = this;
    if (online?.gauntlet.alone && state === 'playing') return online.gauntlet.inputsAlone();
    // After an online duel ends the ships just drift; nobody steers them any more.
    if (online && state !== 'menu') return [];
    return this.controllers.map((c, i) => {
      if ('ai' in c) return c.ai.update();
      return 'human' in c ? this.humanInput(c.human, undefined, shipNumber(i)) : {};
    });
  }

  // ---------------------------------------------------------------- pausing and leaving

  togglePause() {
    this.pauseChoice = 0;
    if (this.online && !this.online.gauntlet.alone) {
      this.askToPause(this.online);
      return;
    }
    if (this.state === 'playing') {
      this.state = 'paused';
      leaveTrail('paused');
      this.holdSound();
      this.setOverlay('pause');
    } else if (this.state === 'paused') {
      this.countIn(); // (the fingers have left the keys)
      this.state = 'playing';
      leaveTrail('resumed');
      this.holdSound();
      this.setOverlay(null);
    }
  }

  /** Both players stop on the same tick, or go on: the request goes out with this player's input (see HostTicks). */
  private askToPause({ watching, awaited, theirAway, hostTicks }: OnlineRoom): void {
    if (watching) return; // spectators can't pause
    if (awaited || (this.onlinePaused && theirAway)) return; // not until they are back
    if (hostTicks && this.state === 'playing') hostTicks.request = this.onlinePaused ? 'resume' : 'pause';
  }

  /** End the match early and go back to the picker (online: leave the game). */
  quitMatch() {
    if (this.online) this.leaveOnline();
    else this.showMenu();
  }

  /** Go on: end the pause, or close the box that Esc opened while waiting. */
  resume(): void {
    if (this.waitMenu) this.toggleWaitMenu();
    else this.togglePause();
  }

  /** Esc, or the touch pause button, in a fight: pause it or go on, or while it stands still for want of the other player, the box to leave from. */
  pauseOrWait(): void {
    if (this.netWaiting() && !this.onlinePaused) this.toggleWaitMenu();
    else if (this.state === 'playing' || this.state === 'paused') this.togglePause();
  }

  /** Online, the match stands still, not paused: Esc opens a box to leave from, or closes it. */
  toggleWaitMenu(): void {
    this.waitMenu = !this.waitMenu;
    this.pauseChoice = 0;
    this.render();
  }

  // ---------------------------------------------------------------- online (see online.ts)

  /** Both browsers are connected (OnlineLobby, or a test's fake link): start the session. `me` is HOST, PLAYER_2 or SPECTATOR. */
  connectOnline(link: Link, me: PlayerNumber, code: string): void {
    // (A host whose last guest left has a session waiting for this one, with the spectators.)
    const isNew = !this.online?.waiting || this.online.link !== link,
      melee = me === HOST && (isNew ? this.mode === 'melee' : this.online!.meleeNext),
      gauntlet = this.gauntletGoesOnline;
    if (isNew) this.newSession(link, me, code);
    if (!isOnlineMode(this.mode) || (this.mode === 'gauntlet' && !gauntlet)) this.mode = 'duel';
    this.lastFight = 'duel'; // (the same for everyone, also for a host who was waiting for this one)
    const session = this.online!;
    session.meleeNext = false;
    const reading = this.state === 'over' && !!this.stranded;
    if (reading) this.stranded = null;
    session.begin();
    if (session.isOver) return; // they have left already
    // A host still reading the last result goes on with that: it says that someone is in the picker.
    if (reading) {
      session.sendPick();
      this.render();
    } else this.showMenu();
    if (melee && this.online === session) this.setMode('melee'); // the host's mode is everyone's
  }

  /** Online a gauntlet is for two, so a run for one stays here. (By touch the menu has no other, and its open seat is for somebody online.) */
  private get gauntletGoesOnline(): boolean {
    return this.coop.isPicked || this.touchOnly;
  }

  private newSession(link: Link, me: PlayerNumber, code: string): void {
    // (The seats of this keyboard are back on leaving, as the menu's own mode is: leaveOnline.)
    this.seating.goOnline(me);
    if (this.mode === 'melee') this.mode = 'duel';
    if (me === PLAYER_2 && !this.online) this.giveNewGuestFirstShip();
    const { hostTweaks } = this.online ?? {}; // (a guest back in the same room still plays with them, and is not sent them again)
    this.online = this.newRoom(link, me, code);
    if (me !== HOST) this.online.hostTweaks = hostTweaks;
  }

  /** A guest flies player 2's ship. If that is still a new player's first opponent, which is saved with any other change to the menu, they get a new player's own ship. */
  private giveNewGuestFirstShip(): void {
    if (this.pair[1].ship === this.firstChoice(PLAYER_2).ship) this.pair[1].ship = this.firstChoice(PLAYER_1).ship;
  }

  /**
   * Host, after a reload: this room is open again. True if we are back in the match that was on in it. Else (there was none, or
   * it can't go on) the room waits for a guest, as when one has left.
   */
  reopenOnline(link: Link, { code, token, game }: RoomToReopen): boolean {
    const picked = this.mode === 'gauntlet' && !this.gauntletGoesOnline ? 'duel' : this.mode;
    this.newSession(link, HOST, code);
    try {
      if (this.online!.restore(game, token)) return true;
    } catch (err) {
      console.error(err);
      reportError(err, { where: 'online', role: 'host', kind: 'load-match' });
    }
    if (this.state !== 'menu') {
      // it went wrong half-way
      this.world = null;
      this.showMenu();
      this.setOverlay('online');
    }
    this.newSession(link, HOST, code);
    this.online!.waitAgain(game, picked, token);
    return false;
  }

  /**
   * Host: the other player is lost for good (`reason`). `room` is the session for the next one, who can join with the
   * same code. Wait for them in the online dialog, or `stay` with the fight or result on screen until the host moves on.
   */
  keepRoom(room: OnlineRoom, reason: string, broker: BrokerState, stay: boolean): void {
    this.online = room;
    this.notify(null);
    this.showArena(loadArena().arena); // as on leaving
    for (const p of this.picks) p.ready = false;
    this.lobby.reopen(room.link, room.code, reason, broker);
    if (stay) {
      this.stayBehind(reason);
      room.syncView();
      return;
    }
    // The dialog comes up unasked: a key meant for the match or the result screen must not press Cancel.
    this.dialogGrace = DIALOG_GRACE_SECONDS;
    this.waitForNext();
  }

  /** Host: to the online dialog, to wait for another player. */
  waitForNext(): void {
    const room = this.online;
    this.world = null;
    this.showMenu(); // on the spectators' screens too
    if (room && this.online === room) this.setOverlay('online'); // (else the demo behind the menu could not be played, and we left)
  }

  /** The other side is lost (`reason`) while a fight or its result is on screen: leave it there, the fight at a standstill. */
  stayBehind(reason: string, may: Leaving = {}): void {
    this.endTracking('quit');
    this.notify(null);
    if (!may.keepInvite) this.dropInvite();
    this.stranded = { reason, keepInvite: may.keepInvite, ...may };
    this.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, as above
    this.hold = null;
    this.waitMenu = false;
    if (this.state === 'playing') {
      this.state = 'stopped';
      this.silence();
      this.holdSound(); // (paused no more: at once, as a page out of sight plays no frames, and may have someone's arrival to sound)
      this.setOverlay('stopped');
    } else this.render();
  }

  /** Host, still looking at the last match: nobody can join any more. Tell the spectators, and say so. */
  roomLost(why: string): void {
    this.online?.close();
    if (this.stranded) this.stranded.reason += ` ${why}`;
    this.render();
  }

  /** Leave online play; from what was left on screen when the other side went, the invite stays if it still leads there. */
  leaveStranded(): void {
    this.leaveOnline({ keepInvite: this.stranded?.keepInvite });
  }

  /** From what was left on screen: wait for the host, who has to reload, and join them again. */
  rejoinStranded(): void {
    const { reason, keepInvite, rejoin } = this.stranded!;
    this.leaveOnline({ reason, keepInvite, rejoin });
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. `keepInvite`: the game goes on, and the link we came by still leads there. */
  leaveOnline({
    reason,
    quiet,
    reload,
    keepInvite,
    reopen,
    rejoin,
  }: { reason?: string; quiet?: boolean } & Leaving = {}): void {
    this.lobby.cancel();
    this.notify(null);
    if (!keepInvite) this.dropInvite();
    const o = this.online;
    if (o && !o.closed && !reason && !quiet) o.note('left'); // (quiet: the room is gone, which is told by itself)
    this.online = null;
    o?.close();
    if (o) this.forgetRoom();
    this.fightCrowd = null;
    this.showArena(loadArena().arena); // the other player's pick was only for playing together
    if (!quiet) this.world = null; // what is left of the match may be broken, and showMenu starts a demo
    // A guest who played with the host's config goes back to their own.
    if (this.config.game !== this.ownConfig.game) {
      this.useGameConfig(this.ownConfig);
      if (quiet) this.startDemo();
    }
    if (o) this.campaign.read(); // (a host may have tweaked their own config)
    if (quiet) {
      this.render();
      return;
    }
    this.restoreChoices(); // so was what the menu was set to
    this.showMenu();
    if (reason) this.sayWhyLeft(reason, { reload, reopen, rejoin });
  }

  /** What was the room's alone: the melee that it was set to, its seats, and the score against those in it. */
  private forgetRoom(): void {
    if (this.mode === 'melee') this.mode = 'duel'; // (what the menu was set to comes back with restoreChoices)
    this.seating.bringBack();
    this.tally = NO_TALLY;
    this.fightNames = NO_NAMES;
  }

  /** Tell the player why the online game has ended, with what they may do about it. */
  private sayWhyLeft(reason: string, { reload, reopen, rejoin }: Leaving): void {
    if (reopen) this.lobby.askReload(reopen, reason);
    else if (rejoin) this.lobby.waitForHost(rejoin, reason);
    // A reason that asks for a reload (two versions of the game) offers one, and stays up long enough to read and press.
    else this.toast(reason, reload ? 30000 : 6000, { offerReload: reload });
  }
}
