// A host whose page reloads gets the room back, and the match in it. As it closes, the page keeps what a guest who is back would be sent
// (savedGame); the next one opens the room with the same code, plays on from that (restore), and holds the guest's seat (guest-seat.ts).
// The others can't tell a reload from a closed tab, so they try to join again for as long as a guest's seat would be kept
// (OnlineSession.hostLost). So do spectators who lose touch, at any time; they ask only to watch, so that they never get the seat by it.

import type { MatchMode } from '../config/modes.ts';
import { HOST } from '../config/players.ts';
import type { DuelResult } from '../fight-setup/teams.ts';
import type { RoomToReopen } from '../match/choices.ts';
import { type Tally, checkTally } from '../match/tally.ts';
import { type SideFleet, checkFleets } from '../melee/fleets.ts';
import { endedMatch, matchMessage, watchMatch } from './match-under-way.ts';
import { MeleeRoom, type SavedSeat, checkSeats } from './melee.ts';
import type { OnlineSession } from './online.ts';
import { matchMode, type OnlineGame } from './online-game.ts';
import { type Came, type NetMessage, PROTOCOL_VERSION } from './protocol.ts';
import { cleanName } from '../settings/player-name.ts';

/** Host: what its page keeps over a reload of what is played in the room (RoomReload.savedGame). */
interface SavedGame {
  mode: MatchMode;
  /** The match under way, as a guest who is back would be sent it, if there is one... */
  match?: NetMessage;
  /** ...between two fights of a gauntlet, how the last one ended, what both have taken since, and what the host has settled on... */
  last?: DuelResult;
  since?: [number, number][];
  pick?: number | null;
  /** ...why the guest had quit, if they had (GuestSeat.waitForReturn)... */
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

/** Host: our room, and the match in it, over a reload of this page. `OnlineSession.reload`. */
export class RoomReload {
  private readonly session: OnlineSession;
  /** Host, after a reload: the next guest to come starts a melee, as we were in one. */
  meleeNext = false;
  /** Host, after a reload that no match came back from: the token of the guest whose seat is kept for a while (NetLink), until somebody has it. */
  private expected = '';
  /** Host: we are going back to a match from before a reload, which has been counted. */
  restoring = false;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** Host: our room, for the page that comes back if this one is only reloading. Null if there is none to come back to. */
  get roomToReopen(): RoomToReopen | null {
    const { session } = this;
    if (!session.isHost || session.isOver || session.codeDead) return null;
    const token = session.link.token || (session.waiting && this.expected);
    return { code: session.code, ...(token && { token }), game: this.savedGame };
  }

  private get savedGame(): SavedGame {
    const { session } = this,
      g = this.game,
      {
        names,
        melee,
        guestSeat: { kept: seat },
      } = session,
      mode = this.meleeNext ? 'melee' : matchMode(g),
      between = g.state === 'between',
      world = g.world;
    if (!session.inMatch || !world || (!between && !session.fight.hostTicks)) return { mode };
    const match = between ? endedMatch(session, world) : matchMessage(session, { withWorld: true });
    return {
      mode,
      match,
      v: PROTOCOL_VERSION,
      config: session.sameGame.fingerprint,
      names,
      ...(between && {
        last: session.match!.results.at(-1)!,
        since: session.gauntlet.takenSince,
        pick: g.coop.run!.picked[0],
      }),
      ...(seat?.whyQuit && { whyQuit: seat.whyQuit }),
      ...(melee && { seats: melee.toSave, fleets: g.seating.fleets, tally: g.tally }),
    };
  }

  /**
   * Host, after a reload: go on with the match in what the page before kept (savedGame), and keep the seat for the guest, who had it with this token. In a
   * melee the match is paused, and the others are let in as they come. False if there was no match, or it can't go on: with a newer copy of the game, say.
   */
  restore(sent: unknown, token = ''): boolean {
    const { session } = this,
      g = this.game,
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
    if (!kept || typeof kept !== 'object' || v !== PROTOCOL_VERSION || config !== session.sameGame.fingerprint)
      return false;
    const message = kept as Came<'match'>;
    if (seats !== undefined && !this.restoreMelee(seats, fleets)) return false;
    session.names = [g.myName, cleanName(Array.isArray(names) ? names[1] : '')];
    watchMatch(session, message);
    const start = session.match?.start;
    if (!start || (start.mode === 'melee') !== !!session.melee) return false; // it made no sense
    if (start.mission) g.tally = checkTally(tally);
    if (message.ended === true) {
      if (!session.gauntlet.restore(last, since, pick)) return false;
    }
    session.openRoom();
    if (session.melee) this.playOnWithoutThem(session.melee);
    else if (!this.keepAgain(token, whyQuit)) return false;
    session.sightChanged();
    return true;
  }

  /** ...a melee of players with these seats, and of two teams with these ships. False if that makes no sense. */
  private restoreMelee(seats: unknown, fleets: unknown): boolean {
    const { session } = this,
      g = this.game,
      checked = checkSeats(seats),
      both = checkFleets(fleets);
    if (!checked || !both) return false;
    g.mode = 'melee';
    session.linkLost = true;
    session.melee = new MeleeRoom(session, checked);
    g.seating.fleets = both;
    return true;
  }

  /** ...whose players are all still to come back: the computer flies for them, once this player resumes. */
  private playOnWithoutThem(melee: MeleeRoom): void {
    this.session.link.closeSeat?.(); // (they all come as spectators: MeleeRoom.arrived)
    melee.coverAll();
    this.session.fight.hostTicks!.pauseFor(HOST);
  }

  /** ...a match for two, whose guest has this token, and may have quit (`whyQuit`). False if their seat can't be kept. */
  private keepAgain(token: string, whyQuit: unknown): boolean {
    const { link } = this.session;
    if (token) link.keepSeat?.(token);
    if (this.session.guestSeat.waitForReturn(typeof whyQuit === 'string' ? whyQuit : '')) return true;
    link.freeSeat?.();
    return false;
  }

  /** Host, after a reload that no match came back from: wait for a guest, in the mode that we were in (or the menu's, `picked`). The one with this token is expected. */
  waitAgain(sent: unknown, picked: string, token = ''): void {
    const { session } = this,
      { mode = picked } = (sent ?? {}) as { mode?: unknown };
    this.expected = token;
    session.waiting = true;
    session.names[0] = this.game.myName;
    this.meleeNext = mode === 'melee';
    if (mode === 'duel' || mode === 'gauntlet') this.game.mode = mode;
    session.openRoom();
  }
}
