// Host: the seats of a melee, an online match of two to four players who all fight at once (OnlineSession.melee).
// Everyone else in the room is at the other end of a channel: whoever joined first of the session's `link`, the others came
// as spectators. The first three of them have a seat, and the rest watch. There are no empty seats: the players are
// MeleeSeating.crowd, from the host on, and when one leaves the picker those after them move up.
//
// The host tells everyone of the picker with 'view', which says whose seat is whose, and of each match with 'match'. A
// player says what they picked with 'pick', and sends keys as a duel's guest does. Any of them can ask for
// another mode, or for other sides, another mission or another goal ('ask-mode'). In a melee of teams, whose ships the host draws, a player asks it for others, or for
// the other side ('ask-fleet'). Only the host changes the arena, what teams may cost, and the computers' seats.
//
// A match waits for nobody. The computer flies for a player who is lost, looks elsewhere or falls too far behind (HostTicks.cover),
// until they are back: then they get the match as it stands, and go on. Who joins again with the token they had their seat with is the same
// player. Whoever is still lost when the match ends has no seat any more.

import { sameArena } from '../melee/arena-choice.ts';
import { AIPilot } from '../ai/ai.ts';
import { makeRng, type Rng, isInt, isNum } from '../maths/util.ts';
import { cleanName } from '../settings/player-name.ts';
import { otherRelease, type Release } from '../browser/release.ts';
import { sideSizes } from '../melee/fleets.ts';
import { teamFits } from '../fight-setup/teams.ts';
import type { PlayerPick } from '../melee/player-pick.ts';
import { MELEE_SEATS, MELEE_SIDES } from '../melee/melee-seating.ts';
import { checkGoal } from '../melee/goals.ts';
import { checkMission } from '../fight-setup/missions.ts';
import { seatNames } from '../sim/world/seats.ts';
import type { Channel } from './net.ts';
import type { HostTicks } from './host-ticks.ts';
import type { OnlineSession } from './online.ts';
import type { TakeoverNews, WhyCovered } from './takeover-news.ts';
import { checkPick } from './received-checks.ts';
import type { NetMessage, PilotInfo, Received } from './protocol.ts';
import type { Side } from '../sim/world/sides.ts';
import { HOST, playerNumber, type PlayerNumber } from '../config/players.ts';
import { matchMessage } from './match-under-way.ts';

/** A player who lost touch gets the match back at most this often (ms): sending it takes a while. */
const GIVE_BACK_MS = 2000;
/** The start of a match waits this many seconds for a player who says nothing, who may still be building ships. */
export const START_PATIENCE = 10;

interface Seat {
  /** Whether the same players go on is told by it: each browser has its own, also in a later room of this session, and all computers have the same. */
  id: string;
  /** Null for the host's own, the computer's, and that of a player who is lost. */
  ch: Channel | null;
  /** What the player asked to join with (Channel.token): whoever brings it again is the same one. '' if nobody can. */
  token: string;
  /** performance.now() when the computer last took over from them. */
  coveredSince: number;
  /** The last of the player's picks that has come (they number them). */
  heard: number;
  /** Their copy of the game is newer than ours, so they leave after the match. */
  newer?: boolean;
  /** Everyone has read that the computer flies for them, and not yet that they are back. */
  missed?: boolean;
  /** Everyone has read in this match that their page doesn't keep up. */
  slow?: boolean;
}

/** A seat as the host's page keeps it over a reload of its own, with what the player's team may cost. */
export type SavedSeat = Pick<Seat, 'id' | 'token'> & { budget: number };

/** The seats that this page kept, or null if they make no sense. */
export function checkSeats(saved: unknown): SavedSeat[] | null {
  if (!Array.isArray(saved) || !saved.length || saved.length > MELEE_SEATS) return null;
  const seats = saved.map((s: { [K in keyof SavedSeat]?: unknown } | null, i) =>
    typeof s?.id === 'string' &&
    typeof s.token === 'string' &&
    isNum(s.budget) &&
    (i !== HOST || !s.token) /* the host's own */
      ? { id: s.id, token: s.token, budget: s.budget }
      : null,
  );
  return seats.every((s) => s !== null) ? seats : null;
}

