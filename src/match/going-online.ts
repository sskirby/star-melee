// Going online and leaving: a room is joined, opened again after a reload, kept for the next guest or left, and a fight or its result stays on screen
// when the other side is lost. What is played in the room, and what goes over the network: OnlineSession (src/online/online.ts). The dialog: OnlineLobby (src/online/online-lobby.ts).

import { isOnlineMode } from '../config/modes.ts';
import { HOST, PLAYER_1, PLAYER_2, type PlayerNumber } from '../config/players.ts';
import { type RoomToReopen, loadArena } from './choices.ts';
import type { MatchFlow } from './match-flow.ts';
import { type BrokerState, DIALOG_GRACE_SECONDS, type Link, type OnlineRoom } from './online-room.ts';
import { NO_TALLY } from './tally.ts';
import { clearReady } from '../melee/player-pick.ts';
import { NO_NAMES } from '../settings/player-name.ts';
import { reportError } from '../telemetry/telemetry.ts';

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

/** Into an online room, and out of it again: `MatchFlow.goingOnline`. */
export class GoingOnline {
  private readonly game: MatchFlow;
  /** Online, the other side is lost (`reason`) but the fight, or its result, stays on screen until the player moves on. */
  stranded: ({ reason: string } & Leaving) | null = null;
  /** Seconds for which Esc still does nothing in the online dialog, after it came up unasked (keepRoom), nor any key for `stranded`. The dialog takes no focus then either. */
  dialogGrace = 0;

  constructor(game: MatchFlow) {
    this.game = game;
  }

  /** Both browsers are connected (OnlineLobby, or a test's fake link): start the session. `me` is HOST, PLAYER_2 or SPECTATOR. */
  connect(link: Link, me: PlayerNumber, code: string): void {
    const { game } = this;
    // (A host whose last guest left has a session waiting for this one, with the spectators.)
    const isNew = !game.online?.waiting || game.online.link !== link,
      melee = me === HOST && (isNew ? game.mode === 'melee' : game.online!.meleeNext),
      gauntlet = this.gauntletGoesOnline;
    if (isNew) this.newSession(link, me, code);
    if (!isOnlineMode(game.mode) || (game.mode === 'gauntlet' && !gauntlet)) game.mode = 'duel';
    game.lastFight = 'duel'; // (the same for everyone, also for a host who was waiting for this one)
    const session = game.online!;
    session.meleeNext = false;
    const reading = game.state === 'over' && !!this.stranded;
    if (reading) this.stranded = null;
    session.begin();
    if (session.isOver) return; // they have left already
    // A host still reading the last result goes on with that: it says that someone is in the picker.
    if (reading) {
      session.sendPick();
      game.render();
    } else game.showMenu();
    if (melee && game.online === session) game.setMode('melee'); // the host's mode is everyone's
  }

  /** Online a gauntlet is for two, so a run for one stays here. (By touch the menu has no other, and its open seat is for somebody online.) */
  private get gauntletGoesOnline(): boolean {
    return this.game.coop.isPicked || this.game.touchOnly;
  }

  private newSession(link: Link, me: PlayerNumber, code: string): void {
    const { game } = this;
    // (The seats of this keyboard are back on leaving, as the menu's own mode is: leave.)
    game.seating.goOnline(me);
    if (game.mode === 'melee') game.mode = 'duel';
    if (me === PLAYER_2 && !game.online) this.giveNewGuestFirstShip();
    game.online = game.newRoom(link, me, code);
  }

  /** A guest flies player 2's ship. If that is still a new player's first opponent, which is saved with any other change to the menu, they get a new player's own ship. */
  private giveNewGuestFirstShip(): void {
    const { game } = this;
    if (game.pair[1].ship === game.firstChoice(PLAYER_2).ship) game.pair[1].ship = game.firstChoice(PLAYER_1).ship;
  }

  /**
   * Host, after a reload: this room is open again. True if we are back in the match that was on in it. Else (there was none, or
   * it can't go on) the room waits for a guest, as when one has left.
   */
  reopen(link: Link, { code, token, game }: RoomToReopen): boolean {
    const picked = this.game.mode === 'gauntlet' && !this.gauntletGoesOnline ? 'duel' : this.game.mode;
    this.newSession(link, HOST, code);
    try {
      if (this.game.online!.restore(game, token)) return true;
    } catch (err) {
      console.error(err);
      reportError(err, { where: 'online', role: 'host', kind: 'load-match' });
    }
    if (this.game.state !== 'menu') {
      // it went wrong half-way
      this.game.world = null;
      this.game.showMenu();
      this.game.setOverlay('online');
    }
    this.newSession(link, HOST, code);
    this.game.online!.waitAgain(game, picked, token);
    return false;
  }

