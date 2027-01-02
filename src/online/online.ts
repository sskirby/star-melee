// Online play around a match: the session once both browsers are connected (OnlineSession): the handshake, the shared ship picker, starting
// matches on both screens, and leaving. The connection and how both screens play the same ticks are in net.ts and host-ticks.ts,
// the messages in protocol.ts. The MatchFlow (match-flow.ts) owns the menu's state and the world, and the Game
// (main.ts), which is one, shows them; a session reads and changes them through `this.game`. How they get connected is in
// online-lobby.ts, and what the other side sends is checked by received-checks.ts.
//
// What a session has in files of their own, each with its own account of how that goes:
// - spectators.ts: the host's side of whoever joins after the other player, and hosts-picker.ts: the host's picker on their screens.
// - match-start.ts: a match begins. online-fight.ts: its fight is played. match-under-way.ts: somebody comes to it in the middle.
// - same-game.ts: whether both sides have the same release, protocol and config, and the host's tweaks.
// - in-touch.ts: who has gone quiet. guest-seat.ts: a guest who was lost and comes back. room-reload.ts: the same for the host's own page.
// - melee.ts: melees of up to four players. The host seats whoever is in the room, spectators too, and everyone but the host plays from what a
//   spectator gets. Nobody is waited for, so none of what is said of lost guests, or of pages out of sight but the host's, goes for them.
// - online-gauntlet.ts: gauntlets for two (src/gauntlet/coop.ts), and what happens in them when a player is lost.
//
// When the guest leaves, the room stays: the host goes back to the dialog, which shows the same
// code, and the spectators to the picker, until someone joins and takes the seat, or a spectator
// asks for it. Each guest gets a session of its own on the host, made when the
// one before quit (loseGuestForGood), so nothing of the last game reaches the next. When the host leaves,
// everyone's game is over.
//
// A fight or its result stays on screen when the other side goes (GoingOnline.stayBehind), until the player moves
// on. The host's room is open again meanwhile: whoever joins finds it in the picker, or on the result screen.
//
// A player whose page goes out of sight says so ('away'), and the match pauses until both are back and one of them resumes.

