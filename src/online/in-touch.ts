// Whether everyone is still there: pings, how long a round trip takes, how long a silence may last before somebody is taken to be lost,
// and whether something stands still though nobody is. What happens once somebody is lost: OnlineSession.otherSideLost.

import { NO_PLAYER } from '../config/players.ts';
import { START_PATIENCE } from './melee.ts';
import type { Channel } from './net.ts';
import type { OnlineSession } from './online.ts';
import type { OnlineGame } from './online-game.ts';
import { countEvent, reportError } from '../telemetry/telemetry.ts';

/** The game has stood still for this long, though we hear from the other side all the while: something is wrong. (In a melee the computer has long taken over by then.) */
const STUCK_SECONDS = START_PATIENCE + 5;

/** Our own page did nothing for this many times the ping interval: it was asleep, so the silence says nothing about the others. */
const ASLEEP_PINGS = 3;

/** Whether everyone is still there. `OnlineSession.inTouch`. */
export class InTouch {
  private readonly session: OnlineSession;
  /** Round-trip time in ms, once measured. */
  rtt: number | null = null;
  /** The round trips measured lately (delayWindowSeconds), oldest first: the slowest but one sets the input delay. */
  rtts: number[] = [];
  /** The pings not answered yet, by when they were sent. */
  pings = new Set<number>();
  /** performance.now() when we last looked (lookRound). */
  lastBeat = performance.now();
  pingTimer?: ReturnType<typeof setInterval>;
  /** What stands still, though both sides are there (noteStuck): the fight, or the match that should begin. */
  private stuck: 'fight' | 'start' | null = null;
  /** ...and what has been reported of that: each once. */
  private readonly stuckTold = new Set<string>();
  /** Seconds that the fight has stood still for, for no reason that we know of. */
  stillFor = 0;
  /** Host: performance.now() since when the next match should have begun, as everyone is ready. */
  private dueSince: number | null = null;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** Ping the other side every so often, and notice whoever has gone quiet. */
  startPinging(): void {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.lookRound(), this.game.config.net.pingSeconds * 1000);
  }

  /** Is everyone still there? */
  private lookRound(): void {
    const { session } = this;
    if (session.isOver) return;
    const quiet = this.patience,
      now = performance.now();
    this.excuseSleep(now);
    this.lastBeat = now;
    this.checkDue();
    // Out of sight no frames are played, so what was lost of our last keys, the pause among them, goes again from here.
    if (this.game.hidden) session.fight.hostTicks?.flush();
    if (session.guestSeat.kept?.guest === 'lost') {
      if (session.guestSeat.kept.givenUp) {
        session.guestSeat.giveUpOnGuest();
        return;
      }
    } else if (!session.linkLost && (session.watching || !session.waiting)) {
      const sent = this.ping();
      if (sent - session.other.heard > quiet) {
        this.linkSilent();
        return;
      }
    }
    session.spectators.dropSilent(now);
    session.melee?.seatLate();
  }

  /** Host: has everyone been ready for too long? (Not while this player changes the config: OnlineSession.maybeStart.) */
  private checkDue(): void {
    const { session } = this,
      g = this.game,
      now = performance.now();
    const due =
      session.isHost &&
      !session.melee &&
      !session.waiting &&
      !session.lostGuest &&
      !session.sameGame.mixed &&
      session.betweenMatches &&
      g.overlay !== 'tweaks' &&
      g.picks.every((p) => p.ready);
    this.dueSince = due ? (this.dueSince ?? now) : null;
    if (this.dueSince !== null && now - this.dueSince >= STUCK_SECONDS * 1000 && !session.other.isSilent)
      this.noteStuck('start');
    else if (!due && this.stuck === 'start') this.noteStuck(null);
  }

  /** If our own page was asleep until now, what the others said meanwhile is still to be read. */
  private excuseSleep(now: number): void {
    const { session } = this;
    if (now - this.lastBeat <= ASLEEP_PINGS * this.game.config.net.pingSeconds * 1000) return;
    for (const peer of [session.other, ...session.spectators.list]) peer.heard = now;
    session.guestSeat.kept?.slept(this.lastBeat);
  }

  /** Returns when it went. */
  private ping(): number {
    const ts = performance.now();
    this.pings.add(ts);
    this.session.link.send({ type: 'ping', ts });
    return ts;
  }

  /** Nothing has come from the other side for as long as we wait for it. */
  private linkSilent(): void {
    const { session } = this;
    countEvent(`online/dropped/${session.role}`);
    session.note('connection-lost', { reason: session.when('silent') });
    session.otherSideLost(session.connectionLost);
  }

  /** Milliseconds of silence after which someone is taken to be lost. */
  get patience(): number {
    const { session } = this;
    return session.melee ? this.patienceFor(session.link) : this.patienceWith(session.theirAway);
  }

  /** ...which is longer if we know that their page is out of sight. */
  private patienceWith(away: boolean): number {
    const { connectTimeoutSeconds, awaySeconds } = this.game.config.net;
    return Math.max(5000, connectTimeoutSeconds * 500, away ? awaySeconds * 1000 : 0);
  }

  /** Host: ...of a spectator, or a player of a melee. */
  patienceFor(ch: Channel): number {
    return this.patienceWith(!!this.game.seating.crowd[this.session.melee?.seatOf(ch) ?? NO_PLAYER]?.away);
  }

  /** Seconds until we take the other side to be lost, or the host gives up on a guest who is; null while we hear from them. */
  get givesUpIn(): number | null {
    const { session } = this;
    if (this.game.coop.run) return null; // (it waits for as long as the other player likes)
    if (session.guestSeat.kept?.guest === 'lost') return session.guestSeat.kept.secondsLeft;
    if (session.melee) return null; // it goes on without them
    return session.other.isSilent ? Math.max(1, Math.ceil((this.patience - session.other.silence) / 1000)) : null;
  }

  /** A round trip to the other side took `ms`. */
  measured(ms: number): void {
    const net = this.game.config.net;
    this.rtt = ms;
    this.rtts.push(ms);
    const g = this.game,
      hostTicks = this.session.fight.hostTicks;
    if (hostTicks && g.state === 'playing' && !hostTicks.paused) g.matchStats?.net?.measured(ms, hostTicks.delayMs);
    const keep = Math.max(1, Math.ceil(this.session.fight.tuning().delayWindowSeconds / net.pingSeconds));
    if (this.rtts.length > keep) this.rtts.splice(0, this.rtts.length - keep);
  }

  /** A frame of `dt` seconds is over, in which the fight stood `still` or not. Has it for too long, though everyone's page is there and in sight? */
  checkFight(still: boolean, dt: number): void {
    this.stillFor = still && !this.somebodyIsAway ? this.stillFor + dt : 0; // (from when they are back: their first keys are still on their way)
    if (this.stillFor >= STUCK_SECONDS) this.noteStuck('fight');
    else if (!still && this.stuck === 'fight') this.noteStuck(null);
  }

  /** The other player is known to be lost, silent or looking elsewhere, so a fight that stands still is no fault of ours. */
  private get somebodyIsAway(): boolean {
    const { session } = this;
    return (
      (!session.linkLost && session.other.isSilent) ||
      session.theirAway ||
      session.guestLost ||
      (session.watching && !session.inMelee && session.away[1])
    );
  }

  /** This stands still for no reason that we know of, or (null) nothing does any more. */
  private noteStuck(what: 'fight' | 'start' | null): void {
    const { stuck } = this;
    if (what === stuck) return;
    this.stuck = what;
    this.session.note(what ? 'stuck' : 'unstuck', { reason: (what ?? stuck)! });
    if (!what || this.stuckTold.has(what)) return;
    this.stuckTold.add(what);
    reportError(
      new Error(
        what === 'fight'
          ? 'An online fight stands still, though both players are connected'
          : 'An online match does not begin, though both players are ready',
      ),
      { where: 'online', role: this.session.role, kind: `stuck-${what}` },
      `online-stuck-${what}`,
    );
  }
}