/** The players who gave no token (Seat.token), by their connection. */
const strangers = new WeakMap<Channel, string>();
let met = 0;

export class MeleeRoom {
  private readonly session: OnlineSession;
  /** By their place in MeleeSeating.crowd. */
  readonly seats: Seat[] = [];
  /** Who flies each ship of the last match that began, if they are still there. (When it is over, those in the room may move up.) */
  private flyerChannels: (Channel | null)[] = [];
  /** ...and the computer, for whoever isn't. */
  pilots: (AIPilot | null)[] = [];
  private rng: Rng = makeRng(0);
  /** How many watch, as everyone was last told. */
  private watching = -1;

  /** `before`: the seats from before the host's page reloaded, in the middle of a match. Nobody is back yet. */
  constructor(session: OnlineSession, before: readonly SavedSeat[] | null = null) {
    this.session = session;
    const g = session.game;
    g.seating.crowd = [];
    if (!before) this.sit(g.seating.newcomer('human'), seatOfOurs('host'));
    for (const { id, token, budget } of before ?? [])
      this.sit(
        { ...g.seating.newcomer('human'), budget: g.seating.withinBudgets(budget) },
        { id, ch: null, token, coveredSince: 0, heard: 0 },
      );
    this.sayMyName();
    this.fill();
  }

  private get crowd(): PlayerPick[] {
    return this.session.game.seating.crowd;
  }
  /** A match is under way, so nobody moves up. */
  private get playing(): boolean {
    return this.session.game.state === 'playing';
  }

  /** Whose seat each is, whoever moves up. */
  get seatIds(): string[] {
    return this.seats.map((s) => s.id);
  }

  /** The seats, for the page that comes back if this one reloads. */
  get toSave(): SavedSeat[] {
    return this.seats.map(({ id, token }, i) => ({ id, token, budget: this.crowd[i].budget }));
  }

  /** The seat of whoever is at the other end of `ch`, or -1. */
  seatOf(ch: Channel): PlayerNumber {
    return playerNumber(this.seats.findIndex((s) => s.ch === ch));
  }

  /** Whether whoever asks to join with this token has a seat, or had it when they were lost. */
  isTheirs(token: string | undefined): boolean {
    return !!token && this.seats.some((s) => s.token === token);
  }

  /** The last pick that has come from there. */
  heardOf(ch: Channel): number {
    return this.seats[this.seatOf(ch)]?.heard ?? 0;
  }

  /** Everyone at the other end of a channel, with a seat or not, who plays by our config. */
  private *everyone(): Generator<Channel> {
    const {
      link,
      linkLost,
      sameGame: { otherHasOurRules },
      spectators: { list: spectators },
    } = this.session;
    if (!linkLost && otherHasOurRules) yield link;
    for (const sp of spectators) if (sp.ready) yield sp.ch;
  }

  private sit(pick: PlayerPick, seat: Seat): void {
    this.crowd.push(pick);
    this.seats.push(seat);
  }

  private unseat(i: PlayerNumber): void {
    this.crowd.splice(i, 1);
    this.seats.splice(i, 1);
  }

  /** The host looks elsewhere, or is back: in a match, which stands still meanwhile, everyone is told at once. */
  hostAway(away: boolean): void {
    this.session.away[0] = this.crowd[0].away = away;
    if (away) this.session.match?.noteAway(HOST);
    if (this.playing) this.send({ type: 'away', who: HOST, away });
    else this.tell();
  }

  sayMyName(): void {
    this.crowd[0].name = this.session.game.myName;
  }