import type { PlayerPick } from '../melee/player-pick.ts';
import { playerByNumber } from '../match/flyers.ts';
import { GOODBYE_MS, type Channel } from './net.ts';
import { countEvent, reportError, reportOutOfTurn, reportOverLimit } from '../telemetry/telemetry.ts';
import { type NetMessage, type Came, type Received, type StartInfo, isPlayer } from './protocol.ts';
import { sameArena } from '../melee/arena-choice.ts';
import { Peer, Spectator } from './peer.ts';
import { TooSlowError, WorkBudget } from './flood.ts';
import { WorldFullError } from '../sim/world/world.ts';
import type { DuelResult } from '../fight-setup/teams.ts';
import { isInt, isNum } from '../maths/util.ts';
import { cleanName } from '../settings/player-name.ts';
import { isMode, isOnlineMode, type Mode } from '../config/modes.ts';
import { CoopRun } from '../gauntlet/coop.ts';
import type { GoalChoice } from '../melee/goals.ts';
import type { MissionChoice } from '../fight-setup/missions.ts';
import type { Ruleset } from '../match/ruleset.ts';
import { type OnlineGame, matchMode } from './online-game.ts';
import { MELEE_SIDES, type MeleeSides } from '../melee/melee-seating.ts';
import { OnlineMatch } from './online-match.ts';
import { otherIs, reportOnline } from './online-lobby.ts';
import { checkPick, checkStart } from './received-checks.ts';
import { roleOf, type StepName } from './online-log.ts';
import { isTakeoverNews, newsLine, type TakeoverNews } from './takeover-news.ts';
import { OnlineGauntlet } from './online-gauntlet.ts';
import { MeleeRoom } from './melee.ts';
import { forThese, NO_TALLY, type Tally } from '../match/tally.ts';
import {
  HOST,
  NO_PLAYER,
  otherPlayer,
  PLAYER_2,
  playerNumber,
  type PlayerNumber,
  SPECTATOR,
} from '../config/players.ts';
import type { Leaving } from '../match/going-online.ts';
import { beginMelee, contendersOf, newStart, seatPair } from './match-start.ts';
import { watchMatch } from './match-under-way.ts';
import { GuestSeat } from './guest-seat.ts';
import { HostsPicker } from './hosts-picker.ts';
import { InTouch } from './in-touch.ts';
import { OnlineFight } from './online-fight.ts';
import { RoomReload } from './room-reload.ts';
import { SameGame } from './same-game.ts';
import { Spectators } from './spectators.ts';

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
  /** Who is at the other end of it, or nobody yet. */
  other: Peer;
  /** HOST (left column, player 1), PLAYER_2 for a guest, or SPECTATOR. In a melee, our seat, which can change between matches. */
  me: PlayerNumber;
  /** ...and as it was when we joined. */
  private readonly joinedAs: PlayerNumber;
  /** We joined as a spectator, though a melee may have a seat for us: the host shows us the game once we ask ('watch'). */
  readonly asWatcher: boolean;
  /** Host, in a melee: everyone's seats. */
  melee: MeleeRoom | null = null;
  /** The fight on screen, tick by tick: HostTicks, and what each frame plays of them. */
  readonly fight: OnlineFight;
  /** Host: the spectators, and in a melee every guest but the first. */
  readonly spectators = new Spectators(this);
  /** Everyone but the host: the picker as the host shows it. */
  readonly hostsPicker = new HostsPicker(this);
  /** Whether both sides have the same release, protocol and rules. */
  readonly sameGame = new SameGame(this);
  /** Whether everyone is still there: pings, and how long a silence may last. */
  readonly inTouch = new InTouch(this);
  /** Host: the seat of a guest who was lost in the middle of a match. */
  readonly guestSeat = new GuestSeat(this);
  /** Host: what outlasts a reload of this page. */
  readonly reload = new RoomReload(this);
  /** What only a gauntlet has, on every screen. */
  readonly gauntlet = new OnlineGauntlet(this);
  /** Host, in a melee: whoever was at the other end of `link` is lost. The room goes on without them. */
  linkLost = false;
  code: string;
  /** The kinds of message that came out of turn so far (see outOfTurn). */
  odd = new Set<string>();
  /** The time its messages, rules and world may still take up. */
  work = new WorkBudget();
  /** What we play by, as we last told the others. */
  ruleset: Ruleset;
  /** The match under way, or the last one there was. Null before the first. */
  match: OnlineMatch | null = null;
  /** How often the guest changed each of these in the menu: its own count, or on the host the latest it has taken. */
  guestChanges = { mode: 0, arena: 0 };
  /** Host and spectators: the other player left, and the host waits for someone else to take the seat. */
  waiting = false;
  /** Spectator: we asked for the free seat, and have no answer yet. */
  askedForSeat = false;
  /** Guest and spectators: how many are watching, as the host last said. */
  watchers = 0;
  /** We have hung up, though the last fight or its result may still be on screen. */
  closed = false;
  /** Whether each player's page is out of sight, by player. */
  away: boolean[] = [false, false];
  /** What each player calls themselves, by player: '' if nothing (or, to a spectator, if nobody has the seat). */
  names: string[] = ['', ''];
  /** Spectator: the host waits for a guest who was lost. */
  guestLost = false;
  /** Host: the other player came while this page was out of sight, as it still is. */
  cameUnseen = false;
  /** The other player has gone back to the picker since the last match. */
  themInPicker = false;
  /** Matches begun this session (every pick says how many its sender had begun). */
  matches = 0;
  /** That this player leaves has been told. */
  private leftTold = false;
  /** The match that has been told of last. */
  private toldOf: string | null = null;

  constructor(game: OnlineGame, link: Channel, me: PlayerNumber, code: string) {
    this.game = game;
    this.link = link;
    this.other = new Peer(link);
    this.me = this.joinedAs = me;
    this.asWatcher = me === SPECTATOR;
    this.code = code;
    this.ruleset = game.ruleset;
    this.fight = new OnlineFight(this);
  }

  /** Player `p`, as the others call them. */
  nameOf(p: PlayerNumber): string {
    return this.names[p] || playerByNumber(p, 'long');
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
  get theirSide(): string {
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

  /** Who we are in the match on screen: our seat as it began. Before the first, a result that the last room left may be up, which a seat given to us since has nothing to do with. */
  get flies(): PlayerNumber {
    return this.match?.flies ?? this.joinedAs;
  }

  /** What the usage service calls the match, in every browser. */
  get sharedMatchId(): string | null {
    return this.match?.sharedId ?? null;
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
    return this.match?.terms === this.termsNow();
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

  /** Host: where the guest is who was lost in the middle of the match: 'lost', or 'back' in their seat but without the match yet. */
  get lostGuest(): 'lost' | 'back' | null {
    return this.guestSeat.kept?.guest ?? null;
  }

  /** Whom the match waits for: a guest who is lost, unless the computer flies for them. */
  get awaited(): 'lost' | 'back' | null {
    return this.gauntlet.covered ? null : this.lostGuest;
  }

  /** A match is under way (or we are back for one, and have yet to get it): a guest lost now has something to come back to. */
  get inMatch(): boolean {
    return this.awaitsMatch || (!!this.match && (this.game.state === 'playing' || this.game.state === 'between'));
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
  noteMatch({ seed }: StartInfo, on = false): void {
    const what = `${seed} ${roleOf(this.me)}`; // (a melee's player who comes back may watch first, until the host notices that they had been lost)
    if (what === this.toldOf) return;
    this.toldOf = what;
    this.note(on ? 'match-went-on' : 'match-began', { match: String(seed) });
  }

  /** `how`, and whether that was in the middle of a match. */
  when(how: string): string {
    return `${how}-${this.inMatch ? 'in-match' : 'between-matches'}`;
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
    if (this.watcherCount && me === HOST) this.spectators.sendWatchers(); // they stayed on from before this guest came
    this.inTouch.startPinging();
  }

  /** Someone is at the other end of the link: listen to them, and say hello. False if they have left already. */
  listen(): boolean {
    const { link } = this;
    this.other = new Peer(link); // (what we sent while waiting went to nobody)
    this.inTouch.lastBeat = performance.now();
    this.away = [false, false];
    // Hello first: what the other side said before we listened is taken in as soon as we do, and
    // a spectator answers a hello that matches with 'watch', which the host only takes after ours.
    this.sameGame.sayHello();
    if (!this.sayName() && isPlayer(this.me)) this.link.send({ type: 'name', who: this.me, name: this.game.myName }); // (new to this one, if not to the spectators)
    link.onMessage = (msg) => this.receive(msg);
    if (this.isOver) return false; // that was their goodbye
    link.onPart = () => this.other.heardNow();
    this.reportErrors(link, this.watching ? 'host' : 'player');
    link.onClose = () => this.linkClosed();
    if (this.isHost && 'onSpectator' in link) link.onSpectator = (ch) => this.spectators.add(ch);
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
  get connectionLost(): string {
    return `Lost the connection to ${this.watching ? 'the host' : this.theOpponent}.`;
  }

  /** Host: the guest knocks again, though we have yet to notice that they were lost. Returns whether their seat is kept for them. */
  private keepIfSilent(): boolean {
    return (
      !this.isOver &&
      !this.melee /* whose players all come back as spectators (MeleeRoom.arrived) */ &&
      this.other.isSilent &&
      this.guestSeat.waitForReturn()
    );
  }

  /** Host: whoever is at the other end of this connection, or was: a lost guest stays until somebody takes their place. */
  peerAt(ch: Channel): Peer | undefined {
    return ch === this.link ? this.other : this.spectators.list.find((sp) => sp.ch === ch);
  }

  /** Host, with the match (or the next fight of it) held up for want of the other player: long enough to offer not to wait for them. */
  get mayStopWaiting(): boolean {
    return this.isHost && !this.inMelee /* which goes on by itself */ && (this.fight.longStalled || !!this.awaited);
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
    if (!this.fight.hostTicks || this.game.state !== 'playing') return;
    if (hidden) {
      this.fight.hostTicks.pauseNow();
      this.spectators.flushFeed();
    } else this.fight.hostTicks.pauseAgain();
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
    if (this.isHost) this.spectators.broadcast({ type: 'name', who, name });
    this.game.render();
  }

  /** What the players of the fight on screen are called. */
  nameFlyers(): void {
    if (!this.match?.samePlayers) return;
    const { flyers } = this.game;
    this.game.flyers = { ...flyers, names: [...this.gauntlet.flyerNames, ...flyers.names.slice(2)] }; // (a gauntlet's computers keep theirs)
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
    if (away) this.match?.noteAway(who);
    if (this.isHost) this.spectators.broadcast({ type: 'away', who, away });
    this.game.render();
  }

  /**
   * The other side is lost, and may come back (or the host won't wait to be sure of it, with `stay` false): in the
   * middle of a match the host waits for the guest to come back, and the guest tries to. A spectator always does. Else the host keeps
   * its room open, and the guest leaves (and may come back to it).
   */
  otherSideLost(reason: string, { stay = true } = {}): void {
    if (!this.isHost) {
      if (!this.fight.hostMovedOn()) return; // (the ending may be here already: then there is no match to go back to)
      if (this.gauntlet.inRun || this.watching || (this.inMatch && this.link.token)) this.hostLost(reason);
      else this.endHere(reason, this.mayReturn);
      return;
    }
    if (this.melee) {
      this.loseLink({ hasQuit: false });
      return;
    }
    const back = this.spectators.unseenReturn;
    if (stay && this.guestSeat.waitForReturn()) {
      if (back) this.spectators.offerSeat(back);
      return;
    }
    this.loseGuestForGood(reason, { stay });
    const room = this.game.online;
    if (back && room?.spectators.maySit) room.spectators.offerSeat(back);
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
      g.goingOnline.stayBehind(reason, { ...this.mayReturn, returns: true });
      g.lobby.comeBackBehind(this.code, { closed, seconds });
      return;
    }
    g.goingOnline.leave({ keepInvite: true });
    if (closed) g.lobby.waitForReload(this.code, reason);
    else g.lobby.comeBack(this.code);
  }

  /** Guest, in a gauntlet: likewise, but the fight stays on screen meanwhile, as this player may rather play on alone (OnlineGauntlet.carryOn). */
  private strandedByHost(reason: string, closed: boolean): void {
    const returns = !!this.link.token && !!this.game.config.net.rejoinSeconds;
    this.close(returns);
    this.game.goingOnline.stayBehind(reason, { ...this.mayReturn, returns });
    if (!returns) return;
    countEvent('online/coming-back');
    this.note('coming-back');
    this.game.lobby.comeBackBehind(this.code, { closed });
  }

  /** Host: let in whoever comes to watch, whether there is a guest or not. */
  openRoom(): void {
    this.link.onSpectator = (ch) => this.spectators.add(ch);
    this.inTouch.startPinging();
  }

  /** The game is over and no room is left. A fight or its result stays on screen. */
  endHere(reason: string, may: Leaving = {}): void {
    const g = this.game;
    if (!this.fight.hostMovedOn()) return; // the ending may be here already, though this screen has not played up to it
    if (!g.showsMatch) {
      g.goingOnline.leave({ reason, ...may });
      return;
    }
    this.close();
    g.goingOnline.stayBehind(reason, may);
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
    if (stay && this.gauntlet.inRun && this.guestSeat.waitForReturn(reason)) return;
    const broker = this.link.freeSeat?.() ?? 'gone';
    if (broker === 'gone') {
      this.endHere(`${reason} Your room code has stopped working too, so host again and send the new one.`);
      return;
    }
    clearInterval(this.inTouch.pingTimer);
    const room = new OnlineSession(g, this.link, HOST, this.code);
    room.takeOver(this);
    g.goingOnline.keepRoom(room, reason, broker, stay && g.showsMatch);
    room.sightChanged(); // (only the game's own session says anything)
  }

  /** Host, in a melee: whoever was at the other end of `link` is lost, and the rest play on. Who joins from now on comes as a spectator, and is seated from there. */
  loseLink(how: { hasQuit: boolean }): void {
    if (this.linkLost) return;
    this.linkLost = true;
    this.inTouch.pings.clear();
    this.inTouch.rtt = null; // (nobody is pinged from now on: an old answer would stay on screen)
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
      this.inTouch.rtt = null;
      this.link.closeSeat?.();
      return;
    }
    const sp = this.spectators.list.find((s) => s.ch === ch);
    if (sp) this.spectators.drop(sp);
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
      next = this.spectators.inSeat(last, seat),
      who = this.nameOf(seat);
    this.backToTwo(last);
    if (this.linkLost) this.nextToPlay(next, who);
    else this.tellOfModeForTwo();
  }

  /** Host: the seats of this melee are no more: the room is for this player and the one at the other end of our connection. */
  private backToTwo(last: MeleeRoom): void {
    const { game } = this,
      other = this.linkLost ? undefined : game.seating.crowd[last.seatOf(this.link)]; // (without a seat, they are about to say: HostsPicker.leaveMelee)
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
    if (first && room?.spectators.maySit) room.spectators.offerSeat(first);
  }

  /** Host: everyone hears that the mode is one for two again, and of all that only makes sense in one. */
  private tellOfModeForTwo(): void {
    this.sendSetting('mode');
    this.sendSetting('arena');
    this.link.send({ type: 'name', who: HOST, name: this.names[0] });
    this.sendPick(); // (and the view, before what only makes sense in a mode for two)
    this.names.forEach((name, who) => this.spectators.broadcast({ type: 'name', who: playerNumber(who), name }));
    this.away.forEach((away, who) => this.spectators.broadcast({ type: 'away', who: playerNumber(who), away }));
    this.spectators.sendWatchers();
  }

  /** Host: go on with the room, and the spectators, of a session whose guest is lost for good. */
  takeOver(last: OnlineSession): void {
    this.waiting = true;
    this.names[0] = last.names[0]; // as they know it
    this.spectators.list = last.spectators.list;
    last.spectators.list = [];
    for (const sp of this.spectators.list) this.spectators.listen(sp);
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
      this.game.goingOnline.leave({
        reason: 'Something went wrong in the online game, so it ended.',
        ...this.mayReturn,
      });
      return false;
    }
  }

  /** Who we are, as the reports name it. */
  get role(): 'host' | 'join' | 'watch' {
    if (this.isHost) return 'host';
    return this.watching ? 'watch' : 'join';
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
    return this.isHost ? this.spectators.list.filter((sp) => sp.ready).length : this.watchers;
  }

  /** Say goodbye and hang up (on the spectators too). `closing`: we may be back in a moment: a guest or spectator, or a host with the room. */
  close(closing = false): void {
    if (this.closed) return;
    this.closed = true;
    this.game.lobby.watched = this.watching ? this.code : '';
    this.waiting = false;
    this.fight.hostTicks = null;
    clearInterval(this.inTouch.pingTimer);
    const bye: NetMessage = { type: 'bye', ...(closing && { closing }) };
    this.link.send(bye);
    for (const sp of this.spectators.list) sp.ch.send(bye);
    const all = [this.link, ...this.spectators.list.map((sp) => sp.ch)];
    this.spectators.list = [];
    setTimeout(() => all.forEach((ch) => ch.close()), GOODBYE_MS);
  }

  /** A message from the other browser. Every field is checked before it is used. */
  receive(msg: Received): void {
    if (this.isOver) return; // a session we already left
    this.other.heardNow();
    if (!this.other.countMessage(msg)) {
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
    else this.game.goingOnline.leave({ reason });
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
    if (!KEEPS_PICKER_AS_IS.includes(msg.type)) this.hostsPicker.showPending();
    if (this.isOver) return; // as in SameGame.playWith
    if (this.melee?.receive(this.link, msg)) return;
    if (!this.melee && this.fight.hostTicks?.receive(msg)) return;
    const them = otherPlayer(this.me); // (acting on it may change our seat)
    switch (msg.type) {
      case 'hello':
        this.sameGame.helloCame(msg);
        break;
      case 'tweaks':
        this.sameGame.tweaksCame(msg);
        break;
      case 'watchers':
        this.watchersCame(msg);
        break;
      case 'view':
        if (!this.isHost) this.hostsPicker.came(msg);
        break;
      case 'match':
        if (this.mayBeSentMatch) watchMatch(this, msg);
        else this.outOfTurn(msg);
        break;
      case 'lost':
        if (this.watching) this.guestLostCame(msg);
        break;
      case 'ping':
        if (isNum(msg.ts)) this.link.send({ type: 'pong', ts: msg.ts });
        break;
      case 'pong':
        if (isNum(msg.ts) && this.inTouch.pings.delete(msg.ts)) this.inTouch.measured(performance.now() - msg.ts);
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
        if (!this.isHost && !this.inParts) this.fight.hostEnded(msg);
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
      (this.awaitsMatch && this.sameGame.settled && this.game.state === 'menu')
    );
  }

  /** Spectator: the host's match waits for a guest who was lost, goes on without them, or has them back. */
  private guestLostCame({ lost, covered }: Came<'lost'>): void {
    const g = this.game;
    if (lost === false && covered !== true && g.state === 'playing') this.match!.resumed = true;
    this.gauntlet.setCovered(covered === true && !!g.coop.run);
    this.guestLost = lost === true;
    g.render();
  }

  /** The other player has picked something, or is ready, or no longer. */
  private pickCame(msg: Came<'pick'>, them: PlayerNumber): void {
    const g = this.game;
    // A pick sent before the latest start belongs to the match that has begun since: its "ready" is spent.
    if (this.watching || msg.round !== this.matches) return;
    if (!this.fight.hostMovedOn()) return;
    const pick = g.picks[them],
      { ship } = checkPick(g, msg, pick);
    // If their pick changed after I readied, I haven't seen what I'd be playing against: unready.
    const changed = ship !== pick.ship,
      wasReady = pick.ready;
    Object.assign(pick, { ship, ready: !!msg.ready && this.isForThisGame(msg) });
    this.noteReady(wasReady);
    this.themInPicker = msg.menu === true;
    if (changed) this.unready();
    g.render();
    this.syncView();
    this.maybeStart();
  }

  /**
   * Whether the other player saw the match that would come now as they said that they are ready. A "ready" from before the guest had
   * our latest tweaks (the host knows: SameGame.otherHasOurRules), or given at another arena or in the other mode, was for another game.
   */
  private isForThisGame({ arena, mode }: Came<'pick'>): boolean {
    return (
      (this.me === PLAYER_2 || this.sameGame.otherHasOurRules) &&
      sameArena(this.game.arena, arena) &&
      mode === this.game.mode
    );
  }

  /** Guest: the host starts a match. */
  private startCame(msg: Came<'start'>): void {
    // It does so only once we are ready for one, never while we play. Nor under another config than ours: it waits until we
    // have said that we have its own.
    if (this.me !== PLAYER_2 || !this.betweenMatches || msg.config !== this.sameGame.fingerprint) {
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
    if (!this.fight.hostMovedOn()) return; // or we would miss the mode
    if (!this.settingCounts('mode', n) || !this.betweenMatches || mode === 'melee') return; // (a melee comes with its 'view')
    if (this.inMelee) {
      if (!this.isHost && isMode(mode)) this.hostsPicker.leaveMelee(mode);
      return;
    }
    this.takeSetting('mode', them, () => g.setMode(mode, { fromNet: true }));
  }

  /** ...or the arena. */
  private arenaCame({ arena, n }: Came<'arena'>, them: PlayerNumber): void {
    const g = this.game;
    if (this.watching) return;
    if (!this.fight.hostMovedOn()) return; // or we would miss it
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
    if (this.isHost && away) this.fight.hostTicks?.guestLooksAway();
  }

  /** In a melee: the host looks elsewhere, or is back. Nobody flies for them: the match stands still. */
  private setHostAway(away: unknown): void {
    const [host] = this.game.seating.crowd;
    if (!host || typeof away !== 'boolean') return;
    this.away[0] = host.away = away;
    if (away) this.match?.noteAway(HOST);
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
    if (this.sameGame.mixed && outdated) this.sameGame.releasesDiffer(this.sameGame.mixed);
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
      if (this.fight.hostMovedOn())
        this.hostLost(`${this.watching ? 'The host' : this.opponent}'s page closed.`, { closed: true });
    } else if (this.me === PLAYER_2 && stopped === true)
      this.endHere('The host stopped waiting for you. Join again with the same code to play on.', this.mayReturn);
    else this.endHere(this.watching ? 'The host left, so the game is over.' : `${this.opponent} left the game.`);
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
    g.goingOnline.leave({ ...this.mayReturn });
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
    if (this.inMelee) this.hostsPicker.picksSaid++;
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
        n: this.hostsPicker.picksSaid,
        ...(inTeams && { terms: this.game.seating.teamTerms(p.side!) }),
      }),
    });
    this.syncView();
  }

  /** Host: show spectators the picker as it is now. */
  syncView(): void {
    if (this.melee) this.melee.tell();
    else if (this.isHost && this.spectators.list.length) this.spectators.broadcast(this.spectators.view());
  }

  /** Fight / Rematch / Enter online: this player is ready. */
  setReady(): void {
    if (this.watching || !this.game.picked.mayStart()) return;
    this.game.picks[this.me].ready = true;
    this.sendPick();
    this.game.render();
    this.maybeStart();
  }

  /** This player isn't ready after all, and the others hear of it: something else would come than what they said it for, or they are reading. */
  unready(): void {
    if (this.watching || !this.game.picks[this.me].ready) return;
    this.game.picks[this.me].ready = false;
    this.sendPick();
    this.game.render();
  }

  /** Host: once both players are ready, pick a seed and start the same match on both screens. */
  maybeStart(): void {
    const g = this.game;
    if (this.sameGame.mixed && !this.melee && g.picks[this.me].ready && !this.awaitsMatch) {
      // there won't be another until one of us reloads
      this.sameGame.endMixed();
      return;
    }
    if (!this.isHost || !this.allReady) return;
    if (g.overlay === 'tweaks') return; // the host is changing the config (see Game.openEditor)
    if (!g.picked.mayStart()) {
      this.unready(); // (today's run has ended since)
      return;
    }
    const start = newStart(this);
    this.noteMatch(start);
    if (!this.melee) this.link.send({ type: 'start', ...start, config: this.sameGame.fingerprint });
    this.playable(() => this.beginMatch(start));
  }

  /** Host: everyone who plays is ready, with our config. */
  private get allReady(): boolean {
    if (this.melee) return this.melee.allReady;
    return this.game.picks.every((p) => p.ready) && this.sameGame.otherHasOurRules;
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
    if (mode === 'melee') {
      beginMelee(this, start, back, tally);
      return;
    }
    seatPair(this, start);
    const match = this.nextMatch(start, { results, samePlayers: true });
    match.tallyBefore = g.tally = forThese(tally, contendersOf(start));
    this.gauntlet.covered = false;
    g.mode = mode === 'gauntlet' ? mode : 'duel';
    g.enter(null);
    g.enter(g.picked);
    this.themInPicker = false;
    if (!results.length && !ended && !back) g.trackMatch();
    match.terms = this.termsNow();
    if (mode === 'gauntlet') {
      this.gauntlet.begin(start, run, back);
      return;
    }
    g.newWorld(
      ships.map((id, i) => ({ ship: g.ship(id), human: true, name: this.names[i] })),
      seed,
    );
    this.fight.begin(back);
  }

  /** Another match takes the place of the last one: or the same one again, as the host sends it to somebody who is back in it. */
  nextMatch(start: StartInfo, of: { results: readonly DuelResult[]; samePlayers: boolean }): OnlineMatch {
    const match = new OnlineMatch(start, { flies: this.me, ...of });
    if (this.match?.sharedId === match.sharedId) match.differed = this.match.differed;
    this.match = match;
    this.matches++;
    this.fight.pace.newMatch();
    return match;
  }

  /** To the other player, if they are there to play with (one who is on their way back gets the whole match: GuestSeat.sendGame). */
  tellOther(msg: NetMessage): void {
    if (!this.lostGuest && !this.closed) this.link.send(msg);
  }

  /** The other player's choice came in: a tab out of sight says so if it made them ready, or takes that back. */
  noteReady(wasReady: boolean | undefined): void {
    const { ready } = this.game.picks[otherPlayer(this.me)];
    if (ready && !wasReady)
      this.game.notify(this.otherIs === 'partner' ? 'Your partner is ready' : 'Opponent is ready');
    else if (wasReady && !ready) this.game.notify(this.cameUnseen ? this.joinedNews : null);
  }
}

/** How a player who says goodbye leaves, for the log of an online game. */
function howTheyLeave({ closing, stopped }: Came<'bye'>): string {
  if (closing === true) return 'page-closed';
  return stopped === true ? 'stopped-waiting' : 'left';
}

/** The limit that the game went over, if that is what this error is about. */
function limitOver(err: unknown): 'things' | 'time' | null {
  if (err instanceof WorldFullError) return 'things';
  return err instanceof TooSlowError ? 'time' : null;
}
