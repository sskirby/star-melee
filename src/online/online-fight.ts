// An online match's fight on this screen: its ticks begin (begin), each frame plays as many as both players' inputs allow (step), and it
// ends as the host says (hostEnded, duelOver). How both screens play the same ticks: src/online/host-ticks.ts. How fast: pacing.ts. What
// a guest sees ahead of the host's word: foresight.ts.

import { NO_PLAYER, PLAYER_1, type PlayerNumber } from '../config/players.ts';
import type { DelayTuning, Input } from '../config/types.ts';
import { type DuelResult, resultOf } from '../fight-setup/teams.ts';
import { DIALOG_GRACE_SECONDS } from '../match/online-room.ts';
import { isInt } from '../maths/util.ts';
import { Foresight } from './foresight.ts';
import { HostTicks, MAX_DELAY_TICKS, delayTicksFor, inputDelayFor } from './host-ticks.ts';
import { loadHostsWorld, matchMessage } from './match-under-way.ts';
import type { OnlineSession } from './online.ts';
import type { OnlineGame } from './online-game.ts';
import { Pacing } from './pacing.ts';
import { SILENT_SECONDS } from './peer.ts';
import { type Came, type NetMessage, isPlayer } from './protocol.ts';
import type { Difference } from '../replay/fight-report.ts';
import { unpackInput } from '../replay/packed-input.ts';
import type { Recording } from '../replay/replay.ts';
import { Fight } from '../sim/fight.ts';
import { saveWorld } from '../sim/netstate.ts';
import { shipOf } from '../sim/world/seats.ts';
import { THEIRS } from '../sim/world/sides.ts';
import type { World } from '../sim/world/world.ts';
import { leaveTrail, reportError } from '../telemetry/telemetry.ts';

/** A frame plays no more ticks than this, however far we are behind. */
const MOST_TICKS_A_FRAME = 30;

/** Each session has one, for one fight after another. `OnlineSession.fight`. */
export class OnlineFight {
  private readonly session: OnlineSession;
  /** The ticks of the running match, if any. */
  hostTicks: HostTicks | null = null;
  /** How fast we play the match: what our clock owes, and how long the other side has kept us waiting. */
  readonly pace: Pacing;
  /** Seconds of the match played in the last frame. */
  played = 0;
  /** Guest: what this screen shows of the match, ahead of what the host has told us. */
  ahead: Foresight | null = null;

