// The host's side of everyone who joins a room after the other player: in a mode for two they watch, in a melee some of them have a seat
// (src/online/melee.ts).
//
// They talk only to the host, who sends them the picker as it stands ('view'), each match as it starts, or as it is when they arrive
// ('match', with a snapshot: match-under-way.ts), and both players' inputs as they are played ('feed'). Their own copy of the match runs
// from those, checked against the host's fingerprints like the guest's. Whoever watches never sends input, so they can't change the game.
// What they do with all that: hosts-picker.ts and online-fight.ts.
//
// When the guest has left, a spectator may ask for the seat ('sit'), or is offered it ('seat'): their page then joins again by itself, as
// a guest.

import { HOST, type PlayerNumber, SPECTATOR, playerNumber } from '../config/players.ts';
import { isNum } from '../maths/util.ts';
import { MELEE_SEATS } from '../melee/melee-seating.ts';
import { matchMessage, sendEnded } from './match-under-way.ts';
import type { MeleeRoom } from './melee.ts';
import { type Channel, GOODBYE_MS } from './net.ts';
import type { OnlineSession } from './online.ts';
import { matchMode, type OnlineGame } from './online-game.ts';
import { Spectator } from './peer.ts';
import { type Came, type NetMessage, PROTOCOL_VERSION, type Received } from './protocol.ts';
import { countEvent } from '../telemetry/telemetry.ts';

/** The free seat is kept this long for the spectator it was offered to, whose page has to join again: of two at once, one would only get to watch. */
const SEAT_KEPT_MS = 5000;

/** Host: everyone who is connected to us but the other player. `OnlineSession.spectators`. */
export class Spectators {
  private readonly session: OnlineSession;
  /** Host: the spectators. */
  list: Spectator[] = [];
  /** Host: performance.now() when the free seat was last offered to a spectator. */
  private seatOffered = -Infinity;

  constructor(session: OnlineSession) {
    this.session = session;
  }

  private get game(): OnlineGame {
    return this.session.game;
  }

  /** Host: someone joined after the other player. False turns them away (the room is full). */
  add(ch: Channel): boolean {
    const { session } = this;
    if (session.isOver) return false;
    // They knocked while the last guest was still here, who has left since: they are only passing through.
    const mayPlay = this.maySit;
    if (!mayPlay && !this.isReturning(ch) && !this.hasRoom) return false;
    const sp = new Spectator(ch);
    this.list.push(sp);
    this.listen(sp);
    ch.send({ type: 'welcome', role: 'watch' });
    // (The guest of our match, whom we have yet to miss, only waits for its seat here, and may go on with another release.)
    const guest =
      session.inMatch &&
      !!ch.token &&
      (session.melee ? session.melee.isTheirs(ch.token) : ch.token === session.link.token);
    this.greet(ch, { otherRelease: !guest });
    if (mayPlay) this.offerSeat(sp);
    return true;
  }

  /** Host: this is a player of our melee, on another connection, and the only such. */
  private isReturning({ token }: Channel): boolean {
    const { melee } = this.session;
    return !!melee?.isTheirs(token) && !this.list.some(({ ch }) => ch.token === token && melee.seatOf(ch) < 0);
  }

  /** Host: there is room for one more spectator, or in a melee, for one more player: those come as spectators too. */
  private get hasRoom(): boolean {
    const { melee } = this.session,
      { crowd } = this.game.seating,
      watching = this.list.filter(({ ch }) => !melee || melee.seatOf(ch) < 0).length,
      seats = melee ? crowd.filter((p) => !p.human).length + MELEE_SEATS - crowd.length : 0;
    return watching < this.game.config.net.maxSpectators + seats;
  }

