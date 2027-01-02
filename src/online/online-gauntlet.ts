// A gauntlet for two in an online game (OnlineSession.gauntlet), on every screen: whose word goes for how a fight ended and what comes next,
// what both have picked, and the computer that flies on for a player who is lost. How a run goes: src/gauntlet/coop.ts. The mode it is part of: src/match/modes/coop.ts. Its screens: src/gauntlet/ui/coop-ui.tsx.
//
// The guest flies beside the host, whose page flies the computers' ships and sends their keys with its
// own. Each fight ends by the host's word ('duel'). In between each player says what they have settled on
// ('choose'), and once the host has both it says so ('fight') and the next begins, on whatever that names: a guest who takes theirs back
// just then is too late, on both screens. Whoever is left when the other goes, for a while or for good, is not made to give up the run: it waits
// for as long as they like, and they can have the computer fly on in the other's place (carryOn). A guest who comes back to the host gets their ship back;
// a guest whose host is lost plays on alone, as the match lives with the host's page.

import type { AIPilot } from '../ai/ai.ts';
import { pilotsApart, WINGMAN, type CoopRun } from '../gauntlet/coop.ts';
import type { HostTicks } from './host-ticks.ts';
import type { OnlineGame } from './online-game.ts';
import type { Channel } from './net.ts';
import type { OnlineSession } from './online.ts';
import { isPlayer, type NetMessage, type Came, type StartInfo } from './protocol.ts';
import { limitsOf, takesOffers } from './received-checks.ts';
import { isSecret } from '../leaderboard/sent-run.ts';
import type { World } from '../sim/world/world.ts';
import { countEvent } from '../telemetry/telemetry.ts';
import { checkDuelResult, resultOf, type DuelResult } from '../fight-setup/teams.ts';
import type { Input } from '../config/types.ts';
import { isInt } from '../maths/util.ts';
import { HOST, otherPlayer, PLAYER_2, type PlayerNumber, playerNumber } from '../config/players.ts';

/** How long the host waits for the guest's page to say that it has the secret of a finished run, in ms. */
const SHARE_MS = 3_000;