  /**
   * Whoever is at the other end of `ch` may have a seat still, on a connection that we have yet to miss (`lose`). Once we hear from that one again
   * it is somebody else, from another tab of the same browser: `seatLate`. (Whoever takes the free place of the room's second player has a seat at once.)
   */
  maybeSeated(ch: Channel): boolean {
    const { session } = this,
      peer = session.peerAt(ch);
    if (!ch.token || !peer || peer === session.other) return false;
    return this.seats.some((s) => s.ch && s.token === ch.token && (session.peerAt(s.ch)?.heard ?? 0) <= peer.came);
  }

  /** Every now and then: a seat for whoever had to wait until we knew that they are somebody else. */
  seatLate(): void {
    if (this.playing || (this.crowd.length >= MELEE_SEATS && this.crowd.every((p) => p.human))) return;
    for (const ch of this.everyone())
      if (this.seatOf(ch) < 0 && !this.maybeSeated(ch)) {
        this.tell();
        return;
      }
  }

  /** Give a seat to whoever has none, as long as there are any: a computer makes room for a person. */
  fill(): void {
    if (this.playing) return;
    for (const ch of this.everyone()) {
      if (this.seatOf(ch) >= 0 || this.maybeSeated(ch)) continue;
      let side: Side | undefined; // (of the computer that they replace)
      if (this.crowd.length >= MELEE_SEATS) {
        const computer = playerNumber(this.crowd.findLastIndex((p) => !p.human));
        if (computer < 0) break;
        ({ side } = this.crowd[computer]);
        this.unseat(computer);
      }
      this.sit(this.session.game.seating.newcomer('human', { side }), seatFor(ch));
    }
  }

  /** The room changed: seat whoever can be, and show everyone the picker. */
  tell(): void {
    this.fill();
    if (!this.playing) this.session.game.seating.settleTeams();
    this.session.names = seatNames(this.crowd);
    for (const ch of this.everyone()) ch.send(this.session.spectators.view(ch));
    this.countWatchers();
    this.session.game.render();
  }

  private countWatchers(): void {
    if (this.watcherCount === this.watching) return;
    this.watching = this.watcherCount;
    this.session.spectators.sendWatchers();
  }

  addComputer(): void {
    if (this.playing || this.crowd.length >= MELEE_SEATS) return;
    this.sit(this.session.game.seating.newcomer('computer'), seatOfOurs('computer'));
    this.crowd[0].ready = false; // (or it would start a match at once, if the host was ready with nobody to fight)
    this.tell();
  }

  removeComputer(i: PlayerNumber): void {
    if (this.playing || this.crowd[i]?.human !== false) return;
    this.unseat(i);
    this.tell();
    this.session.maybeStart(); // (the others may be ready)
  }

  /** Whoever is at the other end of `ch` plays by our config now, and is told of everything. In a match they come back to their seat, if it was theirs, or watch. */
  arrived(ch: Channel): void {
    const { session } = this;
    if (this.seatOf(ch) < 0 && ch.token) {
      const i = playerNumber(
        this.seats.findIndex((s) => s.token === ch.token && (!s.ch || (session.peerAt(s.ch)?.isSilent ?? true))),
      );
      if (i >= 0) {
        this.takeOver(i, ch);
        return;
      }
    }
    if (!this.playing) {
      this.tell();
      return;
    }
    ch.send(session.spectators.view(ch));
    if (this.seatOf(ch) >= 0) this.giveBack(this.seatOf(ch));
    else {
      session.spectators.flushFeed();
      this.sendMatch(ch);
    }
    this.countWatchers();
  }

  /** Whoever has seat i goes on from another connection. */
  private takeOver(i: PlayerNumber, ch: Channel): void {
    const seat = this.seats[i],
      old = seat.ch,
      { session } = this;
    seat.ch = ch;
    seat.heard = 0;
    if (old) session.hangUpOn(old);
    if (!this.playing) {
      this.crowd[i].ready = false;
      this.tell();
      return;
    }
    this.cover(i); // (their page was lost, though nobody had noticed)
    this.flyerChannels[i] = ch;
    ch.send(session.spectators.view(ch));
    this.giveBack(i);
    this.countWatchers();
  }

