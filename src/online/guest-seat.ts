// Host: a guest whose page reloads, or whose connection is lost, in the middle of a match gets the match back. The host stops where it is
// and keeps their seat for a while (waitForReturn); their page joins again, by the invite link in its address or by itself
// (OnlineLobby.comeBack), with the token it first had the seat with (choices.ts); and once it plays with the host's config it gets the
// match as it stands (sendGame), just as a spectator would, and both go on from there, paused. How long the seat is kept, and whether
// they can still come: KeptSeat (kept-seat.ts).

import { PLAYER_2 } from '../config/players.ts';
import { DIALOG_GRACE_SECONDS } from '../match/online-room.ts';
import { KeptSeat } from './kept-seat.ts';
import { matchMessage, sendEnded } from './match-under-way.ts';
import type { OnlineSession } from './online.ts';
import type { OnlineGame } from './online-game.ts';
import { countEvent } from '../telemetry/telemetry.ts';

/** Host: the seat of a guest who was lost in the middle of a match. `OnlineSession.guestSeat`. */
export class GuestSeat {
  private readonly session: OnlineSession;
  /** Host: the guest was lost in the middle of the match (waitForReturn), and this is how that stands. Null once they have the match again. */
  kept: KeptSeat | null = null;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /**
   * Host: the guest was lost in the middle of a match. Stop it here and keep their seat for a while. False if there is
   * nothing to keep it for, or they can't come back: then their game with us is over. But a gauntlet always stops here, for as
   * long as this player likes, also if they can't, or have quit (`whyQuit`).
   */
  waitForReturn(whyQuit = ''): boolean {
    const { session } = this,
      {
        link,
        gauntlet: { inRun },
      } = session,
      seconds = this.keepSeconds;
    if (!seconds || !session.inMatch) return false;
    const mayReturn = !!link.token && !!link.keepSeat,
      reached = mayReturn && link.keepSeat!() !== 'gone'; // (the server may be there again later)
    if (!reached && !inRun) return false;
    if (!mayReturn) link.closeSeat?.();
    countEvent('online/held');
    this.kept = new KeptSeat({ whyQuit, seconds, shutOut: !reached, mayReturn });
    session.inTouch.rtt = null;
    session.setAway(PLAYER_2, { away: false }); // (nobody knows)
    if (!session.gauntlet.covered) {
      // (else the match goes on: they were on their way back to it)
      session.match!.resumed = false;
      session.gauntlet.takePickBack();
      if (inRun) this.game.dialogGrace = DIALOG_GRACE_SECONDS; // (carryOn is offered unasked)
      session.spectators.broadcast({ type: 'lost', lost: true, covered: false });
    }
    this.game.render();
    return true;
  }

  /** Host: for how long a guest who is lost now has their seat kept: 0 for not at all. */
  private get keepSeconds(): number {
    const { rejoinSeconds, awaySeconds } = this.game.config.net;
    if (this.session.gauntlet.inRun) return Infinity;
    return rejoinSeconds && Math.max(rejoinSeconds, this.session.theirAway ? awaySeconds : 0);
  }

  /** Host: the guest who was lost has not come back for as long as their seat is kept. */
  giveUpOnGuest(): void {
    const { session } = this;
    countEvent('online/not-back');
    session.note('not-back', { reason: 'guest-gone' });
    session.loseGuestForGood(`${session.opponent} lost the connection and did not come back.`);
  }

  /** Host: why it is no use, or not known to be any, to wait for the guest, if so. */
  get noWayBack(): string {
    return this.kept?.noWayBack(this.session.opponent) ?? '';
  }

  /** Host: our room code has stopped working. A gauntlet waits for as long as the host likes, so it has to say that nobody will come. */
  codeDied(): void {
    if (this.kept?.guest !== 'lost' || !this.session.gauntlet.inRun) return;
    this.kept.codeWorks(false);
    this.game.render();
  }

  /** ...and works again. */
  codeBack(): void {
    if (this.kept?.codeWorks(true)) this.game.render();
  }

  /** Host: the guest who was lost has the seat again (called by OnlineLobby.host). They get the match once their hello says that they have our config. */
  guestBack(): void {
    const { session } = this;
    this.kept!.guest = 'back';
    session.note('joined', { reason: 'came-back' });
    session.guestChanges = { mode: 0, arena: 0 };
    session.inTouch.rtt = null;
    session.inTouch.rtts = [];
    session.inTouch.pings.clear();
    if (!session.listen()) return;
    session.sightChanged();
    if (session.watcherCount) session.spectators.sendWatchers();
    this.game.render();
  }

  /** Host: the guest is back, with our config: send the match as it stands, and go on with it, paused. Between two fights, how the last one ended. */
  sendGame(): void {
    const { session } = this,
      g = this.game;
    countEvent('online/rejoined');
    session.note('match-went-on', { match: session.sharedMatchId });
    this.kept = null;
    if (session.gauntlet.covered) {
      session.gauntlet.setCovered(false);
      session.gauntlet.takePickBack();
    }
    session.fight.pace.goOn();
    const { hostTicks } = session.fight;
    if (hostTicks && g.state === 'playing') {
      hostTicks.pauseFor(PLAYER_2); // as if they had asked for it
      session.spectators.flushFeed();
      hostTicks.startAt(hostTicks.tick, hostTicks.paused, hostTicks.pausedBy, hostTicks.goesAt);
      const match = session.match!;
      match.start = { ...match.start, delayTicks: session.fight.guestDelay() };
      match.resumed = true;
      session.link.send(matchMessage(session, { withWorld: true }));
    } else {
      sendEnded(session, session.link);
    }
    session.spectators.broadcast({ type: 'lost', lost: false, covered: false });
    g.notify(`Your ${session.otherIs} is back`);
    g.render();
  }
}