/** Each session has one, though it may never play a gauntlet. */
export class OnlineGauntlet {
  private readonly session: OnlineSession;
  /** The other player (to a spectator, the guest) is lost, and the computer flies in their place. */
  covered = false;
  /** ...and this page plays the run by itself, as nobody is at the other end any more. */
  alone = false;
  /** Whoever flies the ships of this page's fight but its player, by ship. */
  private pilots: AIPilot[] = [];
  /** Alone: how the other player went. */
  private whyAlone = '';
  /** What both took, each time there was something to pick: offers, and ways. */
  taken: [number, number][] = [];
  /** How many of those there were as the last fight began. */
  private takenBefore = 0;
  /** Host: this fight's result has been sent. */
  duelSent = false;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }
  private get run(): CoopRun | null {
    return this.game.coop.run;
  }

  /** A gauntlet is under way on this screen, or stands still where the other player went. */
  get inRun(): boolean {
    const {
      coop: { run },
      state,
    } = this.game;
    return (
      !!run &&
      !run.over &&
      !this.session.watching &&
      (state === 'playing' || state === 'between' || state === 'stopped')
    );
  }

  /**
   * The other player is lost, or has long said nothing, so this one may have the computer fly on for them. (Also a host
   * it flew for already, once their room is closed: the guest came back with a newer game.)
   */
  get mayCarryOn(): boolean {
    return (
      this.inRun &&
      (!!this.game.goingOnline.stranded ||
        (!this.covered && (!!this.session.lostGuest || this.session.fight.longStalled)))
    );
  }

  /** The players of a gauntlet, as this fight has them. */
  get flyerNames(): string[] {
    return this.session.names.map((name, i) => (i === this.wingman ? WINGMAN : name));
  }

  /** The player who is lost, for whom the computer flies on. */
  get wingman(): number | null {
    if (!this.covered || !this.run) return null;
    return this.session.me === PLAYER_2 ? HOST : PLAYER_2; // (those who watch see the guest lost)
  }

  /** The gauntlet that this begins, the same on every screen. */
  private newRun({ ships, seed, daily }: StartInfo): CoopRun {
    return this.game.coop.newRun(ships, seed, daily);
  }

  /** Everyone starts on this run: a new one, or one that has come as far as `run`. `back`: we go on with a match we were lost from. */
  begin(start: StartInfo, run: CoopRun | undefined, back: boolean): void {
    if (!run) this.taken = [];
    if (start.daily && this.session.isHost && !run && !back) countEvent('gauntlet/coop-daily');
    this.game.coop.begin(run ?? this.newRun(start), start.at!, {
      of: start.daily && { day: start.daily.day, attempt: start.seed },
      whole: !run && !back,
    });
    this.beginFight(back);
  }

  /** The fight that comes next, on every screen. */
  private beginFight(back = false): void {
    this.duelSent = false;
    this.takenBefore = this.taken.length;
    const g = this.game,
      run = this.run!;
    g.coop.newFight(run, this.flyerNames);
    if (!this.alone) {
      this.session.fight.begin(back);
      return;
    }
    this.pilots = pilotsApart(g.world!, run.start);
    g.beginPlaying();
  }

  /** Host: have the computers fly what no player does, when its HostTicks ask. */
  flyComputers(hostTicks: HostTicks, run: CoopRun): void {
    this.pilots = pilotsApart(hostTicks.world, run.start);
    hostTicks.autopilot = (p) => this.pilots[p].update();
    if (this.covered) hostTicks.cover(PLAYER_2);
  }

  /** Host: this fight is over, on our screen. The others are told how it ended (the guest's world could be a hair off). */
  sendEnd(world: World): void {
    if (this.duelSent) return;
    this.duelSent = true;
    const { session } = this,
      r = resultOf(world);
    const duel: NetMessage = {
      type: 'duel',
      k: session.match!.results.length,
      crew: r.crew,
      ...(r.failed && { failed: true }),
    };
    session.tellOther(duel);
    session.spectators.flushFeed();
    session.spectators.broadcast(duel);
    session.fight.duelOver(r);
  }

  // ------------------------------------------------------------ a player who is lost

  /** This player won't wait for the other, but plays on with the computer in their place. */
  carryOn(): void {
    const g = this.game,
      { hostTicks } = this.session.fight;
    if (!this.mayCarryOn) return;
    countEvent('online/wingman');
    if (!this.session.isHost || this.session.closed) {
      this.flyAlone();
      return;
    }
    const back = this.session.lostGuest ? undefined : this.session.spectators.unseenReturn;
    if (!this.session.lostGuest) this.session.guestSeat.waitForReturn(); // (they had only gone quiet)
    this.setCovered(true);
    this.session.spectators.broadcast({ type: 'lost', lost: false, covered: true });
    this.session.fight.pace.goOn();
    if (hostTicks) this.flyOnInFight(hostTicks);
    g.waitMenu = false;
    this.coverPick();
    if (back) this.session.spectators.offerSeat(back);
    g.render();
  }

  /** Host: the computer takes the guest's ship in the fight that is on, which goes on if it stood still. */
  private flyOnInFight(hostTicks: HostTicks): void {
    hostTicks.cover(PLAYER_2);
    if (hostTicks.countdown) hostTicks.pauseFor(HOST); // (so that it counts down first, for those who watch too)
    if (hostTicks.paused) hostTicks.request = 'resume';
  }

  /** ...without a host, or a room: what this page has of the run goes on here, just as it is. */
  private flyAlone(): void {
    const g = this.game;
    this.session.close();
    g.lobby.cancel();
    g.coop.forgetKeys(); // (new pilots take over, maybe in the middle of a fight)
    this.whyAlone = g.goingOnline.stranded?.reason ?? `Lost the connection to ${this.session.theOpponent}.`;
    this.alone = true;
    this.waitForNobody();
    this.setCovered(true);
    if (g.state === 'between') {
      this.coverPick();
      g.render();
    } else this.fightOnAlone();
  }

  /** Nothing here stands still any more, or is kept, for somebody at the other end. */
  private waitForNobody(): void {
    const { session, game: g } = this;
    session.fight.ahead = session.guestSeat.kept = null;
    session.away = [false, false];
    session.fight.pace.goOn();
    session.match!.resumed = g.waitMenu = false;
    g.goingOnline.stranded = null;
  }

  /** The fight that is on goes on, with pilots of this page's own. */
  private fightOnAlone(): void {
    const g = this.game;
    this.pilots = pilotsApart(g.world!, this.run!.start);
    const told = !g.usage; // (as they left; not if they have only gone quiet)
    g.beginPlaying();
    if (told) g.usage!.cameLate();
  }

  setCovered(on: boolean): void {
    this.covered = on;
    this.session.nameFlyers();
    this.game.countPeople();
  }

  /** Host: what the guest had settled on, or the computer for them, is open again. */
  takePickBack(): void {
    const { run } = this;
    if (run?.picked[1] == null) return;
    run.unsettle(PLAYER_2);
    this.sayChoice(PLAYER_2);
  }

  /** Between two fights: the computer picks for whoever it flies for. Of the ways it goes along with the other player. */
  private coverPick(): void {
    const {
        coop: { run },
        state,
      } = this.game,
      who = otherPlayer(this.session.me);
    if (!this.covered || this.session.watching || !run || state !== 'between') return;
    run.settle(who, run.ways.length ? run.picked[this.session.me] : run.computersPick(who));
    if (!this.alone) this.sayChoice(who);
    this.maybeNextFight();
  }

  /**
   * A fight is over. If that was the run, and the computer flew for the other player to its end, there is nobody to play another with.
   * (One who is just on their way back has no match to come back to any more: they join again, by themselves, as a newcomer.)
   */
  fightOver(run: CoopRun): void {
    if (!this.covered || this.session.watching) return;
    if (!run.over) this.coverPick();
    else if (this.alone) this.game.goingOnline.stayBehind(this.whyAlone);
    else
      this.session.loseGuestForGood(
        this.session.guestSeat.kept?.whyQuit || `${this.session.opponent} lost the connection and did not come back.`,
      );
  }

  /** Alone: what each ship does in the next step. */
  inputsAlone(): Input[] {
    return this.game.world!.ships.map((_, i) =>
      i === this.session.flies ? this.session.fight.localInput() : this.pilots[i].update(),
    );
  }

  // ------------------------------------------------------------ between two fights

  /** We settle on one of our offers or on a way, or take that back by picking it again. */
  choose(index: number): void {
    const { me } = this.session,
      run = this.run!;
    if (
      (this.session.isOver && !this.alone) ||
      this.session.watching ||
      !run.settle(me, run.picked[me] === index ? null : index)
    )
      return;
    if (!run.ways.length && run.picked[me] !== null) this.game.acted('upgraded'); // (not for taking it back)
    this.session.tellOther(this.choiceOf(me));
    if (me === HOST) this.sayChoice(me);
    if (this.covered && run.ways.length) {
      this.coverPick();
      this.game.render();
      return;
    }
    this.game.render();
    this.maybeNextFight();
  }

  private choiceOf(who: PlayerNumber): NetMessage {
    return { type: 'choose', who, k: this.taken.length, pick: this.run!.picked[who] };
  }

  /** Host: tell the spectators what a player has settled on. */
  private sayChoice(who: PlayerNumber): void {
    this.session.spectators.broadcast(this.choiceOf(who));
  }

  /** Host, or whoever plays alone: once both have settled, it goes on on every screen. */
  private maybeNextFight(): void {
    const run = this.run!,
      [a, b] = run.picked;
    if ((!this.session.isHost && !this.alone) || this.session.awaited || a === null || b === null) return;
    const message: NetMessage = { type: 'fight', k: this.taken.length, picks: [a, b] };
    this.session.tellOther(message);
    this.session.playable(() => this.nextFight(run));
  }

  /** Each gets what they have settled on, and on it goes: to more to pick, or to the next fight. */
  private nextFight(run: CoopRun): void {
    const k = this.taken.length,
      picks = run.take()!;
    this.taken.push(picks);
    this.game.coop.save(run); // with what was picked, in case the run is left before the next win
    if (!run.choosing) {
      this.beginFight();
      return;
    }
    if (this.session.isHost) this.session.spectators.broadcast({ type: 'fight', k, picks }); // (as a fight begins, the spectators get the whole match: OnlineFight.begin)
    this.game.coop.choice.fill(0);
    this.game.render();
    this.coverPick();
  }

  /** What both took before the fight that is on, or was last... */
  get takenAtFight(): { taken?: [number, number][] } {
    return this.run ? { taken: this.taken.slice(0, this.takenBefore) } : {};
  }

  /** ...and since. */
  get takenSince(): [number, number][] {
    return this.taken.slice(this.takenBefore);
  }

  /** Host: the name, if they gave one, of the guest who is there and flew this run to its end, not a computer in their place. */
  get guestName(): string {
    const { me, isOver, lostGuest, names } = this.session;
    return me === HOST && !this.covered && !isOver && !lostGuest ? names[1] : '';
  }

  /** Host: the finished run goes to the leaderboard with this secret, which the guest gets too. Does their page say that it has it? */
  share(secret: string): Promise<boolean> {
    return new Promise((done) => {
      const answer = (theyHaveIt: boolean) => {
        clearTimeout(timer);
        this.sharing = null;
        done(theyHaveIt);
      };
      const timer = setTimeout(() => answer(false), SHARE_MS);
      this.sharing = { secret, answer };
      this.session.tellOther({ type: 'sent', secret });
    });
  }
  /** What the guest has yet to confirm. */
  private sharing: { secret: string; answer: (theyHaveIt: boolean) => void } | null = null;
  /** Guest: the run that the host has shared. */
  private shared: CoopRun | null = null;

  // ------------------------------------------------------------ what the others say

  /** A message of a gauntlet, from the other player or the host. */
  receive(msg: Came<'duel' | 'choose' | 'fight' | 'sent'>): void {
    switch (msg.type) {
      case 'duel':
        this.duelEnded(msg);
        break;
      case 'choose':
        this.choiceCame(msg);
        break;
      case 'fight':
        this.bothPicked(msg);
        break;
      case 'sent':
        this.secretCame(msg);
        break;
    }
  }

  /** The host's word on how each fight ended, so both screens agree. */
  private duelEnded(msg: Came<'duel'>): void {
    const { session, game: g } = this;
    if (
      session.isHost ||
      g.state !== 'playing' ||
      !g.world ||
      !session.inParts ||
      msg.k !== session.match!.results.length
    ) {
      session.outOfTurn(msg);
      return;
    }
    const result = checkDuelResult(msg, limitsOf(this.run!)); // (in a mission this page may be behind, with a ship still there that another has replaced)
    if (result) session.fight.duelOver(result);
  }

  /** What a player has settled on between two fights... */
  private choiceCame(msg: Came<'choose'>): void {
    const { session, game: g } = this,
      { me, watching } = session,
      { who, k, pick } = msg;
    if (me === HOST && isInt(k) && (k < this.taken.length || g.state !== 'between')) return; // it has gone on without it
    if (
      !this.run ||
      g.state !== 'between' ||
      !isPlayer(who) ||
      (!watching && who !== otherPlayer(me)) ||
      k !== this.taken.length ||
      (pick !== null && !isInt(pick)) ||
      !this.run.settle(who, pick)
    ) {
      session.outOfTurn(msg);
      return;
    }
    if (!watching) g.notify(pick === null ? null : 'Your partner is ready');
    if (me === HOST) this.sayChoice(who);
    g.render();
    this.maybeNextFight();
  }

  /** ...and the host's word that both have. */
  private bothPicked(msg: Came<'fight'>): void {
    const { session, game: g, run } = this,
      { k, picks } = msg;
    if (session.isHost || !run || g.state !== 'between' || k !== this.taken.length || !takesOffers(run, picks)) {
      session.outOfTurn(msg);
      return;
    }
    session.playable(() => this.nextFight(run));
  }

  /** The run goes to the leaderboard with this secret, says the host, or the guest has it now. */
  private secretCame(msg: Came<'sent'>): void {
    const { session, run } = this,
      { secret } = msg;
    if (session.watching || !isSecret(secret)) {
      session.outOfTurn(msg);
      return;
    }
    if (session.isHost) {
      if (this.sharing?.secret === secret) this.sharing.answer(true); // (else the host has stopped waiting for that)
      return;
    }
    if (!run?.over || this.shared === run) return; // (we have left its result by now)
    this.shared = run;
    this.game.coop.sentByHost(secret, session.names[0]);
    session.tellOther({ type: 'sent', secret });
  }

  /** The run that the host has sent, with its fights so far, each checked against the ships that fought it, and what both took after each. Null if it makes no sense. */
  checkSent(start: StartInfo, duels: unknown[], taken: unknown): { run: CoopRun; results: DuelResult[] } | null {
    if (!Array.isArray(taken)) return null;
    const run = this.newRun(start),
      results: DuelResult[] = [];
    let at = 0;
    for (const d of duels) {
      const r = checkDuelResult(d, limitsOf(run));
      if (!r) return null;
      run.finishFight(r.crew, { failed: r.failed });
      if (run.over) return null;
      for (; run.choosing; at++) {
        if (!takesOffers(run, taken[at])) return null;
        run.take();
      }
      results.push(r);
    }
    if (at !== taken.length) return null;
    this.taken = taken.map(([a, b]: [number, number]) => [a, b]);
    return { run, results };
  }

  /** Host: for whoever comes between two fights: what both have taken since the last, and settled on. */
  sendPicks(ch: Channel): void {
    this.takenSince.forEach((picks, i) => ch.send({ type: 'fight', k: this.takenBefore + i, picks }));
    this.run?.picked.forEach((pick, who) => {
      if (pick !== null) ch.send(this.choiceOf(playerNumber(who)));
    });
  }

  /** Host, after a reload between two fights: how the last one ended, what both took since, and what we had settled on. False if it makes no sense. */
  restore(last: unknown, since: unknown, pick: unknown): boolean {
    const { session, run } = this,
      result = run && checkDuelResult(last, limitsOf(run));
    if (!result || !Array.isArray(since)) return false;
    this.duelSent = session.reload.restoring = true;
    session.fight.duelOver(result);
    session.reload.restoring = false;
    for (const picks of since as unknown[]) {
      if (!run.choosing || !takesOffers(run, picks)) return false;
      this.taken.push(run.take()!);
    }
    if (!run.choosing) return false; // (then the next fight would have begun)
    if (isInt(pick)) run.settle(HOST, pick);
    return true;
  }
}