  /** Whoever is at the other end of `ch` is lost, or has quit: then they said so. */
  lose(ch: Channel, { hasQuit }: { hasQuit: boolean }): void {
    const i = this.seatOf(ch),
      { session } = this;
    if (i < 0) return;
    const seat = this.seats[i],
      name = session.nameOf(i);
    seat.ch = null;
    this.flyerChannels = this.flyerChannels.map((c) => (c === ch ? null : c));
    // They may be here already, let in to watch as we had yet to notice.
    const back = [...this.everyone()].find((c) => this.seatOf(c) < 0 && !!c.token && c.token === seat.token);
    if (back) {
      this.takeOver(i, back);
      return;
    }
    if (this.playing) {
      if (hasQuit) seat.token = '';
      this.cover(i, hasQuit ? 'quit' : 'lost');
      return;
    }
    this.unseat(i);
    this.sayWhoIsOut(name, !!seat.newer);
    this.tell();
    session.maybeStart(); // (as above)
  }

  private sayWhoIsOut(name: string, newer: boolean): void {
    const { game } = this.session;
    if (newer)
      game.toast(
        `Your copy of the game is older than ${name}'s, who can't play on with you. Reload the page for the latest version, then host again.`,
        30000,
        { offerReload: true },
      );
    else game.toast(`${name} left.`);
  }

  // ------------------------------------------------------------ what players say

  /** A message from a player. Returns whether it was one of a melee's. */
  receive(ch: Channel, msg: Received): boolean {
    const i = this.seatOf(ch),
      pick = this.crowd[i],
      { session } = this;
    switch (msg.type) {
      case 'in':
        this.keysCame(ch, i, msg);
        return true;
      case 'resync':
        return this.askedForWorld(ch, msg);
      case 'pick':
        if (pick) this.picked(i, msg);
        return true;
      case 'name':
        if (!pick) return true;
        pick.name = cleanName(msg.name);
        this.tell();
        return true;
      case 'away':
        if (pick && typeof msg.away === 'boolean') this.playerAway(i, msg.away);
        return true;
      case 'ask-mode':
        if (pick && !this.playing) this.askedForMode(msg);
        return true;
      case 'ask-fleet':
        if (pick && !this.playing) this.askedForFleet(i, msg);
        return true;
      // The arena is the host's, and a mode is asked for in a melee (above): they chose before they heard that this is a melee.
      case 'mode':
      case 'arena':
        if (ch === session.link) session.settingCounts(msg.type, msg.n); // (the only one who had a say)
        if (!this.playing) ch.send(session.spectators.view(ch));
        return true;
      default:
        return false;
    }
  }

  /** Keys for the ship that whoever is at the other end of `ch`, in seat i, flies in this match. */
  private keysCame(ch: Channel, i: PlayerNumber, msg: Extract<Received, { type: 'in' }>): void {
    const { hostTicks } = this.session.fight,
      ship = playerNumber(this.flyerChannels.indexOf(ch));
    if (ship < 0 || !hostTicks) return;
    if (!hostTicks.isCovered(ship)) hostTicks.receive(msg, ship);
    // Their page plays again after all, though the match has long gone on without them.
    else if (this.playing && !this.crowd[i].away && performance.now() - this.seats[i].coveredSince > GIVE_BACK_MS)
      this.giveBack(i);
  }

  /** Someone needs the world as it is. Returns false if that is for the session to see to. */
  private askedForWorld(ch: Channel, msg: Extract<Received, { type: 'resync' }>): boolean {
    const { session } = this;
    if (this.flyerChannels.includes(ch))
      session.fight.hostTicks?.receive(msg, playerNumber(this.flyerChannels.indexOf(ch)));
    else if (ch !== session.link)
      return false; // (a spectator's)
    else if (session.fight.hostTicks && this.playing) session.spectators.sendWorld(ch);
    return true;
  }

