// Online play around a match: the session once both browsers are connected (OnlineSession): the handshake,
// the shared ship picker, starting matches on both
// screens, spectators, and leaving. The connection and how both screens play the same ticks are in net.ts and host-ticks.ts,
// the messages in protocol.ts. The MatchFlow (match-flow.ts) owns the menu's state and the world, and the Game
// (main.ts), which is one, shows them; a session reads and changes them through `this.game`. How they get connected is in
// online-lobby.ts, and what the other side sends is checked by received-checks.ts.
//
// Spectators: whoever joins a room after the other player watches. They talk
// only to the host, who sends them the picker as it stands ('view'), each
// match as it starts, or as it is when they arrive ('match', with a
// snapshot), and both players' inputs as they are played ('feed'). Their own
// copy of the match runs from those, checked against the host's fingerprints
// like the guest's. They never send input, so they can't change the game.
//
// When the guest leaves, the room stays: the host goes back to the dialog, which shows the same
// code, and the spectators to the picker, until someone joins and takes the seat, or a spectator
// asks for it ('sit'): their page then joins again by itself, as a guest. Each guest gets a session of its own on the host, made when the
// one before quit (loseGuestForGood), so nothing of the last game reaches the next. When the host leaves,
// everyone's game is over.
//
// A fight or its result stays on screen when the other side goes (Game.stayBehind), until the player moves
// on. The host's room is open again meanwhile: whoever joins finds it in the picker, or on the result screen.
//
// A guest whose page reloads, or whose connection is lost, in the middle of a match gets the match back. The host
// stops where it is and keeps their seat for a while (waitForReturn); their page joins again, by the invite link in its address
// or by itself (OnlineLobby.comeBack), with the token it first had the seat with (choices.ts); and once it plays with the host's
// config it gets the match as it stands (sendGame), just as a spectator would, and both go on from there, paused.
//
// A host whose page reloads gets the room back, and the match in it. As it closes, the page keeps what a guest who is back would be
// sent (savedGame); the next one opens the room with the same code, plays on from that (restore), and holds the guest's seat as above.
// The others can't tell a reload from a closed tab, so they try to join again for as long as a guest's seat would be kept
// (hostLost). So do spectators who lose touch, at any time; they ask only to watch, so that they never get the seat by it.
//
// A player whose page goes out of sight says so ('away'), and the match pauses until both are back and one of them resumes.
//
// Melees, of up to four players: the host seats whoever is in the room (src/online/melee.ts), spectators too, and everyone but the host
// plays from what a spectator gets: the picker ('view', which says whose seat is whose) and each match ('match'). Nobody is waited for,
// so none of what is said above about lost guests, or pages out of sight but the host's, goes for them.
//
// Gauntlets for two (src/gauntlet/coop.ts), and what happens in them when a player is lost: src/online/online-gauntlet.ts.
//
// Config: the host's tweaks are the session's. Whoever's config differs gets
// them on arrival ('tweaks'), and everyone gets them again whenever the host
// saves new ones in the picker. Each side says which config it plays with
// ('hello', again after loading the host's), and the host starts a match, or
// shows one to a spectator, only once theirs is the host's.
//
// Releases: two copies of the game from before and after an update don't play each other, and the
// older side is offered a reload (versionsDiffer). A host's reload would lose the room, which lives with the page:
// the page that comes back opens it again with the same code (Game.pageClosing, OnlineLobby.host), and
// the others try to join until it is there (waitForHost). Only a guest who comes back to a match with a newer copy
// plays it to its end, if protocol and config are the same, as a reload of the host's would lose it: the host's
// snapshots put right whatever goes differently. Whoever is ready for another match is told then.

import { loadConfig } from '../config/config.ts';
import { unpackInput } from '../replay/packed-input.ts';
import { tweakedReadJson, checkTweakFiles, countFightFiles, tweaksMissions } from '../config/tweaks.ts';
import { CONFIG_VERSION, migrateTweaks } from '../config/migrations.ts';
import { JoinError, GOODBYE_MS, type Channel } from './net.ts';
import { HostTicks, MAX_DELAY_TICKS, delayTicksFor, inputDelayFor } from './host-ticks.ts';
import {
  asReported,
  countEvent,
  leaveTrail,
  reportError,
  reportOutOfTurn,
  reportOverLimit,
} from '../telemetry/telemetry.ts';
import { PROTOCOL_VERSION, type NetMessage, type Came, type Received, type StartInfo, isPlayer } from './protocol.ts';
import { otherRelease, type Release } from '../browser/release.ts';
import { isSkill } from '../config/skill.ts';
import { sameArena } from '../melee/arena-choice.ts';
import { saveWorld, loadWorld } from '../sim/netstate.ts';
import { Foresight } from './foresight.ts';
import { Pacing } from './pacing.ts';
import { FloodGuard, TooSlowError, WorkBudget } from './flood.ts';
import { Fight } from '../sim/fight.ts';
import { WorldFullError, type World } from '../sim/world/world.ts';
import { OURS, type Side, starters, TEAMS, THEIRS } from '../sim/world/sides.ts';
import { playerIds, seatNames, shipOf } from '../sim/world/seats.ts';
import { resultOf } from '../fight-setup/teams.ts';
import { hashText, isInt, isNum } from '../maths/util.ts';
import { cleanName } from '../settings/player-name.ts';
import { isMode, isOnlineMode, type Mode, type MatchMode } from '../config/modes.ts';
import { CoopRun } from '../gauntlet/coop.ts';
import { rulesHash } from '../gauntlet/gauntlet.ts';
import { goalRules, LAST_TEAM, type GoalChoice } from '../melee/goals.ts';
import { missionRules, type MissionChoice } from '../fight-setup/missions.ts';
import type { RoomToReopen } from '../match/choices.ts';
import type { Leaving } from '../match/match-flow.ts';
import type { OnlineGame } from './online-game.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import type { DayRun } from '../leaderboard/day.ts';
import { MELEE_SEATS, MELEE_SIDES, sidesOf, type MeleeSides } from '../melee/melee-seating.ts';
import { otherIs, reportJoinFailure, reportOnline } from './online-lobby.ts';
import { DIALOG_GRACE_SECONDS } from '../match/online-room.ts';
import {
  checkMeleeView,
  checkPick,
  checkStart,
  pickTuning,
  type CheckedPick,
  type MeleeView,
  type SentPick,
  type SentView,
} from './received-checks.ts';
import { roleOf, type StepName } from './online-log.ts';
import { KeptSeat } from './kept-seat.ts';
import { isTakeoverNews, newsLine, type TakeoverNews } from './takeover-news.ts';
import { OnlineGauntlet } from './online-gauntlet.ts';
import { MeleeRoom, START_PATIENCE, checkSeats, type SavedSeat } from './melee.ts';
import { checkFleets, type SideFleet } from '../melee/fleets.ts';
import type { DuelResult } from '../fight-setup/teams.ts';
import { checkTally, forThese, NO_TALLY, packTally, unpackTally, type Tally } from '../match/tally.ts';
import type { Difference } from '../replay/fight-report.ts';
import type { Recording } from '../replay/replay.ts';
import type { Config, DelayTuning, Input, TweakFiles } from '../config/types.ts';
import { RANDOM_SHIP } from '../config/reserved-ids.ts';
import {
  HOST,
  NO_PLAYER,
  otherPlayer,
  PLAYER_1,
  PLAYER_2,
  playerNumber,
  type PlayerNumber,
  SPECTATOR,
} from '../config/players.ts';

/** A match that the host has sent as it stands (`match`), checked: see checkSentMatch. */
interface SentMatch {
  start: StartInfo;
  /** The tick that it is at, and the world then, if it is not at its beginning: unchecked. */
  n: number;
  s: unknown;
  /** The matches begun in the room, and in a melee our seat. (Only what goes for us is checked.) */
  round: number;
  you: PlayerNumber;
  /** The running score before it. */
  tally: Tally;
  /** How its fights so far ended, and in a gauntlet, the run that has come as far as that. */
  results: DuelResult[];
  run?: CoopRun;
  /** That fight is over. */
  ended: boolean;
  /** We had a part in it before we were lost, in a mode for two... */
  back: boolean;
  /** ...or a melee of which this screen has the fight still. */
  again: boolean;
}

/** Host: what its page keeps over a reload of what is played in the room (OnlineSession.savedGame). */
interface SavedGame {
  mode: MatchMode;
  /** The match under way, as a guest who is back would be sent it, if there is one... */
  match?: NetMessage;
  /** ...between two fights of a gauntlet, how the last one ended, what both have taken since, and what the host has settled on... */
  last?: DuelResult;
  since?: [number, number][];
  pick?: number | null;
  /** ...why the guest had quit, if they had (waitForReturn)... */
  whyQuit?: string;
  /** ...under which protocol and config it is played... */
  v?: number;
  config?: string;
  /** ...by whom, and in a melee, who has which seat, what the fleets of two teams may cost, and the room's running score, which a mission leaves out. */
  names?: string[];
  seats?: SavedSeat[];
  fleets?: SideFleet[];
  tally?: Tally;
}

/** Host: one spectator's connection. */
interface Spectator {
  ch: Channel;
  /** Their config matches ours (after loading our tweaks, if needed), so they get the game. */
  ready: boolean;
  /** The config they last said they play with (their hello). */
  config: string;
  /** The release they named in it. */
  release?: unknown;
  /** performance.now() when they came. */
  came: number;
  /** performance.now() of their last message. */
  heard: number;
  flood: FloodGuard;
}

/** A silence this long is no mere hiccup: say when we give up on the other side, and let the host do so at once. */
const SILENT_SECONDS = 2;
/** The game has stood still for this long, though we hear from the other side all the while: something is wrong. (In a melee the computer has long taken over by then.) */
const STUCK_SECONDS = START_PATIENCE + 5;

/** A frame plays no more ticks than this, however far we are behind. */
const MOST_TICKS_A_FRAME = 30;

/** Our own page did nothing for this many times the ping interval: it was asleep, so the silence says nothing about the others. */
const ASLEEP_PINGS = 3;

/** The free seat is kept this long for the spectator it was offered to, whose page has to join again: of two at once, one would only get to watch. */
const SEAT_KEPT_MS = 5000;

/** A spectator redraws the host's picker at most this often, however fast it changes. */
const VIEW_MS = 50;

/** Messages that don't touch the picker, so a view of it still to be drawn can wait past them. */
const KEEPS_PICKER_AS_IS: readonly NetMessage['type'][] = [
  'view',
  'in',
  'ticks',
  'feed',
  'hash',
  'snap',
  'ping',
  'pong',
];

/** The first protocol version whose host opens its room again when it reloads. */
const REOPENS_SINCE = 44;

/** Whose copy of the game is older, as the log of an online game says it (OnlineSession.versionsDiffer). */
const COPY_NOTED = { older: 'own-copy-older', newer: 'own-copy-newer', version: 'unclear' } as const;
/** How our copy of the game compares with the other side's: 'version' if it isn't known which is older. */
type OurCopy = keyof typeof COPY_NOTED;

/** PeerJS reported an error on a connection in use. */
class LinkError extends Error {
  constructor(kind: string, to: string) {
    super(`PeerJS error on the connection to the ${to}: ${kind}`);
    this.name = 'LinkError';
  }
}

/** A live connection to the other browser (and the host's to its spectators). */
export class OnlineSession {
  game: OnlineGame;
  /** To the other player; a spectator's goes to the host. */
  link: Channel;
  /** HOST (left column, player 1), PLAYER_2 for a guest, or SPECTATOR. In a melee, our seat, which can change between matches. */
  me: PlayerNumber;
  /** We joined as a spectator, though a melee may have a seat for us: the host shows us the game once we ask ('watch'). */
  readonly asWatcher: boolean;
  /** Who we are in the match on screen: our seat as it began. */
  flies: PlayerNumber;
  /** Host, in a melee: everyone's seats. */
  melee: MeleeRoom | null = null;
  /** What only a gauntlet has, on every screen. */
  readonly gauntlet = new OnlineGauntlet(this);
  /** Host, after a reload: the next guest to come starts a melee, as we were in one. */
  meleeNext = false;
  /** Host, after a reload that no match came back from: the token of the guest whose seat is kept for a while (NetLink), until somebody has it. */
  private expected = '';
  /** Host: we are going back to a match from before a reload, which has been counted. */
  restoring = false;
  /** Host, in a melee: whoever was at the other end of `link` is lost. The room goes on without them. */
  linkLost = false;
  /** In a melee, a guest's page: the picker as it is since the match we still play was over for the host. */
  nextView: Came<'view'> | null = null;
  code: string;
  /** The ticks of the running match, if any. */
  hostTicks: HostTicks | null = null;
  /** Where our world was first no longer the host's, and in which fight, if it ever was: a bug. */
  private differed: { fight: Recording | null; match: number; difference: Difference } | null = null;
  /** Round-trip time in ms, once measured. */
  rtt: number | null = null;
  /** The round trips measured lately (delayWindowSeconds), oldest first: the slowest but one sets the input delay. */
  rtts: number[] = [];
  /** The pings not answered yet, by when they were sent. */
  pings = new Set<number>();
  /** The kinds of message that came out of turn so far (see outOfTurn). */
  odd = new Set<string>();
  /** performance.now() of the last message. */
  heard = performance.now();
  /** How many more messages the other side may send for now. */
  flood = new FloodGuard();
  /** The time its messages, rules and world may still take up. */
  work = new WorkBudget();
  /** Spectator: the host's picker as last sent, if it is still to be drawn, and the wait until the next may be. */
  newestView: Came<'view'> | null = null;
  viewTimer: ReturnType<typeof setTimeout> | undefined;
  /** How fast we play the match: what our clock owes, and how long the other side has kept us waiting. */
  readonly pace: Pacing;
  /** Seconds of the match played in the last frame. */
  played = 0;
  /** Hash of the game, ship and team config in use: both sides must match. */
  configHash: string;
  /** Host: the config the guest last said it plays with (its hello); a match starts only once it is ours. */
  guestConfig = '';
  /** Guest playing with the host's tweaks: how many files they change (not counting what only the host uses, such as its controls). */
  hostTweaks?: number;
  /** Guest and spectators: the number the tweaks last loaded came with, for our hello. */
  tweaksLoaded = 0;
  /** Guest and spectators: playing with the host's config (theirs matched, or its tweaks are loaded). */
  settled = false;
  /** The running match, as the host started it. */
  start?: StartInfo;
  /** Gauntlets: how each fight of this match ended so far. */
  results: DuelResult[] = [];
  /** Host: the config whose tweaks each connection was last sent, and how often it was sent any. */
  tweaksSent = new WeakMap<Channel, { config: string; n: number }>();
  /** How often the guest changed each of these in the menu: its own count, or on the host the latest it has taken. */
  guestChanges = { mode: 0, arena: 0 };
  /** Host: the spectators. */
  spectators: Spectator[] = [];
  /** Host and spectators: the other player left, and the host waits for someone else to take the seat. */
  waiting = false;
  /** Spectator: we have seen the host's picker before, so somebody who isn't there now has quit since. */
  viewed = false;
  /** Host: performance.now() when the free seat was last offered to a spectator. */
  seatOffered = -Infinity;
  /** Spectator: we asked for the free seat, and have no answer yet. */
  askedForSeat = false;
  /** Player of a melee, but for the host: how many picks we have sent in melees... */
  picksSaid = 0;
  /** ...and before we got this seat. */
  picksBefore = 0;
  /** Guest and spectators: how many are watching, as the host last said. */
  watchers = 0;
  /** Host: every player's inputs played since the last feed to spectators, tick by tick, from tick feedStart. */
  feed: number[] = [];
  feedStart = 0;
  /** We have hung up, though the last fight or its result may still be on screen. */
  closed = false;
  /** Whether each player's page is out of sight, by player. */
  away: boolean[] = [false, false];
  /** Whether each player's page has been out of sight since the match last ran. */
  wentAway: boolean[] = [false, false];
  /** What each player calls themselves, by player: '' if nothing (or, to a spectator, if nobody has the seat). */
  names: string[] = ['', ''];
  /** The players of the fight on screen still have their seats, so a new name is for that fight too. */
  samePlayers = false;
  /** Host: the guest was lost in the middle of the match (waitForReturn), and this is how that stands. Null once they have the match again. */
  seat: KeptSeat | null = null;
  /** Spectator: the host waits for a guest who was lost. */
  guestLost = false;
  /** The match goes on after a guest was lost, and nobody has resumed it yet. */
  resumed = false;
  /** The release the other player named, if it isn't ours: one of us came back to the match with another copy of the game. */
  mixed: unknown = null;
  /** performance.now() when keepInTouch last looked. */
  lastBeat = performance.now();
  /** Host: the other player came while this page was out of sight, as it still is. */
  cameUnseen = false;
  /** The other player has gone back to the picker since the last match. */
  themInPicker = false;
  /** What the last match was played with, as termsNow had it. */
  terms = '';
  /** Matches begun this session (every pick says how many its sender had begun). */
  matches = 0;
  /** The running score as the last match began, so without its result. */
  tallyBefore = NO_TALLY;
  /** Guest and spectators, matches of one fight: how the host's match ended, until this screen reaches that tick. */
  final: { n: number; s: object } | null = null;
  /** Guest: what this screen shows of the match, ahead of what the host has told us. */
  ahead: Foresight | null = null;
  pingTimer?: ReturnType<typeof setInterval>;
  /** What stands still, though both sides are there (noteStuck): the fight, or the match that should begin. */
  private stuck: 'fight' | 'start' | null = null;
  /** ...and what has been reported of that: each once. */
  private readonly stuckTold = new Set<string>();
  /** Seconds that the fight has stood still for, for no reason that we know of. */
  private stillFor = 0;
  /** That this player leaves has been told. */
  private leftTold = false;
  /** The match that has been told of last. */
  private toldOf: string | null = null;
  /** Host: performance.now() since when the next match should have begun, as everyone is ready. */
  private dueSince: number | null = null;

