// What happens around the fights: the picker, who is ready, starting and ending duels and team battles, pausing,
// the result, going back to the menu, and joining and leaving online play. It draws and plays nothing and never
// touches the page, so it runs in Node too, as many at a time as a test likes (test/fakes/game.ts). The Game
// (main.ts) is one of these with a page: it runs the clock, and draws and sounds what happens here.
//
// A rule about what may happen, or what it changes, goes here. What only a player sees or hears of it goes in
// main.ts, called through one of the abstract methods if it can't wait for the next frame.

import { AIPilot } from './ai.ts';
import { loadBestRuns, loadCoopRuns, loadDayRuns, loadHazardLevel, loadLocalChoices, loadName, saveBestRun, saveCoopRun, saveDayRun, saveHazardLevel, saveLocalChoices, saveName, type DayRuns, type LocalChoices, type PlayerChoice, type RoomToReopen, type SeatChoice } from './choices.ts';
import { resultCue, type ResultCue } from './fight-cues.ts';
import { Campaign, howItWent, type DominionNews, type Outcome } from './campaign.ts';
import { captainOf } from './rival.ts';
import { CoopRun, coopRecord, COOP_SIDES, type CoopRecord } from './coop.ts';
import { GauntletRun, rulesHash, type RunRecord } from './gauntlet.ts';
import { crewCallsFor, type HelpKind } from './ark-help.ts';
import type { HoldOut } from './sim/hold-out.ts';
import type { AmbushPlan } from './sim/ambush.ts';
import type { ConvoyPlan } from './sim/convoy.ts';
import type { TugPlan } from './sim/tug.ts';
import type { Minefield } from './sim/mines.ts';
import type { PlatformGuard } from './sim/platforms.ts';
import { battleTheme, type BattleSetting } from './terrain.ts';
import { CampaignStore } from './saved-campaign.ts';
import { Daily } from './daily.ts';
import { firstKept } from './day.ts';
import { Leaderboard } from './leaderboard.ts';
import { isHazardLevel, type HazardLevel } from './hazard-level.ts';
import { isMode, isOnlineMode, MODES, type Mode } from './modes.ts';
import { DIALOG_GRACE_SECONDS, OnlineSession, type OnlineLobby } from './online.ts';
import { isFilter, isShipSort, listShips, RANDOM_SHIP, stepPick, type ShipSort } from './picks.ts';
import { RELEASE, type Release } from './release.ts';
import { Recording, type FightSetup, type Replay } from './replay.ts';
import { MAX_BODIES, World } from './sim.ts';
import { shipAfter, shipsToCome, swapShip } from './sim/gates.ts';
import { canLeave } from './sim/way-out.ts';
import { isSkill, type Skill } from './skill.ts';
import { packInput } from './net.ts';
import { KeyLog } from './run-keys.ts';
import { asSentRun, MAX_RUN_STEPS, type SentRun } from './sent-run.ts';
import { forSeats, NO_TALLY, withResult, type Tally } from './tally.ts';
import { drawFleet, fitFleets, keptOf, sideBudget, sideSizes, takeSides, toggleKept, usualBudget, type Fleet, type SideFleet } from './fleets.ts';
import { placesInTeam, starters } from './sides.ts';
import { teamFits, TeamMatch, type DuelResult } from './teams.ts';
import { countEvent, type MatchStats } from './telemetry.ts';
import { countFightFiles } from './tweaks.ts';
import type { SimEvent } from './entities.ts';
import type { Keyboard } from './input.ts';
import type { BrokerState, Channel, NetLink } from './net.ts';
import { cleanName } from './player-name.ts';
import type { CampaignHelp, Config, FittedShip, Input, PlayerKeys, ShipConfig, TweakFiles, WayOutConfig } from './types.ts';

/**
 * What takes holding a button (HoldButton) or its key, as it can't be undone: build a ship (its id) in a campaign, leave a team battle or a gauntlet run, between its
 * duels, give up on a silent opponent, as the host of a match that stands still, delete this browser's runs from the leaderboard, give up a campaign for a new one, or end a
 * campaign's turn while the ark could still do something where it is.
 */
export type HeldAction = 'leave' | 'stopWaiting' | 'deleteRuns' | 'newCampaign' | 'endTurn' | 'retreat' | `build ${string}`;
/** How long after a player's ship was lost they are given one of the crew's, in seconds: long enough to see it blow up. */
const TAKE_OVER_SECONDS = 1.5;
/** How long the crew flies on after that at most, for a ship that is in danger all that time. */
const MOST_DANGER_SECONDS = 6;
/** How long into the fight the screen still says that the player flies it. */
const SAID_SECONDS = 1;

/** A player who lost their ship, `from`, gets one that the crew flies, `seat`: from when in the fight, and once they fly it, until when the screen says so. */
export interface TakeOver { player: number; from: number; seat: number; since: number; until: number | null }

export const isBuild = (action: HeldAction): action is `build ${string}` => action.startsWith('build ');
export const shipToBuild = (action: `build ${string}`): string => action.slice('build '.length);

/** 'stopped': an online fight that stands still for good, as the other side has gone. */
export type GameState = 'menu' | 'playing' | 'paused' | 'between' | 'over' | 'stopped';
export type Overlay = 'menu' | 'pause' | 'over' | 'replay' | 'between' | 'gauntlet' | 'campaign' | 'online' | 'tweaks' | 'stopped' | null;

/** One player's column of the menu. */
export interface PlayerPick extends Fleet {
  ship: string;          // a ship id, or RANDOM_SHIP
  human: boolean;
  /** Player 2 is a target to practise on in a duel (MatchFlow.practising): it only drifts. Then `human` is false, and player 1 is a person. */
  target?: boolean;
  skill: Skill;          // how well the computer flies, when it does
  /** The budget this player chose at this keyboard; without one theirs is the usual one, however that is tweaked. `budget` is this within the limits. Never sent online. */
  chosen?: number;
  /** Melees between two teams: which one this player is in (src/sides.ts). They fly its ships then (MatchFlow.fleets), not those of `team`. */
  side?: number;
  /** Team battles and melees: the row of the column that this player's keys are on: 0 the budget, 1 the first ship, ... (teamRow). Never sent online. */
  row?: number;
  /** Melees: what they call themselves, whether their page is out of sight, and whether they were lost in the middle of the match, so that the computer flies for them. */
  name?: string;
  away?: boolean;
  lost?: boolean;
  /** Online: this player waits for the match to start. (A local one starts at once, for everyone.) */
  ready?: boolean;
  /** How this column's ship list is sorted, and what was typed to filter it. Only this browser's view of it: never sent online. */
  sort: ShipSort;
  filter: string;
}

/** Saved config tweaks in use this visit. */
export interface TweakInfo { files?: TweakFiles; tweaked?: number; tweaksOff?: boolean; saved?: number }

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

/** The most players of a melee. */
export const MELEE_SEATS = 4;
/** ...and the fewest that a melee offline is set up for. */
const LEAST_SEATS = 2;

/** Who flies a ship: the person with the keys of player `human`, or the computer. A target is flown by nobody, and neither is a ship that a player lost and won't get another for. */
export type Controller = { human: number } | { ai: AIPilot } | { target: true };
/** `tweaks`: how many tweaked files they come from (countFightFiles). */
export type GameFiles = Pick<Config, 'game' | 'ships' | 'teams'> & Partial<Pick<Config, 'gauntlet' | 'campaign'>> & { tweaks?: number };

/** `n` out of `max`, as a whole percentage. */
export const percent = (n: number, max: number): number => Math.round((100 * n) / max);

const NO_NAMES: readonly string[] = ['', ''];
/** How many seconds "Go!" stays once a counted-down fight has begun. */
const GO_SECONDS = 0.8;

/** What to call each player of a melee: '' for a person who has not said. */
export const seatNames = (crowd: readonly { name?: string; human: boolean }[]): string[] => crowd.map((p, i) => (p.human ? p.name ?? '' : `Computer ${i + 1}`));

