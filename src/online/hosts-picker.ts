// The picker as the host has it ('view'), on the screen of a spectator, and of everyone but the host in a melee: who picked what, who has
// which seat, ours too, and what of our own pick is still ours to say. What the host sends of it: src/online/spectators.ts.

import { type Mode, isMode } from '../config/modes.ts';
import { PLAYER_2, type PlayerNumber, SPECTATOR, playerNumber } from '../config/players.ts';
import { isSkill } from '../config/skill.ts';
import { NO_TALLY } from '../match/tally.ts';
import { sidesOf } from '../melee/melee-seating.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import type { OnlineSession } from './online.ts';
import type { OnlineGame } from './online-game.ts';
import type { Came } from './protocol.ts';
import {
  type CheckedPick,
  type MeleeView,
  type SentPick,
  type SentView,
  checkMeleeView,
  checkPick,
} from './received-checks.ts';
import { cleanName } from '../settings/player-name.ts';
import { seatNames } from '../sim/world/seats.ts';

/** A spectator redraws the host's picker at most this often, however fast it changes. */
const VIEW_MS = 50;

/** The picker as the host has it, on everyone else's screen. `OnlineSession.hostsPicker`. */
export class HostsPicker {
  private readonly session: OnlineSession;
  /** Spectator: the host's picker as last sent, if it is still to be drawn, and the wait until the next may be. */
  newest: Came<'view'> | null = null;
  private viewTimer: ReturnType<typeof setTimeout> | undefined;
  /** In a melee, a guest's page: the picker as it is since the match we still play was over for the host. */
  nextView: Came<'view'> | null = null;
  /** Spectator: we have seen the host's picker before, so somebody who isn't there now has quit since. */
  private viewed = false;
  /** Player of a melee, but for the host: how many picks we have sent in melees... */
  picksSaid = 0;
  /** ...and before we got this seat. */
  private picksBefore = 0;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** Spectator: the host's picker changed. Drawn at once, or a moment later if one was only just drawn. */
  came(msg: Came<'view'>): void {
    this.newest = msg;
    if (this.viewTimer) return;
    this.showPending();
    this.viewTimer = setTimeout(() => {
      this.viewTimer = undefined;
      this.session.playable(() => this.showPending());
    }, VIEW_MS);
  }

  showPending(): void {
    const msg = this.newest;
    this.newest = null;
    if (msg && !this.session.isOver) this.show(msg);
  }

  /** Spectator: the host's picker. Only shown, so it is checked only enough to draw. */
  show(msg: Came<'view'>): void {
    const { session } = this,
      g = this.game;
    if (msg.mode === 'melee') {
      this.showMelee(msg);
      return;
    }
    if (
      !Array.isArray(msg.picks) ||
      msg.picks.length !== 2 ||
      !isMode(msg.mode) ||
      (!session.watching && !session.inMelee)
    )
      return;
    if (!session.watching && g.state === 'over') {
      // our result can't stay: it is of a match we have a seat in
      g.showMenu();
      if (session.isOver) return; // as in SameGame.playWith
      g.toast('Another player went back to a mode for two, so you watch.');
    }
    session.me = SPECTATOR; // (we may have had a seat in a melee until now)
    if (session.inMelee) this.meleeOver();
    // The host went back to the picker (after a match; the host is never in it during one).
    if (msg.menu === true && g.state !== 'menu') g.showMenu();
    if (session.isOver) return; // as in SameGame.playWith
    this.hostWaits(msg.waiting === true);
    if (!session.betweenMatches) return;
    g.setMode(msg.mode, { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    msg.picks.forEach((sent: unknown, i) =>
      this.showPick(playerNumber(i), (sent ?? {}) as SentPick & { ready?: unknown }),
    );
    g.render();
  }

  /** Spectator: whether the host waits for someone to take the other player's seat. */
  private hostWaits(waiting: boolean): void {
    const { session } = this,
      g = this.game;
    if (waiting && !session.waiting && this.viewed && g.state !== 'over')
      g.toast('The other player left. The host is waiting for someone else to join.');
    if (session.waiting && !waiting) g.tally = NO_TALLY; // someone took the seat: the host counts from nothing too
    session.waiting = waiting;
    this.viewed = true;
    session.guestLost = false;
    if (waiting) {
      session.away[1] = false;
      if (session.match) session.match.samePlayers = false;
      session.names[1] = '';
    } // whoever comes next is another
  }

  /** Spectator: what player i has picked, and whether they are ready. */
  private showPick(i: PlayerNumber, sent: SentPick & { ready?: unknown }): void {
    const pick = this.game.picks[i],
      { ship } = checkPick(this.game, sent, pick);
    Object.assign(pick, { ship, ready: sent.ready === true });
  }

  /**
   * Guest or spectator: the host's picker in a melee, with everyone's seat, ours too. Our own pick is ours to say, but for what
   * the team may cost.
   */
  showMelee(msg: Came<'view'>): void {
    const { session } = this,
      g = this.game,
      view = checkMeleeView(g, msg);
    if (!view) return;
    const { you, round } = view;
    if (msg.menu === true) {
      if (!session.fight.hostMovedOn()) return; // the host sends no more of the match
      if (you < 0 && g.state !== 'menu') g.showMenu();
      if (session.isOver) return;
    }
    if (!session.betweenMatches) {
      this.nextView = msg;
      return;
    } // once we have seen the match to its end
    this.nextView = null;
    session.waiting = session.guestLost = false;
    const mine = session.inMelee && !session.watching ? g.seating.crowd[session.me] : undefined;
    if (!session.inMelee) g.seating.crowd = [];
    g.setMode('melee', { fromNet: true });
    g.setArena(msg.arena, { fromNet: true });
    session.matches = round;
    this.moveToSeat(view, mine);
    const changed = this.takePicks(view, mine);
    this.takeTeams(view);
    session.names = seatNames(g.seating.crowd);
    if (you >= 0 && !mine) this.justSeated();
    if (changed) session.sendPick();
    g.render();
  }

  /** Sit where the host's picker puts us. `mine`: the pick of the seat we had, if we had one. */
  private moveToSeat({ you, picks }: MeleeView, mine: PlayerPick | undefined): void {
    const { session } = this,
      away = mine ? !!session.away[session.me] : this.game.hidden; // (what we last said of ourselves: just seated, we say it below)
    session.me = you;
    session.away = [picks[0].away === true];
    if (you >= 0) session.away[you] = away;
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
    mine.away = this.session.away[this.session.me];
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
    const { session } = this,
      g = this.game;
    if (session.link.token) g.lobby.seated(session.code, session.link.token);
    this.sayWhoWeAre();
    g.notify('You have a seat');
  }

  /** Guest: we have just been given this seat. */
  sayWhoWeAre(): void {
    const { session } = this;
    session.away[session.me] = this.game.hidden;
    this.picksBefore = this.picksSaid;
    session.link.send({ type: 'name', who: session.me, name: this.game.myName });
    session.link.send({ type: 'away', who: session.me, away: this.game.hidden });
  }

  /** Guest or spectator: the host is back in another mode, which is for two. */
  private meleeOver(): void {
    const { session } = this;
    this.game.seating.crowd = [];
    session.names.length = 2;
    session.away = [!!session.away[0], false];
  }

  /** ...and whoever joined first plays it, whichever seat they had. */
  leaveMelee(mode: Mode): void {
    const { session } = this,
      g = this.game;
    session.me = PLAYER_2;
    this.meleeOver();
    session.names[1] = g.myName;
    g.setMode(mode, { fromNet: true });
    this.sayWhoWeAre();
    session.sendPick();
  }
}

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