  /** A player looks elsewhere, or is back. */
  private playerAway(i: PlayerNumber, away: boolean): void {
    this.crowd[i].away = away;
    if (!this.playing) this.tell();
    else if (away) this.cover(i, 'away');
    else this.giveBack(i);
  }

  /** A player wants another mode, or other sides, another goal or another mission. */
  private askedForMode({ mode, sides: asked, goal, mission }: Extract<Received, { type: 'ask-mode' }>): void {
    const { game } = this.session;
    if (mode === 'duel' || mode === 'gauntlet') game.setMode(mode);
    if (mode !== 'melee') return;
    const sides = MELEE_SIDES.find((s) => s === asked);
    if (sides) game.seating.setSides(sides);
    else if (checkGoal(goal)) game.seating.setGoal(goal!);
    else if (checkMission(game.config.missions, mission)) game.seating.setMission(mission!);
  }

  /** A player wants something else for their team. One that the ships have changed for since they asked didn't mean these. */
  private askedForFleet(i: PlayerNumber, msg: Extract<Received, { type: 'ask-fleet' }>): void {
    const g = this.session.game,
      side = this.crowd[i].side!,
      team = g.seating.inTeams ? g.seating.fleets[side].team : null;
    if (!team || String(msg.team) !== String(team)) return;
    if (msg.what === 'draw') g.seating.rollSide(side);
    else if (msg.what === 'switch') g.seating.changeSide(i);
    else if (msg.what === 'keep' && isInt(msg.at) && msg.at in team)
      g.seating.keepInSide(side, msg.at, msg.on === true);
  }

  private picked(i: PlayerNumber, msg: Extract<Received, { type: 'pick' }>): void {
    const { session } = this,
      g = session.game,
      pick = this.crowd[i];
    if (msg.mode !== 'melee') return; // from before they heard that this is one
    if (isInt(msg.n)) this.seats[i].heard = msg.n; // (even if it comes to nothing: then they are to see what stands)
    // One from before the last match began, or before they heard what their team may cost now, is followed by another.
    if (this.playing || msg.round !== session.matches) return;
    if (g.seating.inTeams || msg.terms !== undefined) {
      this.saidReady(i, msg.ready === true && this.sawTeam(i, msg));
      return;
    }
    if (msg.budget !== pick.budget) return;
    const { team } = checkPick(session.game, msg, pick);
    const fits = !!team && teamFits(team, pick.budget, g.config.ships, g.config.teams);
    if (fits) pick.team = team;
    this.saidReady(i, msg.ready === true && fits && sameArena(g.arena, msg.arena));
  }

  /** Whether a player of two teams has said so of the teams as they are now. */
  private sawTeam(i: PlayerNumber, msg: Extract<Received, { type: 'pick' }>): boolean {
    const { game: g } = this.session,
      { side } = this.crowd[i];
    return g.seating.inTeams && sameArena(g.arena, msg.arena) && msg.terms === g.seating.teamTerms(side!);
  }

  private saidReady(i: PlayerNumber, ready: boolean): void {
    const { session } = this,
      g = session.game,
      pick = this.crowd[i],
      before = pick.ready;
    pick.ready = ready;
    if (pick.ready && !before) g.notify(`${session.nameOf(i)} is ready`);
    this.tell();
    session.maybeStart();
  }

  // ------------------------------------------------------------ a match

  /** Why no match can start yet, but for those who are not ready: there is nobody to fight. */
  get tooFew(): boolean {
    return this.crowd.length < this.session.game.seating.leastSeats;
  }