  constructor(game: OnlineGame, link: Channel, me: PlayerNumber, code: string) {
    this.game = game;
    this.pace = new Pacing(game);
    this.link = link;
    this.me = this.flies = me;
    this.asWatcher = me === SPECTATOR;
    this.code = code;
    this.configHash = configHash(game.config);
  }

  /** Player `p`, as the others call them. */
  nameOf(p: PlayerNumber): string {
    return this.names[p] || `Player ${p + 1}`;
  }

  /** The player at the other end of our connection: in a melee the host, or, to the host, whoever joined first. */
  get across(): PlayerNumber {
    if (!this.inMelee) return otherPlayer(this.me);
    return this.isHost ? (this.melee?.seatOf(this.link) ?? NO_PLAYER) : HOST;
  }

  /** Who a player plays against, at the start of a sentence... */
  get opponent(): string {
    return this.names[this.across] || (this.inMelee && !this.isHost ? 'The host' : `Your ${this.otherIs}`);
  }
  /** ...and further on in one. */
  get theOpponent(): string {
    return this.names[this.across] || (this.inMelee && !this.isHost ? 'the host' : `your ${this.otherIs}`);
  }
  /** ...and where it makes no difference what they are called. */
  private get theirSide(): string {
    return `your ${this.otherIs}`;
  }
  get otherIs(): 'partner' | 'opponent' {
    return otherIs(this.game);
  }

  /** What to tell a host who looks elsewhere of someone who came to play. */
  get joinedNews(): string {
    return this.otherIs === 'partner' ? 'Your partner has joined!' : 'Opponent joined!';
  }

  /** This session is over for us: we left the game, or the other side did. */
  get isOver(): boolean {
    return this.closed || this.game.online !== this;
  }

  /** What the usage service calls the match, in every browser. */
  get sharedMatchId(): string | null {
    return this.start ? String(this.start.seed) : null;
  }

  /** What the next match would be played with, to compare. */
  termsNow(): string {
    const {
      mode,
      arena,
      picks,
      seating: { inTeams, inMission, mission, hasGoal, goal, fleets },
    } = this.game;
    return JSON.stringify([
      mode,
      arena,
      inMission ? mission : hasGoal && goal,
      inTeams
        ? [picks.map((p) => p.side), fleets.map((f) => f.team)]
        : picks.map((p) => (this.inMelee ? p.team : p.ship)),
    ]);
  }

  /** A match now would be the last one again: against the same player, and nobody has changed anything in the picker. */
  get sameAgain(): boolean {
    return this.matches > 0 && this.terms === this.termsNow();
  }

  /** The other side of a spectator's or a guest's connection is the host, the host's is the guest. */
  get theirAway(): boolean {
    return this.isHost ? !this.inMelee && this.away[1] : !!this.away[0];
  } // (a melee's host has the computer fly for whoever is away)

  /** The match on screen goes on over several fights: a gauntlet. The host's word ends each of them. */
  get inParts(): boolean {
    return !!this.game.current?.inParts;
  }

  /** We play, or are about to play, a melee. */
  get inMelee(): boolean {
    return this.game.mode === 'melee';
  }

  /** Host: why it is no use, or not known to be any, to wait for the guest, if so. */
  get noWayBack(): string {
    return this.seat?.noWayBack(this.opponent) ?? '';
  }

  /** Host: where the guest is who was lost in the middle of the match: 'lost', or 'back' in their seat but without the match yet. */
  get lostGuest(): 'lost' | 'back' | null {
    return this.seat?.guest ?? null;
  }

  /** Whom the match waits for: a guest who is lost, unless the computer flies for them. */
  get awaited(): 'lost' | 'back' | null {
    return this.gauntlet.covered ? null : this.lostGuest;
  }

  /** A match is under way (or we are back for one, and have yet to get it): a guest lost now has something to come back to. */
  get inMatch(): boolean {
    return this.awaitsMatch || (!!this.start && (this.game.state === 'playing' || this.game.state === 'between'));
  }

  /** Guest: we have our seat back, and the match we were lost from is still to come. */
  get awaitsMatch(): boolean {
    return this.me === PLAYER_2 && !!this.link.back && !this.matches;
  }

  /** Tell the usage service of something that happened in this room (src/online/online-log.ts). */
  note(step: StepName, about: { reason?: string; release?: unknown; match?: string | null } = {}): void {
    if (step === 'left') {
      if (this.leftTold) return;
      this.leftTold = true;
    }
    this.game.onlineLog.note(roleOf(this.me), step, about);
  }

  /** A match starts on this screen, or (`on`) goes on. Told once: a spectator hears of each fight of a gauntlet, and a melee's player of it all whenever they have looked away. */
  private noteMatch({ seed }: StartInfo, on = false): void {
    const what = `${seed} ${roleOf(this.me)}`; // (a melee's player who comes back may watch first, until the host notices that they had been lost)
    if (what === this.toldOf) return;
    this.toldOf = what;
    this.note(on ? 'match-went-on' : 'match-began', { match: String(seed) });
  }

  /** `how`, and whether that was in the middle of a match. */
  private when(how: string): string {
    return `${how}-${this.inMatch ? 'in-match' : 'between-matches'}`;
  }

  /** This stands still for no reason that we know of, or (null) nothing does any more. */
  private noteStuck(what: 'fight' | 'start' | null): void {
    const { stuck } = this;
    if (what === stuck) return;
    this.stuck = what;
    this.note(what ? 'stuck' : 'unstuck', { reason: (what ?? stuck)! });
    if (!what || this.stuckTold.has(what)) return;
    this.stuckTold.add(what);
    reportError(
      new Error(
        what === 'fight'
          ? 'An online fight stands still, though both players are connected'
          : 'An online match does not begin, though both players are ready',
      ),
      { where: 'online', role: this.role, kind: `stuck-${what}` },
      `online-stuck-${what}`,
    );
  }

  /** Both browsers are connected: start listening and say hello. Call once game.online is this session. */
  begin(): void {
    const { game, me } = this;
    this.waiting = false;
    if (!this.listen()) return;
    // Host is always player 1 (left column), the guest player 2.
    game.picks.forEach((p) => {
      p.human = true;
      p.ready = false;
    });
    game.tally = NO_TALLY; // someone else to play (a guest who is back gets theirs with the match)
    // Both sides start in the host's mode.
    if (me === HOST) {
      this.sendSetting('mode');
      this.sendSetting('arena');
    }
    this.sightChanged();
    this.cameUnseen = me === HOST && game.hidden;
    if (me === HOST) game.opponentJoined();
    if (this.watcherCount && me === HOST) this.sendWatchers(); // they stayed on from before this guest came
    this.keepInTouch();
  }

  /** Someone is at the other end of the link: listen to them, and say hello. False if they have left already. */
  listen(): boolean {
    const { link } = this;
    this.heard = this.lastBeat = performance.now();
    this.away = [false, false];
    this.tweaksSent.delete(link); // (any we saved while waiting went to nobody)
    // Hello first: what the other side said before we listened is taken in as soon as we do, and
    // a spectator answers a hello that matches with 'watch', which the host only takes after ours.
    this.sayHello();
    if (!this.sayName() && isPlayer(this.me)) this.link.send({ type: 'name', who: this.me, name: this.game.myName }); // (new to this one, if not to the spectators)
    link.onMessage = (msg) => this.receive(msg);
    if (this.isOver) return false; // that was their goodbye
    link.onPart = () => {
      this.heard = performance.now();
    };
    this.reportErrors(link, this.watching ? 'host' : 'player');
    link.onClose = () => this.linkClosed();
    if (this.isHost && 'onSpectator' in link) link.onSpectator = (ch) => this.addSpectator(ch);
    if (this.isHost) link.onReturn = () => this.keepIfSilent();
    return true;
  }

  /** The connection closed without a goodbye: a closed tab, a crash, or a send that failed (PeerJS closes the connection over one without a word). */
  private linkClosed(): void {
    // (Not once we have left: the link stays open a moment longer, and the other side closing it then
    // must not replace what we told the player.)
    if (this.isOver) return;
    countEvent(`online/closed/${this.role}`);
    this.note('connection-lost', { reason: this.when('closed') });
    // (A guest's host may have given up on them.)
    this.otherSideLost(this.watching || this.me === PLAYER_2 ? this.connectionLost : `${this.opponent} left the game.`);
  }

  /** That we have lost the other side, in words. */
  private get connectionLost(): string {
    return `Lost the connection to ${this.watching ? 'the host' : this.theOpponent}.`;
  }

  /** Host: the guest knocks again, though we have yet to notice that they were lost. Returns whether their seat is kept for them. */
  private keepIfSilent(): boolean {
    return (
      !this.isOver &&
      !this.melee /* whose players all come back as spectators (MeleeRoom.arrived) */ &&
      performance.now() - this.heard >= SILENT_SECONDS * 1000 &&
      this.waitForReturn()
    );
  }

  /** Milliseconds of silence after which someone is taken to be lost. */
  get patience(): number {
    return this.melee ? this.patienceFor(this.link) : this.patienceWith(this.theirAway);
  }

  /** ...which is longer if we know that their page is out of sight. */
  patienceWith(away: boolean): number {
    const { connectTimeoutSeconds, awaySeconds } = this.game.config.net;
    return Math.max(5000, connectTimeoutSeconds * 500, away ? awaySeconds * 1000 : 0);
  }

  /** Host: ...of a spectator, or a player of a melee. */
  patienceFor(ch: Channel): number {
    return this.patienceWith(!!this.game.seating.crowd[this.melee?.seatOf(ch) ?? NO_PLAYER]?.away);
  }

  /** Host: performance.now() of the last message from this end... */
  heardFrom(ch: Channel): number {
    return ch === this.link ? this.heard : (this.spectators.find((sp) => sp.ch === ch)?.heard ?? 0);
  }

  /** ...and when they came. */
  cameAt(ch: Channel): number {
    return this.spectators.find((sp) => sp.ch === ch)?.came ?? -Infinity;
  }

  /** Host: nothing was heard from this end for longer than a hiccup. */
  quiet(ch: Channel): boolean {
    return performance.now() - this.heardFrom(ch) >= SILENT_SECONDS * 1000;
  }

  /** Seconds until we take the other side to be lost, or the host gives up on a guest who is; null while we hear from them. */
  get givesUpIn(): number | null {
    if (this.game.coop.run) return null; // (it waits for as long as the other player likes)
    if (this.seat?.guest === 'lost') return this.seat.secondsLeft;
    if (this.melee) return null; // it goes on without them
    const silent = performance.now() - this.heard;
    return silent < SILENT_SECONDS * 1000 ? null : Math.max(1, Math.ceil((this.patience - silent) / 1000));
  }

  /** Host, with the match (or the next fight of it) held up for want of the other player: long enough to offer not to wait for them. */
  get mayStopWaiting(): boolean {
    return this.isHost && !this.inMelee /* which goes on by itself */ && (this.longStalled || !!this.awaited);
  }

  /** The match has stood still for want of the other player for longer than a hiccup. */
  get longStalled(): boolean {
    return this.game.state === 'playing' && this.pace.stalled >= SILENT_SECONDS;
  }

  /** Host: the other player is not coming back to this match (or says so by phone): end it now, and keep the room open. */
  stopWaiting(): void {
    if (!this.mayStopWaiting) return;
    countEvent('online/stopped-waiting');
    this.note('stopped-waiting');
    this.link.send({ type: 'bye', stopped: true }); // should they still be there after all
    this.otherSideLost(`You stopped waiting for ${this.theOpponent}.`, { stay: false });
  }

  /** This page went out of sight or came back: tell everyone, and pause the match. It goes on once a player says so. */
  sightChanged(): void {
    const { hidden } = this.game,
      { me } = this;
    if (this.isOver || this.watching || hidden === !!this.away[me]) return;
    if (!hidden) this.cameUnseen = false;
    if (this.inMelee && me !== HOST) {
      // the match goes on
      this.away[me] = hidden;
      this.link.send({ type: 'away', who: me, away: hidden });
      return;
    }
    if (this.melee) this.melee.hostAway(hidden);
    else {
      this.setAway(me, { away: hidden });
      this.link.send({ type: 'away', who: me, away: hidden });
    }
    if (!this.hostTicks || this.game.state !== 'playing') return;
    if (hidden) {
      this.hostTicks.pauseNow();
      this.flushFeed();
    } else this.hostTicks.pauseAgain();
  }

  /** This player's name, to everyone, if it has changed since they were told. Returns whether it has. */
  sayName(): boolean {
    const { me } = this,
      name = this.game.myName;
    if (this.isOver || this.watching || name === this.names[me]) return false;
    if (this.melee) {
      this.melee.sayMyName();
      this.syncView();
      return true;
    }
    this.link.send({ type: 'name', who: me, name });
    if (!this.inMelee) this.setName(me, name); // (else the host says so)
    return true;
  }

  setName(who: PlayerNumber, name: string): void {
    this.names[who] = name;
    this.nameFlyers();
    if (this.isHost) this.broadcast({ type: 'name', who, name });
    this.game.render();
  }

  /** What the players of the fight on screen are called. */
  nameFlyers(): void {
    if (this.samePlayers) this.game.fightNames = [...this.gauntlet.flyers, ...this.game.fightNames.slice(2)]; // (a gauntlet's computers keep theirs)
  }

  /** In a melee: the computer flies for this player from now on, or no longer, with what there is to read of it, if anything. */
  setCovered(who: PlayerNumber, covered: unknown, news?: unknown): void {
    const pick = this.game.seating.crowd[who];
    if (who === HOST || !pick || typeof covered !== 'boolean') return;
    pick.covered = covered;
    if (who !== this.me && isTakeoverNews(news)) this.showTakeover(who, news);
    this.game.render();
  }

  private showTakeover(who: PlayerNumber, news: TakeoverNews): void {
    const { world } = this.game;
    if (!world?.ships[who]) return; // (we have yet to begin this match)
    const line = newsLine(world, who, this.nameOf(who), news);
    if (line) this.game.toast(line);
  }

  setAway(who: PlayerNumber, { away }: { away: boolean }): void {
    this.away[who] = away;
    if (away) this.wentAway[who] = true;
    if (this.isHost) this.broadcast({ type: 'away', who, away });
    this.game.render();
  }