export abstract class MatchFlow {
  /** Which release this page runs, as the other player of an online game is told. (A field for the tests, which set it.) */
  release: Release = RELEASE;
  config: Config;
  tweaks: TweakInfo;
  ownConfig: GameFiles;
  /** How many tweaked files the rules, ships and teams in use come from (online, the host's). */
  tweaksInUse: number;
  state: GameState = 'menu';
  world: World | null = null;
  controllers: Controller[] = [];
  /** Seconds that have passed but are not played yet: less than a step. */
  acc = 0;
  /** The two columns of the menu. */
  readonly pair: PlayerPick[];
  /**
   * The players of a melee. Online the host first, and nobody but whoever is in the room: the host's word, but for our own (OnlineSession.showView).
   * Else player 1, perhaps player 2, each with their own keys, and the computers after them (sitDown): nobody until a melee is picked.
   */
  crowd: PlayerPick[] = [];
  /** Those who fly in the melee on screen, or flew in it: the room may have changed since. Null if it is another kind of fight. */
  fightCrowd: PlayerPick[] | null = null;
  /** The ark's help in the battle that is on: it can be called, the player is choosing what for, or it has been. Null if it isn't there. */
  help: 'ready' | 'asked' | 'used' | null = null;
  /** A melee is between two teams, rather than everyone for themselves. */
  twoTeams = false;
  /** Each team's ships in one, by side: the first are those its players start in, and whoever loses a ship flies the next. None before there are teams. Online the host's word. */
  fleets: SideFleet[] = [];
  /** The seats and fleets of this keyboard's melee, while online play has others. */
  private seatsHere: Pick<MatchFlow, 'crowd' | 'fleets'> = { crowd: [], fleets: [] };
  /** What the menu was last set to for local play: remembered in this browser, and put back after playing online. */
  localChoices: LocalChoices = loadLocalChoices();
  /** The ship each player gets next if they picked Random, drawn ahead so that it can be built ahead too. */
  drawn: string[];
  mode: Mode = 'duel';
  /** The fight on screen is a practice range: it never ends, and whoever is lost comes back. */
  practice = false;
  /** Only touch has been used on this phone or tablet, and its one aiming stick flies one ship: at most one player is human. A key press shows that there is a keyboard. */
  touchOnly = false;
  /** How many hazards the arena has (picked on the menu, remembered in this browser; online, both players share one). */
  hazardLevel: HazardLevel = loadHazardLevel();
  teamMatch: TeamMatch | null = null;
  teamSeed?: number;
  /** The gauntlet being flown, or whose result is on screen. */
  gauntlet: GauntletRun | null = null;
  /** The gauntlet that two are flying side by side, or whose result is on screen (`gauntlet` is null then). */
  coopRun: CoopRun | null = null;
  /** The campaign being played: its map is on screen (`choosing`), or a battle of it or that one's result. */
  campaign: Campaign | null = null;
  /** The campaign to go on with, played or not: the one this browser keeps. */
  keptCampaign: Campaign | null = null;
  /** There is one, but it doesn't fit the ships and rules in use, so it can't be played for now. */
  campaignUnfit = false;
  private readonly campaigns = new CampaignStore();
  /** What came of the last thing the player did in it, until they do something else. */
  campaignNews: Outcome | DominionNews | null = null;
  /** The ark's crew flies the battles, and the player only watches. */
  crewFlies = false;
  /** A second player at this keyboard flies along in the campaign's battles, unless the crew flies: the fleet's second ship. */
  wingman = false;
  /** Who is taking over a ship of the crew's in this battle, or has just done so. */
  takeOvers: TakeOver[] = [];
  /** Who flew what in this fight, from each step on that a player took over a ship: a replay shows it as it was then. */
  private hands: ({ step: number } & Pick<MatchFlow, 'controllers' | 'fightNames' | 'fightCrowd'>)[] = [];
  /** In the gauntlet: today's run was picked rather than a ship of the player's own, and two players rather than one. */
  private todayPicked = false;
  together = false;
  /** The day of the run being flown, if it is a daily run, and a number that tells this try from others. */
  runOf: { day: number; attempt: number } | null = null;
  /** When it began: which run it is in the list of best runs. */
  private gauntletStart = 0;
  /** Every key pressed in it. */
  private runKeys = new KeyLog();
  /** This browser's best runs, best first. */
  bestRuns: RunRecord[] = loadBestRuns();
  /** The same for the runs of two players. */
  coopRuns: CoopRecord[] = loadCoopRuns();
  /** The same for the daily runs of the last days. */
  dayRuns: DayRuns[] = loadDayRuns();
  /** The finished run on screen, as the shared leaderboard takes it, or null if it can't (sendable). */
  runToSend: SentRun | null = null;
  /** The best runs of every player, and how sending one goes. */
  readonly leaderboard = new Leaderboard(() => this.render());
  /** What everyone flies today, and the best runs of each day. */
  readonly daily = new Daily(() => this.render(), async (today) => {
    this.leaderboard.sent.forgetBefore(firstKept(today));
    await this.leaderboard.findMine();
  });
  /** The highlighted choice between two fights of a gauntlet. */
  gauntletChoice = 0;
  /** The same for each of two players. */
  readonly coopChoice = [0, 0];
  /** The screen that is up. */
  overlay: Overlay = 'menu';
  /** This is up in place of whichever screen that is (`overlay` stays as it was). */
  sidePage: 'howToPlay' | 'settings' | 'keys' | null = null;
  /** The connection to the other browser, while playing online. */
  online: OnlineSession | null = null;
  /** Seconds for which Esc still does nothing in the online dialog, after it came up unasked (keepRoom), nor any key for `parted`. The dialog takes no focus then either. */
  dialogGrace = 0;
  /** Online, the other side is gone (`reason`) but the fight, or its result, stays on screen until the player moves on. */
  parted: { reason: string } & Leaving | null = null;
  /** Online, while the match stands still: Esc has opened the box to leave from. */
  waitMenu = false;
  /** The highlighted pause-menu button: 0 Resume, 1 Quit to menu (or Leave online game). */
  pauseChoice = 0;
  betweenTimer = 0;
  /** Each ship's crew when the result came up, boarders still flying home included. The fight goes on behind that screen, so it isn't worked out again. */
  crewLeft: number[] = [];
  /** Who won how many matches since a seat last went from human to computer or back, or someone joined online (a guest who reloads between two matches too). A match someone leaves counts for nobody. */
  tally: Tally = NO_TALLY;
  /** What this browser's player calls themselves ('' if nothing): shown to the others in online play. Two at one keyboard are Player 1 and Player 2. */
  myName = loadName();
  /** The names of the players of the online match on screen, '' for one who has none. Kept with its result, even once someone else has the seat. */
  fightNames: readonly string[] = NO_NAMES;
  /** Who a campaign's battle is with. */
  foes = '';
  /** The countdown between duels is stopped (never online, where both sides' run on their own). */
  countdownPaused = false;
  /** Seconds until the fight on screen begins, or goes on after a pause. The ships stand still until then. For GO_SECONDS after that it goes on below 0, for the "Go!". */
  startsIn = -GO_SECONDS;
  /** Seconds counted down so far, less those that the fight had gone on for before: with its own clock, how long it is since the countdown started. */
  waited = 0;
  /** What Esc, Enter or a button is being held for, and for how many seconds so far. `letGo`: Enter or a button was let go too early, so many seconds ago. */
  hold: { action: HeldAction; by: 'Esc' | 'Enter' | 'key' | 'button'; seconds: number; letGo?: number } | null = null;
  /** Online, Esc was only tapped between duels: say that it has to be held. */
  leaveHint = false;
  /** How smoothly the match being played draws, reported when it ends (src/telemetry.ts). Null in the menu's demo. */
  matchStats: MatchStats | null = null;
  /** What is being pressed in this world's fight, to watch it again. */
  recording: Recording | null = null;
  /** The result screen's replay, while it is watched or getting ready. The state stays 'over', so online play goes on as on that screen. */
  replay: Replay | null = null;
  /** What made this world, to make another like it. */
  setup: FightSetup | null = null;
  /** The world the result screen is about, while a replay's is shown. */
  resultWorld: World | null = null;

  constructor(config: Config, tweaks: TweakInfo = {}) {
    this.config = config;
    this.tweaks = tweaks;
    this.tweaksInUse = countFightFiles(tweaks.files);
    this.ownConfig = { game: config.game, ships: config.ships, teams: config.teams, gauntlet: config.gauntlet, campaign: config.campaign, tweaks: this.tweaksInUse }; // put back after playing with the host's tweaks
    // Team battles: each player has their own budget (a handicap when they differ) and a random team.
    this.pair = [0, 1].map((i) => ({ ...this.firstChoice(i), team: [], filter: '' }));
    this.drawn = this.picks.map(() => this.randomShip());
    this.restoreChoices();
    this.readCampaign();
  }

  // ---------------------------------------------------------------- what the page does (main.ts; never called while the constructor runs)

  /** The host / join dialog. */
  abstract readonly lobby: Pick<OnlineLobby, 'open' | 'seated' | 'comeBack' | 'comeBackBehind' | 'cancel' | 'reopen' | 'askReload' | 'waitForHost'>;
  /** The keys held down, and those pressed since the last frame. */
  abstract readonly keys: Pick<Keyboard, 'player' | 'consume' | 'consumeRepeating' | 'clearPressed'>;
  /** The config editor, if it has been opened: whether what it saved is still loading. */
  abstract readonly editor: { readonly saving: boolean } | undefined;
  /** The page is out of sight: another tab or app is in front, or the phone sleeps. */
  abstract readonly hidden: boolean;
  /** Something a screen shows has changed: draw the menus and overlays again. */
  abstract render(): void;
  /** Other rules or ships are in use (`config`). */
  abstract rulesChanged(): void;
  /** The world to draw and hear: online, a guest's screen is ahead of what the host has told it (src/foresight.ts). */
  get shown(): World | null {
    const ahead = this.online?.ahead;
    return ahead && ahead.truth === this.world ? ahead.world : this.world;
  }
  /** `world` is a new fight, about to be shown. */
  abstract fightReady(world: World): void;
  /** A player here is about to fly a ship that was the computer's (`takeOvers`): show them which it is. */
  abstract pointOut(): void;
  /** Take the last fight off the screen: what comes has none. */
  abstract clearFight(): void;
  /** Something happened in the fight on screen. */
  abstract happened(ev: SimEvent, world: World): void;
  /** A duel of a match was fought to the end; the ships began it with `crewStart` percent of their crews. */
  abstract duelOver(world: World, crewStart: number[]): void;
  /** A match starts, here or online. */
  abstract trackMatch(): void;
  /** The match that started last, if it is still going, is over. */
  abstract endTracking(how: 'finished' | 'quit'): void;
  /** Sound how a duel or match ended. */
  abstract playResult(cue: ResultCue): void;
  /** Sounds stop where they are while the fight stands still, and go on with it. */
  abstract holdSound(): void;
  /** End every sound. */
  abstract silence(): void;
  /** Player i's input for the next tick: `keys`, or else their own, with the touch stick's turns (Game.humanInput). */
  abstract humanInput(i: number, keys?: Input, ship?: number, turnsQueued?: number): Input;
  /** Something happened that a player looking elsewhere waits for, or it is so no more (null). */
  abstract notify(text: string | null): void;
  /** Host: someone has taken the other seat. */
  abstract opponentJoined(): void;
  /** Say this for `ms`, perhaps with a button that reloads the page. */
  abstract toast(text: string, ms?: number, offerReload?: boolean): void;
  /** The invite link leads nowhere any more (forgetInvite). */
  abstract dropInvite(): void;

  // ---------------------------------------------------------------- what is going on

  /** What each player has picked, in this mode. */
  get picks(): PlayerPick[] { return this.mode === 'melee' ? this.crowd : this.pair; }

  /** Players bring teams in this mode, not single ships. */
  get withTeams(): boolean { return this.mode === 'team' || this.mode === 'melee'; }

  /** What is on the menu is a melee between two teams. */
  get inTeams(): boolean { return this.mode === 'melee' && this.twoTeams; }

  /** What is on the menu is a gauntlet for two: online it always is. */
  get inCoop(): boolean { return this.mode === 'gauntlet' && (this.together || !!this.online); }

  /** What is on the menu is today's run of the gauntlet, which is for one. */
  get today(): boolean { return this.todayPicked && !this.together && !this.online; }

  /** The ships that player i brings to the next match, with their partners if they have any. */
  fleetOf(i: number): Fleet {
    const pick = this.picks[i];
    return (this.inTeams && this.fleets[pick.side!]) || pick;
  }

  /** The match on screen is between teams: a team battle, or a melee. */
  get teamsPlayed(): boolean { return !!this.teamMatch || !!this.fightCrowd; }

  /** Online, only watching: someone who joined after the other player. */
  get spectating(): boolean { return !!this.online?.watching; }

  /** The players flying from this screen: every human offline, only you online, nobody for a spectator or in the menu's demo. */
  playersHere(): number[] {
    return this.controllers.flatMap((c, i) => ('human' in c && (!this.online || (!this.spectating && i === this.online.flies)) ? [i] : [])).sort((a, b) => this.playerAt(a) - this.playerAt(b));
  }

  /** Which player flies ship i, and so has the keys and the name: number i, but for one who has taken over a ship in a campaign. */
  playerAt(i: number): number {
    const c = this.controllers[i];
    return c && 'human' in c ? c.human : i;
  }

  /** The players that people fly, here or elsewhere: not the computer's, nor a target to practise on. One who is gone from an online gauntlet counts, though the computer flies on for them (OnlineSession.wingman). */
  people(): number[] {
    // (Online the computers' ships take their keys as people's do, from the host.)
    const pilots = this.online?.start?.pilots;
    return this.controllers.flatMap((c, i) => ('human' in c && !(this.coopRun && COOP_SIDES[i]) && (pilots?.[i]?.human ?? true) ? [i] : []));
  }

  /** An online match paused by either player. */
  get onlinePaused(): boolean { return !!this.online?.paused && this.state === 'playing'; }

  /** A fight, or how it ended, is on screen: it stays there should the other player leave. */
  get showsMatch(): boolean { return this.state === 'playing' || this.state === 'between' || this.state === 'over' || this.state === 'stopped'; }

  /** Online, the other browser has gone quiet for a while mid-match. */
  netWaiting() {
    return !!this.online && this.state === 'playing' && this.online.waitShown > 0;
  }

  /** For reports: whether the rules, ships or teams played with are tweaked, or those of the campaign in one. */
  get fightTweaked(): 'yes' | 'no' { return this.tweaksInUse || (this.mode === 'campaign' && this.tweaks.files?.['config/campaign.json']) ? 'yes' : 'no'; }