  /** Host: hello to a spectator. If it names an `otherRelease` than theirs, their page tells them to reload, and leaves. */
  greet(ch: Channel, { otherRelease }: { otherRelease: boolean }): void {
    ch.send({
      type: 'hello',
      v: PROTOCOL_VERSION,
      ...(otherRelease && { release: this.game.release }),
      config: this.session.sameGame.fingerprint,
      n: 0,
      ...this.session.sameGame.roomId,
    });
  }

  /** Host: nobody has the seat, is on their way to it, or was just offered it. */
  get maySit(): boolean {
    return this.session.waiting && !!this.session.link.seatFree && performance.now() - this.seatOffered > SEAT_KEPT_MS;
  }

  /** Host: this spectator gets the free seat. */
  offerSeat(sp: Spectator): void {
    this.seatOffered = performance.now();
    sp.ch.send({ type: 'seat', free: true });
  }

  /** Host: this session takes what a spectator says (one who stayed on from the last guest's session too). */
  listen(sp: Spectator): void {
    sp.ch.onMessage = (msg) => this.receive(sp, msg);
    sp.ch.onPart = () => sp.heardNow();
    this.session.reportErrors(sp.ch, 'spectator');
    sp.ch.onClose = () => this.drop(sp);
  }

  /** Host: a spectator, or a player of a melee who is not the first guest, is lost. */
  drop(sp: Spectator, how: 'closed' | 'silent' | 'left' | 'page-closed' | 'flooded' = 'closed'): void {
    const { session } = this,
      i = this.list.indexOf(sp),
      hasQuit = how === 'left' || how === 'flooded'; // (a page that closes may only be reloading)
    if (i < 0) return;
    if (session.melee && session.melee.seatOf(sp.ch) >= 0) {
      if (how === 'flooded') session.note('broke-down', { reason: how });
      else
        session.note(how === 'closed' || how === 'silent' ? 'connection-lost' : 'other-left', {
          reason: session.when(how),
        });
    }
    this.list.splice(i, 1);
    session.melee?.lose(sp.ch, { hasQuit });
    if (sp.ready) this.sendWatchers();
  }

  /** Host: a message from a spectator. They can only ask to watch, ask for a snapshot, ask for a free seat, ping, or leave. */
  private receive(sp: Spectator, msg: Received): void {
    const { session } = this,
      g = this.game;
    if (session.isOver || !this.list.includes(sp)) return;
    sp.heardNow();
    if (!sp.countMessage(msg)) {
      this.dropFlooder(sp);
      return;
    }
    if (session.melee?.receive(sp.ch, msg)) return;
    switch (msg.type) {
      case 'hello':
        this.helloCame(sp, msg);
        break;
      case 'watch':
        this.showGameTo(sp);
        break;
      case 'resync':
        // Their copy drifted: the world as it is now. They get there from the feed, then replay on top.
        if (!sp.ready || !session.fight.hostTicks || g.state !== 'playing') break;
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
        this.drop(sp, msg.closing === true ? 'page-closed' : 'left');
        break;
      default:
        break;
    }
  }

  /** Host: a spectator sends far more than any game would. */
  private dropFlooder(sp: Spectator): void {
    countEvent('online/flooded/watch');
    sp.ch.send({ type: 'bye' });
    setTimeout(() => sp.ch.close(), GOODBYE_MS);
    this.drop(sp, 'flooded');
  }

  /** Host: a spectator says with which config they play. If it isn't ours, they watch with our tweaks. (A different version or release leaves on its own, seeing our hello.) */
  private helloCame(sp: Spectator, msg: Came<'hello'>): void {
    sp.helloCame(msg);
    if (msg.v === PROTOCOL_VERSION && !sp.playsBy(this.session.ruleset)) sp.sendNewTweaks(this.session.ruleset);
  }