  /** Whether everyone is ready for a match, with a team that they may have. (The computers always are.) */
  get allReady(): boolean {
    const here = new Set(this.everyone()),
      isReady = ({ human, ready }: PlayerPick, i: number) =>
        !human || (!!ready && (i === HOST || here.has(this.seats[i].ch!)));
    return !this.tooFew && this.crowd.every((p, i) => isReady(p, i) && this.mayBring(playerNumber(i)));
  }

  /** Whether player i's team, or the one they share, is within what it may cost. */
  private mayBring(i: PlayerNumber): boolean {
    const { config, seating } = this.session.game,
      { team, budget } = seating.fleetOf(i),
      players = seating.inTeams ? sideSizes(this.crowd)[this.crowd[i].side!] : 1;
    return teamFits(team, budget, config.ships, config.teams, players);
  }

  /** Who flies each ship of the next match. */
  get pilotInfo(): PilotInfo[] {
    return this.crowd.map(({ name = '', human, skill }) => ({ name, human, skill }));
  }

  /** A match begins, whose ticks these are: tell everyone. */
  begin(hostTicks: HostTicks): void {
    this.pilots = hostTicks.world.ships.map(() => null);
    this.flyerChannels = this.seats.map((s) => s.ch);
    this.rng = makeRng(hostTicks.seed); // (of its own: the world's is the same on every screen, where no computer flies)
    hostTicks.autopilot = (p) => this.pilotOf(p, hostTicks).update();
    hostTicks.onLeftBehind = (p) => this.cover(p, 'behind');
    for (const seat of this.seats) seat.missed = seat.slow = false;
    this.crowd.forEach((p, i) => {
      if (i !== HOST && (!this.seats[i].ch || p.away)) this.cover(playerNumber(i)); // (the others read of it once the match is on, below)
    });
    for (const ch of this.everyone()) ch.send(matchMessage(this.session, { to: ch }));
    this.crowd.forEach((p, i) => {
      if (p.covered) this.tellCovered(playerNumber(i), this.seats[i].ch ? 'away' : undefined); // (without one it was this page that went, and reloaded)
    });
  }

  /** The match as it stands, for someone who comes into it. */
  private sendMatch(ch: Channel): void {
    ch.send(matchMessage(this.session, { withWorld: true, to: ch }));
    this.crowd.forEach((p, i) => {
      if (p.covered) ch.send({ type: 'covered', who: playerNumber(i), covered: true });
    });
    ch.send({ type: 'away', who: HOST, away: !!this.crowd[0].away });
  }

  private pilotOf(p: PlayerNumber, hostTicks: HostTicks): AIPilot {
    const { human, skill } = this.crowd[p] ?? { human: false, skill: hostTicks.world.seats[p].skill }; // (or an enemy of a mission)
    return (this.pilots[p] ??= Object.assign(
      new AIPilot(hostTicks.world, hostTicks.world.ships[p], human ? 'normal' : skill),
      { rng: this.rng },
    ));
  }

  /** The computer flies this player's ship from now on. `why`: how they went, if anyone is to read it. */
  private cover(i: PlayerNumber, why?: WhyCovered): void {
    const { hostTicks } = this.session.fight;
    if (!hostTicks) return;
    if (!hostTicks.isCovered(i)) hostTicks.cover(i);
    this.pilots[i] = null; // (one from before would go on where it left off)
    this.seats[i].coveredSince = performance.now();
    if (!this.crowd[i].human) return;
    this.crowd[i].covered = true;
    this.tellCovered(i, why);
  }

  /** Everyone is told that the computer flies for player i, and reads why unless that is old news. */
  private tellCovered(i: PlayerNumber, why?: WhyCovered): void {
    const seat = this.seats[i];
    if (!why || this.isOldNews(seat, why)) {
      this.tellWhoIsCovered(i);
      return;
    }
    seat.missed = true;
    if (why === 'behind') seat.slow = true;
    this.tellWhoIsCovered(i, why);
  }