  constructor(session: OnlineSession) {
    this.session = session;
    this.pace = new Pacing(session.game);
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** `back`: we go on with a match we were lost from, so nothing is to be sent before HostTicks.startAt. */
  begin(back = false): void {
    const { session } = this,
      g = this.game,
      world = g.world!,
      { recording } = g,
      match = session.match!,
      { hashEvery, countdown } = match.start;
    const hostTicks = new HostTicks({
      world,
      me: session.flies,
      delayTicks: this.firstDelay(),
      hashEvery,
      countdown,
      send: (m, to) => this.sendOfTicks(m, to),
      computers: this.computerShips(world),
    });
    this.hostTicks = hostTicks;
    if (session.isHost && g.coop.run) session.gauntlet.flyComputers(hostTicks, g.coop.run);
    if (session.isGuest) this.foresee(hostTicks);
    match.wentAway = [...session.away];
    hostTicks.onDiffer = (difference) => this.worldsDiffer(difference, recording);
    hostTicks.onPause = () => this.pausedOrWentOn(hostTicks);
    hostTicks.onTick = (t, ...keys) => this.tickPlayed(hostTicks, recording, t, keys);
    if (session.isHost) this.tellItBegins(hostTicks);
    this.pace.newFight();
    match.resumed = false;
    g.beginPlaying();
    if (!back && isPlayer(session.me) && (!session.inMelee || session.isHost) && session.away[session.me]) {
      hostTicks.pauseNow();
      session.spectators.flushFeed();
    } // it began while we were looking elsewhere
  }

  /** The input delay that this screen starts with, in ticks. */
  private firstDelay(): number {
    const { session } = this;
    if (session.isHost) return this.hostDelay();
    // (Of a melee's players the host only knows how far the first is.)
    return session.inMelee && session.inTouch.rtts.length ? this.guestDelay() : session.match!.start.delayTicks;
  }

  /** The ships that no player ever flies in this fight: in a gauntlet those of the other side, in a melee a mission's enemies. */
  private computerShips({ ships }: World): number[] {
    const { coop, seating } = this.game;
    if (coop.run) return ships.flatMap((s, i) => (s.side === THEIRS ? [i] : []));
    return this.session.inMelee ? ships.flatMap((_, i) => (i < seating.crowd.length ? [] : [i])) : [];
  }

  /** What HostTicks has to say: to the other side, or in a melee to player `to` or to everyone. */
  private sendOfTicks(msg: NetMessage, to?: PlayerNumber): void {
    const { session } = this,
      isHash = msg.type === 'hash'; // (spectators check their copy too, once they have played up to there)
    if (session.melee) {
      if (isHash) session.spectators.flushFeed();
      session.melee.send(msg, to);
      return;
    }
    session.tellOther(msg);
    if (!isHash) return;
    session.spectators.flushFeed();
    session.spectators.broadcast(msg);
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
    const match = this.session.match!;
    if (match.differed) return; // (one report a match: what comes after may be of the same)
    match.differed = { fight, difference };
    reportError(
      new Error("The world of an online match is no longer the same as the host's"),
      { where: 'online world' },
      'worlds-differ',
    );
  }

  /** The match was paused, or goes on, on this screen. */
  private pausedOrWentOn({ paused }: HostTicks): void {
    const { session } = this,
      g = this.game;
    leaveTrail(paused ? 'paused' : 'resumed');
    if (!paused) {
      session.match!.wentAway = [...session.away];
      session.match!.resumed = false;
      g.sidePage = null;
    } // (a guest may have it open already as their own pause arrives)
    g.pauseChoice = 0;
    g.holdSound();
    g.render();
  }

  /** Tick `t` is about to be played, with these inputs of every player. */
  private tickPlayed({ still, world }: HostTicks, recording: Recording | null, t: number, keys: number[]): void {
    const { session } = this,
      g = this.game;
    if (!still) {
      recording?.add(keys);
      if (session.isHost && !world.over) g.current?.played(keys.map(unpackInput));
      g.usage?.step();
    }
    if (!session.isHost || !session.watcherCount) return;
    session.match!.addToFeed(t, keys);
  }

  /** Host: everyone who watches, and the players of a melee, hear of the fight that begins. (The guest of another has the start, or the way to it.) */
  private tellItBegins(hostTicks: HostTicks): void {
    const { session } = this;
    session.match!.startFeed();
    if (session.melee) {
      session.melee.begin(hostTicks);
      return;
    }
    session.spectators.broadcast(matchMessage(session));
    if (session.gauntlet.covered) session.spectators.broadcast({ type: 'lost', lost: false, covered: true });
  }

  /** Where our world was first no longer the host's in this fight. */
  differsIn(fight: Recording | null): Difference | undefined {
    const differed = this.session.match?.differed;
    return differed?.fight === fight ? differed.difference : undefined;
  }

  /** Whether the match is paused, as this screen shows it: a guest's own pause is seen at once. */
  get paused(): boolean {
    return !!this.hostTicks && (this.ahead ?? this.hostTicks).paused;
  }

  /** And who paused it: 0 host, 1 guest, -1 nobody. */
  get pausedBy(): PlayerNumber {
    return this.hostTicks ? (this.ahead ?? this.hostTicks).pausedBy : NO_PLAYER;
  }

  /** The match has stood still for want of the other player for longer than a hiccup. */
  get longStalled(): boolean {
    return this.game.state === 'playing' && this.pace.stalled >= SILENT_SECONDS;
  }

  /** The settings the input delay follows: in a match, the host's (sent with the start); else our own. */
  tuning(): DelayTuning {
    return this.session.match?.start.tune ?? this.game.config.net;
  }

  /** An input delay of `ms`, in ticks. */
  private ticksFor(ms: number): number {
    return Math.max(1, Math.min(MAX_DELAY_TICKS, Math.round(ms / 1000 / this.game.config.game.physics.timestep)));
  }

  /** Host: how long its own keys wait, in ticks: the least a guest's may, as nothing has to travel. */
  private hostDelay(): number {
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
    if (!tune.adaptiveDelay || !this.session.inTouch.rtts.length) return this.ticksFor(g.config.net.inputDelayMs);
    const slowest = this.session.inTouch.rtts.slice().sort((a, b) => b - a);
    return inputDelayFor(slowest[Math.min(1, slowest.length - 1)], tune, g.config.game.physics.timestep);
  }

  /** Run the match for one frame: as many ticks as both players' inputs allow. */
  step(hostTicks: HostTicks, dt: number): void {
    const { session, pace } = this,
      g = this.game,
      world = g.world!,
      { waitingNoticeSeconds } = g.config.net;
    if (session.awaited) {
      // the match waits for the guest, wherever it stands
      session.inTouch.stillFor = this.played = 0;
      pace.standStill(dt, waitingNoticeSeconds);
      return;
    }
    const missed = pace.begin(dt, world.dt, session.me, this.tuning().delayWindowSeconds);
    if (session.isGuest) this.tuneDelay(hostTicks);
    const from = hostTicks.tick;
    let waiting = false;
    const went = session.playable(() =>
      session.work.run(() => {
        waiting = this.playFrame(hostTicks, dt + missed);
      }),
    );
    if (!went) return;
    const steps = hostTicks.tick - from;
    this.showCountdown();
    pace.end(dt, world.dt, steps, hostTicks.backlog, waiting);
    hostTicks.flush();
    session.spectators.flushFeed();
    this.played = this.ahead ? this.ahead.played : steps * world.dt;
    this.noteStall(waiting && !steps, dt);
    session.melee?.waited(pace.stalled);
    // (What is missing of a melee's last ticks is not sent again once the host has begun another.)
    if (session.inMelee && session.match!.final && pace.stalled > 1) {
      session.playable(() => this.reachFinal(true));
      return;
    }
    pace.showWait(dt, waitingNoticeSeconds);
    // Time that stands still is left out of the match stats (Game.frame).
    if (!hostTicks.still)
      g.matchStats?.net?.frame(dt * 1000, this.played * 1000, waiting, hostTicks.delayMs, hostTicks);
    this.endIfOver(hostTicks, world);
  }

  /** Guest: set the input delay by how our keys have fared lately. (Over all the match: the next fight of a gauntlet goes on from there.) */
  private tuneDelay(hostTicks: HostTicks): void {
    const tune = this.tuning(),
      { dt } = hostTicks.world,
      { needed } = this.pace.timing;
    if (tune.adaptiveDelay && needed !== null) hostTicks.retune(delayTicksFor((needed - 0.25) * dt * 1000, tune, dt)); // (a hair late is not late)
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
    if (this.session.watching) return both; // a spectator's input goes nowhere
    return this.game.humanInput(
      PLAYER_1,
      both,
      shipOf(this.session.flies),
      this.hostTicks?.queuedTurns(this.ahead?.tick) ?? 0,
    );
  }

  /** Say on screen how long it is until the match moves. */
  showCountdown(): void {
    const { goesAt, tick, paused } = this.ahead ?? this.hostTicks!;
    if (!paused) this.game.goesOnIn((goesAt - tick) * this.hostTicks!.world.dt);
  }

  /** The ticks of one frame, and at a guest what it shows ahead of them, `dt` seconds further on. Returns whether a tick that is due has to wait (playDueTicks). */
  private playFrame(hostTicks: HostTicks, dt: number): boolean {
    const { session } = this;
    this.ahead?.check(() => session.work.check()); // (what we know of the ticks to come may tell already)
    const waiting = this.playDueTicks(hostTicks);
    if (waiting && session.isGuest) this.scheduleWhileWaiting(hostTicks);
    this.ahead?.step(dt, () => session.work.check());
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
      this.session.work.check();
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
    this.session.inTouch.checkFight(still, dt);
    if (!long && this.longStalled && this.session.gauntlet.mayCarryOn) this.game.dialogGrace = DIALOG_GRACE_SECONDS; // (it is offered unasked)
  }

  private endIfOver(hostTicks: HostTicks, world: Fight): void {
    const { session } = this;
    if (session.inParts) {
      if (world.over && session.isHost) session.gauntlet.sendEnd(world);
      return;
    }
    // Duel: the host says how it ended. The others' worlds could be a hair off (a drift in the
    // last second, too late for a resync), and would show another winner or never end at all.
    if (!session.isHost) session.playable(() => this.reachFinal());
    else if (world.over) this.endMatch(hostTicks, world);
  }

  /** Host: a match of one fight is over. */
  private endMatch({ tick }: HostTicks, world: Fight): void {
    const { session } = this,
      over: NetMessage = { type: 'over', n: tick, s: saveWorld(world) };
    if (!session.melee) session.link.send(over);
    session.spectators.flushFeed(); // spectators play every tick up to the end first
    if (session.melee) session.melee.send(over);
    else session.spectators.broadcast(over);
    this.game.current!.fightOver(resultOf(world)); // (which also counts how a goal or a mission ended)
    session.melee?.ended();
  }

  /** Guest or spectator, matches of one fight: the host's match ended at tick n with world s. */
  hostEnded({ n, s }: Came<'over'>): void {
    if (!this.hostTicks || this.game.state !== 'playing' || !isInt(n) || n < 0 || !s || typeof s !== 'object') return;
    this.session.match!.final = { n, s };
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
    return !this.session.isOver;
  }

  /** Guest or spectator: once this screen has played up to the host's last tick (or `now`, wherever it is), show the host's ending. */
  private reachFinal(now = false): void {
    const { session } = this,
      g = this.game,
      { match } = session,
      f = match?.final;
    if (!match || !f || !this.hostTicks || (!now && this.hostTicks.tick < f.n)) return;
    match.final = null;
    if (!loadHostsWorld(session, f.s, 'load-ending')) return;
    g.showResult();
    if (session.hostsPicker.nextView) session.hostsPicker.showMelee(session.hostsPicker.nextView);
  }

  duelOver(result: DuelResult): void {
    this.session.match!.results.push(result);
    this.hostTicks = null; // this duel's ticks are done; ships drift until the next one
    const { recording, world } = this.game;
    // Our copy may have gone another way since worlds were last compared, or not have got to the end.
    if (recording && resultOf(world!).crew.join() !== result.crew.join()) recording.spoilt = true;
    this.game.current!.fightOver(result);
  }
}

/**
 * A guest or spectator plays the ticks the host tells it of in real time, but catches up faster when it falls
 * behind (arriving mid-match, or a hiccup on the way): it keeps no more than the input delay in hand.
 */
const isBehind = ({ backlog, delayTicks }: HostTicks): boolean => backlog > 2 * delayTicks;