  /** A ship id that is known to exist (picked from this config's own list). */
  ship(id: string): ShipConfig {
    const cfg = this.shipById(id);
    if (!cfg) throw new Error(`no ship "${id}"`);
    return cfg;
  }

  shipById(id: string): ShipConfig | undefined { return this.config.ships.find((s) => s.id === id); }

  /** The choices in a player's duel list, top to bottom, as they sorted and filtered it. */
  duelChoices(pick: PlayerPick): string[] { return listShips(this.config.ships, pick); }

  randomShip(): string {
    const ships = this.config.ships;
    return ships[Math.floor(Math.random() * ships.length)].id;
  }

  /** The ship player `i` will fly in the next duel. */
  upcoming(i: number): string {
    const { ship } = this.picks[i];
    if (ship !== RANDOM_SHIP) return ship;
    // (Changed tweaks may have taken away the ship that was drawn.)
    if (!this.shipById(this.drawn[i])) this.drawn[i] = this.randomShip();
    return this.drawn[i];
  }

  /** The duel picks as real ship ids, for a match that starts now: Random draws a ship anew for each match. */
  resolveShips(): string[] {
    const ids = this.picks.map((_, i) => this.upcoming(i));
    this.drawn = this.picks.map(() => this.randomShip());
    return ids;
  }

  /** The duel picked on the menu is for practising, against a target. */
  get practising(): boolean { return this.mode === 'duel' && !this.online && !!this.picks[1].target; }

  // ---------------------------------------------------------------- menu

  /** Player i's column as it is before anyone has chosen anything. */
  firstChoice(i: number): PlayerChoice {
    const { ships } = this.config;
    return { ship: (ships[i] ?? ships[0]).id, human: i === 0, skill: 'normal', budget: this.withinBudgets(this.config.teams.defaultBudget), sort: 'score' };
  }

  /** As everywhere else, the least wins if tweaks put it above the most. */
  withinBudgets(budget: number): number {
    const { minBudget, maxBudget } = this.config.teams;
    return Math.max(minBudget, Math.min(maxBudget, budget));
  }

  /** The menu was changed here: remember it for the next visit, unless it is for playing online. */
  rememberChoices(): void {
    if (this.online) return;
    const { crowd, localChoices: { crowd: before, extras: handicaps } } = this;
    const seats = crowd.length ? crowd.map(({ human, skill, chosen, side }) => ({ human, skill, ...(chosen !== undefined && { budget: chosen }), ...(side !== undefined && { side }) })) : before;
    const extras = this.fleets.length ? this.fleets.map((f) => f.extra) : handicaps;
    this.localChoices = { mode: this.mode, ...(this.twoTeams && { twoTeams: true }), ...(extras?.some(Boolean) && { extras }), ...(this.todayPicked && { today: true }), ...(this.together && { together: true }), ...(seats && { crowd: seats }), players: this.pair.map(({ ship, human, target, skill, chosen, sort }) => ({ ship, human, ...(target ? { target } : {}), skill, sort, ...(chosen !== undefined && { budget: chosen }) })) };
    // With the player's tweaks off for this visit, a ship of theirs may be missing from the menu: that is no reason to forget it.
    if (!(this.tweaks.tweaksOff && this.tweaks.saved)) saveLocalChoices(this.localChoices);
  }

  /** Put the menu back to what it was last set to for local play. What was never chosen, or isn't in this config, is as on a first visit. */
  restoreChoices(): void {
    const { mode, today = false, together = false, players, twoTeams = false } = this.localChoices, { ships, teams } = this.config;
    this.mode = mode ?? 'duel';
    this.twoTeams = twoTeams;
    if (this.mode === 'melee' && !this.crowd.length) this.sitDown();
    this.crowd.forEach((p) => this.refit(p, p.chosen ?? this.meleeBudget)); // (they may be from before other tweaks)
    this.settleTeams();
    this.todayPicked = today;
    this.together = together;
    this.pair.forEach((pick, i) => {
      const first = this.firstChoice(i), { ship = first.ship, human = first.human, skill = first.skill, sort = first.sort, budget: chosen, target } = players[i] ?? {};
      const budget = this.withinBudgets(chosen ?? first.budget);
      const redraw = budget !== pick.budget || !pick.team.length || !teamFits(pick.team, budget, ships, teams);
      Object.assign(pick, { ship: ship === RANDOM_SHIP || this.shipById(ship) ? ship : first.ship, human, target, skill, budget, chosen, sort, filter: '' });
      if (redraw) this.rollTeam(pick);
    });
    if (this.pair[1].target) { this.pair[0].human = true; this.pair[1].human = false; }
    this.oneHumanByTouch();
  }

  /** Two people were remembered where only one can fly: the computer takes player 2, and the gauntlet is for one. */
  protected oneHumanByTouch(): void {
    if (!this.touchOnly) return;
    this.together = false;
    if (this.pair.every((p) => p.human)) this.pair[1].human = false;
    if (!this.online && this.crowd[1]) this.crowd[1].human = false;
  }

  setMode(mode: unknown, { fromNet = false } = {}): void {
    if (!isMode(mode) || (this.online && !isOnlineMode(mode))) return;
    if (!fromNet && mode !== this.mode) {
      if (!this.mayPickMode) return;
      if (this.online && this.online.me !== 0 && (mode === 'melee' || this.mode === 'melee')) { this.online.askMode(mode); return; }
    }
    if (mode !== this.mode) {
      this.mode = mode;
      if (mode === 'melee' && !this.online && !this.crowd.length) this.sitDown();
      if (mode === 'melee') this.settleTeams();
      for (const p of this.picks) p.ready = false;
      if (!fromNet) this.online?.settingChanged('mode');
      this.rememberChoices();
    }
    this.render();
  }

  /** In the gauntlet: today's run, the same for everyone, or a ship of the player's own. */
  setToday(on: boolean): void {
    this.todayPicked = on;
    this.rememberChoices();
    this.render();
  }

  /** In the gauntlet: two players side by side, or one. */
  setTogether(on: boolean): void {
    this.together = on && !this.touchOnly;
    this.rememberChoices();
    this.render();
  }

  /** The ships of today's run. Null until they are known, or if this copy of the game hasn't got them all: it may be an old one, or tweaked. */
  get todaysShips(): { ship: ShipConfig; opponents: ShipConfig[] } | null {
    const { run } = this.daily, ship = run && this.shipById(run.ship), opponents = run?.opponents.flatMap((id) => this.shipById(id) ?? []) ?? [];
    return ship && opponents.length === run.opponents.length ? { ship, opponents } : null;
  }

  /** The modes there are to pick from here. */
  get modes(): readonly Mode[] { return MODES.filter((m) => !this.online || isOnlineMode(m)); }

  /** In a melee: two teams, or everyone for themselves. Online any player may say so, but only the host changes it. */
  setTwoTeams(on: boolean): void {
    if (this.mode !== 'melee' || !this.mayPickMode || on === this.twoTeams) return;
    if (this.online && this.online.me !== 0) { this.online.askMode('melee', on); return; }
    this.twoTeams = on;
    for (const p of this.crowd) p.ready = false;
    this.settleTeams();
    this.fleetsChanged();
  }

  /** Whether the mode is this browser's to change: online any player's. */
  get mayPickMode(): boolean { return !this.spectating; }

  /** ...and the hazards, which in a melee are the host's. */
  get maySetHazards(): boolean { return !this.online || this.online.me === 0 || (!this.spectating && this.mode !== 'melee'); }

  /** The mode that the key goes on to. */
  get nextMode(): Mode { return this.modes[(this.modes.indexOf(this.mode) + 1) % this.modes.length]; }

  /** Whether player i's column is this browser's to change: online its own, and in a melee the host's the computers' too. */
  mayPick(i: number): boolean {
    return !this.online || i === this.online.me || (this.online.me === 0 && this.mode === 'melee' && !this.picks[i].human);
  }

  /** ...and which of its ships stay when it draws a new team: that is only for a player, not for the computers of a melee. */
  mayKeep(i: number): boolean { return this.online ? i === this.online.me : this.mode !== 'melee' || this.picks[i].human; }

  /** ...and what its team may cost, which in a melee the host decides for everyone. */
  mayBudget(i: number): boolean { return this.online && this.mode === 'melee' ? this.online.me === 0 : this.mayPick(i); }

  /** Whether this side's ships are this browser's to draw: online its own side's, and the host's also those of a team of computers... */
  mayDraw(side: number): boolean {
    const o = this.online;
    return !o || (!o.watching && (this.crowd[o.me]?.side === side || (o.me === 0 && !this.hasPeople(side))));
  }

  /** ...or to keep: only for people, as with a computer's in a melee without teams. */
  mayKeepIn(side: number): boolean { return this.mayDraw(side) && this.hasPeople(side); }

  /** ...and what they may cost is the host's to say. */
  get mayBudgetTeams(): boolean { return !this.online || this.online.me === 0; }

  private hasPeople(side: number): boolean { return this.crowd.some((p) => p.human && p.side === side); }

  /** Whether player i's side is this browser's to change, as mayPick, and there is someone left for the team they would leave. */
  maySwitchSide(i: number): boolean { return this.mayPick(i) && sideSizes(this.crowd)[this.crowd[i].side!] > 1; }