  /** Host: a spectator is ready to watch: they get the picker and the match, as both stand, and from now on all that comes. */
  private showGameTo(sp: Spectator): void {
    const { session } = this,
      { ch } = sp;
    // A watch from before our latest tweaks reached them waits for the hello that follows them.
    if (sp.ready || !sp.playsBy(session.ruleset)) return;
    this.flushFeed(); // what's in it predates them
    sp.ready = true;
    if (session.melee) {
      session.melee.arrived(ch);
      this.sendWatchers();
      return;
    }
    session.names.forEach((name, who) => ch.send({ type: 'name', who: playerNumber(who), name }));
    ch.send(this.view());
    if (session.fight.hostTicks && this.game.state === 'playing') ch.send(matchMessage(session, { withWorld: true }));
    else sendEnded(session, ch);
    if (session.lostGuest || session.match?.resumed)
      ch.send({ type: 'lost', lost: !!session.awaited, covered: session.gauntlet.covered });
    // (Both, away or not: they may have missed one coming back while they loaded our tweaks.)
    session.away.forEach((away, who) => ch.send({ type: 'away', who: playerNumber(who), away }));
    this.sendWatchers();
  }

  /** Host: the world as it is now, for someone who watches. */
  sendWorld(ch: Channel): void {
    this.flushFeed();
    ch.send(this.session.fight.hostTicks!.snapshot());
  }

  /** Host: send to every spectator who is watching. */
  broadcast(msg: NetMessage): void {
    for (const sp of this.list) if (sp.ready) sp.ch.send(msg);
  }

  /** Host: tell the guest and the spectators how many are watching. */
  sendWatchers(): void {
    const msg: NetMessage = { type: 'watchers', n: this.session.watcherCount };
    this.session.link.send(msg);
    this.broadcast(msg);
    this.game.render();
  }

  /** Host: the picker as spectators see it, or in a melee, whoever is at the other end of `to`. */
  view(to?: Channel): NetMessage {
    const { session } = this,
      g = this.game;
    if (session.melee) return this.meleeView(session.melee, to);
    return {
      type: 'view',
      mode: matchMode(g),
      arena: g.arena,
      menu: g.state === 'menu' || (session.waiting && g.state !== 'over'),
      waiting: session.waiting,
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
      round: this.session.matches,
      heard: to ? melee.heardOf(to) : 0,
      ...(inTeams && {
        fleets: fleets.map((f) => ({ budget: f.budget, team: f.team, kept: g.seating.keptOf(f) })),
        ...(inMission ? { mission } : { goal }),
      }),
    };
  }

  /** Host: pass the inputs played since last time to the spectators. */
  flushFeed(): void {
    const { session } = this,
      feed = session.match?.takeFeed();
    if (!feed) return;
    if (session.melee) session.melee.sendToWatchers(feed);
    else this.broadcast(feed);
  }

  /** Host: spectators ping us; one that has gone quiet is lost. */
  dropSilent(now: number): void {
    for (const sp of this.list.slice())
      if (now - sp.heard > this.session.inTouch.patienceFor(sp.ch)) {
        sp.ch.close();
        this.drop(sp, 'silent');
      }
  }

  /**
   * Host: the guest may be here already (their browser crashed, and they opened the link again), let in to watch as we
   * had yet to notice: their token tells. The latest of several: the ones before may be tries that died too.
   * Only one, as the seat goes to one of those who knock at once (NetLink.host).
   */
  get unseenReturn(): Spectator | undefined {
    const { token } = this.session.link;
    return this.list.filter((sp) => sp.came > this.session.other.heard && sp.ch.token === token).at(-1);
  }

  /** Host: whoever has this seat of a melee, of those who came as spectators. (Their latest connection: one of the page before it may be there still, dead.) */
  inSeat(melee: MeleeRoom, seat: PlayerNumber): Spectator | undefined {
    if (seat <= HOST) return undefined;
    const { token } = melee.seats[seat];
    return this.list
      .filter(
        ({ ch }) => melee.seatOf(ch) === seat || (ch.token === token && melee.seatOf(ch) < 0 && melee.maybeSeated(ch)),
      )
      .at(-1);
  }
}