  /**
   * Host: the other player is lost for good (`reason`). `room` is the session for the next one, who can join with the
   * same code. Wait for them in the online dialog, or `stay` with the fight or result on screen until the host moves on.
   */
  keepRoom(room: OnlineRoom, reason: string, broker: BrokerState, stay: boolean): void {
    const { game } = this;
    game.online = room;
    game.notify(null);
    game.showArena(loadArena().arena); // as on leaving
    clearReady(game.picks);
    game.lobby.reopen(room.link, room.code, reason, broker);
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
    const { game } = this,
      room = game.online;
    game.world = null;
    game.showMenu(); // on the spectators' screens too
    if (room && game.online === room) game.setOverlay('online'); // (else the demo behind the menu could not be played, and we left)
  }

  /** The other side is lost (`reason`) while a fight or its result is on screen: leave it there, the fight at a standstill. */
  stayBehind(reason: string, may: Leaving = {}): void {
    const { game } = this;
    game.endTracking('quit');
    game.notify(null);
    if (!may.keepInvite) game.dropInvite();
    this.stranded = { reason, keepInvite: may.keepInvite, ...may };
    this.dialogGrace = DIALOG_GRACE_SECONDS; // it comes up unasked, as above
    game.hold = null;
    game.waitMenu = false;
    if (game.state === 'playing') {
      game.state = 'stopped';
      game.silence();
      game.holdSound(); // (paused no more: at once, as a page out of sight plays no frames, and may have someone's arrival to sound)
      game.setOverlay('stopped');
    } else game.render();
  }

  /** Host, still looking at the last match: nobody can join any more. Tell the spectators, and say so. */
  roomLost(why: string): void {
    this.game.online?.close();
    if (this.stranded) this.stranded.reason += ` ${why}`;
    this.game.render();
  }

  /** Leave online play; from what was left on screen when the other side went, the invite stays if it still leads there. */
  leaveStranded(): void {
    this.leave({ keepInvite: this.stranded?.keepInvite });
  }

  /** From what was left on screen: wait for the host, who has to reload, and join them again. */
  rejoinStranded(): void {
    const { reason, keepInvite, rejoin } = this.stranded!;
    this.leave({ reason, keepInvite, rejoin });
  }

  /** Close the connection and go back to local play. `reason` is shown if the other side caused it. `keepInvite`: the game goes on, and the link we came by still leads there. */
  leave({
    reason,
    quiet,
    reload,
    keepInvite,
    reopen,
    rejoin,
  }: { reason?: string; quiet?: boolean } & Leaving = {}): void {
    const { game } = this;
    game.lobby.cancel();
    game.notify(null);
    if (!keepInvite) game.dropInvite();
    const o = game.online;
    if (o && !o.closed && !reason && !quiet) o.note('left'); // (quiet: the room is gone, which is told by itself)
    game.online = null;
    o?.close();
    if (o) this.forgetRoom();
    game.flyers = { ...game.flyers, crowd: null };
    game.showArena(loadArena().arena); // the other player's pick was only for playing together
    if (!quiet) game.world = null; // what is left of the match may be broken, and showMenu starts a demo
    if (game.ruleset !== game.ownRuleset) {
      game.useRuleset(game.ownRuleset);
      if (quiet) game.startDemo();
    }
    if (o) game.campaign.read(); // (a host may have tweaked their own config)
    if (quiet) {
      game.render();
      return;
    }
    game.restoreChoices(); // so was what the menu was set to
    game.showMenu();
    if (reason) this.sayWhyLeft(reason, { reload, reopen, rejoin });
  }

  /** What was the room's alone: the melee that it was set to, its seats, and the score against those in it. */
  private forgetRoom(): void {
    const { game } = this;
    if (game.mode === 'melee') game.mode = 'duel'; // (what the menu was set to comes back with restoreChoices)
    game.seating.bringBack();
    game.tally = NO_TALLY;
    game.flyers = { ...game.flyers, names: NO_NAMES };
  }

  /** Tell the player why the online game has ended, with what they may do about it. */
  private sayWhyLeft(reason: string, { reload, reopen, rejoin }: Leaving): void {
    const { game } = this;
    if (reopen) game.lobby.askReload(reopen, reason);
    else if (rejoin) game.lobby.waitForHost(rejoin, reason);
    // A reason that asks for a reload (two versions of the game) offers one, and stays up long enough to read and press.
    else game.toast(reason, reload ? 30000 : 6000, { offerReload: reload });
  }
}