  /** Pick the hazard level: here, or from the other player online (which isn't saved as this browser's own choice). */
  setHazardLevel(level: unknown, { fromNet = false } = {}): void {
    if (!isHazardLevel(level)) return;
    if (!fromNet && !this.maySetHazards) return;
    if (level !== this.hazardLevel) {
      this.hazardLevel = level;
      for (const p of this.picks) p.ready = false;
      if (!fromNet) saveHazardLevel(level);
      if (!fromNet) this.online?.settingChanged('hazards');
    }
    this.render();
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
  choose(i: number, id: string): void {
    if (!this.mayPick(i)) return; // the other player picks their own ship
    this.picks[i].ship = id;
    this.pickChanged(this.picks[i]);
  }

  /** Human or Computer was clicked. */
  setHuman(i: number, human: boolean): void {
    if (human === this.picks[i].human && !(this.practising && i === 1)) return;
    this.setPilots(i, human ? 'human' : 'computer');
    this.pickChanged(this.picks[i]);
  }

  /** Target was clicked, for player 2. */
  setTarget(): void {
    if (this.online) return;
    this.setPilots(1, 'target');
    this.pickChanged(this.picks[1]);
  }

  /** Let this fly player i's ship. Only a person practises, so a target makes one of player 1, and goes once the computer flies for them. By touch alone, one person at most: the computer takes over from the other. */
  private setPilots(i: number, pilot: 'human' | 'computer' | 'target'): void {
    const [one, two] = this.picks, pick = this.picks[i];
    pick.human = pilot === 'human';
    pick.target = pilot === 'target';
    if (pick.human && this.touchOnly) this.picks[1 - i].human = false;
    if (pick.target) one.human = true;
    else if (!one.human) two.target = false;
  }

  /** Whoever comes next in player i's column: the key for it goes round them all, but for a target while the computer flies for player 1. */
  private nextPilot(i: number): void {
    const { human } = this.picks[i], mayPractise = i === 1 && this.mode === 'duel' && this.picks[0].human;
    this.setPilots(i, human && mayPractise ? 'target' : human || (this.practising && i === 1) ? 'computer' : 'human');
  }

  /** Easy, Normal or Hard was clicked, for a player the computer flies. */
  setSkill(i: number, skill: unknown): void {
    if ((this.online && !(this.mayPick(i) && i !== this.online.me)) || !isSkill(skill) || skill === this.picks[i].skill) return;
    this.picks[i].skill = skill;
    this.pickChanged(this.picks[i]);
  }

  /** Sort player i's ship list. Neither this nor the filter changes the pick, so a player who is ready still is. */
  setSort(i: number, sort: unknown): void {
    if (!isShipSort(sort) || sort === this.picks[i].sort) return;
    this.picks[i].sort = sort;
    this.rememberChoices();
    this.render();
  }

  /** Show only the ships that match `filter` in player i's list. */
  setFilter(i: number, filter: string): void {
    this.picks[i].filter = filter;
    this.render();
  }

  /** Enter in the filter box: pick the first ship listed, and list them all again. */
  chooseFiltered(i: number): void {
    const pick = this.picks[i], first = this.duelChoices(pick)[0];
    if (!isFilter(pick.filter) || first === undefined) return;
    pick.filter = '';
    this.choose(i, first);
    this.render(); // (`choose` does nothing in an online opponent's column)
  }

  stepBudget(i: number, dir: number): void {
    if (!this.mayBudget(i)) return;
    if (this.changeBudget(this.picks[i], dir)) this.pickChanged(this.picks[i]);
  }

  /** A team's own budget: what it has more or less than the usual one stays as players come and go. */
  stepSideBudget(side: number, dir: number): void {
    const { crowd, config: { teams } } = this, fleet = this.fleets[side];
    if (!this.inTeams || !this.mayBudgetTeams) return;
    const usual = usualBudget(crowd, teams), budget = sideBudget(crowd, side, fleet.budget + dir * teams.budgetStep - usual, teams);
    if (budget === fleet.budget) return;
    fleet.extra = budget === sideBudget(crowd, side, 0, teams) ? 0 : budget - usual;
    this.settleTeams();
    this.fleetsChanged();
  }

  /** Draw new ships for a team, around those that are kept. Online its players ask the host for it. */
  redrawSide(side: number): void {
    if (!this.inTeams || !this.mayDraw(side)) return;
    if (this.online && this.online.me !== 0) { this.online.askFleet('draw'); return; }
    this.drawSide(side);
  }

  /** Keep the ship at this place of a team's list, or let go of it again. */
  toggleKeepIn(side: number, at: number): void {
    if (!this.inTeams || !this.mayKeepIn(side) || !(at in this.fleets[side].team)) return;
    if (this.online && this.online.me !== 0) { this.online.askFleet('keep', at, !this.keptOf(this.fleets[side]).includes(at)); return; }
    this.keepInSide(side, at);
  }

  /** Player i goes over to the other team. */
  switchSide(i: number): void {
    if (!this.inTeams || !this.crowd[i] || !this.maySwitchSide(i)) return;
    if (this.online && this.online.me !== 0) { this.online.askFleet('switch'); return; }
    this.changeSide(i);
  }

  /** What the three above do, here or for a guest who asked the host. */
  drawSide(side: number): void {
    drawFleet(this.fleets[side], this.config.ships, this.config.teams, sideSizes(this.crowd)[side]);
    this.unready(side);
    this.fleetsChanged();
  }
  keepInSide(side: number, at: number, keep?: boolean): void {
    toggleKept(this.fleets[side], at, keep);
    this.fleetsChanged();
  }
  changeSide(i: number): void {
    const pick = this.crowd[i];
    if (sideSizes(this.crowd)[pick.side!] < 2) return;
    pick.side = 1 - pick.side!;
    this.settleTeams();
    this.unready();
    this.fleetsChanged();
  }

  /** What they fly, or against whom, has changed: those of this side, or all, have to say again that they are ready. */
  private unready(side?: number): void { for (const p of this.crowd) if (side === undefined || p.side === side) p.ready = false; }

  /** Everyone in a melee of two teams has a side, and each side ships that fit. The host's to say, and nobody's to change in a match. */
  settleTeams(): void {
    if (!this.twoTeams || !this.crowd.length || (this.online && this.online.me !== 0)) return;
    const { crowd, fleets } = this;
    takeSides(crowd, !this.online);
    this.fleets = fitFleets(fleets.length ? fleets : (this.online ? [] : this.localChoices.extras ?? []).map((extra) => ({ extra, budget: NaN, team: [] })), crowd, this.config.ships, this.config.teams);
    // (A team that only has computers left lets go of what was kept, as nothing shows it any more.)
    this.fleets.forEach((f, side) => { if (!this.hasPeople(side)) f.keep = undefined; });
    // (Compared with what they were told, not with a moment ago: whoever has left is gone by now.)
    if (this.terms() !== this.settledFor) this.unready();
    this.settledFor = this.terms();
  }
  private settledFor = '';
  /** Who fights whom, and in what. */
  private terms(): string { return JSON.stringify([this.teamTerms(0), this.fleets[1]?.team]); }

  /** What a player of this side says yes to with a ready: who is on which side, what both may spend, and their own team's ships. */
  teamTerms(side: number): string { return JSON.stringify([this.crowd.map((p) => p.side), this.fleets.map((f) => Math.round(f.budget)), this.fleets[side]?.team]); }

  /** The teams or their ships were changed: show it, everyone online too, and remember it. */
  private fleetsChanged(): void {
    this.settledFor = this.terms();
    this.online?.syncView();
    this.rememberChoices();
    this.render();
  }

  reroll(i: number): void {
    if (!this.mayPick(i)) return;
    this.rollTeam(this.picks[i]);
    this.pickChanged(this.picks[i]);
  }

  /** A new player of a melee: a person, or the computer. */
  newcomer(human: boolean, { skill = 'normal', budget: chosen, side }: Partial<SeatChoice> = {}): PlayerPick {
    const pick: PlayerPick = { ...this.firstChoice(human ? 0 : 1), human, skill, side, budget: this.withinBudgets(chosen ?? this.meleeBudget), chosen, team: [], filter: '' };
    this.rollTeam(pick);
    return pick;
  }

  /** What a player's team may cost who hasn't chosen. */
  private usualBudget(pick: PlayerPick): number { return this.pair.includes(pick) ? this.withinBudgets(this.config.teams.defaultBudget) : this.meleeBudget; }

  private get meleeBudget(): number { return this.withinBudgets(this.config.teams.meleeBudget); }

  /** Offline: take the seats of a melee as they were left, or at first with two computers. Player 1 is a person, and by touch the only one. */
  private sitDown(): void {
    const seats: Partial<SeatChoice>[] = (this.localChoices.crowd ?? [{}, {}, {}]).slice(0, MELEE_SEATS);
    while (seats.length < LEAST_SEATS) seats.push({});
    this.crowd = seats.map((seat, i) => this.newcomer(i === 0 || (i === 1 && !!seat.human && !this.touchOnly), seat));
  }

  /** Whether a person can still take a seat at this keyboard: only one besides player 1, and by touch alone nobody. */
  get maySeatPlayer2(): boolean { return !this.online && !this.touchOnly && !this.crowd[1]?.human; }

  /** Fill an open seat of a melee with a computer (online only the host does), or offline with player 2, who comes before the computers. */
  addSeat(who: 'computer' | 'player 2'): void {
    if (this.online) { if (who === 'computer') this.online.melee?.addComputer(); return; }
    if (this.mode !== 'melee' || this.crowd.length >= MELEE_SEATS || (who === 'player 2' && !this.maySeatPlayer2)) return;
    if (who === 'computer') this.crowd.push(this.newcomer(false)); else this.crowd.splice(1, 0, this.newcomer(true));
    this.seatsChanged();
  }

  /** Whether seat i is this browser's to empty: online a computer's, by the host, and offline any but player 1's, as long as two are left. */
  mayRemoveSeat(i: number): boolean { return this.online ? this.online.me === 0 && !this.crowd[i].human : i > 0 && this.crowd.length > LEAST_SEATS; }

  removeSeat(i: number): void {
    if (this.mode !== 'melee' || !this.crowd[i] || !this.mayRemoveSeat(i)) return;
    if (this.online) { this.online.melee?.removeComputer(i); return; }
    this.crowd.splice(i, 1);
    this.seatsChanged();
  }

  private seatsChanged(): void {
    this.settleTeams();
    this.rememberChoices();
    this.render();
  }

  /** Draw a new random team that fits this player's budget, around the ships they keep. */
  rollTeam(pick: PlayerPick): void {
    drawFleet(pick, this.config.ships, this.config.teams);
  }

  /** Teams are drawn from these ships under these budget rules: draw this one again if it no longer fits. */
  private refit(pick: PlayerPick, chosen = pick.budget): void {
    const { config: { ships, teams } } = this, budget = this.withinBudgets(chosen);
    if (budget === pick.budget && pick.team && teamFits(pick.team, budget, ships, teams)) return;
    pick.budget = budget;
    this.rollTeam(pick);
  }

  /** The places in this team of the ships that are kept, lowest first. */
  keptOf(fleet: Fleet): number[] { return keptOf(fleet); }

  /** Keep the ship at place `at` of player i's team when a new one is drawn, or let go of it again. */
  toggleKeep(i: number, at: number): void {
    if (!this.mayKeep(i)) return;
    const pick = this.picks[i];
    if (!(at in pick.team)) return;
    toggleKept(pick, at);
    this.render();
  }

  /** The row of a player's column that their keys are on in a team battle: 0 the budget, 1 the first ship, ... */
  teamRow(pick: PlayerPick): number { return Math.min(pick.row ?? 1, this.fleetOf(this.picks.indexOf(pick)).team.length); }

  /** The first row that they can be on: a budget that isn't theirs to change is passed over. */
  private firstRow(pick: PlayerPick): number { return (this.inTeams ? this.mayBudgetTeams : this.mayBudget(this.picks.indexOf(pick))) ? 0 : 1; }

  /** Whether there was room for a step: at the limit nothing changes. */
  changeBudget(pick: PlayerPick, dir: number): boolean {
    const b = this.withinBudgets(pick.budget + dir * this.config.teams.budgetStep);
    if (b === pick.budget) return false;
    pick.budget = b;
    pick.chosen = b === this.usualBudget(pick) ? undefined : b;
    this.rollTeam(pick);
    return true;
  }

  /** A player changed their pick in the menu. Online they are no longer ready, and the other side hears about it. */
  pickChanged(pick: PlayerPick): void {
    pick.ready = false;
    this.online?.sendPick();
    this.rememberChoices();
    this.render();
  }

  /** Each player drives their own column of the picker with their own flight keys. */
  menuKeys() {
    if (this.mode === 'campaign') return; // nothing to pick
    const { controls } = this.config;
    let changed = false;
    this.picks.forEach((pick, i) => {
      if (this.mode === 'gauntlet' && i && !this.online) { // (the other player's key brings them in, or sends them off again)
        if (this.keys.consume(controls.players[i].secondary)) { this.together = !this.together; changed = true; }
        if (!this.inCoop) return;
      }
      // Online, this browser drives only its own column, with either set of keys.
      if (this.online) { if (i === this.online.me) changed = this.online.menuKeys(pick); return; }
      if (this.mode === 'melee' && !pick.human) return; // (its team is drawn with the mouse)
      const k = controls.players[i];
      if (!(this.mode === 'gauntlet' && this.today)) changed = this.pickKeys(pick, k) || changed;
      if (this.inTeams) { if (this.keys.consume(k.secondary)) this.switchSide(i); }
      else if (this.mode !== 'melee' && !this.inCoop && this.keys.consume(k.secondary)) {
        if (this.mode === 'gauntlet') this.todayPicked = !this.todayPicked; else this.nextPilot(i);
        changed = true;
      }
    });
    if (!changed) return;
    this.rememberChoices();
    this.render();
    this.online?.sendPick();
  }

  /** The keys that change a pick, in any mode, locally and online. Returns whether they changed anything. */
  pickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    return this.withTeams ? this.teamPickKeys(pick, k) : this.duelPickKeys(pick, k);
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

  /** Team mode picker keys: thrust / down move over the budget and the ships, left / right change the budget or draw a new team, and fire keeps a ship. */
  teamPickKeys(pick: PlayerPick, k: PlayerKeys): boolean {
    let changed = false;
    const i = this.picks.indexOf(pick), { length } = this.fleetOf(i).team, first = this.firstRow(pick), shared = this.inTeams, side = pick.side!;
    const move = (d: number) => {
      const row = Math.max(first, Math.min(length, this.teamRow(pick) + d));
      if (row !== this.teamRow(pick)) { pick.row = row; this.render(); }
    };
    // (A team's ships are changed for everyone in it, who hear of it from there.)
    const budget = (d: number) => { if (shared) this.stepSideBudget(side, d); else if (this.changeBudget(pick, d)) { pick.ready = false; changed = true; } };
    // (Without a key for down, up goes round to the last ship.)
    if (this.keys.consumeRepeating(k.thrust)) move(this.teamRow(pick) > first || k.down ? -1 : length);
    if (this.keys.consumeRepeating(k.down)) move(1);
    const row = this.teamRow(pick);
    if (row === 0) {
      if (this.keys.consumeRepeating(k.left)) budget(-1);
      if (this.keys.consumeRepeating(k.right)) budget(1);
    } else if (this.keys.consume(k.left) || this.keys.consume(k.right)) { if (shared) this.redrawSide(side); else { this.rollTeam(pick); pick.ready = false; changed = true; } }
    if (this.keys.consume(k.primary) && row > 0) { if (shared) this.toggleKeepIn(side, row - 1); else this.toggleKeep(i, row - 1); }
    return changed;
  }

  // ---------------------------------------------------------------- screens and rules

  showMenu() {
    if (this.state !== 'menu') for (const p of this.picks) p.filter = ''; // back from a fight: every ship is listed again
    this.endTracking('quit');
    this.parted = null;
    this.waitMenu = false;
    if (!this.online) this.useGameConfig(this.ownConfig); // tweaks that finished loading during a match (applyTweaks)
    this.teamMatch = this.gauntlet = this.coopRun = this.campaign = null;
    // Online, only this player goes back to the picker: the other may be ready already, and still is.
    this.picks.forEach((p, i) => { if (!this.online || i === this.online.me) p.ready = false; });
    if (this.online) this.online.lock = this.online.ahead = null;
    this.setOverlay('menu');
    this.startDemo();
    this.online?.sendPick(); // last: it tells spectators which screen the host is on
  }

  setOverlay(name: Overlay): void {
    if (name !== 'menu' || this.overlay !== 'menu') this.sidePage = null; // (the host's new tweaks, or the other player leaving, close it under no one who reads it)
    this.overlay = name;
    this.render();
  }

  /** May How to play or the settings be up? Not over a fight, nor the config editor, nor in the seconds between two duels online, which wait for nobody. */
  get maySidePage(): boolean {
    if (!this.overlay) return this.onlinePaused;
    return this.overlay !== 'tweaks' && !(this.overlay === 'between' && this.online);
  }

  /** Open How to play or the settings in place of the screen that is up, or go back (null). Online no match starts under someone reading: they are not ready until they say so again. */
  openSidePage(page: MatchFlow['sidePage']): void {
    if (page && !this.maySidePage) return;
    this.sidePage = page;
    if (page) {
      const mine = this.online && this.picks[this.online.me]; // (a spectator has none)
      if (mine?.ready) { mine.ready = false; this.online!.sendPick(); }
      const settledOn = this.choosing && mine ? this.coopRun?.picked[this.online!.me] : null;
      if (settledOn != null) this.online!.choose(settledOn); // (takes it back)
    }
    this.render();
  }

  /** Switch the game rules and ships (online guests play with the host's tweaks). */
  useGameConfig({ game, ships, teams, gauntlet = this.config.gauntlet, campaign = this.config.campaign, tweaks = 0 }: GameFiles): void {
    if (game === this.config.game && ships === this.config.ships && teams === this.config.teams && gauntlet === this.config.gauntlet && campaign === this.config.campaign) return;
    this.config = { ...this.config, game, ships, teams, gauntlet, campaign };
    this.tweaksInUse = tweaks;
    this.rulesChanged();
    this.world = null;
    this.recording = this.replay = this.resultWorld = null;
    this.teamMatch = this.gauntlet = this.coopRun = this.campaign = null; // its ships may not exist in this config
    if (!this.online) this.readCampaign();
    for (const p of [...this.pair, ...this.crowd]) {
      if (p.ship !== RANDOM_SHIP && !this.shipById(p.ship)) p.ship = ships[0].id;
      this.refit(p, this.online ? p.budget : p.chosen ?? this.usualBudget(p));
    }
    this.settleTeams();
    if (this.online && this.online.me !== 0) for (const f of this.fleets) if (!f.team.every((id) => this.shipById(id))) f.team = []; // (until the host says)
    this.render();
  }

  // ---------------------------------------------------------------- matches

  newWorld(shipCfgs: FittedShip[], humans: boolean[], seed?: number, start: { crew?: (number | null)[]; energy?: (number | null)[]; skills?: Skill[]; hazards?: HazardLevel; reserves?: ShipConfig[][]; sides?: number[]; teamFleets?: FittedShip[][]; practice?: boolean; setting?: BattleSetting; platforms?: PlatformGuard; mines?: Minefield; convoy?: ConvoyPlan; ambush?: AmbushPlan; wayOut?: WayOutConfig; tug?: TugPlan; holdOut?: HoldOut; arrivals?: number[]; joins?: (number | undefined)[]; spareSeat?: boolean; help?: CampaignHelp } = {}): void {
    this.practice = !!start.practice;
    this.fightCrowd = null; // (startMelee and OnlineSession.beginMelee set it)
    const hazardLevel = start.hazards ?? this.hazardLevel, theme = battleTheme(this.config.game, hazardLevel, seed ??= Math.floor(Math.random() * 2 ** 32), start.setting);
    const setup: FightSetup = {
      game: this.config.game, ships: shipCfgs, humans, skills: start.skills, help: start.help,
      options: { crew: start.crew, energy: start.energy, reserves: start.reserves, sides: start.sides, teamFleets: start.teamFleets, endless: this.practice, hazardLevel, theme, platforms: start.platforms, mines: start.mines, convoy: start.convoy, ambush: start.ambush, wayOut: start.wayOut, tug: start.tug, holdOut: start.holdOut, arrivals: start.arrivals, joins: start.joins, spareSeat: start.spareSeat, maxBodies: this.online ? MAX_BODIES : undefined },
    };
    const world = new World(setup.game, setup.ships, { ...setup.options, seed });
    this.world = world;
    this.setup = setup;
    this.help = start.help ? 'ready' : null;
    this.recording = this.practice ? null : new Recording(setup, world); // (it has no result screen to be shown on, and could go on for hours)
    this.replay = this.resultWorld = null;
    this.takeOvers = [];
    this.hands = [];
    const crewStart = world.ships.map((s) => percent(s.crew, s.cfg.crew));
    world.onEvent = (ev, w) => {
      if (ev.type === 'over' && this.state !== 'playing') return; // the menu's demo counts for nothing
      if (ev.type === 'over') this.duelOver(w, crewStart);
      const ahead = this.online?.ahead;
      if (ahead?.truth === w) ahead.confirmed(ev);
      else this.happened(ev, w);
    };
    this.controllers = world.ships.map((s, i): Controller => (humans[i] ? { human: i } : this.practice ? { target: true } : { ai: new AIPilot(world, s, start.skills?.[i]) }));
    this.acc = 0;
    this.fightReady(world);
  }

  /** AI vs AI battle playing behind the menu. */
  startDemo() {
    const start = () => {
      this.state = 'menu';
      this.newWorld([this.ship(this.randomShip()), this.ship(this.randomShip())], [false, false]);
    };
    // Online it leaves a game whose rules ask for too much, and that starts a demo of its own.
    if (this.online) this.online.playable(start);
    else start();
  }

  /** Start a match from the menu picks, or from explicit ship ids (e.g. for replays: same seed, same fight). */
  startMatch({ ships, teams, humans, skills, seed }: { ships?: string[]; teams?: string[][]; humans?: boolean[]; skills?: Skill[]; seed?: number } = {}): void {
    // Online, Ready! / Rematch / Enter means "I'm ready"; the host starts once both are. In the picker, a second press takes it back.
    if (this.online && !ships && !teams) {
      // From the result screen it is for the same match again. If the other player has changed something, go and see.
      if (this.state === 'over' && !this.online.watching && !this.online.sameAgain) this.showMenu();
      else if (this.state === 'menu' && this.picks[this.online.me]?.ready) this.pickChanged(this.picks[this.online.me]);
      else this.online.setReady();
      return;
    }
    if (!this.online) this.useGameConfig(this.ownConfig); // tweaks that finished loading during the last match (applyTweaks)
    if (ships) { this.mode = 'duel'; ships.forEach((id, i) => Object.assign(this.picks[i], { ship: id, human: humans?.[i] ?? false, target: false, skill: skills?.[i] ?? 'normal' })); }
    if (teams) { this.mode = 'team'; teams.forEach((t, i) => Object.assign(this.picks[i], { team: t.slice(), human: humans?.[i] ?? false, target: false, skill: skills?.[i] ?? 'normal' })); }
    if (this.mode === 'gauntlet' && this.today && !this.todaysShips) {
      if (this.state !== 'menu') this.showMenu(); // the day is over: see what the new one brings
      void this.daily.loadToday();
      return;
    }
    for (const p of this.picks) p.ready = false;
    this.teamMatch = this.gauntlet = this.coopRun = this.campaign = null;
    if (!this.online) this.fightNames = NO_NAMES;
    if (this.mode === 'campaign') { this.openCampaign(seed); return; }
    if (this.inCoop) { this.startCoop(seed); return; }
    if (this.mode === 'gauntlet') { this.startGauntlet(seed); return; }
    if (this.practising) { this.startPractice(seed); return; }
    if (this.mode === 'melee') { this.startMelee(seed); return; }
    this.tally = forSeats(this.tally, [this.picks[0].human, this.picks[1].human]);
    this.trackMatch();
    if (this.mode === 'team') {
      this.teamMatch = new TeamMatch(this.picks.map((p) => p.team), this.config.teams);
      this.teamSeed = seed;
      this.startDuel();
      return;
    }
    this.newWorld(this.resolveShips().map((id) => this.ship(id)), this.picks.map((p) => p.human), seed, { skills: this.picks.map((p) => p.skill) });
    this.beginPlaying();
  }

  /** Offline: everyone's whole team in one fight, ship after ship, or both teams' fleets. */
  private startMelee(seed?: number): void {
    const { crowd } = this;
    this.trackMatch();
    this.fightNames = seatNames(crowd);
    this.newMelee(this.inTeams ? this.fleets.map((f) => f.team) : crowd.map((p) => p.team), this.inTeams ? crowd.map((p) => p.side!) : undefined, crowd.map((p) => p.human), seed, crowd.map((p) => p.skill));
    this.fightCrowd = crowd.map((p) => ({ ...p }));
    this.beginPlaying();
  }

  /** A melee's world: `teams` are each player's ships, or with `sides` each side's. */
  newMelee(teams: string[][], sides: number[] | undefined, humans: boolean[], seed?: number, skills?: Skill[]): void {
    const fleets = teams.map((t) => t.map((id) => this.ship(id)));
    if (sides) this.newWorld(starters(fleets, sides), humans, seed, { skills, sides, teamFleets: fleets });
    else this.newWorld(fleets.map((f) => f[0]), humans, seed, { skills, reserves: fleets.map((f) => f.slice(1)) });
  }

  /** Player 1 against a target that only drifts. */
  private startPractice(seed?: number): void {
    this.trackMatch();
    this.newWorld(this.resolveShips().map((id) => this.ship(id)), [true, false], seed, { practice: true });
    this.beginPlaying();
  }

  /** The ship that player i flies: the one to come, for someone on the practice range who has just lost theirs. */
  flownBy(i: number): ShipConfig | undefined {
    const { world } = this, s = world?.ships[i];
    return s && this.practice && !s.alive ? shipAfter(world!, s) : s?.cfg;
  }

  /** The ship before (-1) or after (1) the one that player 1 flies on the practice range, in the order of their list. */
  shipBeside(dir: 1 | -1): ShipConfig {
    const ids = this.duelChoices({ ...this.picks[0], filter: '' }).filter((id) => id !== RANDOM_SHIP);
    return this.ship(stepPick(ids, this.flownBy(0)!.id, dir));
  }

  /** On the practice range: fly that ship from here on. It is player 1's pick on the menu then too. */
  stepShip(dir: 1 | -1): void {
    if (!this.practice || this.state !== 'playing') return;
    const next = this.shipBeside(dir);
    this.picks[0].ship = next.id;
    swapShip(this.world!, 0, next);
    this.rememberChoices();
    this.render();
  }

  /** How many seconds are counted down before the fight on screen begins, or goes on after a pause, or with a player in another ship (`takeOver`): for whoever flies here to get ready and find their ship. Online it is the host's, for everyone. */
  private get countdownSeconds(): number {
    if (this.online) return this.online.start!.countdown * this.world!.dt;
    return this.playersHere().length ? this.config.campaign.countdown : 0;
  }

  /** On to the fight, after its countdown if it has one. */
  beginPlaying() {
    this.countIn();
    this.state = 'playing';
    this.setOverlay(null);
    this.keys.clearPressed();
  }

  /** The countdown starts, if there is one. */
  private countIn(): void {
    const all = this.countdownSeconds, { time } = this.shown!;
    this.startsIn = all || -GO_SECONDS;
    if (all || !time) this.waited = -time;
  }

  /** It has come to this many seconds before the fight on screen moves. */
  goesOnIn(seconds: number): void {
    const all = this.countdownSeconds;
    if (!all) return;
    if (seconds > 0 || this.startsIn > 0) this.waited = all - seconds - this.shown!.time;
    this.startsIn = seconds;
  }

  /** A fight under way is about to go on: everything in it still stands as in the pause. */
  get resuming(): boolean { return this.state === 'playing' && this.startsIn > 0 && !!this.shown?.time; }

  /** What the countdown to the fight says: the whole seconds left, then "Go!" as it begins. Empty if there is none, or it stands still for want of the other player. */
  get countdown(): string {
    if (this.state !== 'playing' || this.onlinePaused || this.netWaiting() || this.startsIn <= -GO_SECONDS) return '';
    return this.startsIn > 0 ? `${Math.ceil(this.startsIn)}` : 'Go!';
  }

  /** The next duel of a team battle: the two teams' current ships, with whatever crew they carry. */
  startDuel() {
    const tm = this.teamMatch!;
    const { ids, crew, energy } = tm.nextDuel();
    const n = tm.duels.length;
    // A replayed battle (fixed seed) replays every duel the same way.
    const seed = this.teamSeed == null ? undefined : (this.teamSeed + n * 7919) >>> 0;
    this.newWorld(ids.map((id) => this.ship(id)), this.picks.map((p) => p.human), seed, { crew, energy, skills: this.picks.map((p) => p.skill) });
    this.beginPlaying();
  }

  /** A duel of a team battle ended: record it and show the standings, or the final result. */
  endDuel(result: DuelResult): void {
    const tm = this.teamMatch!;
    tm.record(result);
    if (tm.over) { this.showResult(); return; }
    this.state = 'between'; // (at once: if a frame fails after this, the next must not record the duel again)
    this.betweenTimer = this.config.teams.intermissionSeconds;
    this.countdownPaused = false;
    this.leaveHint = false;
    if (this.online) this.online.next = null;
    this.setOverlay('between');
    this.playResult(resultCue([], [], true));
  }

  // ---------------------------------------------------------------- gauntlet

  /** One run of the gauntlet: today's, or with player 1's ship. The same seed brings the same opponents and offers. */
  private startGauntlet(seed = Math.floor(Math.random() * 2 ** 32)): void {
    const todays = this.today ? this.todaysShips : null, { run } = this.daily;
    const ship = todays?.ship ?? this.ship(this.resolveShips()[0]);
    this.trackMatch();
    this.gauntletStart = Date.now();
    this.runKeys = new KeyLog();
    this.runToSend = null;
    this.leaderboard.nextRun();
    this.nameGiven();
    this.runOf = todays && { day: run!.day, attempt: seed };
    if (todays) countEvent('gauntlet/daily');
    this.gauntlet = new GauntletRun(ship, this.config.ships, this.config.gauntlet, todays ? run!.seed : seed, todays?.opponents);
    this.startGauntletFight(this.gauntlet);
  }

  private startGauntletFight(run: GauntletRun): void {
    const { ships, seed, ...start } = run.start;
    this.newWorld(ships, [true, false], seed, start);
    this.beginPlaying();
  }

  /** A fight of the gauntlet ended: offer something for a win, or show how the run went. */
  endGauntletFight(run: GauntletRun, { crew }: DuelResult): void {
    run.record(crew[0]);
    this.saveRun(run); // after every win, or closing the page would lose it
    if (run.over) this.runToSend = this.sendable(run);
    if (run.over) {
      countEvent(`gauntlet/won-${run.won}`);
      this.showResult();
      if (this.myName) this.sendRun(true);
      else if (this.runToSend) this.leaderboard.hold(this.runToSend);
      return;
    }
    this.state = 'between';
    this.gauntletChoice = 0;
    this.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, under the thumbs that were flying
    this.setOverlay('gauntlet');
    this.playResult(resultCue([], [], true));
  }

  /** One run for two, each with the ship of their column. The same seed brings the same pairs and offers. */
  private startCoop(seed = Math.floor(Math.random() * 2 ** 32)): void {
    this.trackMatch();
    this.gauntletStart = Date.now();
    this.runOf = this.runToSend = null; // (there is no leaderboard for two)
    this.nameGiven();
    this.coopRun = new CoopRun(this.resolveShips().map((id) => this.ship(id)), this.config.ships, this.config.gauntlet, seed);
    this.startCoopFight(this.coopRun);
  }

  private startCoopFight(run: CoopRun): void {
    this.newCoopFight(run);
    this.beginPlaying();
  }

  /** The fight that comes next in a run for two. Online its players have `names`, and all its keys come from the host, the computers' too. */
  newCoopFight(run: CoopRun, names?: readonly string[]): void {
    const { ships, seed, ...start } = run.start, places = placesInTeam(COOP_SIDES);
    this.newWorld(ships, COOP_SIDES.map((side) => !side || !!names), seed, start);
    this.fightNames = COOP_SIDES.map((side, i) => (side ? `Computer ${places[i] + 1}` : names?.[i] ?? ''));
    this.fightCrowd = COOP_SIDES.map((side, i) => ({ ...this.firstChoice(1), side, human: !side, skill: start.skills[i], team: [ships[i].id], filter: '' }));
  }

  /** A fight of a run for two ended: offer both something for a win, or show how the run went. */
  endCoopFight(run: CoopRun, { crew }: DuelResult): void {
    run.record(crew);
    this.saveCoop(run);
    if (run.over) {
      if (!this.online || this.online.me === 0 || this.online.alone) countEvent(`gauntlet/coop-won-${run.won}`); // (a run counts once)
      this.showResult();
    } else {
      this.state = 'between';
      this.coopChoice.fill(0);
      this.dialogGrace = DIALOG_GRACE_SECONDS;
      this.setOverlay('gauntlet');
      this.playResult(resultCue([], [], true));
    }
    this.online?.fightOver(run);
  }

  saveCoop(run: CoopRun): void {
    if (run.won && this.keepsRuns && !this.spectating) this.coopRuns = saveCoopRun(coopRecord(run, this.gauntletStart), this.coopRuns);
  }

  /** Online, a run for two that began `at` is on, here or in what the host has sent of it. */
  beginCoopRun(run: CoopRun, at: number): void {
    this.coopRun = run;
    this.gauntletStart = at;
    this.runOf = this.runToSend = null;
  }

  /** Player i picks one of the things a win offered, or takes that back. Once both have, on to the next fight. */
  chooseCoop(i: number, index: number): void {
    const run = this.coopRun;
    if (this.state !== 'between' || !run || !run.offers(i)[index] || this.parted) return;
    if (this.online && i !== this.online.me) return;
    this.coopChoice[i] = index;
    if (this.online) { this.online.choose(index); return; }
    if (!run.pick(i, index)) { this.render(); return; }
    this.saveCoop(run);
    this.startCoopFight(run);
  }

  /** Are runs kept in the list of best runs? Not with tweaked rules or ships: they could be made as easy as you like. */
  get keepsRuns(): boolean { return !this.tweaksInUse; }

  private saveRun({ base, points, won, length, upgrades, repairs }: GauntletRun): void {
    if (!won || !this.keepsRuns) return;
    const run = { at: this.gauntletStart, ship: base.id, points, won, of: length, upgrades: upgrades.map((u) => u.id), repairs };
    if (this.runOf) this.dayRuns = saveDayRun(this.runOf.day, run, this.dayRuns); else this.bestRuns = saveBestRun(run, this.bestRuns);
  }

  /** This browser's best runs of a day. */
  bestOf(day: number): readonly RunRecord[] { return this.dayRuns.find((d) => d.day === day)?.runs ?? []; }

  /** The list of best runs that the run on screen may be in. */
  get itsBestRuns(): readonly RunRecord[] { return this.coopRun ? this.coopRuns : this.runOf ? this.bestOf(this.runOf.day) : this.bestRuns; }

  /** Where the run on screen stands in that list: 0 is the best, -1 not in it. */
  get runRank(): number { return this.itsBestRuns.findIndex((r) => r.at === this.gauntletStart); }

  /**
   * This finished run, as the shared leaderboard takes it. Null if it can't: a tweaked one, a copy of the game that no release
   * is known of or that didn't load that release's own config, no win, or too long.
   */
  private sendable(run: GauntletRun): SentRun | null {
    if (!run.won || !this.keepsRuns || this.release.rules !== rulesHash(this.config) || this.runKeys.steps > MAX_RUN_STEPS) return null;
    return asSentRun({ release: this.release.id, ship: run.base.id, seed: this.runOf?.attempt ?? run.seed, picks: run.picks, keys: this.runKeys.text(), points: run.points, day: this.runOf?.day });
  }

  /** Send the finished run to the shared leaderboard, under this player's name. It goes `byItself` if they have one as it ends. */
  sendRun(byItself = false): void {
    if (this.runToSend) void this.leaderboard.send(this.runToSend, this.myName, byItself);
  }

  /**
   * Runs that waited for a name go, if there is one now. Only where nobody is half way through typing it (it is saved
   * with every key): as the box on the gauntlet's menu is left, and as a run starts.
   */
  nameGiven(): void { this.leaderboard.sendHeld(this.myName); }

  /** Send every run that was sent before and hasn't arrived. */
  resendRuns(): void { void this.leaderboard.resend(this.myName); }

  /** Delete every run that was sent to the shared leaderboard from this browser. */
  deleteRuns(): void { void this.leaderboard.deleteSent().then(() => { if (this.leaderboard.deleting === 'deleted') void this.daily.reload(); }); }

  /** Take what a win offered, and on to the next fight. (With nothing left to take, that fight failed to start: try again.) */
  chooseOffer(index: number): void {
    const run = this.gauntlet;
    if (this.state !== 'between' || !run || (run.offers.length && !run.take(index))) return;
    this.gauntletChoice = 0;
    this.saveRun(run); // with what was picked, in case the run is left before the next win
    this.startGauntletFight(run);
  }

  /** The player is choosing between two fights of a gauntlet, or on the map of a campaign, for as long as they like: the last fight stands still behind it. */
  get choosing(): boolean { return !!(this.gauntlet || this.coopRun || this.campaign) && this.state === 'between'; }

  // ---------------------------------------------------------------- campaign

  /** Find the campaign that this browser keeps, under the rules in use now. */
  private readCampaign(): void {
    const { campaign, unfit } = this.campaigns.load(this.config);
    this.keptCampaign = campaign;
    this.campaignUnfit = unfit;
  }

  /** To the map: of the campaign under way, or of a new one if there is none or it is over. */
  private openCampaign(seed?: number): void {
    this.readCampaign(); // (it may have gone on in another tab)
    if (this.campaignUnfit) { // which the menu says
      if (this.state !== 'menu') this.showMenu();
      else this.render();
      return;
    }
    if (!this.keptCampaign || this.keptCampaign.state.over) { this.newCampaign(seed); return; }
    this.showMap(this.keptCampaign);
  }

  /** Begin a campaign, in place of any other. */
  newCampaign(seed = Math.floor(Math.random() * 2 ** 32)): void {
    countEvent('campaign/start');
    this.mode = 'campaign';
    this.keptCampaign = Campaign.start(this.config.campaign, this.config.ships, seed, this.config.gauntlet.upgrades);
    this.campaignUnfit = false;
    this.campaigns.save(this.keptCampaign);
    this.campaignNews = null;
    this.showMap(this.keptCampaign);
  }

  private showMap(campaign: Campaign): void {
    this.campaign = campaign;
    this.fightCrowd = null;
    this.state = 'between';
    this.setOverlay('campaign');
  }

  /**
   * The player does something on the map: `what` is any of the campaign's own methods (src/campaign.ts), such as
   * `(c) => c.move(hex)`. If a battle comes of it, that comes up at once, and `crewFlies` says who flies it.
   */
  onMap(what: (campaign: Campaign) => unknown, crewFlies = this.crewFlies): void {
    const { campaign } = this;
    if (!campaign || !this.choosing) return;
    const came = what(campaign);
    this.campaignNews = came && typeof came === 'object' ? came as Outcome | DominionNews : null;
    this.campaigns.save(campaign);
    if (campaign.battle && !(this.campaignNews && ('caught' in this.campaignNews || this.campaignNews.met)) /* the player sees first who has caught the ark, or whom it ran into */) this.startBattle(crewFlies);
    else if (campaign.state.over) this.campaignOver(campaign);
    else this.render();
  }

  /** Who flies the battles to come: one player, two at this keyboard, or the ark's crew. */
  setWhoFlies(who: 'one' | 'two' | 'crew'): void {
    this.crewFlies = who === 'crew';
    this.wingman = who === 'two';
    this.render();
  }

  /** Two fly the campaign's battles. (Not by touch alone, as in the other modes.) */
  get twoFly(): boolean { return this.wingman && !this.crewFlies && !this.touchOnly; }

  /** Fly the battle that is on, or watch the crew fly it. One that was left half way begins again. */
  startBattle(crewFlies = this.crewFlies): void {
    const battle = this.campaign?.battle;
    if (!battle || !this.choosing) return;
    const { ships, seed, ...start } = battle, { sides, skills, teamFleets } = start, places = placesInTeam(sides);
    this.crewFlies = crewFlies;
    const humans = sides.map((side, i) => !crewFlies && (!i || (i === 1 && !side && this.twoFly)));
    this.campaignNews = null;
    this.newWorld(ships, humans, seed, start);
    this.trackMatch(); // (which counts who flies in it)
    const { foeName, here } = this.campaign!, foe = foeName === true ? 'Dominion' : foeName, alone = foeName !== true && sides.filter(Boolean).length === 1;
    this.foes = here && captainOf(this.campaign!, here)?.name === foeName ? foe : `The ${foe}`; // (a captain goes by a name of their own)
    this.fightNames = sides.map((side, i) => (side ? (alone ? foe : `${foe} ${places[i] + 1}`) : start.joins?.[i] ? `Rebel ${start.joins[i]}` : humans[i] ? '' : `Wing ${places[i] + 1}`));
    this.fightCrowd = sides.map((side, i) => ({ ...this.firstChoice(1), side, human: humans[i], skill: skills[i], team: teamFleets[side].map((s) => s.id), filter: '' }));
    this.beginPlaying();
  }

  /** Is the ark there to be called, by a player who flies and still has a ship in the battle or to come? */
  get mayAskArk(): boolean {
    return this.state === 'playing' && !this.crewFlies && !(this.startsIn > 0) && (this.help === 'ready' || this.help === 'asked') && this.world?.endTimer === null;
  }

  /** Call the ark in a battle that the player flies: show what it can do, or put that away again. The fight goes on. */
  askArk(): void {
    if (!this.mayAskArk) return;
    this.help = this.help === 'asked' ? 'ready' : 'asked';
    this.render();
  }

  /** The ark does this for the ships that are fighting. Once in a battle. */
  callArk(kind: HelpKind): void {
    if (this.state !== 'playing' || this.startsIn > 0 || !this.help || this.help === 'used') return;
    const here = this.playersHere(), theirs = here.find((i) => this.world!.ships[i].alive) ?? this.takeOvers[0]?.seat ?? (here.length ? this.nextShip(this.world!, 0) : undefined); // (or the one that they are about to fly)
    if (!this.recording?.call(kind, theirs)) return;
    this.help = 'used';
    this.render();
  }

  /** Can the player's ships still leave the battle that is on? Also while the crew flies them. */
  get mayRetreat(): boolean { return !!this.campaign && this.state === 'playing' && !(this.startsIn > 0) && !!this.world && canLeave(this.world, 0); }

  /** Call for a way out of the battle: a gate opens some way off, and the player's ships that reach it get away. */
  retreat(): void {
    if (!this.mayRetreat || !this.recording?.callWayOut()) return;
    countEvent('campaign/retreat');
    this.render();
  }

  /**
   * In a battle of the campaign that people fly: a player who lost their ship, with none in reserve for them, takes over one that the crew flies, the
   * one with the most people left. The screen says so at once, but the crew flies on until the ship is out of danger. Then the fight
   * stands still for a countdown, as after a pause, for the player to find the ship.
   */
  private takeOver(world: World): void {
    const { ships, time } = world, had = this.takeOvers;
    const without = (i: number) => { const s = ships[i]; return !s.alive && !s.left && !shipsToCome(world, s); };
    this.takeOvers = had.filter((t) => (t.until === null ? world.endTimer === null && ships[t.seat].alive && without(t.from) : time < t.until));
    if (world.endTimer === null) {
      const waiting = this.playersHere().filter((i) => without(i) && ships[i].lostFor >= TAKE_OVER_SECONDS && !this.takeOvers.some((t) => t.from === i));
      for (const from of waiting) {
        const seat = this.nextShip(world, ships[from].side);
        if (seat === undefined) break;
        this.takeOvers = [...this.takeOvers, { player: this.playerAt(from), from, seat, since: time, until: null }];
        this.pointOut();
      }
      const due = this.takeOvers.filter((t) => t.until === null && this.mayHandOver(t, time));
      if (due.length) {
        this.takeOvers = this.takeOvers.map((t) => (due.includes(t) ? this.handOver(t, world) : t));
        this.countIn();
        this.holdSound();
      }
    }
    if (had.length !== this.takeOvers.length || had.some((t, i) => t !== this.takeOvers[i])) this.render();
  }

  /** The ship that a player of this side would take over now: the one of the crew's with the most people. */
  private nextShip({ ships, joins }: World, side: number): number | undefined {
    const crews = ships.flatMap((s, i) => (s.alive && s.side === side && 'ai' in this.controllers[i] && !joins?.[i] && !this.takeOvers.some((t) => t.seat === i) ? [i] : []));
    return crews.sort((a, b) => ships[b].crew - ships[a].crew)[0];
  }

  private mayHandOver({ seat, since }: TakeOver, time: number): boolean {
    const c = this.controllers[seat];
    return time - since >= MOST_DANGER_SECONDS || !('ai' in c && c.ai.inDanger);
  }

  /** The player flies that ship from the next step on. */
  private handOver(t: TakeOver, world: World): TakeOver {
    const recording = this.recording!, now = (step: number) => { const { controllers, fightNames, fightCrowd } = this; this.hands.push({ step, controllers, fightNames, fightCrowd }); };
    if (!this.hands.length) now(0);
    this.controllers = this.controllers.map((c, i) => (i === t.from ? { target: true } : i === t.seat ? { human: t.player } : c));
    recording.handOver(t.seat);
    this.fightNames = this.fightNames.map((name, i) => (i === t.from ? `Wing ${placesInTeam(world.sides)[i] + 1}` : i === t.seat ? '' : name));
    this.fightCrowd = this.fightCrowd!.map((p, i) => (i === t.from || i === t.seat ? { ...p, human: i === t.seat } : p));
    now(recording.steps);
    return { ...t, until: world.time + SAID_SECONDS };
  }

  /** The fight on screen is a replay, at this step (Infinity: it is the real one again): show who flew what then. */
  showHands(step: number): void {
    const then = this.hands.findLast((h) => h.step <= step);
    if (!then || then.controllers === this.controllers) return;
    ({ controllers: this.controllers, fightNames: this.fightNames, fightCrowd: this.fightCrowd } = then);
    this.render();
  }

  private endBattle(campaign: Campaign, world: World): void {
    const [first, theirs] = campaign.state.fleet;
    this.campaignNews = campaign.settle(...howItWent(world));
    // (Player 1 lost theirs: player 2 keeps their own all the same. One that waits for the next round of a quest isn't lost.)
    if (this.twoFly && theirs && campaign.state.fleet[0] === theirs && !campaign.allShips.includes(first)) campaign.assign(theirs, 1);
    this.campaigns.save(campaign);
    if (campaign.state.over) countEvent(`campaign/${campaign.state.over}`);
    this.showResult();
  }

  /** It ended without a battle: the flagship caught the ark, and there was no ship left to meet it. */
  private campaignOver({ state }: Campaign): void {
    countEvent(`campaign/${state.over}`);
    this.state = 'over';
    this.world = this.recording = this.resultWorld = null; // (there is no fight to look at)
    this.clearFight();
    this.fightNames = NO_NAMES;
    this.setOverlay('over');
    this.playResult(resultCue([1], [0]));
  }

  // ---------------------------------------------------------------- going on

  /** Enter / Next battle, or the intermission running out. */
  nextDuelPressed() {
    if (this.state !== 'between' || this.choosing) return;
    if (this.online) { this.online.sendNextReady(); return; }
    this.startDuel();
  }

  /** The countdown between two duels, unless the other side is gone. */
  countDown(dt: number): void {
    if (this.state !== 'between' || this.parted || this.choosing) return;
    if (!this.online && (this.countdownPaused || this.hold || this.sidePage)) return; // no duel starts by itself under a held Esc or button, or someone reading
    this.betweenTimer -= dt;
    if (this.betweenTimer <= 0 && !this.online?.next?.me) this.nextDuelPressed();
  }

  showResult() {
    this.endTracking('finished');
    this.crewLeft = this.world ? TeamMatch.resultOf(this.world).crew : [];
    const { gauntlet, coopRun, teamMatch, world } = this, winner = teamMatch?.winner ?? -1;
    const winners = gauntlet ? [gauntlet.cleared ? 0 : 1] : coopRun ? (coopRun.cleared ? [0, 1] : [2, 3]) : this.campaign?.state.over ? [this.campaign.state.over === 'won' ? 0 : 1] : !teamMatch ? world?.winners() ?? [] : winner < 0 ? [] : [winner];
    if (!gauntlet && !this.fightCrowd && (teamMatch ?? world)?.winner != null) this.tally = withResult(this.tally, winners[0] ?? -1);
    this.state = 'over';
    this.setOverlay('over');
    this.playResult(resultCue(winners, this.playersHere()));
  }

  /** Time passes in this state. */
  get running(): boolean { return !this.choosing && (this.state === 'playing' || this.state === 'menu' || this.state === 'over' || this.state === 'between'); }

  /** `dt` seconds go by: play the match on, or whatever else is on screen. */
  advance(dt: number): void {
    const lock = this.online?.lock;
    // The match is over here, but the guest may have lost our word on the last ticks and still be
    // playing towards the end: keep sending it until it says it has it.
    if (lock && this.state === 'over') lock.flush();
    if (lock && this.state === 'playing') this.online!.step(lock, dt);
    else this.playWorld(dt);
  }

  /** Play the fight on screen, outside an online match: a local one, the menu's demo, or ships drifting on after the end. */
  playWorld(dt: number): void {
    const world = this.world;
    if (!this.running || !world) return;
    if (this.state === 'playing' && this.startsIn > -GO_SECONDS) {
      this.goesOnIn(this.startsIn - dt);
      if (this.startsIn > 0) return;
    }
    const play = () => {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= world.dt && steps++ < 30) {
        // (Before the pilots look, as in a replay.)
        if (this.campaign && !this.crewFlies && this.state === 'playing') {
          this.takeOver(world);
          if (this.startsIn > 0) { this.acc = 0; break; }
        }
        if (this.help === 'ready' && this.crewFlies && this.state === 'playing') { const kind = crewCallsFor(world); if (kind) this.callArk(kind); }
        // After an online duel ends the ships just drift; nobody steers them any more.
        const inputs = this.online?.alone && this.state === 'playing' ? this.online.inputsAlone() : this.online && this.state !== 'menu' ? [] : this.controllers.map((c, i) => ('ai' in c ? c.ai.update() : 'human' in c ? this.humanInput(c.human, undefined, i) : {}));
        if (this.state === 'playing') this.recording?.addInputs(inputs);
        if (this.gauntlet && !world.over) this.runKeys.add(packInput(inputs[0] as Input));
        world.step(inputs);
        this.acc -= world.dt;
        // The result is that of the step that ended the fight, however many steps this frame has, or a replay would come to another.
        if (world.over && this.state === 'playing') break;
        this.online?.work.check();
      }
      if (this.online?.ahead) {
        this.online.ahead.coast(dt, () => this.online?.work.check());
        world.drainEvents(); // (what it shows is what happens now)
      }
      if (steps >= 30) this.acc = 0;
    };
    if (this.online) this.online.playable(() => this.online!.work.run(play));
    else play();
    if (this.world!.over && this.state === 'playing') {
      if (this.campaign) this.endBattle(this.campaign, this.world!);
      else if (this.coopRun) this.endCoopFight(this.coopRun, TeamMatch.resultOf(this.world!));
      else if (this.gauntlet) this.endGauntletFight(this.gauntlet, TeamMatch.resultOf(this.world!));
      else if (this.teamMatch) this.endDuel(TeamMatch.resultOf(this.world!));
      else this.showResult();
    }
    if (this.world!.over && this.state === 'menu') this.startDemo();
  }