  /** Ping the other side every so often, and notice whoever has gone quiet. */
  keepInTouch(): void {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.lookRound(), this.game.config.net.pingSeconds * 1000);
  }

  /** Is everyone still there? */
  private lookRound(): void {
    if (this.isOver) return;
    const quiet = this.patience,
      now = performance.now();
    this.excuseSleep(now);
    this.lastBeat = now;
    this.checkDue();
    // Out of sight no frames are played, so what was lost of our last keys, the pause among them, goes again from here.
    if (this.game.hidden) this.hostTicks?.flush();
    if (this.seat?.guest === 'lost') {
      if (this.seat.givenUp) {
        this.giveUpOnGuest();
        return;
      }
    } else if (!this.linkLost && (this.watching || !this.waiting)) {
      const sent = this.ping();
      if (sent - this.heard > quiet) {
        this.linkSilent();
        return;
      }
    }
    this.dropSilentSpectators(now);
    this.melee?.seatLate();
  }

  /** Host: has everyone been ready for too long? (Not while this player changes the config: maybeStart.) */
  private checkDue(): void {
    const { game: g } = this,
      now = performance.now();
    const due =
      this.isHost &&
      !this.melee &&
      !this.waiting &&
      !this.lostGuest &&
      !this.mixed &&
      this.betweenMatches &&
      g.overlay !== 'tweaks' &&
      g.picks.every((p) => p.ready);
    this.dueSince = due ? (this.dueSince ?? now) : null;
    if (this.dueSince !== null && now - this.dueSince >= STUCK_SECONDS * 1000 && !this.quiet(this.link))
      this.noteStuck('start');
    else if (!due && this.stuck === 'start') this.noteStuck(null);
  }

  /** If our own page was asleep until now, what the others said meanwhile is still to be read. */
  private excuseSleep(now: number): void {
    if (now - this.lastBeat <= ASLEEP_PINGS * this.game.config.net.pingSeconds * 1000) return;
    for (const from of [this, ...this.spectators]) from.heard = now;
    this.seat?.slept(this.lastBeat);
  }

  /** Returns when it went. */
  private ping(): number {
    const ts = performance.now();
    this.pings.add(ts);
    this.link.send({ type: 'ping', ts });
    return ts;
  }

  /** Nothing has come from the other side for as long as we wait for it. */
  private linkSilent(): void {
    countEvent(`online/dropped/${this.role}`);
    this.note('connection-lost', { reason: this.when('silent') });
    this.otherSideLost(this.connectionLost);
  }

  /** Host: the guest who was lost has not come back for as long as their seat is kept. */
  private giveUpOnGuest(): void {
    countEvent('online/not-back');
    this.note('not-back', { reason: 'guest-gone' });
    this.loseGuestForGood(`${this.opponent} lost the connection and did not come back.`);
  }

  /** Host: spectators ping us; one that has gone quiet is lost. */
  private dropSilentSpectators(now: number): void {
    for (const sp of this.spectators.slice())
      if (now - sp.heard > this.patienceFor(sp.ch)) {
        sp.ch.close();
        this.dropSpectator(sp, 'silent');
      }
  }

  /**
   * The other side is lost, and may come back (or the host won't wait to be sure of it, with `stay` false): in the
   * middle of a match the host waits for the guest to come back, and the guest tries to. A spectator always does. Else the host keeps
   * its room open, and the guest leaves (and may come back to it).
   */
  otherSideLost(reason: string, { stay = true } = {}): void {
    if (!this.isHost) {
      if (!this.hostMovedOn()) return; // (the ending may be here already: then there is no match to go back to)
      if (this.gauntlet.inRun || this.watching || (this.inMatch && this.link.token)) this.hostLost(reason);
      else this.endHere(reason, this.mayReturn);
      return;
    }
    if (this.melee) {
      this.loseLink({ hasQuit: false });
      return;
    }
    const back = this.unseenReturn;
    if (stay && this.waitForReturn()) {
      if (back) this.offerSeat(back);
      return;
    }
    this.loseGuestForGood(reason, { stay });
    const room = this.game.online;
    if (back && room?.maySit) room.offerSeat(back);
  }

  /**
   * Host: the guest may be here already (their browser crashed, and they opened the link again), let in to watch as we
   * had yet to notice: their token tells. The latest of several: the ones before may be tries that died too.
   * Only one, as the seat goes to one of those who knock at once (NetLink.host).
   */
  get unseenReturn(): Spectator | undefined {
    const { token } = this.link;
    return this.spectators.filter((sp) => sp.came > this.heard && sp.ch.token === token).at(-1);
  }

  /**
   * Guest or spectator: we have lost the host, so join again by ourselves, to get back into the match, or the room. `closed`: their page has
   * closed, perhaps to reload. A result stays on screen meanwhile.
   */
  private hostLost(reason: string, { closed = false }: { closed?: boolean } = {}): void {
    const g = this.game,
      seconds = g.config.net.rejoinSeconds;
    if (this.gauntlet.inRun) {
      this.strandedByHost(reason, closed);
      return;
    }
    if (!seconds) {
      this.endHere(reason, this.mayReturn);
      return;
    }
    countEvent('online/coming-back');
    this.note('coming-back');
    this.close(true);
    if (g.state === 'over') {
      g.stayBehind(reason, { ...this.mayReturn, returns: true });
      g.lobby.comeBackBehind(this.code, { closed, seconds });
      return;
    }
    g.leaveOnline({ keepInvite: true });
    if (closed) g.lobby.waitForReload(this.code, reason);
    else g.lobby.comeBack(this.code);
  }

  /** Guest, in a gauntlet: likewise, but the fight stays on screen meanwhile, as this player may rather play on alone (OnlineGauntlet.carryOn). */
  private strandedByHost(reason: string, closed: boolean): void {
    const returns = !!this.link.token && !!this.game.config.net.rejoinSeconds;
    this.close(returns);
    this.game.stayBehind(reason, { ...this.mayReturn, returns });
    if (!returns) return;
    countEvent('online/coming-back');
    this.note('coming-back');
    this.game.lobby.comeBackBehind(this.code, { closed });
  }

  // ------------------------------------------------------------ host: over a reload of its page

  /** Host: our room, for the page that comes back if this one is only reloading. Null if there is none to come back to. */
  get roomToReopen(): RoomToReopen | null {
    if (!this.isHost || this.isOver || this.codeDead) return null;
    const token = this.link.token || (this.waiting && this.expected);
    return { code: this.code, ...(token && { token }), game: this.savedGame };
  }

  private get savedGame(): SavedGame {
    const g = this.game,
      { names, melee, seat } = this,
      mode = this.meleeNext ? 'melee' : matchMode(g),
      between = g.state === 'between',
      world = g.world;
    if (!this.inMatch || !world || (!between && !this.hostTicks)) return { mode };
    const match = between ? this.endedMatch(world) : this.matchMessage({ withWorld: true });
    return {
      mode,
      match,
      v: PROTOCOL_VERSION,
      config: this.configHash,
      names,
      ...(between && { last: this.results.at(-1)!, since: this.gauntlet.takenSince, pick: g.coop.run!.picked[0] }),
      ...(seat?.whyQuit && { whyQuit: seat.whyQuit }),
      ...(melee && { seats: melee.toSave, fleets: g.seating.fleets, tally: g.tally }),
    };
  }

  /**
   * Host, after a reload: go on with the match in what the page before kept (savedGame), and keep the seat for the guest, who had it with this token. In a
   * melee the match is paused, and the others are let in as they come. False if there was no match, or it can't go on: with a newer copy of the game, say.
   */
  restore(sent: unknown, token = ''): boolean {
    const g = this.game,
      {
        match: kept,
        last,
        since,
        pick,
        whyQuit,
        v,
        config,
        names,
        seats,
        fleets,
        tally,
      } = (sent ?? {}) as { [K in keyof SavedGame]?: unknown };
    if (!kept || typeof kept !== 'object' || v !== PROTOCOL_VERSION || config !== this.configHash) return false;
    const match = kept as Came<'match'>;
    if (seats !== undefined && !this.restoreMelee(seats, fleets)) return false;
    this.names = [g.myName, cleanName(Array.isArray(names) ? names[1] : '')];
    this.watchMatch(match);
    if (!this.start || (this.start.mode === 'melee') !== !!this.melee) return false; // it made no sense
    if (this.start.mission) g.tally = checkTally(tally);
    if (match.ended === true) {
      if (!this.gauntlet.restore(last, since, pick)) return false;
    }
    this.openRoom();
    if (this.melee) this.playOnWithoutThem(this.melee);
    else if (!this.keepAgain(token, whyQuit)) return false;
    this.sightChanged();
    return true;
  }

  /** ...a melee of players with these seats, and of two teams with these ships. False if that makes no sense. */
  private restoreMelee(seats: unknown, fleets: unknown): boolean {
    const g = this.game,
      checked = checkSeats(seats),
      both = checkFleets(fleets);
    if (!checked || !both) return false;
    g.mode = 'melee';
    this.linkLost = true;
    this.melee = new MeleeRoom(this, checked);
    g.seating.fleets = both;
    return true;
  }

  /** ...whose players are all still to come back: the computer flies for them, once this player resumes. */
  private playOnWithoutThem(melee: MeleeRoom): void {
    this.link.closeSeat?.(); // (they all come as spectators: MeleeRoom.arrived)
    melee.coverAll();
    this.hostTicks!.pauseFor(HOST);
  }

  /** ...a match for two, whose guest has this token, and may have quit (`whyQuit`). False if their seat can't be kept. */
  private keepAgain(token: string, whyQuit: unknown): boolean {
    const { link } = this;
    if (token) link.keepSeat?.(token);
    if (this.waitForReturn(typeof whyQuit === 'string' ? whyQuit : '')) return true;
    link.freeSeat?.();
    return false;
  }

  /** Host, after a reload that no match came back from: wait for a guest, in the mode that we were in (or the menu's, `picked`). The one with this token is expected. */
  waitAgain(sent: unknown, picked: string, token = ''): void {
    const { mode = picked } = (sent ?? {}) as { mode?: unknown };
    this.expected = token;
    this.waiting = true;
    this.names[0] = this.game.myName;
    this.meleeNext = mode === 'melee';
    if (mode === 'duel' || mode === 'gauntlet') this.game.mode = mode;
    this.openRoom();
  }

  /** Host: let in whoever comes to watch, whether there is a guest or not. */
  private openRoom(): void {
    this.link.onSpectator = (ch) => this.addSpectator(ch);
    this.keepInTouch();
  }

  /**
   * Host: the guest was lost in the middle of a match. Stop it here and keep their seat for a while. False if there is
   * nothing to keep it for, or they can't come back: then their game with us is over. But a gauntlet always stops here, for as
   * long as this player likes, also if they can't, or have quit (`whyQuit`).
   */
  waitForReturn(whyQuit = ''): boolean {
    const {
        link,
        gauntlet: { inRun },
      } = this,
      seconds = this.keepSeconds;
    if (!seconds || !this.inMatch) return false;
    const kept = !!link.token && !!link.keepSeat,
      reached = kept && link.keepSeat!() !== 'gone'; // (the server may be there again later)
    if (!reached && !inRun) return false;
    if (!kept) link.closeSeat?.();
    countEvent('online/held');
    this.seat = new KeptSeat({ whyQuit, seconds, shutOut: !reached, mayReturn: kept });
    this.rtt = null;
    this.setAway(PLAYER_2, { away: false }); // (nobody knows)
    if (!this.gauntlet.covered) {
      // (else the match goes on: they were on their way back to it)
      this.resumed = false;
      this.gauntlet.takePickBack();
      if (inRun) this.game.dialogGrace = DIALOG_GRACE_SECONDS; // (carryOn is offered unasked)
      this.broadcast({ type: 'lost', lost: true, covered: false });
    }
    this.game.render();
    return true;
  }

  /** Host: for how long a guest who is lost now has their seat kept: 0 for not at all. */
  private get keepSeconds(): number {
    const { rejoinSeconds, awaySeconds } = this.game.config.net;
    if (this.gauntlet.inRun) return Infinity;
    return rejoinSeconds && Math.max(rejoinSeconds, this.theirAway ? awaySeconds : 0);
  }

  /** Host: our room code has stopped working. A gauntlet waits for as long as the host likes, so it has to say that nobody will come. */
  codeDied(): void {
    if (this.seat?.guest !== 'lost' || !this.gauntlet.inRun) return;
    this.seat.codeWorks(false);
    this.game.render();
  }

  /** ...and works again. */
  codeBack(): void {
    if (this.seat?.codeWorks(true)) this.game.render();
  }

  /** Host: the guest who was lost has the seat again (called by OnlineLobby.host). They get the match once their hello says that they have our config. */
  guestBack(): void {
    this.seat!.guest = 'back';
    this.note('joined', { reason: 'came-back' });
    this.guestConfig = '';
    this.guestChanges = { mode: 0, arena: 0 };
    this.rtt = null;
    this.rtts = [];
    this.pings.clear();
    this.flood = new FloodGuard();
    if (!this.listen()) return;
    this.sightChanged();
    if (this.watcherCount) this.sendWatchers();
    this.game.render();
  }

  /** Host: the guest is back, with our config: send the match as it stands, and go on with it, paused. Between two fights, how the last one ended. */
  sendGame(): void {
    const g = this.game;
    countEvent('online/rejoined');
    this.note('match-went-on', { match: this.sharedMatchId });
    this.seat = null;
    if (this.gauntlet.covered) {
      this.gauntlet.setCovered(false);
      this.gauntlet.takePickBack();
    }
    this.pace.goOn();
    const { hostTicks } = this;
    if (hostTicks && g.state === 'playing') {
      hostTicks.pauseFor(PLAYER_2); // as if they had asked for it
      this.flushFeed();
      hostTicks.startAt(hostTicks.tick, hostTicks.paused, hostTicks.pausedBy, hostTicks.goesAt);
      this.start = { ...this.start!, delayTicks: this.guestDelay() };
      this.resumed = true;
      this.link.send(this.matchMessage({ withWorld: true }));
    } else {
      this.sendEnded(this.link);
    }
    this.broadcast({ type: 'lost', lost: false, covered: false });
    g.notify(`Your ${this.otherIs} is back`);
    g.render();
  }

  /** The game is over and no room is left. A fight or its result stays on screen. */
  endHere(reason: string, may: Leaving = {}): void {
    const g = this.game;
    if (!this.hostMovedOn()) return; // the ending may be here already, though this screen has not played up to it
    if (!g.showsMatch) {
      g.leaveOnline({ reason, ...may });
      return;
    }
    this.close();
    g.stayBehind(reason, may);
  }

  /**
   * Host: the other player is lost for good: they quit, or we give up on them. A gauntlet waits for them all the same. Else keep the room open for whoever joins next, with its code and
   * spectators, unless the code has stopped working. `stay`: a fight or its result stays on screen.
   */
  loseGuestForGood(reason: string, { stay = true } = {}): void {
    const g = this.game;
    if (this.melee) {
      this.loseLink({ hasQuit: true });
      return;
    }
    if (stay && this.gauntlet.inRun && this.waitForReturn(reason)) return;
    const broker = this.link.freeSeat?.() ?? 'gone';
    if (broker === 'gone') {
      this.endHere(`${reason} Your room code has stopped working too, so host again and send the new one.`);
      return;
    }
    clearInterval(this.pingTimer);
    const room = new OnlineSession(g, this.link, HOST, this.code);
    room.takeOver(this);
    g.keepRoom(room, reason, broker, stay && g.showsMatch);
    room.sightChanged(); // (only the game's own session says anything)
  }

  /** Host, in a melee: whoever was at the other end of `link` is lost, and the rest play on. Who joins from now on comes as a spectator, and is seated from there. */
  loseLink(how: { hasQuit: boolean }): void {
    if (this.linkLost) return;
    this.linkLost = true;
    this.pings.clear();
    this.rtt = null; // (nobody is pinged from now on: an old answer would stay on screen)
    this.link.closeSeat?.();
    this.melee!.lose(this.link, how);
  }

  /** Host: nobody can join with the room code any more. */
  get codeDead(): boolean {
    return this.isHost && this.link.broker === 'gone';
  }

  /** Host: hang up on someone in the room who has come back on another connection. */
  hangUpOn(ch: Channel): void {
    if (ch === this.link) {
      this.linkLost = true;
      this.rtt = null;
      this.link.closeSeat?.();
      return;
    }
    const sp = this.spectators.find((s) => s.ch === ch);
    if (sp) this.dropSpectator(sp);
    ch.close();
  }

  /** Host: the mode is a melee now, or no longer. */
  meleeChanged(): void {
    if (this.inMelee) {
      this.melee = new MeleeRoom(this);
      this.melee.tell();
      return;
    }
    const last = this.melee!,
      seat = playerNumber(last.seats.findIndex((s) => !!s.ch && s.ch !== this.link)),
      next = this.watcherInSeat(last, seat),
      who = this.nameOf(seat);
    this.backToTwo(last);
    if (this.linkLost) this.nextToPlay(next, who);
    else this.tellOfModeForTwo();
  }

  /** Host: whoever has this seat of a melee, of those who came as spectators. (Their latest connection: one of the page before it may be there still, dead.) */
  private watcherInSeat(melee: MeleeRoom, seat: PlayerNumber): Spectator | undefined {
    if (seat <= HOST) return undefined;
    const { token } = melee.seats[seat];
    return this.spectators
      .filter(
        ({ ch }) => melee.seatOf(ch) === seat || (ch.token === token && melee.seatOf(ch) < 0 && melee.maybeSeated(ch)),
      )
      .at(-1);
  }

  /** Host: the seats of this melee are no more: the room is for this player and the one at the other end of our connection. */
  private backToTwo(last: MeleeRoom): void {
    const { game } = this,
      other = this.linkLost ? undefined : game.seating.crowd[last.seatOf(this.link)]; // (without a seat, they are about to say: leaveMelee)
    this.names = [game.myName, other?.name ?? ''];
    this.away = [game.hidden, !!other?.away];
    this.melee = null;
    game.seating.crowd = [];
  }

  /** Host: whoever joined first has quit, or is lost. Those left came to watch, as far as their connections go: the first of them, called `who`, joins again to play. */
  private nextToPlay(first: Spectator | undefined, who: string): void {
    this.linkLost = false;
    const next = this.codeDead ? 'Whoever joined first has left.' : `${who} joins again to play against you.`;
    this.loseGuestForGood(first ? next : 'Everyone else has left.');
    const room = this.game.online;
    if (first && room?.maySit) room.offerSeat(first);
  }

  /** Host: everyone hears that the mode is one for two again, and of all that only makes sense in one. */
  private tellOfModeForTwo(): void {
    this.sendSetting('mode');
    this.sendSetting('arena');
    this.link.send({ type: 'name', who: HOST, name: this.names[0] });
    this.sendPick(); // (and the view, before what only makes sense in a mode for two)
    this.names.forEach((name, who) => this.broadcast({ type: 'name', who: playerNumber(who), name }));
    this.away.forEach((away, who) => this.broadcast({ type: 'away', who: playerNumber(who), away }));
    this.sendWatchers();
  }

  /** Host: go on with the room, and the spectators, of a session whose guest is lost for good. */
  takeOver(last: OnlineSession): void {
    this.waiting = true;
    this.names[0] = last.names[0]; // as they know it
    this.spectators = last.spectators;
    last.spectators = [];
    for (const sp of this.spectators) {
      const sent = last.tweaksSent.get(sp.ch);
      if (sent !== undefined) this.tweaksSent.set(sp.ch, sent);
      this.listenTo(sp);
    }
    this.openRoom();
  }

  /** Tell the reports what goes wrong on this connection: each kind of error at most once, as one can come with every message. */
  reportErrors(ch: Channel, to: 'player' | 'host' | 'spectator'): void {
    const seen = new Set<string>();
    ch.onError = (kind) => {
      if (this.isOver || seen.has(kind)) return;
      seen.add(kind);
      reportOnline(new LinkError(kind, to), kind, { role: this.role, to });
    };
  }

  /** A world the host sent could not be loaded, or something that came of it went wrong, so we are leaving. */
  reportBadWorld(err: unknown, kind: 'load-match' | 'load-ending' | 'play'): void {
    reportError(err, { where: 'online', role: this.role, kind });
    this.note('broke-down', { reason: kind });
    this.countOverLimit(err, kind);
  }

  /** If this error is a limit the game went over, count it: too many would mean that honest matches meet it. */
  countOverLimit(err: unknown, kind: string): void {
    const limit = limitOver(err);
    if (limit)
      reportOverLimit(limit, this.game.matchStats?.info ?? { mode: this.game.mode }, {
        role: this.role,
        kind,
        tweaked: this.game.fightTweaked,
      });
  }

  /**
   * Run something that works on what the other browser sent. Its rules or its world may be broken, or
   * too much for the page: then this player leaves with a message, where the error would have stopped
   * the whole game. Returns whether it went well.
   */
  playable(part: () => void): boolean {
    try {
      part();
      return true;
    } catch (err) {
      console.error(err);
      if (this.game.online !== this) return false; // it left the game before it went wrong: counted then, if need be
      this.reportBadWorld(err, 'play');
      this.game.leaveOnline({ reason: 'Something went wrong in the online game, so it ended.', ...this.mayReturn });
      return false;
    }
  }

  /** Who we are, as the reports name it. */
  get role(): 'host' | 'join' | 'watch' {
    if (this.isHost) return 'host';
    return this.watching ? 'watch' : 'join';
  }

  /**
   * The other side runs another version of the game: one of us loaded the page before the
   * site was updated. Say whose copy is older, by these two numbers of ours and theirs (protocol
   * versions, or when the releases were built), offer the older side a reload, and leave. A fight or its result stays on screen.
   * A reload leads an older guest back into the room; an older host's opens it again (unless it can't yet: `reopens`), and the others wait for that.
   */
  versionsDiffer(ours: number, theirs: unknown, release: unknown, reopens = true): void {
    const ourCopy = compareCopies(ours, theirs),
      reason = this.versionAdvice(ourCopy, reopens);
    this.note('versions-differ', { reason: COPY_NOTED[ourCopy], release });
    if (this.mixed)
      countEvent(`online/outdated/${this.role}`); // (they did play)
    else reportJoinFailure(this.role, new JoinError('hello', ourCopy, reason));
    this.leaveOverVersions(ourCopy, reason, reopens);
  }

  /** What to do about two versions of the game, in words. */
  private versionAdvice(ourCopy: OurCopy, reopens: boolean): string {
    const host = this.isHost,
      them = this.watching || (this.inMelee && !host) ? 'the host' : this.theirSide;
    if (ourCopy === 'version')
      return `You and ${them} are running different versions of the game. Both reload the page, then host and join again.`;
    if (ourCopy === 'older')
      return `Your copy of the game is older than ${them}'s. Reload the page for the latest version, ${host ? 'which opens your room again with the same code.' : 'then join again.'}`;
    if (host)
      return `Your ${this.otherIs}'s copy of the game is older than yours. Ask them to reload the page and join again.`;
    const rejoin = this.watching ? ', then join again' : '',
      then = reopens ? rejoin : ' and host again';
    return `The host's copy of the game is older than yours. Ask them to reload the page${then}.`;
  }

  private leaveOverVersions(ourCopy: OurCopy, reason: string, reopens: boolean): void {
    if (this.isHost && ourCopy === 'newer') this.loseGuestForGood(reason);
    // (Only a guest waits for the host's reload: nobody asks a host for one because of a spectator.)
    else if (ourCopy === 'newer')
      this.endHere(reason, reopens ? { ...this.mayReturn, ...(!this.watching && { rejoin: this.code }) } : {});
    else if (this.isHost && ourCopy === 'older') {
      for (const sp of this.spectators) sp.ch.send({ type: 'bye', outdated: true }); // so they wait too
      this.endHere(reason, {
        reload: true,
        reopen: { code: this.code, ...(this.link.token && { token: this.link.token }) },
      });
    } else this.endHere(reason, { ...this.mayReturn, reload: true });
  }

  /** The same, for releases that differ (Release). */
  releasesDiffer(theirs: unknown): void {
    this.versionsDiffer(this.game.release.at, (theirs as Partial<Release>).at, theirs);
  }

  /** With two releases in the room, this is as far as we can play together: tell the other side so, and this player. */
  endMixed(): void {
    this.link.send({ type: 'bye', outdated: true });
    this.releasesDiffer(this.mixed);
  }

  /** For leaving without a goodbye: the host's room stays open, so the invite link a guest or spectator came by still works. */
  get mayReturn(): { keepInvite?: boolean } {
    return this.isHost ? {} : { keepInvite: true };
  }

  /** This browser opened the room, and has the say in it. */
  get isHost(): boolean {
    return this.me === HOST;
  }

  /** ...or came to play in it. */
  get isGuest(): boolean {
    return this.me > HOST;
  }

  /** This browser is only watching. */
  get watching(): boolean {
    return this.me === SPECTATOR;
  }

  /** How many people are watching the match. */
  get watcherCount(): number {
    if (this.melee) return this.melee.watcherCount;
    return this.isHost ? this.spectators.filter((sp) => sp.ready).length : this.watchers;
  }

  /** Say goodbye and hang up (on the spectators too). `closing`: we may be back in a moment: a guest or spectator, or a host with the room. */
  close(closing = false): void {
    if (this.closed) return;
    this.closed = true;
    this.game.lobby.watched = this.watching ? this.code : '';
    this.waiting = false;
    this.hostTicks = null;
    clearInterval(this.pingTimer);
    const bye: NetMessage = { type: 'bye', ...(closing && { closing }) };
    this.link.send(bye);
    for (const sp of this.spectators) sp.ch.send(bye);
    const all = [this.link, ...this.spectators.map((sp) => sp.ch)];
    this.spectators = [];
    setTimeout(() => all.forEach((ch) => ch.close()), GOODBYE_MS);
  }

  // ------------------------------------------------------------ host: spectators

  /** Host: someone joined after the other player. False turns them away (the room is full). */
  addSpectator(ch: Channel): boolean {
    if (this.isOver) return false;
    // They knocked while the last guest was still here, who has left since: they are only passing through.
    const mayPlay = this.maySit;
    if (!mayPlay && !this.isReturning(ch) && !this.hasRoomToWatch) return false;
    const sp: Spectator = {
      ch,
      ready: false,
      config: '',
      came: performance.now(),
      heard: performance.now(),
      flood: new FloodGuard(),
    };
    this.spectators.push(sp);
    this.listenTo(sp);
    ch.send({ type: 'welcome', role: 'watch' });
    // (The guest of our match, whom we have yet to miss, only waits for its seat here, and may go on with another release.)
    const guest =
      this.inMatch && !!ch.token && (this.melee ? this.melee.isTheirs(ch.token) : ch.token === this.link.token);
    this.greet(ch, { otherRelease: !guest });
    if (mayPlay) this.offerSeat(sp);
    return true;
  }

  /** Host: this is a player of our melee, on another connection, and the only such. */
  private isReturning({ token }: Channel): boolean {
    const { melee } = this;
    return !!melee?.isTheirs(token) && !this.spectators.some(({ ch }) => ch.token === token && melee.seatOf(ch) < 0);
  }

  /** Host: there is room for one more spectator, or in a melee, for one more player: those come as spectators too. */
  private get hasRoomToWatch(): boolean {
    const { melee } = this,
      { crowd } = this.game.seating,
      watching = this.spectators.filter(({ ch }) => !melee || melee.seatOf(ch) < 0).length,
      seats = melee ? crowd.filter((p) => !p.human).length + MELEE_SEATS - crowd.length : 0;
    return watching < this.game.config.net.maxSpectators + seats;
  }

  /** Host: hello to a spectator. If it names an `otherRelease` than theirs, their page tells them to reload, and leaves. */
  greet(ch: Channel, { otherRelease }: { otherRelease: boolean }): void {
    ch.send({
      type: 'hello',
      v: PROTOCOL_VERSION,
      ...(otherRelease && { release: this.game.release }),
      config: this.configHash,
      n: 0,
      ...this.roomId,
    });
  }

  /** Host: nobody has the seat, is on their way to it, or was just offered it. */
  get maySit(): boolean {
    return this.waiting && !!this.link.seatFree && performance.now() - this.seatOffered > SEAT_KEPT_MS;
  }

  /** Host: this spectator gets the free seat. */
  offerSeat(sp: Spectator): void {
    this.seatOffered = performance.now();
    sp.ch.send({ type: 'seat', free: true });
  }

  /** Host: this session takes what a spectator says (one who stayed on from the last guest's session too). */
  listenTo(sp: Spectator): void {
    sp.ch.onMessage = (msg) => this.fromSpectator(sp, msg);
    sp.ch.onPart = () => {
      sp.heard = performance.now();
    };
    this.reportErrors(sp.ch, 'spectator');
    sp.ch.onClose = () => this.dropSpectator(sp);
  }

  /** Host: a spectator, or a player of a melee who is not the first guest, is lost. */
  dropSpectator(sp: Spectator, how: 'closed' | 'silent' | 'left' | 'page-closed' | 'flooded' = 'closed'): void {
    const i = this.spectators.indexOf(sp),
      hasQuit = how === 'left' || how === 'flooded'; // (a page that closes may only be reloading)
    if (i < 0) return;
    if (this.melee && this.melee.seatOf(sp.ch) >= 0) {
      if (how === 'flooded') this.note('broke-down', { reason: how });
      else
        this.note(how === 'closed' || how === 'silent' ? 'connection-lost' : 'other-left', { reason: this.when(how) });
    }
    this.spectators.splice(i, 1);
    this.melee?.lose(sp.ch, { hasQuit });
    if (sp.ready) this.sendWatchers();
  }

  /** Host: a message from a spectator. They can only ask to watch, ask for a snapshot, ask for a free seat, ping, or leave. */
  fromSpectator(sp: Spectator, msg: Received): void {
    const g = this.game;
    if (this.isOver || !this.spectators.includes(sp)) return;
    sp.heard = performance.now();
    if (!sp.flood.allows(msg.type, performance.now())) {
      this.spectatorFloods(sp);
      return;
    }
    if (this.melee?.receive(sp.ch, msg)) return;
    switch (msg.type) {
      case 'hello':
        this.spectatorsHelloCame(sp, msg);
        break;
      case 'watch':
        this.showGameTo(sp);
        break;
      case 'resync':
        // Their copy drifted: the world as it is now. They get there from the feed, then replay on top.
        if (!sp.ready || !this.hostTicks || g.state !== 'playing') break;
        this.sendWorld(sp.ch);
        break;
      case 'sit':
        if (this.maySit) this.offerSeat(sp);
        else sp.ch.send({ type: 'seat', free: false });
        break;
      case 'ping':
        if (isNum(msg.ts)) sp.ch.send({ type: 'pong', ts: msg.ts });
        break;
      case 'bye':
        sp.ch.close();
        this.dropSpectator(sp, msg.closing === true ? 'page-closed' : 'left');
        break;
      default:
        break;
    }
  }

  /** Host: a spectator sends far more than any game would. */
  private spectatorFloods(sp: Spectator): void {
    countEvent('online/flooded/watch');
    sp.ch.send({ type: 'bye' });
    setTimeout(() => sp.ch.close(), GOODBYE_MS);
    this.dropSpectator(sp, 'flooded');
  }

  /** Host: a spectator says with which config they play. If it isn't ours, they watch with our tweaks. (A different version or release leaves on its own, seeing our hello.) */
  private spectatorsHelloCame(sp: Spectator, { v, release, config, n }: Came<'hello'>): void {
    sp.release = release;
    // (A hello from before our latest tweaks reached them names a config they are about to leave, though we may be back on it.)
    sp.config = typeof config === 'string' && n === (this.tweaksSent.get(sp.ch)?.n ?? 0) ? config : '';
    if (v === PROTOCOL_VERSION && sp.config !== this.configHash) this.sendTweaks(sp.ch);
  }

  /** Host: a spectator is ready to watch: they get the picker and the match, as both stand, and from now on all that comes. */
  private showGameTo(sp: Spectator): void {
    const { ch } = sp;
    // A watch from before our latest tweaks reached them waits for the hello that follows them.
    if (sp.ready || sp.config !== this.configHash) return;
    this.flushFeed(); // what's in it predates them
    sp.ready = true;
    if (this.melee) {
      this.melee.arrived(ch);
      this.sendWatchers();
      return;
    }
    this.names.forEach((name, who) => ch.send({ type: 'name', who: playerNumber(who), name }));
    ch.send(this.view());
    if (this.hostTicks && this.game.state === 'playing' && this.start) ch.send(this.matchMessage({ withWorld: true }));
    else this.sendEnded(ch);
    if (this.lostGuest || this.resumed) ch.send({ type: 'lost', lost: !!this.awaited, covered: this.gauntlet.covered });
    // (Both, away or not: they may have missed one coming back while they loaded our tweaks.)
    this.away.forEach((away, who) => ch.send({ type: 'away', who: playerNumber(who), away }));
    this.sendWatchers();
  }

  /** Host: the world as it is now, for someone who watches. */
  sendWorld(ch: Channel): void {
    this.flushFeed();
    ch.send(this.hostTicks!.snapshot());
  }

  /** Host: send to every spectator who is watching. */
  broadcast(msg: NetMessage): void {
    for (const sp of this.spectators) if (sp.ready) sp.ch.send(msg);
  }

  /**
   * Host: send our tweaks to someone whose config differs, unless they are on their way already.
   * (They can be big, so a page that keeps asking must not make us queue them again and again.)
   */
  sendTweaks(ch: Channel): void {
    const last = this.tweaksSent.get(ch);
    if (last?.config === this.configHash) return;
    const n = (last?.n ?? 0) + 1;
    this.tweaksSent.set(ch, { config: this.configHash, n });
    ch.send({
      type: 'tweaks',
      files: this.game.tweaks.files ?? {},
      configVersion: CONFIG_VERSION,
      config: this.configHash,
      n,
    });
  }

  /**
   * Host: we saved new tweaks in the picker (Game.applyTweaks). Nobody is ready for a match under
   * rules they haven't seen: the guest and spectators get the tweaks, and the guest's next "ready"
   * counts once it says it plays with them.
   */
  configChanged(): void {
    const g = this.game;
    if (!this.isHost || g.online !== this || configHash(g.config) === this.configHash) return; // nothing changed for the game
    this.configHash = configHash(g.config);
    this.guestConfig = ''; // only a hello sent after these tweaks counts
    for (const p of g.picks) p.ready = false;
    this.sendTweaks(this.link);
    this.sendPick();
    for (const sp of this.spectators) {
      sp.ready = false; // until they say they have them, as when they arrived
      sp.config = '';
      this.sendTweaks(sp.ch);
    }
    this.sendWatchers();
  }

  /** Host: tell the guest and the spectators how many are watching. */
  sendWatchers(): void {
    const msg: NetMessage = { type: 'watchers', n: this.watcherCount };
    this.link.send(msg);
    this.broadcast(msg);
    this.game.render();
  }

  /** Host: the picker as spectators see it, or in a melee, whoever is at the other end of `to`. */
  view(to?: Channel): NetMessage {
    const g = this.game;
    if (this.melee) return this.meleeView(this.melee, to);
    return {
      type: 'view',
      mode: matchMode(g),
      arena: g.arena,
      menu: g.state === 'menu' || (this.waiting && g.state !== 'over'),
      waiting: this.waiting,
      picks: g.picks.map((p) => ({ ship: p.ship, ready: !!p.ready })),
    };
  }

  private meleeView(melee: MeleeRoom, to?: Channel): NetMessage {
    const g = this.game,
      { inTeams, inMission, crowd, fleets, mission, goal } = g.seating;
    return {
      type: 'view',
      mode: 'melee',
      arena: g.arena,
      menu: g.state === 'menu',
      waiting: false,
      picks: crowd.map(({ ship, ready, budget, team, human, skill, name = '', away = false, side }) => ({
        ship,
        ready: !!ready,
        budget,
        team,
        human,
        skill,
        name,
        away,
        ...(inTeams && { side }),
      })),
      you: to ? melee.seatOf(to) : SPECTATOR,
      round: this.matches,
      heard: to ? melee.heardOf(to) : 0,
      ...(inTeams && {
        fleets: fleets.map((f) => ({ budget: f.budget, team: f.team, kept: g.seating.keptOf(f) })),
        ...(inMission ? { mission } : { goal }),
      }),
    };
  }

  /** Host: the running match for spectators; `withWorld` sends the world as it is (for someone arriving mid-match). */
  matchMessage({ withWorld = false, to }: { withWorld?: boolean; to?: Channel } = {}): NetMessage {
    const hostTicks = this.hostTicks!;
    const mid = withWorld && hostTicks.tick > 0;
    return {
      type: 'match',
      start: this.start!,
      duels: this.results,
      ...this.gauntlet.takenAtFight,
      n: mid ? hostTicks.tick : 0,
      ...(mid ? { s: saveWorld(hostTicks.world) } : {}),
      p: mid && hostTicks.paused,
      by: hostTicks.pausedBy,
      goes: hostTicks.goesAt,
      ended: false,
      ...this.standing,
      ...(this.melee && to && { you: this.melee.seatOf(to) }),
    };
  }

  /** Host: what 'match' says besides the fight. */
  get standing(): { round: number; tally: number[] } {
    return { round: this.matches, tally: packTally(this.tallyBefore) };
  }

  /** Host: for a spectator who comes between two duels, or on the result screen, or a guest who is back between two duels: the fight that ended last, and how. */
  sendEnded(ch: Channel): void {
    const g = this.game,
      { start, results } = this;
    const world = g.resultWorld ?? g.world; // (the host may be watching the replay)
    if (!start || !world || (g.state !== 'between' && g.state !== 'over')) return;
    const last = results.at(-1),
      match = this.endedMatch(world);
    ch.send(match);
    ch.send(
      last
        ? { type: 'duel', k: results.length - 1, crew: last.crew, ...(last.failed && { failed: true }) }
        : { type: 'over', n: match.n, s: match.s! },
    );
    this.gauntlet.sendPicks(ch);
  }

  /** ...as it stood in the end, in this world. */
  private endedMatch(world: World): Extract<NetMessage, { type: 'match' }> {
    const n = this.hostTicks?.tick ?? 1; // (any tick but 0 will do: nothing more is played of it)
    return {
      type: 'match',
      start: this.start!,
      duels: this.results.slice(0, -1),
      ...this.gauntlet.takenAtFight,
      n,
      s: saveWorld(world),
      p: false,
      by: -1,
      goes: 0,
      ended: true,
      ...this.standing,
    };
  }

  /** Host: pass the inputs played since last time to the spectators. */
  flushFeed(): void {
    if (!this.feed.length) return;
    const feed: NetMessage = { type: 'feed', t: this.feedStart, b: this.feed };
    if (this.melee) this.melee.sendToWatchers(feed);
    else this.broadcast(feed);
    this.feed = [];
  }

  /** A message from the other browser. Every field is checked before it is used. */
  receive(msg: Received): void {
    if (this.isOver) return; // a session we already left
    this.heard = performance.now();
    if (!this.flood.allows(msg.type, performance.now())) {
      this.leaveFlood();
      return;
    }
    this.playable(() => this.work.run(() => this.take(msg)));
  }

  /** The other side sends far more than any game would: part with them. */
  private leaveFlood(): void {
    countEvent(`online/flooded/${this.role}`);
    this.note('broke-down', { reason: 'flooded' });
    if (this.melee) {
      this.link.send({ type: 'bye' });
      this.loseLink({ hasQuit: true });
      return;
    } // (the others stay)
    const reason = `${this.watching ? 'The host' : this.opponent}'s game sent far too many messages, so you left it.`;
    if (this.gauntlet.inRun)
      this.endHere(reason); // (which this player can fly on alone)
    else this.game.leaveOnline({ reason });
  }

  /**
   * The other side sent something that makes no sense where the game stands. It is ignored, and logged
   * the first time for each kind: it takes a bug or a changed copy of the game.
   */
  outOfTurn({ type }: Received): void {
    if (this.odd.has(type)) return;
    this.odd.add(type);
    reportOutOfTurn(type, { role: this.role, state: this.game.state, mode: this.game.mode });
  }

  /** In the picker or on the result screen, where the next match is agreed on. */
  get betweenMatches(): boolean {
    return this.game.state === 'menu' || this.game.state === 'over';
  }

  /** Act on a message from the other browser. */
  take(msg: Received): void {
    if (!KEEPS_PICKER_AS_IS.includes(msg.type)) this.showPendingView();
    if (this.isOver) return; // as in playWith
    if (this.melee?.receive(this.link, msg)) return;
    if (!this.melee && this.hostTicks?.receive(msg)) return;
    const them = otherPlayer(this.me); // (acting on it may change our seat)
    switch (msg.type) {
      case 'hello':
        this.helloCame(msg);
        break;
      case 'tweaks':
        this.tweaksCame(msg);
        break;
      case 'watchers':
        this.watchersCame(msg);
        break;
      case 'view':
        if (!this.isHost) this.viewCame(msg);
        break;
      case 'match':
        if (this.mayBeSentMatch) this.watchMatch(msg);
        else this.outOfTurn(msg);
        break;
      case 'lost':
        if (this.watching) this.guestLostCame(msg);
        break;
      case 'ping':
        if (isNum(msg.ts)) this.link.send({ type: 'pong', ts: msg.ts });
        break;
      case 'pong':
        if (isNum(msg.ts) && this.pings.delete(msg.ts)) this.measured(performance.now() - msg.ts);
        else this.outOfTurn(msg); // no ping of ours
        break;
      case 'duel':
      case 'choose':
      case 'fight':
      case 'sent':
        this.gauntlet.receive(msg);
        break;
      case 'seat':
        this.seatCame(msg);
        break;
      case 'away':
        this.awayCame(msg, them);
        break;
      case 'covered':
        if (this.inMelee && !this.isHost) this.setCovered(playerNumber(Number(msg.who)), msg.covered, msg.news);
        else this.outOfTurn(msg);
        break;
      case 'name':
        this.nameCame(msg, them);
        break;
      case 'over':
        if (!this.isHost && !this.inParts) this.hostEnded(msg);
        break;
      case 'bye':
        this.byeCame(msg);
        break;
      default:
        this.takeChoiceOrStart(msg, them);
    }
  }

  /** Act on what the other side (`them`) chose for the next match, or start it. */
  private takeChoiceOrStart(msg: Received, them: PlayerNumber): void {
    switch (msg.type) {
      case 'pick':
        this.pickCame(msg, them);
        break;
      case 'start':
        this.startCame(msg);
        break;
      case 'mode':
        this.modeCame(msg, them);
        break;
      case 'ask-mode':
        this.askedForMode(msg);
        break;
      case 'arena':
        this.arenaCame(msg, them);
        break;
    }
  }

  /** The other side says with which version and config it plays. Once that is ours, they can play with us. */
  private helloCame(msg: Came<'hello'>): void {
    const g = this.game;
    if (this.isHost) this.guestConfig = typeof msg.config === 'string' ? msg.config : '';
    else g.onlineLog.isIn(msg.room);
    if (msg.v !== PROTOCOL_VERSION) {
      this.versionsDiffer(PROTOCOL_VERSION, msg.v, msg.release, isNum(msg.v) && msg.v >= REOPENS_SINCE);
      return;
    }
    if (otherRelease(g.release, msg.release)) {
      if (!this.mixed && !this.awaitsMatch && this.lostGuest !== 'back') {
        this.releasesDiffer(msg.release);
        return;
      }
      this.mixed = msg.release;
    } else this.mixed = null; // (they may be back once more, with a copy like ours)
    if (msg.config !== this.configHash) {
      // Different config: the host sends its tweaks and the guest plays with them for this session.
      // (A guest that has just loaded tweaks we have changed since was sent the newer ones as we saved them.)
      if (this.isHost) this.sendTweaks(this.link);
      return;
    }
    this.settled = true;
    if (this.asWatcher) this.link.send({ type: 'watch' });
    // Host: our pick again. The guest checked the one before by the config it had then, which may
    // not know our ship or may cost our team differently.
    if (this.melee) this.melee.arrived(this.link);
    else if (this.isHost && this.betweenMatches) this.sendPick();
    if (this.lostGuest === 'back') this.sendGame();
  }

  /** Guest or spectator: the host's tweaks, which it changes only in the picker. (A spectator behind it is there too by now: showPendingView, in `take`.) */
  private tweaksCame(msg: Came<'tweaks'>): void {
    if (this.isHost || !this.betweenMatches) this.outOfTurn(msg);
    else this.useHostTweaks(msg);
  }

  private watchersCame({ n }: Came<'watchers'>): void {
    if (this.isHost || !isInt(n) || n < 0) return;
    this.watchers = n;
    this.game.render();
  }

  /** The host shows its match to whoever watches, to the players of a melee, and to a guest who was lost from it and is back. */
  private get mayBeSentMatch(): boolean {
    return (
      this.watching ||
      (this.inMelee && !this.isHost) ||
      (this.awaitsMatch && this.settled && this.game.state === 'menu')
    );
  }

  /** Spectator: the host's match waits for a guest who was lost, goes on without them, or has them back. */
  private guestLostCame({ lost, covered }: Came<'lost'>): void {
    const g = this.game;
    if (lost === false && covered !== true && g.state === 'playing') this.resumed = true;
    this.gauntlet.setCovered(covered === true && !!g.coop.run);
    this.guestLost = lost === true;
    g.render();
  }

  /** The other player has picked something, or is ready, or no longer. */
  private pickCame(msg: Came<'pick'>, them: PlayerNumber): void {
    const g = this.game;
    // A pick sent before the latest start belongs to the match that has begun since: its "ready" is spent.
    if (this.watching || msg.round !== this.matches) return;
    if (!this.hostMovedOn()) return;
    const pick = g.picks[them],
      { ship } = checkPick(g, msg, pick);
    // If their pick changed after I readied, I haven't seen what I'd be playing against: unready.
    const changed = ship !== pick.ship,
      wasReady = pick.ready;
    Object.assign(pick, { ship, ready: !!msg.ready && this.isForThisGame(msg) });
    this.noteReady(wasReady);
    this.themInPicker = msg.menu === true;
    const mine = g.picks[this.me];
    if (changed && mine.ready) {
      mine.ready = false;
      this.sendPick();
    }
    g.render();
    this.syncView();
    this.maybeStart();
  }

  /**
   * Whether the other player saw the match that would come now as they said that they are ready. A "ready" from before the guest had
   * our latest tweaks (the host knows: guestConfig), or given at another arena or in the other mode, was for another game.
   */
  private isForThisGame({ arena, mode }: Came<'pick'>): boolean {
    return (
      (this.me === PLAYER_2 || this.guestConfig === this.configHash) &&
      sameArena(this.game.arena, arena) &&
      mode === this.game.mode
    );
  }

  /** Guest: the host starts a match. */
  private startCame(msg: Came<'start'>): void {
    // It does so only once we are ready for one, never while we play. Nor under another config than ours: it waits until we
    // have said that we have its own.
    if (this.me !== PLAYER_2 || !this.betweenMatches || msg.config !== this.configHash) {
      this.outOfTurn(msg);
      return;
    }
    const start = checkStart(this.game, msg);
    if (!start) return;
    this.noteMatch(start);
    this.beginMatch(start);
  }

  /** The other player changed the mode, or the host says which it is. */
  private modeCame({ mode, n }: Came<'mode'>, them: PlayerNumber): void {
    const g = this.game;
    if (this.watching && (this.asWatcher || !this.inMelee)) return; // (whoever joined first may have had no seat in a melee, but plays again now)
    if (!this.hostMovedOn()) return; // or we would miss the mode
    if (!this.settingCounts('mode', n) || !this.betweenMatches || mode === 'melee') return; // (a melee comes with its 'view')
    if (this.inMelee) {
      if (!this.isHost && isMode(mode)) this.leaveMelee(mode);
      return;
    }
    this.takeSetting('mode', them, () => g.setMode(mode, { fromNet: true }));
  }

  /** ...or the arena. */
  private arenaCame({ arena, n }: Came<'arena'>, them: PlayerNumber): void {
    const g = this.game;
    if (this.watching) return;
    if (!this.hostMovedOn()) return; // or we would miss it
    if (!this.settingCounts('arena', n) || !this.betweenMatches) return;
    this.takeSetting('arena', them, () => g.setArena(arena, { fromNet: true }));
  }

  /** The other player's mode or arena is ours too from now on: `change` makes it so. */
  private takeSetting(what: 'mode' | 'arena', them: number, change: () => void): void {
    const g = this.game,
      before = g[what],
      wasReady = g.picks[them].ready;
    change();
    this.noteReady(wasReady);
    if (!this.isHost && g[what] === before) return;
    // Host: say it back, changed or not: the guest may have passed over our last word on it, or be off it
    // again (it changed just as we started a match, which put it back).
    if (this.isHost) this.sendSetting(what);
    // Our "ready" (cleared, if it changed) was for what was before: let the other side know.
    this.sendPick();
  }

  /** Host: the guest wants a melee. (In one: MeleeRoom.receive. One that asks for a mode for two came after the host had left the melee.) */
  private askedForMode(msg: Came<'ask-mode'>): void {
    const g = this.game;
    if (!this.isHost) {
      this.outOfTurn(msg);
      return;
    }
    if (!this.betweenMatches || msg.mode !== 'melee') return;
    const sides = MELEE_SIDES.find((s) => s === msg.sides);
    if (sides) g.pickSides(sides);
    else g.setMode('melee');
  }

  /** Spectator: the host says whether we may have the free seat. */
  private seatCame(msg: Came<'seat'>): void {
    const free = msg.free === true;
    // (Unasked, it is for one who came to play; a no answers only a question.)
    if (!this.watching || (!free && !this.askedForSeat)) {
      this.outOfTurn(msg);
      return;
    }
    if (free) {
      this.takeSeat();
      return;
    }
    this.askedForSeat = false;
    this.game.toast('Someone else is already taking that place.');
  }

  /** A player's page is out of sight, or back. Each speaks for themselves, and the host tells spectators of both. */
  private awayCame(msg: Came<'away'>, them: PlayerNumber): void {
    const { who, away } = msg;
    if (this.inMelee && !this.isHost) {
      if (who === HOST) this.setHostAway(away);
      return;
    }
    if (!isPlayer(who) || typeof away !== 'boolean' || (!this.watching && who !== them)) {
      this.outOfTurn(msg);
      return;
    }
    this.setAway(who, { away });
    // Their page asks for a pause with its last keys, but those can get lost, and it sends no more while out of sight.
    if (this.isHost && away) this.hostTicks?.guestLooksAway();
  }

  /** In a melee: the host looks elsewhere, or is back. Nobody flies for them: the match stands still. */
  private setHostAway(away: unknown): void {
    const [host] = this.game.seating.crowd;
    if (!host || typeof away !== 'boolean') return;
    this.away[0] = host.away = away;
    if (away) this.wentAway[0] = true;
    this.game.render();
  }

  /** What a player calls themselves. Each speaks for themselves, and the host tells spectators of both. */
  private nameCame(msg: Came<'name'>, them: PlayerNumber): void {
    const { who, name } = msg;
    if (isPlayer(who) && (this.watching || who === them)) this.setName(who, cleanName(name));
    else this.outOfTurn(msg);
  }

  /** The other side leaves. */
  private byeCame(msg: Came<'bye'>): void {
    const outdated = msg.outdated === true;
    if (!outdated) this.note('other-left', { reason: this.when(howTheyLeave(msg)) });
    if (this.mixed && outdated) this.releasesDiffer(this.mixed);
    else if (this.isHost) this.guestSaysBye(msg);
    else this.hostSaysBye(msg);
  }

  private guestSaysBye({ closing }: Came<'bye'>): void {
    const reason = `${this.opponent} left the game.`;
    if (closing === true)
      this.otherSideLost(reason); // perhaps a reload
    else this.loseGuestForGood(reason);
  }

  private hostSaysBye({ outdated, closing, stopped }: Came<'bye'>): void {
    if (this.watching && outdated === true)
      this.endHere('The host has to reload the page for the latest version of the game.', {
        ...this.mayReturn,
        rejoin: this.code,
      });
    else if (closing === true) {
      if (this.hostMovedOn())
        this.hostLost(`${this.watching ? 'The host' : this.opponent}'s page closed.`, { closed: true });
    } else if (this.me === PLAYER_2 && stopped === true)
      this.endHere('The host stopped waiting for you. Join again with the same code to play on.', this.mayReturn);
    else this.endHere(this.watching ? 'The host left, so the game is over.' : `${this.opponent} left the game.`);
  }

  /**
   * Guest or spectator: load the game with the host's tweaks (on top of the game's own files) and play
   * with that, on joining or whenever the host changes them. Then say so, and go to the picker.
   */
  useHostTweaks({ files: sent, configVersion, config, n: number }: Came<'tweaks'>): void {
    const changed = this.settled, // the host changed them after we joined
      loaded = this.loadTweaks(sent, configVersion),
      hash = loaded ? configHash(loaded.config) : '';
    this.tweaksLoaded = isInt(number) ? number : 0;
    if (this.mixed && hash !== config)
      this.endMixed(); // that is why
    else if (!loaded) this.leaveOverTweaks('tweaks');
    else if (hash === config) this.playWith(loaded.config, hash, loaded.files, changed);
    else this.leaveOverTweaks('config');
  }

  /** Guest or spectator: the game's own files with these tweaks of the host's on top, or null if they can't be used. */
  private loadTweaks(sent: unknown, configVersion: unknown): { config: Config; files: TweakFiles } | null {
    const g = this.game;
    try {
      // Treat the host's tweaks like an imported file: checked shape, then loaded through the
      // same checks as any config (loadConfig). They are only kept in memory, never saved.
      const checked = checkTweakFiles(sent);
      // A host on an older build may send tweaks in an older format: update them the same way saved ones are.
      const { files, newer, older } = migrateTweaks(checked, configVersion);
      if (newer) throw new Error('tweaks from a newer build');
      if (older) throw new Error('tweaks of no version, or too old a one');
      const readJson = tweakedReadJson(g.readJson, files);
      // Sound and connection settings stay our own (Game.useGameConfig), whatever the host has.
      const { sound, net } = g.config,
        own: Record<string, unknown> = { 'config/sound.json': sound, 'config/net.json': net };
      return { config: loadConfig((path) => own[path] ?? readJson(path)), files };
    } catch (err) {
      console.error(asReported(err)); // (Sentry keeps what the console says, to send with a report)
      return null;
    }
  }

  /** Guest or spectator: we can't play by the host's rules, as its tweaks can't be used, or something else in our config files differs. */
  private leaveOverTweaks(why: 'tweaks' | 'config'): void {
    const them = this.watching ? 'the host' : this.theirSide,
      reason =
        why === 'tweaks'
          ? `The host's config tweaks could not be used, so you left their game.`
          : `You and ${them} are running different versions of the game (or of its config files). Reload the page to join again. If that doesn't help, the host has to reload it too, and host again.`;
    reportJoinFailure(this.role, new JoinError('hello', why, reason));
    this.note('connecting-failed', { reason: `hello-${why}` });
    this.game.leaveOnline({ reason, reload: why === 'config', ...this.mayReturn });
  }

  /** Guest or spectator: switch to the host's config, with these of its tweaks, and say so. `changed`: we were already playing with an earlier one. */
  playWith(config: Config, hash: string, files: TweakFiles, changed: boolean): void {
    const g = this.game;
    this.hostTweaks = countFightFiles(files) || Number(tweaksMissions(files));
    g.useGameConfig({ ...config, tweaks: countFightFiles(files) });
    this.configHash = hash;
    this.settled = true;
    this.sayHello(); // before our pick (showMenu), so the host counts it
    g.showMenu();
    if (this.isOver) return; // its demo fight could not be played, so we left
    if (this.asWatcher) this.link.send({ type: 'watch' });
    if (changed) g.toast('The host changed the config tweaks.');
  }

  // ------------------------------------------------------------ spectator

  /** Spectator: the host's picker changed. Drawn at once, or a moment later if one was only just drawn. */
  viewCame(msg: Came<'view'>): void {
    this.newestView = msg;
    if (this.viewTimer) return;
    this.showPendingView();
    this.viewTimer = setTimeout(() => {
      this.viewTimer = undefined;
      this.playable(() => this.showPendingView());
    }, VIEW_MS);
  }

  showPendingView(): void {
    const msg = this.newestView;
    this.newestView = null;
    if (msg && !this.isOver) this.showView(msg);
  }

  /** Spectator: the host's picker. Only shown, so it is checked only enough to draw. */
  showView(msg: Came<'view'>): void {
    const g = this.game;
    if (msg.mode === 'melee') {
      this.showMelee(msg);
      return;
    }
    if (!Array.isArray(msg.picks) || msg.picks.length !== 2 || !isMode(msg.mode) || (!this.watching && !this.inMelee))
      return;
    if (!this.watching && g.state === 'over') {
      // our result can't stay: it is of a match we have a seat in
      g.showMenu();
      if (this.isOver) return; // as in playWith
      g.toast('Another player went back to a mode for two, so you watch.');
    }
    this.me = SPECTATOR; // (we may have had a seat in a melee until now)
    if (this.inMelee) this.meleeOver();
    // The host went back to the picker (after a match; the host is never in it during one).
    if (msg.menu === true && g.state !== 'menu') g.showMenu();
    if (this.isOver) return; // as in playWith
    this.hostWaits(msg.waiting === true);
    if (!this.betweenMatches) return;
    g.setMode(msg.mode, { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    msg.picks.forEach((sent: unknown, i) =>
      this.showPick(playerNumber(i), (sent ?? {}) as SentPick & { ready?: unknown }),
    );
    g.render();
  }

  /** Spectator: whether the host waits for someone to take the other player's seat. */
  private hostWaits(waiting: boolean): void {
    const g = this.game;
    if (waiting && !this.waiting && this.viewed && g.state !== 'over')
      g.toast('The other player left. The host is waiting for someone else to join.');
    if (this.waiting && !waiting) g.tally = NO_TALLY; // someone took the seat: the host counts from nothing too
    this.waiting = waiting;
    this.viewed = true;
    this.guestLost = false;
    if (waiting) {
      this.away[1] = this.samePlayers = false;
      this.names[1] = '';
    } // whoever comes next is another
  }

  /** Spectator: what player i has picked, and whether they are ready. */
  private showPick(i: PlayerNumber, sent: SentPick & { ready?: unknown }): void {
    const pick = this.game.picks[i],
      { ship } = checkPick(this.game, sent, pick);
    Object.assign(pick, { ship, ready: sent.ready === true });
  }

  /** Guest: we have just been given this seat. */
  sayWhoWeAre(): void {
    this.away[this.me] = this.game.hidden;
    this.picksBefore = this.picksSaid;
    this.link.send({ type: 'name', who: this.me, name: this.game.myName });
    this.link.send({ type: 'away', who: this.me, away: this.game.hidden });
  }

  /** Guest or spectator: the host is back in another mode, which is for two. */
  meleeOver(): void {
    this.game.seating.crowd = [];
    this.names.length = 2;
    this.away = [!!this.away[0], false];
  }

  /** ...and whoever joined first plays it, whichever seat they had. */
  leaveMelee(mode: Mode): void {
    const g = this.game;
    this.me = PLAYER_2;
    this.meleeOver();
    this.names[1] = g.myName;
    g.setMode(mode, { fromNet: true });
    this.sayWhoWeAre();
    this.sendPick();
  }

  /**
   * Guest or spectator: the host's picker in a melee, with everyone's seat, ours too. Our own pick is ours to say, but for what
   * the team may cost.
   */
  showMelee(msg: Came<'view'>): void {
    const g = this.game,
      view = checkMeleeView(g, msg);
    if (!view) return;
    const { you, round } = view;
    if (msg.menu === true) {
      if (!this.hostMovedOn()) return; // the host sends no more of the match
      if (you < 0 && g.state !== 'menu') g.showMenu();
      if (this.isOver) return;
    }
    if (!this.betweenMatches) {
      this.nextView = msg;
      return;
    } // once we have seen the match to its end
    this.nextView = null;
    this.waiting = this.guestLost = false;
    const mine = this.inMelee && !this.watching ? g.seating.crowd[this.me] : undefined;
    if (!this.inMelee) g.seating.crowd = [];
    g.setMode('melee', { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    this.matches = round;
    this.moveToSeat(view, mine);
    const changed = this.takePicks(view, mine);
    this.takeTeams(view);
    this.names = seatNames(g.seating.crowd);
    if (you >= 0 && !mine) this.justSeated();
    if (changed) this.sendPick();
    g.render();
  }

  /** Sit where the host's picker puts us. `mine`: the pick of the seat we had, if we had one. */
  private moveToSeat({ you, picks }: MeleeView, mine: PlayerPick | undefined): void {
    const away = mine ? !!this.away[this.me] : this.game.hidden; // (what we last said of ourselves: just seated, we say it below)
    this.me = you;
    this.away = [picks[0].away === true];
    if (you >= 0) this.away[you] = away;
  }

  /** Everyone's picks in a melee, as the host has them. `mine`: our own, if we had a seat already. Returns whether that is another now. */
  private takePicks({ picks, you, heard }: MeleeView, mine: PlayerPick | undefined): boolean {
    const g = this.game;
    let changed = false;
    g.seating.crowd = picks.map((sent, i) => {
      const old = g.seating.crowd[i] ?? g.seating.newcomer('human'),
        checked = checkPick(g, sent, old);
      if (i !== you || !mine) return shownPick(sent, old, checked);
      changed = this.keepMyPick(mine, sent, checked, heard);
      return mine;
    });
    return changed;
  }

  /** Our own pick stays as it is, but for what the host has changed about it since it `heard` of our last. Returns whether we have to pick again, for another budget. */
  private keepMyPick(mine: PlayerPick, sent: SentView, { budget, team }: CheckedPick, heard: number): boolean {
    const g = this.game;
    mine.name = g.myName;
    mine.away = this.away[this.me];
    if (budget !== mine.budget) {
      mine.budget = budget;
      mine.ready = false;
      g.seating.rerollPick(mine);
      return true;
    }
    // Nothing of ours is on its way, so the host may have taken "ready" back, or drawn another team, for something that has passed again.
    if (heard === this.picksSaid || this.picksBefore === this.picksSaid) {
      mine.ready = sent.ready === true;
      if (team && String(team) !== String(mine.team)) mine.team = team;
    }
    return false;
  }

  /** Who is on which side of the melee, with which ships, and what it is about. */
  private takeTeams({ sides, fleets, mission, goal }: MeleeView): void {
    const { seating } = this.game;
    seating.crowd.forEach((p, i) => {
      p.side = sides?.[i];
    });
    seating.sides = sidesOf({ hasMission: !!mission, twoTeams: !!fleets });
    if (mission) seating.mission = mission;
    else if (fleets) seating.goal = goal;
    seating.fleets = fleets ?? [];
  }

  /** The host has given us a seat in the melee. */
  private justSeated(): void {
    const g = this.game;
    if (this.link.token) g.lobby.seated(this.code, this.link.token);
    this.sayWhoWeAre();
    g.notify('You have a seat');
  }

  /** Spectator, or a guest who was lost and is back, or a host whose page reloaded (restore): a match is running. Build it the way the players did, then go on from where the host is. */
  watchMatch(msg: Came<'match'>): void {
    const g = this.game,
      sent = this.checkSentMatch(msg);
    if (!sent) return;
    const { n, s, ended } = sent;
    this.takeSeatAsSent(sent);
    this.beginSentMatch(sent);
    if (n > 0 && !this.loadHostsWorld(s, 'load-match')) return;
    if (n > 0) g.usage?.cameLate();
    this.hostTicks!.startAt(n, msg.p === true, msg.by, msg.goes);
    this.ahead?.startAgain();
    if (ended) g.startsIn = -Infinity;
    else this.showCountdown();
    g.render();
  }

  /** What another browser sent of a running match, or null if it makes no sense here. */
  private checkSentMatch(msg: Came<'match'>): SentMatch | null {
    const { n, s, round, you } = msg,
      sent = msg.start as Came<'start'> | null,
      start = sent && typeof sent === 'object' ? checkStart(this.game, sent) : null;
    if (!start) return null;
    const melee = start.mode === 'melee',
      back = !this.watching && !melee;
    if (melee && !isInt(round)) return null;
    if (melee && !this.isHost /* (nobody tells the host of its seat) */ && !maySitAt(you, start)) return null;
    if (back && (!isInt(round) || round < 1)) return null;
    const tally = unpackTally(msg.tally, contendersOf(start));
    if (!tally || !isTickCount(n) || !Array.isArray(msg.duels)) return null;
    if (n > 0 && (!s || typeof s !== 'object')) return null; // under way, but not how it stands
    const fought = start.mode === 'gauntlet' ? this.gauntlet.checkSent(start, msg.duels, msg.taken) : { results: [] };
    if (!fought) return null;
    return {
      start,
      n,
      s,
      round: round as number,
      you: playerNumber(you as number),
      tally,
      ...fought,
      ended: msg.ended === true,
      back,
      again: melee && this.matches === round && this.game.state === 'playing',
    };
  }

  /** Our seat in a melee that is on may be another than we knew. (They let us in to watch, before they noticed that we had been lost.) */
  private takeSeatAsSent({ start, you }: SentMatch): void {
    if (start.mode !== 'melee' || this.isHost || this.me === you) return;
    this.me = you;
    if (!this.watching) this.sayWhoWeAre();
  }

  /** The match that the host has sent is on here too, though the world is still as it was when the fight began. */
  private beginSentMatch({ start, n, round, tally, results, run, ended, back, again }: SentMatch): void {
    const melee = start.mode === 'melee',
      ours = this.isHost;
    // (Seats are given between matches: who has one in the middle of this melee has been in it before, perhaps on another page.)
    if ((!ended || back) && (!ours || melee)) this.noteMatch(start, back || again || n > 0 || results.length > 0); // (a duel's host waits for the guest first: sendGame)
    this.beginMatch(start, results, {
      ended,
      back: back || again || ours || (melee && !this.watching && n > 0),
      tally,
      run,
    });
    if (melee || back) this.matches = round;
    if (back) this.resumed = !ended;
  }

  /** The world as the host has sent it takes the place of ours: of a match under way, or as a match ended. If it can't be loaded, we leave the game. Returns whether it could. */
  private loadHostsWorld(sent: unknown, kind: 'load-match' | 'load-ending'): boolean {
    const g = this.game,
      state = sent as Parameters<typeof loadWorld>[1];
    try {
      if (kind === 'load-ending') g.recording?.hostEnding(state);
      loadWorld(g.world!, state);
      return true;
    } catch (err) {
      if (this.isHost) throw err; // (our own, from before a reload: MatchFlow.reopenOnline goes on without it)
      console.error(err);
      this.reportBadWorld(err, kind);
      const what = kind === 'load-match' ? 'the match' : 'the end of the match';
      g.leaveOnline({ reason: `Could not load ${what} from the host.`, ...this.mayReturn });
      return false;
    }
  }

  /** Spectator: play in the place of the player who left, if nobody was quicker. */
  askForSeat(): void {
    if (this.askedForSeat) return; // the answer is on its way
    this.askedForSeat = true;
    this.link.send({ type: 'sit' });
  }

  /** Spectator: the free seat is ours. Join again, as a newcomer. */
  takeSeat(): void {
    const g = this.game;
    this.note('left', { reason: 'to-take-a-seat' });
    g.leaveOnline({ ...this.mayReturn });
    g.lobby.open(this.code);
    if (!this.askedForSeat) g.toast('The other player left, so you are joining to play.');
  }

  /** The picker keys: either set of keys drives this player's own column. Returns whether anything changed. */
  menuKeys(pick: PlayerPick): boolean {
    const g = this.game,
      keys = g.keys;
    let changed = false;
    for (const k of g.config.controls.players) {
      const coop = g.coop.isPicked;
      changed = (coop ? g.coop.pickKeys(pick, k) : g.pickKeys(pick, k)) || changed;
      if (!keys.consume(k.secondary)) continue; // (no human/computer switch online)
      if (g.seating.inTeams) g.seating.switchSide(this.me);
      else if (coop) g.coop.setToday(!g.coop.today);
    }
    return changed;
  }

  /** Tell the other side which version and config we play with. */
  sayHello(): void {
    this.link.send({
      type: 'hello',
      v: PROTOCOL_VERSION,
      release: this.game.release,
      config: this.configHash,
      n: this.tweaksLoaded,
      ...this.roomId,
    });
  }

  /** Host: what the reports call our room, for the others' hello. */
  private get roomId(): { room?: string } {
    const { room } = this.game.onlineLog;
    return this.isHost && room ? { room } : {};
  }

  /** This player changed the mode or the arena in the menu: tell the other side, and that we are no longer ready. */
  settingChanged(what: 'mode' | 'arena'): void {
    if (this.isHost && this.inMelee !== !!this.melee) {
      this.meleeChanged();
      return;
    }
    if (this.melee) {
      this.syncView();
      return;
    }
    if (this.me === PLAYER_2) this.guestChanges[what]++;
    this.sendSetting(what);
    this.sendPick();
  }

  /** Player, but for the host: this mode is a melee, or the one now is. Nothing changes here until the host has changed it. */
  askMode(mode: Mode, melee: { sides?: MeleeSides; mission?: MissionChoice; goal?: GoalChoice } = {}): void {
    if (isOnlineMode(mode)) this.link.send({ type: 'ask-mode', mode, ...melee });
  }

  /** ...nor of our team's ships, or of who is in it. */
  askFleet(what: 'draw' | 'keep' | 'switch', at?: number, on?: boolean): void {
    this.link.send({
      type: 'ask-fleet',
      what,
      team: this.game.seating.fleetOf(this.me).team,
      ...(at !== undefined && { at, on }),
    });
  }

  sendSetting(what: 'mode' | 'arena'): void {
    const g = this.game,
      n = this.guestChanges[what];
    this.link.send(what === 'mode' ? { type: 'mode', mode: matchMode(g), n } : { type: 'arena', arena: g.arena, n });
  }

  /**
   * The other side's mode or arena came, with this count of the guest's changes. The host takes the
   * guest's whenever it comes. The guest takes the host's only if the host had the guest's latest by then:
   * otherwise that one is about to replace it.
   */
  settingCounts(what: 'mode' | 'arena', n: unknown): boolean {
    const count = isInt(n) ? n : 0;
    if (!this.isHost) return count >= this.guestChanges[what];
    this.guestChanges[what] = count;
    return true;
  }

  /** Tell the other side what this player has picked. */
  sendPick(): void {
    if (this.watching) return;
    const p = this.game.picks[this.me];
    if (this.melee || !p) {
      this.syncView();
      return;
    } // (no pick yet: a melee that has yet to seat us)
    if (this.inMelee) this.picksSaid++;
    const { seating } = this.game,
      { inTeams } = seating,
      { budget, team } = seating.fleetOf(this.me);
    this.link.send({
      type: 'pick',
      ship: p.ship,
      ready: !!p.ready,
      round: this.matches,
      mode: matchMode(this.game),
      arena: this.game.arena,
      menu: this.game.state === 'menu',
      ...(this.inMelee && {
        budget,
        team,
        n: this.picksSaid,
        ...(inTeams && { terms: this.game.seating.teamTerms(p.side!) }),
      }),
    });
    this.syncView();
  }

  /** Host: show spectators the picker as it is now. */
  syncView(): void {
    if (this.melee) this.melee.tell();
    else if (this.isHost && this.spectators.length) this.broadcast(this.view());
  }

  /** Fight / Rematch / Enter online: this player is ready. */
  setReady(): void {
    if (this.watching || !this.game.picked.mayStart()) return;
    this.game.picks[this.me].ready = true;
    this.sendPick();
    this.game.render();
    this.maybeStart();
  }

  /** What this player was ready for is not what would come now. */
  unready(): void {
    if (this.watching || !this.game.picks[this.me].ready) return;
    this.game.picks[this.me].ready = false;
    this.sendPick();
    this.game.render();
  }

  /** A round trip to the other side took `ms`. */
  measured(ms: number): void {
    const net = this.game.config.net;
    this.rtt = ms;
    this.rtts.push(ms);
    const g = this.game,
      hostTicks = this.hostTicks;
    if (hostTicks && g.state === 'playing' && !hostTicks.paused) g.matchStats?.net?.measured(ms, hostTicks.delayMs);
    const keep = Math.max(1, Math.ceil(this.tuning().delayWindowSeconds / net.pingSeconds));
    if (this.rtts.length > keep) this.rtts.splice(0, this.rtts.length - keep);
  }

  /** The settings the input delay follows: in a match, the host's (sent with the start); else our own. */
  tuning(): DelayTuning {
    return this.start?.tune ?? this.game.config.net;
  }

  /** An input delay of `ms`, in ticks. */
  ticksFor(ms: number): number {
    return Math.max(1, Math.min(MAX_DELAY_TICKS, Math.round(ms / 1000 / this.game.config.game.physics.timestep)));
  }

  /** Host: how long its own keys wait, in ticks: the least a guest's may, as nothing has to travel. */
  hostDelay(): number {
    const tune = this.tuning();
    return this.ticksFor(tune.adaptiveDelay ? tune.minInputDelayMs : this.game.config.net.inputDelayMs);
  }

  /**
   * Host: the input delay to start the guest with, in ticks, enough for the slowest round trip
   * in the last delayWindowSeconds but one (a single late answer is more often a long
   * frame here or there, compiling shaders say, than the network). Fixed at
   * net.inputDelayMs when adaptiveDelay is off, or before the first ping comes back.
   */
  guestDelay(): number {
    const g = this.game,
      tune = this.tuning();
    if (!tune.adaptiveDelay || !this.rtts.length) return this.ticksFor(g.config.net.inputDelayMs);
    const slowest = this.rtts.slice().sort((a, b) => b - a);
    return inputDelayFor(slowest[Math.min(1, slowest.length - 1)], tune, g.config.game.physics.timestep);
  }

  /** Guest: set the input delay by how our keys have fared lately. (Over all the match: the next fight of a gauntlet goes on from there.) */
  tuneDelay(hostTicks: HostTicks): void {
    const tune = this.tuning(),
      { dt } = hostTicks.world,
      { needed } = this.pace.timing;
    if (tune.adaptiveDelay && needed !== null) hostTicks.retune(delayTicksFor((needed - 0.25) * dt * 1000, tune, dt)); // (a hair late is not late)
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStart(): void {
    const g = this.game;
    if (this.mixed && !this.melee && g.picks[this.me].ready && !this.awaitsMatch) {
      // there won't be another until one of us reloads
      this.endMixed();
      return;
    }
    if (!this.isHost || !this.allReady) return;
    if (g.overlay === 'tweaks') return; // the host is changing the config (see Game.openEditor)
    if (!g.picked.mayStart()) {
      this.unready(); // (today's run has ended since)
      return;
    }
    const start = this.newStart();
    this.noteMatch(start);
    if (!this.melee) this.link.send({ type: 'start', ...start, config: this.configHash });
    this.playable(() => this.beginMatch(start));
  }

  /** Host: everyone who plays is ready, with our config. */
  private get allReady(): boolean {
    if (this.melee) return this.melee.allReady;
    return this.game.picks.every((p) => p.ready) && this.guestConfig === this.configHash;
  }

  /** Host: a match of what everyone has picked. */
  private newStart(): StartInfo {
    const g = this.game,
      { net, campaign, game } = g.config,
      { inTeams, inMission, crowd, fleets, mission, goal } = g.seating,
      { timestep } = game.physics,
      sides = inTeams ? crowd.map((p) => p.side!) : undefined,
      daily = g.coop.today ? g.coop.daily.run : null;
    return {
      seed: crypto.getRandomValues(new Uint32Array(1))[0],
      mode: matchMode(g),
      ships: this.shipsToStart(sides, daily),
      teams: this.melee && (sides ? fleets.map((f) => f.team) : crowd.map((p) => p.team)),
      arena: g.arena,
      delayTicks: this.guestDelay(),
      tune: pickTuning(net),
      hashEvery: Math.max(1, withinStart(Math.round(net.hashCheckSeconds / timestep))),
      countdown: withinStart(Math.floor(campaign.countdown / timestep)),
      ...(this.melee && { pilots: this.melee.pilotInfo }),
      ...(sides && (inMission ? { mission } : { sides, goal })),
      ...(g.mode === 'gauntlet' && { at: Date.now() }),
      ...(daily && { daily }),
    };
  }

  /** Host: the ship that each player of the next match starts with. `sides`: of a melee between teams. `daily`: today's run, if it is that. */
  private shipsToStart(sides: Side[] | undefined, daily: DayRun | null): string[] {
    const g = this.game,
      { fleets, crowd } = g.seating;
    if (sides)
      return starters(
        fleets.map((f) => f.team),
        sides,
      );
    if (this.melee) return crowd.map((p) => p.team[0]);
    return daily ? [daily.ship, daily.partner!] : g.resolveShips(); // the host draws Random picks for both
  }

  /** Start a match on this screen; `results` are fights of it already over (a spectator arriving in the middle of a gauntlet), `ended` says that this one has been too, `back` that we go on with one we were lost from, `tally` is the running score before it, if not our own count, and `run` is a gauntlet that has come as far as `results` (and `gauntlet.taken`). */
  beginMatch(
    start: StartInfo,
    results: DuelResult[] = [],
    {
      ended = false,
      back = false,
      tally = this.game.tally,
      run,
    }: { ended?: boolean; back?: boolean; tally?: Tally; run?: CoopRun } = {},
  ): void {
    const { seed, mode, ships } = start;
    const g = this.game;
    g.arena = start.arena; // the host's, for this match
    this.flies = this.me;
    if (mode === 'melee') {
      this.beginMelee(start, back, tally);
      return;
    }
    this.seatPair(start);
    this.matches++;
    this.pace.newMatch();
    this.tallyBefore = g.tally = forThese(tally, contendersOf(start));
    this.final = null;
    this.start = start;
    this.samePlayers = true;
    this.gauntlet.covered = false;
    this.results = results.slice();
    g.mode = mode === 'gauntlet' ? mode : 'duel';
    g.enter(null);
    g.enter(g.picked);
    this.themInPicker = false;
    if (!results.length && !ended && !back) g.trackMatch();
    this.terms = this.termsNow();
    if (mode === 'gauntlet') {
      this.gauntlet.begin(start, run, back);
      return;
    }
    g.newWorld(
      ships.map((id, i) => ({ ship: g.ship(id), human: true, name: this.names[i] })),
      seed,
    );
    this.beginHostTicks(back);
  }

  /** Both of a match for two are people, in the ships that it begins with. */
  private seatPair({ ships, daily }: StartInfo): void {
    const { picks } = this.game;
    ships.forEach((id, i) => {
      if (picks[i].ship !== RANDOM_SHIP && !daily) picks[i].ship = id; // (nobody picked the day's)
      picks[i].human = true;
    });
    for (const p of picks) p.ready = false;
  }

  /** ...a melee: every player's whole team in one fight, ship after ship. `again`: we have been in it before. */
  beginMelee(start: StartInfo, again: boolean, tally: Tally): void {
    const g = this.game,
      { teams, mission, goal } = start,
      sides = mission ? start.pilots!.map(() => OURS) : start.sides;
    g.mode = 'melee';
    g.enter(g.melee);
    g.seating.sides = sidesOf({ hasMission: !!mission, twoTeams: !!sides });
    if (mission) g.seating.mission = mission;
    else if (sides) g.seating.goal = goal ?? LAST_TEAM;
    this.seatPilots(start, sides);
    this.matches++;
    this.pace.newMatch();
    this.final = this.nextView = null;
    this.start = start;
    this.names = seatNames(g.seating.crowd);
    this.samePlayers = false;
    this.results = [];
    this.terms = this.termsNow();
    if (!again) g.trackMatch();
    g.melee.newFight(
      teams!,
      this.names.map((name, i) => ({ human: true, computer: !g.seating.crowd[i].human, name })),
      { sides, goal, mission, seed: start.seed },
    );
    g.fightCrowd = [...g.seating.crowd, ...g.melee.enemies];
    if (!mission) g.tally = this.meleeTally(tally, again);
    this.tallyBefore = mission ? NO_TALLY : g.tally; // (a mission has none, and leaves it as it was)
    this.beginHostTicks(again);
  }

  /** Everyone is in the seat, and with the team, that this melee begins with. `sides`: of one between teams. */
  private seatPilots({ teams, pilots }: StartInfo, sides: Side[] | undefined): void {
    const { seating } = this.game;
    seating.crowd = pilots!.map((pilot, i) => ({
      ...(seating.crowd[i] ?? seating.newcomer('human')),
      ...pilot,
      ...(sides ? { side: sides[i] } : { team: teams![i].slice() }),
      ready: false,
      lost: false,
    }));
    if (sides)
      seating.fleets = teams!.map((team, side) => ({
        ...(seating.fleets[side] ?? { budget: 0, extra: 0 }),
        team: team.slice(),
      }));
  }

  /** The running score that a melee begins with. The host knows whether they are the same as in the last one, and tells the others. */
  private meleeTally(tally: Tally, again: boolean): Tally {
    if (!this.melee) return tally;
    const who = this.game.melee.contenders()!;
    return again ? { ...tally, who } : forThese(tally, who);
  }

  /** `back`: we go on with a match we were lost from, so nothing is to be sent before HostTicks.startAt. */
  beginHostTicks(back = false): void {
    const g = this.game,
      world = g.world!,
      { recording } = g,
      { hashEvery, countdown } = this.start!;
    const hostTicks = new HostTicks({
      world,
      me: this.flies,
      delayTicks: this.firstDelay(),
      hashEvery,
      countdown,
      send: (m, to) => this.sendOfTicks(m, to),
      computers: this.computerShips(world),
    });
    this.hostTicks = hostTicks;
    if (this.isHost && g.coop.run) this.gauntlet.flyComputers(hostTicks, g.coop.run);
    if (this.isGuest) this.foresee(hostTicks);
    this.wentAway = [...this.away];
    hostTicks.onDiffer = (difference) => this.worldsDiffer(difference, recording);
    hostTicks.onPause = () => this.pausedOrWentOn(hostTicks);
    hostTicks.onTick = (t, ...keys) => this.tickPlayed(hostTicks, recording, t, keys);
    if (this.isHost) this.tellItBegins(hostTicks);
    this.pace.newFight();
    this.resumed = false;
    g.beginPlaying();
    if (!back && isPlayer(this.me) && (!this.inMelee || this.isHost) && this.away[this.me]) {
      hostTicks.pauseNow();
      this.flushFeed();
    } // it began while we were looking elsewhere
  }

  /** The input delay that this screen starts with, in ticks. */
  private firstDelay(): number {
    if (this.isHost) return this.hostDelay();
    // (Of a melee's players the host only knows how far the first is.)
    return this.inMelee && this.rtts.length ? this.guestDelay() : this.start!.delayTicks;
  }

  /** The ships that no player ever flies in this fight: in a gauntlet those of the other side, in a melee a mission's enemies. */
  private computerShips({ ships }: World): number[] {
    const { coop, seating } = this.game;
    if (coop.run) return ships.flatMap((s, i) => (s.side === THEIRS ? [i] : []));
    return this.inMelee ? ships.flatMap((_, i) => (i < seating.crowd.length ? [] : [i])) : [];
  }

  /** What HostTicks has to say: to the other side, or in a melee to player `to` or to everyone. */
  private sendOfTicks(msg: NetMessage, to?: PlayerNumber): void {
    const isHash = msg.type === 'hash'; // (spectators check their copy too, once they have played up to there)
    if (this.melee) {
      if (isHash) this.flushFeed();
      this.melee.send(msg, to);
      return;
    }
    this.tellOther(msg);
    if (!isHash) return;
    this.flushFeed();
    this.broadcast(msg);
  }

  /** Guest: show the match ahead of what the host has told us. */
  private foresee(hostTicks: HostTicks): void {
    const g = this.game,
      { game, seats, options } = g.setup!,
      { seed } = hostTicks.world;
    hostTicks.timing = this.pace.timing;
    this.ahead = new Foresight(hostTicks, new Fight(game, seats, { ...options, seed }), (ev, w) => g.happened(ev, w));
  }

  /** Our world is no longer the host's: a bug. */
  private worldsDiffer(difference: Difference, fight: Recording | null): void {
    if (this.differed?.match === this.matches) return; // (one report a match: what comes after may be of the same)
    this.differed = { fight, match: this.matches, difference };
    reportError(
      new Error("The world of an online match is no longer the same as the host's"),
      { where: 'online world' },
      'worlds-differ',
    );
  }

  /** The match was paused, or goes on, on this screen. */
  private pausedOrWentOn({ paused }: HostTicks): void {
    const g = this.game;
    leaveTrail(paused ? 'paused' : 'resumed');
    if (!paused) {
      this.wentAway = [...this.away];
      this.resumed = false;
      g.sidePage = null;
    } // (a guest may have it open already as their own pause arrives)
    g.pauseChoice = 0;
    g.holdSound();
    g.render();
  }

  /** Tick `t` is about to be played, with these inputs of every player. */
  private tickPlayed({ still, world }: HostTicks, recording: Recording | null, t: number, keys: number[]): void {
    const g = this.game;
    if (!still) {
      recording?.add(keys);
      if (this.isHost && !world.over) g.current?.played(keys.map(unpackInput));
      g.usage?.step();
    }
    if (!this.isHost || !this.watcherCount) return;
    if (!this.feed.length) this.feedStart = t;
    this.feed.push(...keys);
  }

  /** Host: everyone who watches, and the players of a melee, hear of the fight that begins. (The guest of another has the start, or the way to it.) */
  private tellItBegins(hostTicks: HostTicks): void {
    this.feed = [];
    if (this.melee) {
      this.melee.begin(hostTicks);
      return;
    }
    this.broadcast(this.matchMessage());
    if (this.gauntlet.covered) this.broadcast({ type: 'lost', lost: false, covered: true });
  }

  /** Where our world was first no longer the host's in this fight. */
  differsIn(fight: Recording | null): Difference | undefined {
    return this.differed && this.differed.fight === fight ? this.differed.difference : undefined;
  }

  /** To the other player, if they are there to play with (one who is on their way back gets the whole match: sendGame). */
  tellOther(msg: NetMessage): void {
    if (!this.lostGuest && !this.closed) this.link.send(msg);
  }

  /** Whether the match is paused, as this screen shows it: a guest's own pause is seen at once. */
  get paused(): boolean {
    return !!this.hostTicks && (this.ahead ?? this.hostTicks).paused;
  }
  /** And who paused it: 0 host, 1 guest, -1 nobody. */
  get pausedBy(): PlayerNumber {
    return this.hostTicks ? (this.ahead ?? this.hostTicks).pausedBy : NO_PLAYER;
  }

  /** Online: either set of keys flies your ship. */
  localInput(): Input {
    const keys = this.game.keys;
    const a = keys.player(0),
      b = keys.player(1);
    const both = {
      thrust: a.thrust || b.thrust,
      left: a.left || b.left,
      right: a.right || b.right,
      primary: a.primary || b.primary,
      secondary: a.secondary || b.secondary,
    };
    // The touch stick drives player 1's slot (Game.touchPlayer) but steers our own ship.
    if (this.watching) return both; // a spectator's input goes nowhere
    return this.game.humanInput(PLAYER_1, both, shipOf(this.flies), this.hostTicks?.queuedTurns(this.ahead?.tick) ?? 0);
  }

  /** Say on screen how long it is until the match moves. */
  private showCountdown(): void {
    const { goesAt, tick, paused } = this.ahead ?? this.hostTicks!;
    if (!paused) this.game.goesOnIn((goesAt - tick) * this.hostTicks!.world.dt);
  }

  /** Run the match for one frame: as many ticks as both players' inputs allow. */
  step(hostTicks: HostTicks, dt: number): void {
    const g = this.game,
      world = g.world!,
      { pace } = this,
      { waitingNoticeSeconds } = g.config.net;
    if (this.awaited) {
      // the match waits for the guest, wherever it stands
      this.stillFor = this.played = 0;
      pace.standStill(dt, waitingNoticeSeconds);
      return;
    }
    const missed = pace.begin(dt, world.dt, this.me, this.tuning().delayWindowSeconds);
    if (this.isGuest) this.tuneDelay(hostTicks);
    const from = hostTicks.tick;
    let waiting = false;
    const went = this.playable(() =>
      this.work.run(() => {
        waiting = this.playFrame(hostTicks, dt + missed);
      }),
    );
    if (!went) return;
    const steps = hostTicks.tick - from;
    this.showCountdown();
    pace.end(dt, world.dt, steps, hostTicks.backlog, waiting);
    hostTicks.flush();
    this.flushFeed();
    this.played = this.ahead ? this.ahead.played : steps * world.dt;
    this.noteStall(waiting && !steps, dt);
    this.melee?.waited(pace.stalled);
    // (What is missing of a melee's last ticks is not sent again once the host has begun another.)
    if (this.inMelee && this.final && pace.stalled > 1) {
      this.playable(() => this.reachFinal(true));
      return;
    }
    pace.showWait(dt, waitingNoticeSeconds);
    // Time that stands still is left out of the match stats (Game.frame).
    if (!hostTicks.still)
      g.matchStats?.net?.frame(dt * 1000, this.played * 1000, waiting, hostTicks.delayMs, hostTicks);
    this.endIfOver(hostTicks, world);
  }

  /** The ticks of one frame, and at a guest what it shows ahead of them, `dt` seconds further on. Returns whether a tick that is due has to wait (playDueTicks). */
  private playFrame(hostTicks: HostTicks, dt: number): boolean {
    this.ahead?.check(() => this.work.check()); // (what we know of the ticks to come may tell already)
    const waiting = this.playDueTicks(hostTicks);
    if (waiting && this.isGuest) this.scheduleWhileWaiting(hostTicks);
    this.ahead?.step(dt, () => this.work.check());
    if (this.ahead) hostTicks.world.drainEvents(); // (shown in the world that we draw)
    return waiting;
  }

  /** Returns whether there is one that can't be played yet: the host has still to say how it went, or hears nothing from its guest. */
  private playDueTicks(hostTicks: HostTicks): boolean {
    const { pace } = this,
      { dt } = hostTicks.world;
    for (let steps = 0; (pace.due(dt) || isBehind(hostTicks)) && steps < MOST_TICKS_A_FRAME; steps++) {
      pace.beforeTick(dt);
      if (!hostTicks.advance(this.localInput())) return true;
      pace.afterTick(dt);
      this.work.check();
    }
    return false;
  }

  /** The guest's own clock goes on while the host's word is late, and its keys with it, or the host would hear of none pressed meanwhile. */
  private scheduleWhileWaiting(hostTicks: HostTicks): void {
    for (let i = 1; i * hostTicks.world.dt <= this.game.acc; i++)
      hostTicks.scheduleNext(this.localInput(), hostTicks.tick + i);
  }

  /** A frame of `dt` seconds is over, in which the match stood `still` for want of the other player, or not. */
  private noteStall(still: boolean, dt: number): void {
    const long = this.longStalled;
    this.pace.stood(still, dt);
    this.checkFight(still, dt);
    if (!long && this.longStalled && this.gauntlet.mayCarryOn) this.game.dialogGrace = DIALOG_GRACE_SECONDS; // (it is offered unasked)
  }

  /** A frame of `dt` seconds is over, in which the fight stood `still` or not. Has it for too long, though everyone's page is there and in sight? */
  private checkFight(still: boolean, dt: number): void {
    this.stillFor = still && !this.somebodyIsAway ? this.stillFor + dt : 0; // (from when they are back: their first keys are still on their way)
    if (this.stillFor >= STUCK_SECONDS) this.noteStuck('fight');
    else if (!still && this.stuck === 'fight') this.noteStuck(null);
  }

  /** The other player is known to be lost, silent or looking elsewhere, so a fight that stands still is no fault of ours. */
  private get somebodyIsAway(): boolean {
    return (
      (!this.linkLost && this.quiet(this.link)) ||
      this.theirAway ||
      this.guestLost ||
      (this.watching && !this.inMelee && this.away[1])
    );
  }

  private endIfOver(hostTicks: HostTicks, world: Fight): void {
    if (this.inParts) {
      if (world.over && this.isHost) this.gauntlet.sendEnd(world);
      return;
    }
    // Duel: the host says how it ended. The others' worlds could be a hair off (a drift in the
    // last second, too late for a resync), and would show another winner or never end at all.
    if (!this.isHost) this.playable(() => this.reachFinal());
    else if (world.over) this.endMatch(hostTicks, world);
  }

  /** Host: a match of one fight is over. */
  private endMatch({ tick }: HostTicks, world: Fight): void {
    const over: NetMessage = { type: 'over', n: tick, s: saveWorld(world) };
    if (!this.melee) this.link.send(over);
    this.flushFeed(); // spectators play every tick up to the end first
    if (this.melee) this.melee.send(over);
    else this.broadcast(over);
    this.game.current!.fightOver(resultOf(world)); // (which also counts how a goal or a mission ended)
    this.melee?.ended();
  }

  /** The other player's choice came in: a tab out of sight says so if it made them ready, or takes that back. */
  noteReady(wasReady: boolean | undefined): void {
    const { ready } = this.game.picks[otherPlayer(this.me)];
    if (ready && !wasReady)
      this.game.notify(this.otherIs === 'partner' ? 'Your partner is ready' : 'Opponent is ready');
    else if (wasReady && !ready) this.game.notify(this.cameUnseen ? this.joinedNews : null);
  }

  /** Guest or spectator, matches of one fight: the host's match ended at tick n with world s. */
  hostEnded({ n, s }: Came<'over'>): void {
    if (!this.hostTicks || this.game.state !== 'playing' || !isInt(n) || n < 0 || !s || typeof s !== 'object') return;
    this.final = { n, s };
    this.reachFinal();
  }

  /**
   * The other player sent something from the picker or the result screen. If we are the guest and have
   * the host's ending but still lack its last keys, show the ending without them: once back at the
   * picker, the host no longer sends them again, and we could never play to the end.
   * False if that ending could not be loaded, so we have left the game.
   */
  hostMovedOn(): boolean {
    this.reachFinal(true);
    return !this.isOver;
  }

  /** Guest or spectator: once this screen has played up to the host's last tick (or `now`, wherever it is), show the host's ending. */
  reachFinal(now = false): void {
    const g = this.game,
      f = this.final;
    if (!f || !this.hostTicks || (!now && this.hostTicks.tick < f.n)) return;
    this.final = null;
    if (!this.loadHostsWorld(f.s, 'load-ending')) return;
    g.showResult();
    if (this.nextView) this.showMelee(this.nextView);
  }

  duelOver(result: DuelResult): void {
    this.results.push(result);
    this.hostTicks = null; // this duel's ticks are done; ships drift until the next one
    const { recording, world } = this.game;
    // Our copy may have gone another way since worlds were last compared, or not have got to the end.
    if (recording && resultOf(world!).crew.join() !== result.crew.join()) recording.spoilt = true;
    this.game.current!.fightOver(result);
  }
}

/** Whom a match is between, for its running score (GameMode.contenders), as far as every screen knows: in a melee the host tells them more surely apart. A mission has none. */
function contendersOf({ mode, ships, sides, mission }: StartInfo): string[] {
  if (mode !== 'melee') return playerIds(ships.map(() => ({ human: true })));
  if (mission) return [];
  return sides ? [...TEAMS] : ships.map((_, i) => `seat ${i}`);
}

/**
 * A guest or spectator plays the ticks the host tells it of in real time, but catches up faster when it falls
 * behind (arriving mid-match, or a hiccup on the way): it keeps no more than the input delay in hand.
 */
const isBehind = ({ backlog, delayTicks }: HostTicks): boolean => backlog > 2 * delayTicks;

/** So many ticks, within what the guest accepts (checkStart), or it would ignore the start and leave us waiting. */
const withinStart = (ticks: number): number => Math.min(Number.MAX_SAFE_INTEGER, ticks);

/** Another browser says that this is our seat in a melee that began like this: may it be? */
const maySitAt = (you: unknown, { ships }: StartInfo): boolean =>
  isInt(you) && you !== HOST && you >= SPECTATOR && you < ships.length;

/** ...that so many ticks of a match were played? */
const isTickCount = (n: unknown): n is number =>
  isInt(n) && n >= 0 && n <= 0xffffffff; /* (two years; and a count that can't go up by 1 would never end) */

/** Another player's pick in a melee, as the host shows it. `old`: what we knew of that seat. */
const shownPick = (
  { ready, human, skill, name, away }: SentView,
  old: PlayerPick,
  { ship, budget, team }: CheckedPick,
): PlayerPick => ({
  ...old,
  ship,
  budget,
  team: team ?? old.team,
  ready: ready === true,
  human: human !== false,
  skill: isSkill(skill) ? skill : 'normal',
  name: cleanName(name),
  away: away === true,
});

/** How a player who says goodbye leaves, for the log of an online game. */
function howTheyLeave({ closing, stopped }: Came<'bye'>): string {
  if (closing === true) return 'page-closed';
  return stopped === true ? 'stopped-waiting' : 'left';
}

/** The mode to tell the other side. (connectOnline sees to it that it is one to play online.) */
const matchMode = ({ mode }: Pick<OnlineGame, 'mode'>): MatchMode => (isOnlineMode(mode) ? mode : 'duel');

/** Fingerprint of the config both sides must share. */
function configHash(config: Pick<Config, 'teams' | 'campaign' | 'missions'> & Parameters<typeof rulesHash>[0]): string {
  return hashText(JSON.stringify([rulesHash(config), config.teams, missionRules(config), goalRules(config.missions)]));
}

/** The limit that the game went over, if that is what this error is about. */
function limitOver(err: unknown): 'things' | 'time' | null {
  if (err instanceof WorldFullError) return 'things';
  return err instanceof TooSlowError ? 'time' : null;
}

/** How our copy of the game compares with theirs, by when each was released or by its protocol version: the higher number is the newer. */
function compareCopies(ours: number, theirs: unknown): OurCopy {
  if (!isNum(theirs) || theirs === ours) return 'version';
  return theirs > ours ? 'older' : 'newer';
}