  /** A page that is too slow falls behind again and again, so that is news once a match. */
  private isOldNews({ missed, slow }: Seat, why: WhyCovered): boolean {
    if (why === 'behind') return !!slow;
    return why === 'away' && !!missed;
  }

  /** Everyone, here too, is told whether the computer flies for player i, and reads the `news`. */
  private tellWhoIsCovered(i: PlayerNumber, news?: TakeoverNews): void {
    const covered = !!this.crowd[i].covered;
    this.send({ type: 'covered', who: i, covered, ...(news && { news }) });
    this.session.setCovered(i, covered, news);
  }

  /** This page reloaded, and everyone else has yet to come back: until then the computer flies their ships. */
  coverAll(): void {
    for (let i = 1; i < this.crowd.length; i++) this.cover(playerNumber(i));
  }

  /** A player is back in the match, on their channel: they get it as it stands. */
  private giveBack(i: PlayerNumber): void {
    const { hostTicks } = this.session.fight,
      seat = this.seats[i],
      { ch } = seat;
    if (!hostTicks || !ch || !this.crowd[i].covered) return;
    this.session.spectators.flushFeed();
    hostTicks.rejoin(i);
    this.crowd[i].covered = false;
    this.sendMatch(ch); // (first: a new page of theirs hears from it whose seat it has)
    this.tellWhoIsCovered(i, seat.missed ? 'back' : undefined);
    seat.missed = false;
  }

  /** The match has stood still for this many seconds: go on without those who say nothing. */
  waited(seconds: number): void {
    const { hostTicks } = this.session.fight;
    if (hostTicks && seconds > START_PATIENCE) for (const p of hostTicks.unheard) this.cover(p, 'behind');
  }

  /** The match is over: whoever has not come back is out, and whoever came meanwhile gets a seat. */
  ended(): void {
    const { session } = this;
    for (let i = this.crowd.length - 1; i > 0; i--)
      if (this.crowd[i].human && !this.seats[i].ch) this.unseat(playerNumber(i));
    session.game.seating.crowd = this.crowd.map((p) => ({ ...p, covered: false })); // (the result still says for whom the computer flew)
    this.tell();
    this.greetOtherCopies();
  }

  /** Whoever came back to the match with another copy of the game can't play the next with us. Our hello tells their page so, which leaves. */
  private greetOtherCopies(): void {
    const { session } = this;
    for (const sp of session.spectators.list) {
      if (sp.release === undefined || !otherRelease(session.game.release, sp.release)) continue;
      const at = (sp.release as Partial<Release> | null)?.at,
        seat = this.seats[this.seatOf(sp.ch)];
      if (seat) seat.newer = isNum(at) && at > session.game.release.at;
      session.spectators.greet(sp.ch, { otherRelease: true });
    }
  }

  /** Something for one of the players of the match, or for everyone. */
  send(msg: NetMessage, to?: PlayerNumber): void {
    if (to === undefined) for (const ch of this.everyone()) ch.send(msg);
    else this.flyerChannels[to]?.send(msg);
  }

  /** ...or for those who only watch it. */
  sendToWatchers(msg: NetMessage): void {
    for (const ch of this.everyone()) if (this.seatOf(ch) < 0) ch.send(msg);
  }

  /** How many are watching. */
  get watcherCount(): number {
    return [...this.everyone()].filter((ch) => this.seatOf(ch) < 0).length;
  }
}

const seatOfOurs = (id: 'host' | 'computer'): Seat => ({ id, ch: null, token: '', coveredSince: 0, heard: 0 });

const seatFor = (ch: Channel): Seat => ({ id: idOf(ch), ch, token: ch.token ?? '', coveredSince: 0, heard: 0 });

function idOf(ch: Channel): string {
  if (ch.token) return `player ${ch.token}`;
  if (!strangers.has(ch)) strangers.set(ch, `stranger ${++met}`);
  return strangers.get(ch)!;
}