  // ---------------------------------------------------------------- pausing and leaving

  togglePause() {
    this.pauseChoice = 0;
    if (this.online && !this.online.alone) {
      if (this.online.watching) return; // spectators can't pause
      // Both players stop on the same tick: the request goes out with this player's input (see Lockstep).
      const lock = this.online.lock;
      if (this.online.awaited || (this.onlinePaused && this.online.theirAway)) return; // not until they are back
      if (lock && this.state === 'playing') lock.request = this.onlinePaused ? 'resume' : 'pause';
      return;
    }
    if (this.state === 'playing') {
      this.state = 'paused';
      this.holdSound();
      this.setOverlay('pause');
    }
    else if (this.state === 'paused') {
      this.countIn(); // (the fingers have left the keys)
      this.state = 'playing';
      this.holdSound();
      this.setOverlay(null);
    }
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

  /** Both browsers are connected (OnlineLobby, or a test's fake link): start the session. `me` is 0 host, 1 guest, or SPECTATOR. */
  connectOnline(link: Channel, me: number, code: string): void {
    // (A host whose last guest left has a session waiting for this one, with the spectators.)
    const isNew = !this.online?.waiting || this.online.link !== link, melee = isNew && this.mode === 'melee' && me === 0, coop = this.inCoop;
    if (isNew) {
      // (The seats of this keyboard are back on leaving, as the menu's own mode is: restoreChoices.)
      if (!this.online) this.seatsHere = { crowd: this.crowd, fleets: this.fleets };
      this.crowd = [];
      this.fleets = [];
      if (this.mode === 'melee') this.mode = 'duel';
      if (me !== 0) this.twoTeams = false; // (the host says)
      const { hostTweaks } = this.online ?? {}; // (a guest back in the same room still plays with them, and is not sent them again)
      this.online = new OnlineSession(this, link, me, code);
      if (me !== 0) this.online.hostTweaks = hostTweaks;
    }
    if (!isOnlineMode(this.mode) || (this.mode === 'gauntlet' && !coop)) this.mode = 'duel'; // (a run for one stays here)
    const session = this.online!;
    const reading = this.state === 'over' && !!this.parted;
    if (reading) this.parted = null;
    session.begin();
    if (session.gone) return; // they have left already
    // A host still reading the last result goes on with that: it says that someone is in the picker.
    if (reading) { session.sendPick(); this.render(); }
    else this.showMenu();
    if (melee && this.online === session) this.setMode('melee'); // the host's mode is everyone's
  }

  /**
   * Host: the other player has gone (`reason`). `room` is the session for the next one, who can join with the
   * same code. Wait for them in the online dialog, or `stay` with the fight or result on screen until the host moves on.
   */
  keepRoom(room: OnlineSession, reason: string, broker: BrokerState, stay: boolean): void {
    this.online = room;
    this.notify(null);
    this.hazardLevel = loadHazardLevel(); // as on leaving
    for (const p of this.picks) p.ready = false;
    this.lobby.reopen(room.link as NetLink, room.code, reason, broker);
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

  /** The other side is gone (`reason`) while a fight or its result is on screen: leave it there, the fight at a standstill. */
  stayBehind(reason: string, may: Leaving = {}): void {
    this.endTracking('quit');
    this.notify(null);
    if (!may.keepInvite) this.dropInvite();
    this.parted = { reason, keepInvite: may.keepInvite, ...may };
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
    if (this.parted) this.parted.reason += ` ${why}`;
    this.render();
  }

  /** Leave online play; from what was left on screen when the other side went, the invite stays if it still leads there. */
  leaveParted(): void { this.leaveOnline({ keepInvite: this.parted?.keepInvite }); }

  /** From what was left on screen: wait for the host, who has to reload, and join them again. */
  rejoinParted(): void {
    const { reason, keepInvite, rejoin } = this.parted!;
    this.leaveOnline({ reason, keepInvite, rejoin });
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. `keepInvite`: the game goes on, and the link we came by still leads there. */
  leaveOnline({ reason, quiet, reload, keepInvite, reopen, rejoin }: { reason?: string; quiet?: boolean } & Leaving = {}): void {
    this.lobby.cancel();
    this.notify(null);
    if (!keepInvite) this.dropInvite();
    const o = this.online;
    this.online = null;
    o?.close();
    if (o) {
      if (this.mode === 'melee') this.mode = 'duel'; // (that was the room's, and what the menu was set to comes back below)
      ({ crowd: this.crowd, fleets: this.fleets } = this.seatsHere);
    }
    this.fightCrowd = null;
    if (o) { this.tally = NO_TALLY; this.fightNames = NO_NAMES; } // it was against them
    this.hazardLevel = loadHazardLevel(); // the other player's pick was only for playing together
    if (!quiet) this.world = null; // what is left of the match may be broken, and showMenu starts a demo
    // A guest who played with the host's config goes back to their own.
    if (this.config.game !== this.ownConfig.game) { this.useGameConfig(this.ownConfig); if (quiet) this.startDemo(); }
    if (o) this.readCampaign(); // (a host may have tweaked their own config)
    if (quiet) { this.render(); return; }
    this.restoreChoices(); // so was what the menu was set to
    this.showMenu();
    if (reason && reopen) { this.lobby.askReload(reopen, reason); return; }
    if (reason && rejoin) { this.lobby.waitForHost(rejoin, reason); return; }
    // A reason that asks for a reload (two versions of the game) offers one, and stays up long enough to read and press.
    if (reason) this.toast(reason, reload ? 30000 : 6000, reload);
  }
}
