// Online play: two browsers connected peer to peer over WebRTC.
//
// NetLink finds the other player through a PeerJS signalling broker (the
// free public one unless config/net.json names another) using a short room
// code, then carries messages straight between the two browsers.
//
// Lockstep keeps both simulations identical: they are given the same keys at every
// tick. The host (player 1, and the authority) sets the pace. It plays each tick on
// time with the keys it has, and never waits for a slow one: a player whose keys are
// late still holds the last ones, and what they pressed meanwhile counts from the
// next tick. The guest sends its keys for ticks some way ahead (its input delay), so
// that they are there in time, and plays only what the host says was played ('ticks').
// The host's own keys wait a little too, for fairness. (Only a guest from whom
// nothing has come for a whole second does the host wait for.) Lockstep also takes three
// or four players, each guest talking to the host alone: then the others play on without
// one who is silent, and the host leaves behind one who is ten seconds late.
//
// Keys travel on a channel of their own that never resends and
// keeps no order (a lost packet on a reliable channel holds up every later
// one until it is sent again, which stalls the game): instead, every
// message repeats all that the other side hasn't said it has, so the
// next one, a frame later, makes up for a lost one. Once a second the two
// sides compare a fingerprint of the world, and if they disagree (different
// browsers can round floating-point maths differently) the host's world is
// copied to the guest.
//
// Spectators join the host too. They never send input: the host feeds them
// every player's inputs as each tick is played (Lockstep.onTick, 'feed'), and
// they check fingerprints and take snapshots just as the guest does.

import type { DataConnection, Peer as PeerType, PeerError } from 'peerjs';
import { saveWorld, loadWorld, hashWorld, type WorldState } from './netstate.ts';
import type { World } from './sim.ts';
import { TooSlowError } from './flood.ts';
import { PartJoiner, inParts } from './message-parts.ts';
import { isInt, isReceived, type NetMessage, type Received } from './protocol.ts';
import type { RoomToReopen } from './choices.ts';
import type { DelayTuning, Input, NetConfig } from './types.ts';

/** Sends to the other side; the host, to one guest (`to`, a player) or to everybody. */
type Send = (msg: NetMessage, to?: number) => void;
type Snapshot = { n: number; s: WorldState; p?: unknown; by?: unknown; goes?: unknown };

/** Ticks of input history kept, so a resync can replay from the host's snapshot. */
const HISTORY_TICKS = 1200;
/**
 * The longest input delay, in ticks. A match starts with the host's choice (net.json,
 * or what the ping calls for: inputDelayFor), which the host clamps to this and the
 * guest refuses above it, and each player's retune stays within it.
 */
export const MAX_DELAY_TICKS = 600;
/**
 * How many seconds the host plays on without a sign of the guest's getting on with the match. After that it
 * waits, or a guest who is gone would lose the fight before anyone knew. Far below HISTORY_TICKS, which bounds
 * how old a tick either side may still need.
 */
const ALONE_SECONDS = 1;
/** With several guests, the host sends each no more than this many ticks at once (it sends on as they are acknowledged, so this is what goes by in a round trip of five seconds), or one far behind would take up the line of all... */
const TICKS_AT_ONCE = 600;
/** ...and one from whom nothing comes gets them only every so many flushes. */
const FLUSHES_PER_TRY = 15;
/**
 * How long resyncs may keep the page busy, in milliseconds: at most this much at once, and then this
 * share of the time. One usually takes a few: more means worlds made to be slow, or sent without end.
 */
const RESYNC_MS = 2000, RESYNC_SHARE = 0.25;

const BITS: Record<keyof Input, number> = { thrust: 1, left: 2, right: 4, primary: 8, secondary: 16 };
const BIT_ENTRIES = Object.entries(BITS) as [keyof Input, number][];
/** Extra input bits, outside the ship's controls: a player asks for the match to pause or resume. */
const PAUSE_BIT = 32, RESUME_BIT = 64;
const ALL_BITS = 127;
/** The ship's controls alone, without a pause or resume request. */
const CONTROL_BITS = 31;
/** The keys that use an ability. */
export const FIRE_BITS = BITS.primary | BITS.secondary;
/** The keys someone goes on holding after a tick with this packed input: what they asked for with it, they asked once. */
export const controlsOf = (packed: number): number => packed & CONTROL_BITS;
/** The requests to pause or resume alone. */
export const requestsOf = (packed: number): number => packed & (PAUSE_BIT | RESUME_BIT);

/**
 * Which player's packed input pauses the match, or goes on with it if it is `paused`: -1 if neither's does. A request only
 * changes anything if the match isn't already that way, so both players asking at once is fine.
 */
export const pauseFlip = (packed: readonly number[], paused: boolean): number => packed.findIndex((b) => (b & (paused ? RESUME_BIT : PAUSE_BIT)) !== 0);


/** One of the two players, by number. */
export const isPlayer = (v: unknown): v is 0 | 1 => v === 0 || v === 1;

/** Lockstep.me for someone watching the match: they play neither ship. */
export const SPECTATOR = -1;

export function packInput(input: Input): number {
  let b = 0;
  for (const [k, bit] of BIT_ENTRIES) if (input[k]) b |= bit;
  return b;
}

export function unpackInput(b: number): Input {
  const out = {} as Input;
  for (const [k, bit] of BIT_ENTRIES) out[k] = (b & bit) !== 0;
  return out;
}

/** Milliseconds of input delay as ticks, within the settings' limits. */
export function delayTicksFor(ms: number, net: Pick<DelayTuning, 'minInputDelayMs' | 'maxInputDelayMs'>, dt: number): number {
  const ticks = (of: number) => of / 1000 / dt;
  // (The limits to the nearest tick: a timestep of 0.008333 makes 50 ms a hair over 6 ticks.)
  const t = Math.max(Math.round(ticks(net.minInputDelayMs)), Math.min(Math.round(ticks(net.maxInputDelayMs)), Math.ceil(ticks(ms))));
  return Math.max(1, Math.min(MAX_DELAY_TICKS, t));
}

/**
 * The input delay a guest starts with, in ticks, for a round trip of `rttMs`: the guest plays a tick one way after
 * the host, and its keys take the other way back. The margin is for the frames messages wait to be sent and
 * read, and for jitter. After that it goes by how its keys fare (KeyTiming).
 */
export function inputDelayFor(rttMs: number, net: Pick<DelayTuning, 'minInputDelayMs' | 'maxInputDelayMs' | 'delayMarginMs'>, dt: number): number {
  return delayTicksFor(rttMs + net.delayMarginMs, net, dt);
}

/** The share of moments in a second at which a guest's keys may be late for the host (KeyTiming). */
const LATE_KEYS_SHARE = 0.05;

/** The host's word is this many messages old, about half a second, before how far behind it we play is no longer counted from it (KeyTiming). */
const RECENT_WORDS = 30;
/** ...and what one message calls for is set against the last few, so that a slip of either clock upsets no more than those. */
const LAST_WORDS = 5;

/** The value that `share` of `ticks` are at most. */
const atMost = (ticks: readonly number[], share: number) => ticks.slice().sort((a, b) => a - b)[Math.floor((ticks.length - 1) * share)];

/**
 * Guest: the input delay its keys need to reach the host in time, measured rather than worked out from the ping, so
 * that frames, jitter and how far behind the host it plays are all in it. There are two parts to it, as the clocks of
 * both slip when a browser stops for a moment, and the network knows nothing of that:
 * - how long the way there and back takes. The slowest second but one of the last few counts (a single
 *   bad one is more often a long frame here or there, compiling shaders say, than the network). Of the first
 *   two the slowest counts, as the clocks are still finding each other;
 * - how far behind the host's word this screen plays, as it is now.
 */
export class KeyTiming {
  /** What each message of the last second called for, in ticks, beyond the ticks we then had in hand. */
  #second: number[] = [];
  /** What each of the last seconds called for, likewise. */
  #seconds: number[] = [];
  /** The ticks in hand after each of the last messages. */
  #backlogs: number[] = [];

  /** How many ticks this screen's clock has fallen behind since the match began. */
  behind = 0;
  /** How many ticks it still owes, waiting for the host's word: it goes on scheduling keys for those (Lockstep.scheduleNext). */
  owing = 0;
  /** It plays what the page stood still for, all at once: how late the keys that go with those ticks are says nothing. */
  catchingUp = false;

  /** The host's word: with a delay of `needed` ticks the keys that came since its last word would have been just in time, and we have `backlog` ticks still to play. */
  add(needed: number, backlog: number): void {
    this.#backlogs.push(backlog - this.owing);
    if (this.#backlogs.length > RECENT_WORDS) this.#backlogs.shift();
    this.#second.push(needed - atMost(this.#backlogs.slice(-LAST_WORDS), 0.5));
  }

  /** A second has gone by: count it, and only the last `keep` of them. */
  secondOver(keep: number): void {
    if (!this.#second.length) return;
    this.#seconds.push(atMost(this.#second, 1 - LATE_KEYS_SHARE));
    this.#second = [];
    if (this.#seconds.length > keep) this.#seconds.splice(0, this.#seconds.length - keep);
  }

  /** The delay needed, in ticks; null before the first second is over. */
  get needed(): number | null {
    if (!this.#seconds.length) return null;
    const slowest = this.#seconds.slice().sort((a, b) => b - a);
    return slowest[slowest.length > 2 ? 1 : 0] + atMost(this.#backlogs, 0.5);
  }
}

/** FNV-1a of a string: used to check both players loaded the same game and ship config. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** What the host keeps of each guest: how far the two have heard each other, and how the guest's keys fare. */
class Guest {
  /** The player it is: 1, 2... */
  readonly player: number;
  /** The first tick it hasn't said it has: every 'ticks' to it sends from here on. */
  acked = 0;
  /** The first of its ticks whose keys haven't come yet. */
  theirsTo = 0;
  /** The tick the host was about to play when the last of them came. */
  keysCame = 0;
  /** The keys it held when last heard from. */
  held = 0;
  /** What it pressed, or asked for, in keys that came after their tick was played. It counts with the next tick. */
  late = 0;
  /**
   * What it had let go of in keys that came too late, while we played on as if it still held it. If it
   * presses it again before we play a tick without it, the ship would never know that it had let go.
   */
  lapsed = 0;
  /** Ticks the ships flew without its keys, and whether the last one played was without them. */
  lateTicks = 0;
  missed = false;
  /** It has begun this match, so there is someone to play it with. */
  begun = false;
  /** Keys came in since we last sent (Lockstep.owesAck). */
  owesAck = false;
  /** The tick it is at, as last heard. */
  lastRemoteTick = 0;
  /** The host's request to pause waits until it has played all the keys of this guest up to here (Lockstep.pauseAgain). */
  pauseFrom = 0;
  /** What it pressed or asked for before this tick, but which comes only now, counts no more. */
  expired = 0;
  /** Flushes since it was last sent ticks. */
  unsent = 0;
  /** It was lost, or left too far behind, and the others play on without it (Lockstep.leave). */
  gone: boolean;
  /** Nobody is there at all: the seat is the computer's for the whole match. */
  readonly computer: boolean;

  constructor(player: number, computer: boolean) { this.player = player; this.computer = this.gone = computer; }

  /** Whatever we knew of it counts no more: it goes on from tick `n`. */
  startAt(n: number): void {
    this.acked = this.theirsTo = this.keysCame = this.lastRemoteTick = n;
    this.held = this.late = this.lapsed = this.pauseFrom = 0;
    this.owesAck = this.begun = false;
    this.gone = this.computer;
  }
}

/**
 * The host plays the match with one guest, or with several (as many players as the world has ships), at its own pace.
 * Once every guest has begun the match it never waits for one while another is with it. (Whoever runs it has to give up,
 * with `leave`, on a guest who never begins: until then there are no ticks to tell the time by.)
 */
export class Lockstep {
  /** The match, freshly built from the shared seed. */
  world: World;
  /** 0 = host (player 1), 1 and up = a guest (player 2 and up), SPECTATOR = watching only. */
  me: number;
  /** How many play. */
  readonly players: number;
  /** Host: the guests, player 2 first. */
  readonly guests: Guest[] = [];
  /**
   * How far ahead of the tick it plays this player's input is scheduled, so how long after a key press it shows. The
   * guest tunes its own (retune) so that its keys reach the host in time.
   */
  delayTicks: number;
  /** Ticks between world comparisons. */
  hashEvery: number;
  send: Send;
  /**
   * The seed of the world this lockstep plays, sent with every 'in' and 'ticks'. Keys travel on a channel
   * that keeps no order, so one from the duel before can arrive after this one has begun.
   */
  readonly seed: number;
  /** Ticks simulated so far. */
  tick = 0;
  /**
   * Per player: tick -> packed input. Of the ticks played, what counted, on every side. The host also has here
   * what is scheduled for the ones to come, which counts if it is there when their time comes.
   */
  inputs: Map<number, number>[];
  /** This player's own keys as scheduled: the host's are among the inputs, the guest's only a wish until the host has played them. */
  own: Map<number, number>;
  /** Guest: when it scheduled the keys for each tick, by its own clock: the tick it was at, and how far it had fallen behind (KeyTiming). */
  scheduledAt = new Map<number, number>();
  /** Guest: told what input delay its keys need, whenever the host says how they fare. */
  timing: KeyTiming | null = null;
  /** One past the last tick this player's input is scheduled for. */
  scheduledTo = 0;
  /** Guest: the first tick whose keys the host hasn't said it has: every 'in' sends from here on. (The host's: Guest.acked.) */
  acked = 0;
  /** Ticks the ships flew. */
  flownTicks = 0;
  /**
   * Guest: ticks came in since we last sent: say how far we have them, even with nothing of our own
   * to send. (So does the host with a guest's keys: Guest.owesAck.) Once a match ends the host may still be resending its last ticks, and only an
   * answer stops it.
   */
  owesAck = false;
  /** Guest: tick -> own fingerprint. */
  myHashes = new Map<number, number>();
  /** Guest: tick -> host fingerprint. */
  hostHashes = new Map<number, number>();
  awaitingSnapshot = false;
  pendingSnapshot: Snapshot | null = null;
  resyncs = 0;
  /** Milliseconds resyncs may still take, as of the end of the last one (`resyncedAt`). */
  resyncLeft = RESYNC_MS;
  resyncedAt = 0;
  replaying = false;
  /**
   * Any player can pause the match. The request goes with their input,
   * so all sides stop (and resume) on the same tick. While paused, ticks keep
   * counting so inputs keep flowing, but the world doesn't move.
   */
  paused = false;
  /** Who paused or resumed last: 0 host, 1 and up a guest, -1 nobody yet. */
  pausedBy = -1;
  /** How many ticks are counted down as the match begins, and each time it goes on after a pause. The host says (StartInfo.countdown). */
  readonly countdown: number;
  /** The first tick in which the world moves again. Until then it stands still as in a pause, on every side alike. */
  goesAt: number;
  /** What this player asks for with their next input: pause, resume, or nothing. */
  request: 'pause' | 'resume' | null = null;
  /** The last advance found its tick already scheduled (the delay had just shrunk), so it sent no keys. */
  skipped = false;
  /** Keys pressed while that was so. They go with the next ones, or a tap as short as that would be lost. */
  waiting = 0;
  /** Called (not during a resync replay) when the match pauses or resumes. */
  onPause: () => void = () => {};
  /** Called with every player's packed inputs as each tick is played (not during a resync replay), once it is known whether the match is paused. */
  onTick?: (t: number, ...keys: number[]) => void;
  /** Host: called after a tick before which a guest was left so far behind that the others play on without it (see leave). In a long pause too, for a guest whose page is out of sight. */
  onLeftBehind: (player: number) => void = () => {};
  /** Host: who flies for a player that has left, or was never there (a computer's seat): its keys for the tick about to be played. Without one, that ship holds none. */
  autopilot: ((player: number) => Input) | null = null;
  /** Guest or spectator: the tick after the last one the host has told us of. */
  fed = 0;

  /** `computers`: the players that no guest will ever fly for: the host's `autopilot` does. */
  constructor({ world, me, delayTicks, hashEvery, send, computers = [], countdown = 0 }: { world: World; me: number; delayTicks: number; hashEvery: number; send: Send; computers?: readonly number[]; countdown?: number }) {
    this.countdown = this.goesAt = countdown;
    this.world = world;
    this.seed = world.seed;
    this.me = me;
    this.players = world.ships.length;
    this.inputs = world.ships.map(() => new Map());
    if (me === 0) for (let p = 1; p < this.players; p++) this.guests.push(new Guest(p, computers.includes(p)));
    this.several = this.guests.filter((g) => !g.computer).length > 1;
    this.delayTicks = Math.max(1, delayTicks);
    this.hashEvery = Math.max(1, hashEvery);
    this.send = send;
    this.own = me === 0 ? this.inputs[0] : new Map();
  }

  get watching(): boolean { return this.me === SPECTATOR; }

  /** The world doesn't move in this tick: the match is paused, or counted down. */
  get still(): boolean { return this.paused || this.tick < this.goesAt; }

  /** When the world moves again, as sent: never later than a countdown from tick `n`. */
  private goesFrom(goes: unknown, n: number): number { return isInt(goes) ? Math.min(goes, n + this.countdown) : 0; }

  /** Host: ticks played without the keys of the guest whose keys fared worst. */
  get lateTicks(): number { return Math.max(0, ...this.guests.map((g) => g.lateTicks)); }

  /** A player of this match, or -1: nobody. */
  private playerOf(v: unknown): number { return isInt(v) && v >= 0 && v < this.players ? v : -1; }

  /**
   * Go on from a match already under way: the world is at tick `n` (already loaded), paused or not (and `by` whom, as
   * sent), and moves from tick `goes` on. For a spectator who joins it, and for the players when a guest was lost and is back: whatever keys and
   * acknowledgements they had count no more. (Where others played on meanwhile, the host only calls `rejoin`.)
   */
  startAt(n: number, paused: boolean, by: unknown, goes: unknown): void {
    this.tick = this.fed = n;
    this.goesAt = this.goesFrom(goes, n);
    this.paused = paused;
    this.pausedBy = this.playerOf(by);
    if (this.watching) return;
    for (const m of [...this.inputs, this.own, this.scheduledAt]) m.clear();
    for (const g of this.guests) g.startAt(n);
    this.scheduledTo = this.acked = n;
    this.waiting = 0;
    this.owesAck = this.skipped = false;
    this.request = null;
  }

  /** Host: this player's keys are not (or no more) its own: it has left, or a computer has its seat. */
  isGone(player: number): boolean { return !!this.guests[player - 1]?.gone; }

  /** Host: the guests who hold up the match when it stands still: they are still to say their first word in it, or have long said nothing. */
  get unheard(): number[] { return this.guests.filter((g) => !g.gone && (!g.begun || this.silent(g))).map((g) => g.player); }

  /** Host: play on without this guest, whose ship lets go of its keys (or goes to the `autopilot`). It is sent no more ticks, and what it still says is ignored. */
  leave(player: number): void {
    const g = this.guests[player - 1];
    g.startAt(this.tick);
    g.gone = true;
    this.forgetKeys(player);
  }

  /** Host: a guest who had left is back, on a new connection, and was sent the world as it is now: it goes on from here. The others never stopped. */
  rejoin(player: number): void {
    this.guests[player - 1].startAt(this.tick);
    this.guests[player - 1].begun = true; // (nobody waits for its first word)
    this.forgetKeys(player);
  }

  /** What a player had scheduled is not played. */
  private forgetKeys(player: number): void {
    for (const t of this.inputs[player].keys()) if (t >= this.tick) this.inputs[player].delete(t);
  }

  /** Guest or spectator: ticks the host has told us of that we haven't played yet. */
  get backlog(): number { return this.fed - this.tick; }

  /** Host: ticks played since the one a guest was at when last heard from. */
  private aloneFor(g: Guest): number { return this.tick - g.lastRemoteTick; }

  /** Host: whether to deal with the guests one by one: the host of a match for two waits for its only one instead. */
  private readonly several: boolean;

  /** In ticks: how long the host plays on for a guest who says nothing. */
  private get patience(): number { return Math.round(ALONE_SECONDS / this.world.dt); }

  /** Host: a guest who has not got on with the match lately. */
  private silent(g: Guest): boolean { return this.aloneFor(g) >= this.patience; }

  /** Host: ...and one so far behind that with another tick we would no longer have all that it lacks. */
  private tooFar(g: Guest): boolean { return this.aloneFor(g) >= HISTORY_TICKS - 1; }

  /**
   * Host: whether to play on: every guest has begun the match, and one at least has got on with it lately. Or there is
   * still something of theirs to play: the pause of a page out of sight, say, which plays no more itself. (But a guest
   * who is too far behind is no company.)
   */
  get accompanied(): boolean {
    const here = this.guests.filter((g) => !g.gone);
    if (!here.length) return this.autopilot !== null;
    return here.every((g) => g.begun) && here.some((g) => !this.tooFar(g) && (!this.silent(g) || g.theirsTo > this.tick || g.late !== 0));
  }

  /** Try to simulate one tick. `local` is this player's input right now. Returns false if it can't be yet: the host has not said how it went, or waits as every guest has gone silent. */
  advance(local: Input): boolean {
    if (this.me === 0) {
      if (!this.accompanied) { for (const g of this.guests) g.owesAck = true; return false; } // (and asks for a word from them)
      this.scheduleNext(local);
    } else {
      this.scheduleNext(local);
      if (!this.inputs[0].has(this.tick)) return false; // (a spectator may have been fed later ones: see 'feed')
    }
    this.stepOnce();
    return true;
  }

  /**
   * Schedule the input that goes with tick `now`, unless it already is. (The guest goes on by its own clock while the
   * host's word on some ticks is late: OnlineSession.step.)
   */
  scheduleNext(local: Input, now = this.tick): void {
    if (this.watching) return;
    const t = now + this.delayTicks;
    let next = this.scheduledTo;
    // After the delay shrinks, ticks up to t are already scheduled: this tick's keys wait for the next.
    const bits = packInput(local);
    this.skipped = next > t;
    if (this.skipped) { this.waiting |= bits & ~(this.own.get(next - 1) ?? 0); return; }
    // After it grows, the keys held last carry on through the gap (without asking to pause again).
    const held = (this.own.get(next - 1) ?? 0) & CONTROL_BITS;
    for (; next < t; next++) this.schedule(next, held, now);
    this.schedule(t, bits | this.waiting | (this.me === 0 ? 0 : this.takeRequest()), now);
    this.waiting = 0;
  }

  /** The request that goes with the input for the next tick. */
  takeRequest(): number {
    const ask = this.request === 'pause' ? PAUSE_BIT : this.request === 'resume' ? RESUME_BIT : 0;
    this.request = null;
    return ask;
  }

  /**
   * This player's page is going out of sight, where it plays no more ticks: ask for a pause right away, with no
   * key held. The host's is there at once.
   */
  pauseNow(): void {
    if (this.watching || (this.me === 0 && this.paused)) return;
    this.request = 'pause';
    for (const g of this.guests) g.pauseFrom = 0;
    if (this.me === 0) this.stepOnce();
    // (Not once more if the last thing we said was that, or a page that comes and goes would get ever further ahead.)
    else if ((this.own.get(this.scheduledTo - 1) ?? 0) & PAUSE_BIT) this.request = null;
    else this.schedule(this.scheduledTo, this.takeRequest(), this.tick);
    this.flush();
  }

  /** Host: pause the match as if player `p` had asked for it now, if it isn't. */
  pauseFor(p: number): void {
    if (this.paused) return;
    this.stepOnce(p);
  }

  /** Host: a guest's page is out of sight: pause with the next tick, as if its request had come. */
  guestLooksAway(player = 1): void {
    const g = this.guests[player - 1];
    if (!this.paused && !g.gone) g.late = g.late & CONTROL_BITS | PAUSE_BIT;
  }

  /**
   * This player's page is back: make sure of the pause. Another player may have asked to go on before they knew
   * that we were away, in keys the host has yet to play: so ask once more, after those. It changes nothing if
   * the match still stands.
   */
  pauseAgain(): void {
    this.request = 'pause';
    for (const g of this.guests) g.pauseFrom = g.theirsTo;
  }

  schedule(t: number, bits: number, now: number): void {
    this.own.set(t, bits);
    if (this.me !== 0 && !this.timing?.catchingUp) this.scheduledAt.set(t, now + (this.timing?.behind ?? 0));
    this.scheduledTo = t + 1;
  }

  /** Host: decide on every player's input for this tick, with what is here. */
  settle(): void {
    const t = this.tick, [mine] = this.inputs;
    const ask = this.guests.every((g) => g.gone || t >= g.pauseFrom) ? this.takeRequest() : 0;
    mine.set(t, (mine.get(t) ?? 0) | ask);
    for (const g of this.guests) this.settleFor(g);
  }

  /** Host: ...and on a guest's. */
  private settleFor(g: Guest): void {
    const t = this.tick, theirs = this.inputs[g.player];
    if (g.gone) {
      // (Something is there already if the match is paused in its name: pauseFor.)
      if (!theirs.has(t)) theirs.set(t, this.autopilot && !this.still ? packInput(this.autopilot(g.player)) : 0);
      return;
    }
    const came = theirs.get(t);
    if (came !== undefined) g.held = came & CONTROL_BITS;
    // (Only others can keep us playing for this long without its keys: its ship drifts.)
    else if (this.several && t - g.keysCame >= this.patience) g.held = 0;
    g.missed = came === undefined;
    // (Asked for something else since, in time, they mean that.)
    const late = came !== undefined && came & ~CONTROL_BITS ? g.late & CONTROL_BITS : g.late;
    const bits = (came ?? g.held) | late;
    // Let go of and pressed again, all too late: a tick without it first, and the press with the next.
    const again = bits & g.lapsed;
    theirs.set(t, bits & ~again);
    g.late = again;
    g.lapsed = 0;
  }

  /**
   * Aim for an input delay of `ticks`. A longer delay starts at once (the next input goes
   * further ahead, and the last one fills the gap). A shorter one comes a tick at a time
   * (this is called once a frame): the next advance finds its tick already scheduled and
   * sends no keys. At 60 frames a second a frame plays two ticks, so the frame's keys still
   * go with the other; on a faster screen a frame plays one, so it shrinks no faster than
   * every other advance, and a key change is never more than a frame late.
   */
  retune(ticks: number): void {
    if (this.watching) return;
    const want = Math.max(1, Math.min(MAX_DELAY_TICKS, Math.round(ticks)));
    if (want > this.delayTicks) this.delayTicks = want;
    // Not while a skip from the last one is still to come (a stall would pile them up), nor
    // right after one (on a screen fast enough to play a tick a frame, no keys would go at all).
    else if (want < this.delayTicks && this.scheduledTo <= this.tick + this.delayTicks && !this.skipped) this.delayTicks--;
  }

  /** `pausedFor`: the player in whose name the match is to be paused with it (pauseFor). */
  stepOnce(pausedFor?: number): void {
    const t = this.tick;
    const behind = this.several ? this.guests.filter((g) => !g.gone && this.tooFar(g)) : [];
    for (const g of behind) this.leave(g.player);
    if (pausedFor !== undefined) this.inputs[pausedFor].set(t, PAUSE_BIT);
    if (this.me === 0) this.settle();
    const ins = this.inputs.map((keys) => keys.get(t)!);
    const flip = pauseFlip(ins, this.paused);
    if (flip >= 0) {
      this.paused = !this.paused;
      this.pausedBy = flip;
      if (!this.paused) this.goesAt = t + this.countdown;
      if (!this.replaying) this.onPause();
    }
    if (!this.replaying) this.onTick?.(t, ...ins);
    if (!this.still) {
      if (!this.replaying) this.flownTicks++;
      for (const g of this.guests) if (!g.gone && g.missed) g.lateTicks++;
      this.world.step(ins.map(unpackInput));
    }
    this.tick++;
    // Keep a few seconds of history so a resync can replay from the host's snapshot.
    const old = this.tick - HISTORY_TICKS;
    for (const keys of this.inputs) keys.delete(old);

    if (this.pendingSnapshot && this.pendingSnapshot.n === this.tick) this.applySnapshot(this.pendingSnapshot);
    if (this.tick % this.hashEvery === 0 && !this.replaying) {
      const h = hashWorld(this.world);
      if (this.me === 0) this.send({ type: 'hash', t: this.tick, h });
      else { this.myHashes.set(this.tick, h); this.compareHashes(this.tick); }
    }
    for (const g of behind) this.onLeftBehind(g.player);
  }

  /** This player's turns already scheduled but not yet played here, from tick `from` on: left counts +1, right -1. */
  queuedTurns(from = this.tick): number {
    if (this.watching) return 0;
    let n = 0;
    for (let t = from; t < this.scheduledTo; t++) {
      const b = this.own.get(t);
      if (b === undefined) continue;
      const i = unpackInput(b);
      n += (i.left ? 1 : 0) - (i.right ? 1 : 0);
    }
    return n;
  }

  /**
   * Guest: send every input the host hasn't said it has, and how far we have its ticks. Host: every tick
   * played that a guest hasn't said it has, and how far we have its keys. Call once
   * per frame: a frame with nothing new still sends again what may have been lost.
   * Keep calling it after the match ends until the other side has it all (Game.frame), or
   * a guest that lost the last ticks could never play to the end.
   */
  flush(): void {
    if (this.watching) return;
    if (this.me === 0) {
      for (const g of this.guests) {
        if (g.gone || (g.acked >= this.tick && !g.owesAck)) continue;
        g.unsent++;
        if (!this.several || g.owesAck || this.tick - g.keysCame < this.patience || g.unsent >= FLUSHES_PER_TRY) this.flushTo(g);
      }
      return;
    }
    if (this.acked >= this.scheduledTo && !this.owesAck) return;
    this.owesAck = false;
    const b: number[] = [];
    for (let t = this.acked; t < this.scheduledTo; t++) b.push(this.own.get(t)!);
    this.send({ type: 'in', w: this.seed, t: this.acked, b, at: this.tick, ack: this.fed });
  }

  private flushTo(g: Guest): void {
    g.owesAck = false;
    g.unsent = 0;
    const b: number[] = [], to = this.several ? Math.min(this.tick, g.acked + TICKS_AT_ONCE) : this.tick;
    for (let t = g.acked; t < to; t++) for (const keys of this.inputs) b.push(keys.get(t)!);
    this.send({ type: 'ticks', w: this.seed, t: g.acked, b, ack: g.theirsTo, came: g.keysCame }, g.player);
  }

  /** Handle a lockstep message, at the host from guest `from`; false if it is not one. */
  receive(msg: Received, from = 1): boolean {
    switch (msg.type) {
      case 'in': {
        // The guest's keys, for the host. Only whole tick numbers and input bit masks are taken from the other side.
        const { t, b, ack, at } = msg, g = this.guests[from - 1];
        if (!g || g.gone || !isInt(t) || !Array.isArray(b) || !isInt(ack) || !isInt(at)) return true;
        // Only for this duel: a late one from the last (it started from tick 0 too) would fill in
        // keys nobody pressed, and say it has our ticks when it doesn't, so we would stop sending them.
        if (msg.w !== this.seed || ack > this.tick || at > ack) return true;
        // ...with nothing left out before them, and only for ticks near ours, so a flood can't pile up
        // inputs that are never pruned.
        if (t > g.theirsTo || t + b.length > this.tick + 2 * MAX_DELAY_TICKS + HISTORY_TICKS) return true;
        g.begun = true;
        const had = g.theirsTo;
        // After a long silence through which the others played on: what it did in it counts no more, however many messages tell of it.
        if (this.several && this.tick - g.keysCame > this.patience) g.expired = this.tick - this.patience;
        for (let i = g.theirsTo - t; i < b.length; i++) this.takeKeys(g, isInt(b[i]) ? b[i] & ALL_BITS : 0);
        if (t + b.length > had) g.keysCame = this.tick;
        if (b.length) g.owesAck = true;
        // Messages can arrive out of order: an older one says less.
        g.lastRemoteTick = Math.max(g.lastRemoteTick, at);
        g.acked = Math.max(g.acked, ack);
        return true;
      }
      case 'ticks': {
        // What the host has played, for a guest: every player's input, tick by tick.
        const { t, b, ack, came } = msg, n = this.players;
        if (this.me === 0 || this.watching || !isInt(t) || !Array.isArray(b) || b.length % n || !isInt(ack) || !isInt(came)) return true;
        const to = t + b.length / n;
        if (msg.w !== this.seed || ack > this.scheduledTo || t > this.fed || to > this.tick + HISTORY_TICKS) return true;
        for (let i = this.fed - t; i < b.length / n; i++) this.takeTick(...b.slice(n * i, n * (i + 1)));
        this.owesAck = true;
        // How our keys fare: how far ahead the first of those that came since should have been scheduled to be just in
        // time (it waited longest). With none come, the next should already have been. (An older word says nothing new.)
        const at = this.scheduledAt.get(this.acked), needed = ack > this.acked ? Math.min(came, to) : to;
        if (this.timing && at !== undefined && ack >= this.acked && to >= this.fed) this.timing.add(needed - at + this.timing.behind, this.backlog);
        for (; this.acked < ack; this.acked++) { this.own.delete(this.acked - HISTORY_TICKS); this.scheduledAt.delete(this.acked); }
        return true;
      }
      case 'feed': {
        // Spectators only: every player's input, tick by tick, for ticks we haven't been fed yet.
        const { t, b } = msg, n = this.players;
        if (!this.watching || !isInt(t) || !Array.isArray(b) || b.length % n) return true;
        if (t < this.tick - HISTORY_TICKS) return true;
        if (t + b.length / n > this.tick + 4 * HISTORY_TICKS) {
          // Too far ahead to keep: we have fallen far behind (a hidden tab stops playing but keeps
          // receiving). Dropping these would leave a gap we could never play past, so ask for the
          // host's world instead and jump to it.
          this.askForSnapshot();
          return true;
        }
        b.forEach((v: unknown, i) => this.inputs[i % n].set(t + Math.floor(i / n), isInt(v) ? v & ALL_BITS : 0));
        this.fed = Math.max(this.fed, t + b.length / n);
        return true;
      }
      case 'hash':
        // Only the host sends fingerprints, for ticks near the guest's (or a spectator's).
        if (this.me === 0 || !this.nearTick(msg.t) || !isInt(msg.h)) return true;
        this.hostHashes.set(msg.t, msg.h);
        this.compareHashes(msg.t);
        return true;
      case 'resync':
        if (this.guests[from - 1]?.gone === false) { this.flush(); this.send({ type: 'snap', n: this.tick, s: saveWorld(this.world), p: this.paused, by: this.pausedBy, goes: this.goesAt }, from); }
        return true;
      case 'snap': {
        // Only the guest (or a spectator) takes a snapshot, and only the one it asked for after a mismatch.
        const { n } = msg;
        if (this.me === 0 || !this.awaitingSnapshot || this.pendingSnapshot || !msg.s || typeof msg.s !== 'object') return true;
        if (!isInt(n)) return true;
        // Never older than our input history, which the replay on top of it needs. The keys travel
        // on a channel of their own, so they can run on ahead of a snapshot held up on the way:
        // ask for a newer one, or we would never ask again (tla/Lockstep.Resync.cfg).
        if (n < this.tick - HISTORY_TICKS + 1) { this.awaitingSnapshot = false; this.askForSnapshot(); return true; }
        // Its state is checked as it loads (netstate.ts). A spectator schedules no input of its own,
        // so it jumps straight to a snapshot ahead of it, however far behind it has fallen; a guest
        // plays on to that tick first (it is told of the ticks up to there, now or soon).
        if (n <= this.tick || this.watching) this.applySnapshot(msg as Snapshot);
        else if (n <= this.tick + HISTORY_TICKS) this.pendingSnapshot = msg as Snapshot;
        return true;
      }
      default:
        return false;
    }
  }

  /** Host: a guest's keys for the next tick we had none for. */
  private takeKeys(g: Guest, bits: number): void {
    const t = g.theirsTo++, theirs = this.inputs[g.player];
    if (t >= this.tick) { theirs.set(t, bits); return; }
    // Too late: that tick was played as if they still held what they held before. What they pressed, however
    // briefly, counts with the next, and so does the latest of what they asked for.
    // (But not what it did in a long silence: a shot or a pause that nobody expects any more.)
    const old = t < g.expired, asked = old ? 0 : bits & ~CONTROL_BITS;
    if (!old) g.late = (asked ? g.late & CONTROL_BITS : g.late) | asked | (bits & CONTROL_BITS & ~g.held);
    g.held = bits & CONTROL_BITS;
    g.lapsed |= (theirs.get(this.tick - 1) ?? 0) & CONTROL_BITS & ~bits;
  }

  /** Guest or spectator: every player's input for the next tick we had none for. */
  takeTick(...keys: unknown[]): void {
    keys.forEach((v, p) => this.inputs[p].set(this.fed, isInt(v) ? v & ALL_BITS : 0));
    this.fed++;
  }

  /** A tick close enough to ours to be honest: within the kept input history either way. */
  nearTick(t: unknown): t is number {
    return typeof t === 'number' && Number.isInteger(t) && t >= this.tick - HISTORY_TICKS + 1 && t <= this.tick + HISTORY_TICKS;
  }

  compareHashes(t: number): void {
    if (!this.myHashes.has(t) || !this.hostHashes.has(t)) return;
    const same = this.myHashes.get(t) === this.hostHashes.get(t);
    this.myHashes.delete(t); this.hostHashes.delete(t);
    for (const k of this.myHashes.keys()) if (k < t) this.myHashes.delete(k);
    for (const k of this.hostHashes.keys()) if (k < t) this.hostHashes.delete(k);
    if (!same) this.askForSnapshot();
  }

  /** Guest or spectator: ask the host for its world (once, until it arrives). */
  askForSnapshot(): void {
    if (this.awaitingSnapshot) return;
    this.awaitingSnapshot = true;
    this.send({ type: 'resync' });
  }

  /**
   * Guest: take the host's world from tick n, then replay our own later ticks on top of it, silently.
   * A spectator also jumps forward this way, to a tick it hasn't reached yet.
   * Throws if that world can't be played, or takes too long (RESYNC_MS).
   */
  applySnapshot({ n, s, p, by, goes }: Snapshot): void {
    this.pendingSnapshot = null;
    this.awaitingSnapshot = false;
    this.myHashes.clear(); this.hostHashes.clear();
    this.resyncs++;
    const now = this.tick;
    const w = this.world;
    const began = performance.now();
    this.resyncLeft = Math.min(RESYNC_MS, this.resyncLeft + (began - this.resyncedAt) * RESYNC_SHARE);
    const spend = () => { if (performance.now() - began > this.resyncLeft) throw new TooSlowError('worlds that take too long to catch up from'); };
    const onEvent = w.onEvent, events = w.events.length;
    w.onEvent = undefined;
    loadWorld(w, s);
    const wasPaused = this.paused, wasBy = this.pausedBy;
    this.paused = p === true;
    this.pausedBy = this.playerOf(by);
    this.goesAt = this.goesFrom(goes, n);
    this.tick = n;
    if (n > now) {
      // Jumping ahead (a spectator): inputs before the snapshot will never be played.
      this.fed = Math.max(this.fed, n);
      for (const m of this.inputs) for (const k of m.keys()) if (k < n) m.delete(k);
    }
    this.replaying = true;
    while (this.tick < now) { this.stepOnce(); spend(); }
    this.replaying = false;
    this.resyncedAt = performance.now();
    this.resyncLeft -= this.resyncedAt - began;
    w.events.length = events;
    w.onEvent = onEvent;
    if (this.paused !== wasPaused || (this.paused && this.pausedBy !== wasBy)) this.onPause();
  }
}

/** Carries messages to one other browser: a NetLink, a spectator's connection, or a test's stand-in. */
export interface Channel {
  send(msg: NetMessage): void;
  close(): void;
  onMessage: (msg: Received) => void;
  /**
   * The connection is gone. Never called during a send(), though PeerJS may only notice then that it
   * is: whoever sends can finish what they are doing.
   */
  onClose: () => void;
  /** Part of a long message came, with more to follow: nothing to read yet, but the other side is there. */
  onPart?: () => void;
  /** PeerJS reported an error, of this type, on the open connection (one it closes over also comes through onClose). */
  onError?: (kind: string) => void;
  /** Host: someone joined after the other player. Return false to turn them away. */
  onSpectator?: ((ch: Channel) => boolean) | null;
  /**
   * Host: the other player is gone, so hang up on them and give the seat to whoever joins next. Says whether
   * they can: the state of our link to the matchmaking server, which the room code lives on.
   */
  freeSeat?: () => BrokerState;
  /** Host: nobody has the seat, or is on their way to it, and it is not kept for anyone. */
  readonly seatFree?: boolean;
  /** What the guest asks for its seat with: a secret between its browser and the host. Whoever brings it again is the same guest. */
  readonly token?: string;
  /** Guest: the host kept our seat, in a match we were lost from. It sends us that next. */
  readonly back?: boolean;
  /** Host: the guest is lost in the middle of a match, so hang up, but give the seat to nobody but them (their token: `token`, if they had it from this host's page before a reload). Else as freeSeat. */
  holdSeat?: (token?: string) => BrokerState;
  /** Host: hang up on the guest, and give the seat to nobody: whoever joins from now on comes through onSpectator, that guest too. Says as freeSeat, which opens the seat again. */
  closeSeat?: () => BrokerState;
  /** Host: the link to the matchmaking server, which the room code lives on. */
  readonly broker?: BrokerState;
  /** Host: the guest asks for its seat again though it still has it. Say whether it was lost, unnoticed until now, and the seat is held for it (holdSeat). */
  onReturn?: () => boolean;
}

/** The longest token the host takes. */
const MAX_TOKEN = 64;

/**
 * Host: answer whoever is on `conn` once they ask. Chromium now and then never sends what the
 * host says on a connection the joiner has just opened, though it is open: everything sent in
 * that moment is lost (about one join in a hundred with the page busy), while nothing is once the
 * joiner's first message has come. The answer is told the token they asked with, if any, and whether they only want to watch.
 */
export function whenAsked(conn: DataConnection, answer: (token: string, watch: boolean) => void): void {
  let opened = false, asked = false, done = false, token = '', watch = false;
  const go = () => {
    if (done || !opened || !asked || !conn.open) return;
    done = true;
    conn.off('data', onData);
    answer(token, watch);
  };
  const onData = (raw: unknown) => {
    const ask = raw as { token?: unknown; watch?: unknown } | null, t = ask?.token;
    if (!asked && typeof t === 'string' && t.length <= MAX_TOKEN) token = t;
    if (!asked) watch = ask?.watch === true;
    asked = true;
    go();
  };
  conn.on('data', onData);
  conn.on('open', () => { opened = true; go(); });
  conn.on('close', () => { done = true; conn.off('data', onData); });
}

/** Host: the connection to one spectator, or to a player beyond the second. */
export class PeerChannel implements Channel {
  conn: DataConnection;
  token: string;
  /** For a player's keys, alongside `conn` (KEYS_CHANNEL). */
  keys: RTCDataChannel | null;
  closed = false;
  onMessage: (msg: Received) => void = () => {};
  onPart: () => void = () => {};
  onError: (kind: string) => void = () => {};
  onClose: () => void = () => {};

  constructor(conn: DataConnection, token = '', keys: RTCDataChannel | null = null) {
    this.conn = conn;
    this.token = token;
    this.keys = keys;
    keys?.addEventListener('message', (e: MessageEvent) => {
      const data = this.closed ? null : readKeys(e);
      if (data) this.onMessage(data);
    });
    const joiner = new PartJoiner();
    conn.on('data', (raw) => {
      if (this.closed) return;
      const data = joiner.take(raw);
      if (data === undefined) this.onPart();
      else if (isReceived(data)) this.onMessage(data);
    });
    conn.on('close', () => { if (!this.closed) { this.closed = true; queueMicrotask(() => this.onClose()); } });
    conn.on('error', (err) => { if (!this.closed) this.onError(errorKind(err)); });
  }

  send(msg: NetMessage): void {
    if (byKeysChannel(msg)) { sendKeys(this.keys, msg); return; }
    if (this.conn.open) for (const m of inParts(msg)) this.conn.send(m);
  }

  close(): void {
    this.closed = true; // a deliberate close is not reported through onClose
    try { this.conn.close(); } catch { /* already gone */ }
  }
}

/**
 * The steps of hosting or joining, in order: loading PeerJS, reaching the
 * matchmaking server, opening the direct connection to the host, the host's
 * first answer, and (in OnlineSession) the two games checking they match.
 * Shown while it happens and named in reports.
 */
export type JoinStage = 'library' | 'server' | 'connect' | 'answer' | 'hello';

/** Hosting or joining failed: at which step, why (`kind`: a PeerJS error type or our own word), and what to tell the player. */
export class JoinError extends Error {
  stage: JoinStage;
  kind: string;

  constructor(stage: JoinStage, kind: string, message: string) {
    super(message);
    this.name = 'JoinError';
    this.stage = stage;
    this.kind = kind;
  }
}

/**
 * What goes wrong online that players can mend themselves, by what they are told to do (check the code or the connection,
 * reload, try another network or browser) and we can't by changing the game: kinds of JoinError, and of PeerJS's errors
 * on a connection in use. They go to Sentry's logs; every other kind, a new one too, is reported as an error. So is a
 * matchmaking server that can't be reached: it may be down or wrong in net.json, and a player who is offline reports nothing.
 */
const PLAYERS_TO_MEND: ReadonlySet<string> = new Set([
  // The room: no such code, taken, or the host's page is closed or asleep ('timeout').
  'peer-unavailable', 'full', 'timeout',
  // One of the two has to reload.
  'older', 'newer', 'version',
  // The internet connection, also to the matchmaking server, once that was reached.
  'load', 'download', 'lost', 'network', 'socket-closed', 'disconnected',
  // No direct connection between the two networks, or one that dropped.
  'closed', 'negotiation-failed', 'connection-closed',
  'browser-incompatible',
]);

/** Those that are ours to mend if they come while the matchmaking server is still to be reached. */
const SERVER_UNREACHED: ReadonlySet<string> = new Set(['timeout', 'network', 'socket-closed', 'disconnected']);

/** Whether players can mend this kind of failure (at this step, if it was one of joining) themselves, so that it is no error of the game's. */
export const playersCanMend = (kind: string, stage?: string): boolean => PLAYERS_TO_MEND.has(kind) && !(stage === 'server' && SERVER_UNREACHED.has(kind));

const SERVER_LOST = 'Lost touch with the matchmaking server. Check your internet connection and try again.';
const NO_DIRECT = 'Could not open a direct connection to the other player. Some networks (strict firewalls, some office, school and mobile networks) block it: try again, or try another network such as a phone hotspot.';
export const NO_GAME = 'No game with that code. Check it, or ask your friend to host again.';

/** A PeerJS error's type ('message-too-big'...), for reports. Not its message, which can name the room code. */
function errorKind(err: unknown): string {
  const type = (err as { type?: unknown } | null)?.type;
  return typeof type === 'string' ? type : 'error';
}

/** A PeerJS error (or anything thrown) at this step, in words a player can act on. */
export function joinError(stage: JoinStage, err: unknown): JoinError {
  if (err instanceof JoinError) return err;
  const kind = errorKind(err);
  switch (kind) {
    case 'browser-incompatible': return new JoinError(stage, kind, 'This browser cannot make peer-to-peer connections. Try an up-to-date Chrome, Firefox or Safari.');
    case 'peer-unavailable': return new JoinError(stage, kind, NO_GAME);
    case 'network': case 'socket-error': case 'socket-closed': case 'server-error': case 'disconnected':
      return new JoinError(stage, kind, SERVER_LOST);
    case 'webrtc': case 'negotiation-failed': case 'connection-closed':
      return new JoinError(stage, kind, NO_DIRECT);
    default: {
      const why = (err as { message?: unknown } | null)?.message;
      return new JoinError(stage, kind, `Could not connect${typeof why === 'string' && why ? ` (${why})` : ''}. Try again.`);
    }
  }
}

/** How the host's link to the matchmaking server is doing: down ('lost'), back, or not coming back so the room code is dead ('gone'). */
export type BrokerState = 'lost' | 'back' | 'gone';

/** How long a connection stays open after our last words, or they would never arrive. */
export const GOODBYE_MS = 200;

/** Seconds between tries to get the host's matchmaking link back. */
const RECONNECT_SECONDS = 2;
/** After a reload, how often and how long apart (ms) the host tries to get its old room code back before it takes a new one. */
const REOPEN_TRIES = 5, REOPEN_WAIT_MS = 1000;
/** ...and how long the seat is only for the guest who had it: they try again every few seconds (OnlineLobby.waitForHost). */
const EXPECTED_MS = 15_000;

/** Bytes of keys messages waiting to go out above which a frame's keys are not queued. */
export const KEYS_BUFFER_LIMIT = 4096;

/**
 * The channel for the guest's keys ('in' messages) and the ticks the host has played ('ticks'), opened on the same connection as
 * PeerJS's own, so it works whenever that does. Set up the same way on both ends
 * (negotiated, on a stream PeerJS never takes: it opens one channel, on stream 0 or 1),
 * so there is nothing more to agree. It never resends and keeps no order (Lockstep.flush
 * repeats what may have been lost).
 */
const KEYS_CHANNEL: RTCDataChannelInit = { negotiated: true, id: 16, ordered: false, maxRetransmits: 0 };
/** What goes on it: the guest's keys, and the ticks the host has played. */
const byKeysChannel = ({ type }: { type: string }) => type === 'in' || type === 'ticks';
/** A message that came on it, or null: nothing else is taken from there. */
function readKeys({ data }: MessageEvent): Received | null {
  if (typeof data !== 'string') return null;
  try {
    const msg: unknown = JSON.parse(data);
    return isReceived(msg) && byKeysChannel(msg) ? msg : null;
  } catch { return null; }
}
/** Each message repeats everything not yet acknowledged, so when the link is choked a queue of them only adds to the jam: skip this frame's and send the next. */
function sendKeys(keys: RTCDataChannel | null, msg: NetMessage): void {
  if (keys?.readyState === 'open' && keys.bufferedAmount <= KEYS_BUFFER_LIMIT) keys.send(JSON.stringify(msg));
}

/** A room code as rooms are named by it, however it was typed. */
export function normalizeCode(code: unknown): string {
  return String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The room code an invite link in `text` carries, or null. It ends at the first thing that is not a letter or digit. */
export function linkCode(text: string): string | null {
  const code = /[?&]join=([A-Z0-9]+)/i.exec(text)?.[1];
  return code ? normalizeCode(code) : null;
}

/**
 * The connection to the other player, through a PeerJS broker. The host's
 * NetLink also takes later callers as spectators (onSpectator), each on its
 * own PeerChannel.
 */
export class NetLink implements Channel {
  net: NetConfig;
  peer: PeerType | null = null;
  conn: DataConnection | null = null;
  /** The players' keys, alongside `conn` (KEYS_CHANNEL). */
  keys: RTCDataChannel | null = null;
  /** Host: those on their way to the open seat, who have yet to get through. */
  knocks = new Set<DataConnection>();
  /** Host: those who got through while the seat was being taken: each asks again (NetLink.attach) once we know whether it was. */
  #late: (() => void)[] = [];
  /** The two games may talk: until then anything we say could arrive before the host's welcome, where the joiner takes it for an older build's. */
  joined = false;
  /** Host: the link to the matchmaking server, as onBroker last said. */
  broker: BrokerState = 'back';
  /** Guest: ours. Host: that of whoever last took the seat. */
  token = '';
  /** Host: the seat is kept for the guest with that token. */
  kept = false;
  back = false;
  /** Joining: we only want to watch. */
  #watch = false;
  /** Host of a room opened again: the seat is for the guest with this token until then (performance.now()), so nobody who watched is quicker. */
  #expected: { token: string; until: number } | null = null;
  onReturn: () => boolean = () => false;
  /** Host: someone joined after the other player. Return false to turn them away. */
  onSpectator: ((ch: Channel) => boolean) | null = null;
  onClose: () => void = () => {};
  onPart: () => void = () => {};
  onError: (kind: string) => void = () => {};
  /** Each step of hosting or joining as it begins. */
  onStage: (stage: JoinStage) => void = () => {};
  /** Host: the link to the matchmaking server dropped, came back, or is gone for good (the room code no longer works). */
  onBroker: (state: BrokerState) => void = () => {};
  /** Host: someone knocked to take the seat but their connection never opened. */
  onKnockFailed: (err: JoinError) => void = () => {};
  /** close() was called: hosting or joining still on the way must go no further. */
  #closed = false;
  #onMessage: ((msg: Received) => void) | null = null;
  /** Messages that arrived before anyone listened (between joining and the session starting). */
  #queue: Received[] = [];
  /** Joining: waiting for the host to say whether we play or watch. */
  #welcome: { resolve: (role: 'play' | 'watch') => void; reject: (err: Error) => void } | null = null;

  constructor(net: NetConfig) {
    this.net = net;
  }

  get onMessage(): (msg: Received) => void { return this.#onMessage ?? (() => {}); }
  set onMessage(fn: (msg: Received) => void) {
    this.#onMessage = fn;
    while (this.#queue.length) fn(this.#queue.shift()!);
  }

  async load(): Promise<typeof PeerType> {
    this.onStage('library');
    try {
      // Its own chunk of the build, loaded only when someone plays online, so offline play never needs it.
      const { Peer } = await import('peerjs');
      return Peer;
    } catch {
      throw new JoinError('library', 'load', 'Could not load the online play part of the game. Check your internet connection, reload the page and try again.');
    }
  }

  newCode(): string {
    const { roomCodeAlphabet: abc, roomCodeLength: n } = this.net;
    let code = '';
    const rnd = crypto.getRandomValues(new Uint32Array(n));
    for (let i = 0; i < n; i++) code += abc[rnd[i] % abc.length];
    return code;
  }

  /** Register a room code with the broker: the one of the room `again`, if we can have it back. Resolves with the code; `onConnected` fires when the other player joins, and again for the next one after freeSeat. */
  async host(onConnected: () => void, again?: RoomToReopen): Promise<string> {
    const Peer = await this.load();
    const triesForOld = again ? REOPEN_TRIES : 0;
    for (let attempt = 0; attempt < triesForOld + 5; attempt++) {
      const old = attempt < triesForOld;
      const code = old ? again!.code : this.newCode();
      try {
        this.peer = await this.openWhileWanted(Peer, this.net.roomPrefix + code);
      } catch (err) {
        if ((err as PeerError<string>)?.type !== 'unavailable-id') throw err;
        // Someone else has that code: roll again. Or it is still ours, from before the reload: a moment later it is free.
        if (old) await new Promise((r) => setTimeout(r, REOPEN_WAIT_MS));
        continue;
      }
      if (old && again!.token) this.#expected = { token: again!.token, until: performance.now() + EXPECTED_MS };
      this.keepRoom(this.peer);
      this.peer.on('connection', (conn: DataConnection) => {
        // The first whose connection gets through, and who asks, has the seat; the others watch. Not
        // the first to knock: a joiner who gave up and tried again sends no word that the first try
        // is over, and it must not keep the second one out.
        // (With the seat taken, this is a spectator, or the guest coming back: what they ask with tells.)
        if (!this.joined) this.knocks.add(conn);
        this.attach(conn, false).then((role) => {
          if (role === 'watch') { this.knocks.delete(conn); return; }
          this.joined = true;
          this.kept = false;
          this.#expected = null;
          this.knocks.clear(); // the others may still get in, to watch, but most likely one is this joiner's own first try
          onConnected();
          this.askAgain();
        }, (err) => {
          const awaited = this.knocks.delete(conn);
          if (this.conn === conn) this.conn = this.keys = null; // free for the next
          try { conn.close(); } catch { /* already gone */ }
          this.askAgain();
          if (awaited && !this.conn && !this.knocks.size) this.onKnockFailed(joinError('connect', err));
        });
      });
      return code;
    }
    throw new JoinError('server', 'codes-taken', 'Could not get a free room code. Try again.');
  }

  /** Host: the seat has been taken, or is open again after all: answer those who got through meanwhile. */
  askAgain(): void {
    for (const ask of this.#late.splice(0)) ask();
  }

  /** Host: someone who asks to join while another has the seat. */
  admitSpectator(conn: DataConnection, token = '', keys: RTCDataChannel | null = null): void {
    if (this.onSpectator?.(new PeerChannel(conn, token, keys))) return;
    conn.send({ type: 'full' });
    setTimeout(() => conn.close(), 500);
  }

  /** Host of a room opened again: whether the seat still waits for somebody other than whoever has this token. */
  #expectsOther(token = ''): boolean { return !!this.#expected && token !== this.#expected.token && performance.now() < this.#expected.until; }

  get seatFree(): boolean { return !this.conn && !this.kept && !this.knocks.size && !this.#expectsOther(); }

  freeSeat(): BrokerState {
    this.kept = false;
    this.token = '';
    return this.#hangUp();
  }

  holdSeat(token = this.token): BrokerState {
    this.token = token;
    this.kept = true;
    return this.#hangUp();
  }

  closeSeat(): BrokerState {
    this.token = '';
    return this.holdSeat();
  }

  /** Host: nothing more to or from the guest, whose seat is empty. */
  #hangUp(): BrokerState {
    const conn = this.conn;
    this.conn = null; // nothing more from this one is passed on
    this.keys = null;
    this.joined = false;
    // What the next player says before anyone listens must wait for their session, not go to the last one's.
    this.#onMessage = null;
    this.#queue = [];
    this.onClose = this.onPart = this.onError = () => {};
    setTimeout(() => { try { conn?.close(); } catch { /* already gone */ } }, GOODBYE_MS);
    return this.broker;
  }

  /**
   * Host: keep the room code registered. The matchmaking server forgets it when our link to it
   * drops (a network blip, a sleeping laptop), and then nobody can join with it: try to get it
   * back, and say when it's gone for good.
   */
  keepRoom(peer: PeerType): void {
    let lost: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const live = () => this.peer === peer && !peer.destroyed;
    const say = (state: BrokerState) => { this.broker = state; this.onBroker(state); };
    peer.on('disconnected', () => {
      if (!live()) return;
      if (lost === undefined) {
        lost = setTimeout(() => { if (live()) say('gone'); }, this.net.connectTimeoutSeconds * 1000);
        say('lost');
        setTimeout(() => { if (live() && peer.disconnected) try { peer.reconnect(); } catch { /* tried again below */ } });
        return;
      }
      clearTimeout(retry);
      retry = setTimeout(() => { if (live() && peer.disconnected) try { peer.reconnect(); } catch { /* and again */ } }, RECONNECT_SECONDS * 1000);
    });
    peer.on('open', () => {
      if (lost === undefined || !live()) return;
      clearTimeout(lost);
      clearTimeout(retry);
      lost = undefined;
      say('back');
    });
    // Someone else took our code while we were away: it won't come back.
    peer.on('error', (err) => { if (lost !== undefined && err?.type === 'unavailable-id' && live()) say('gone'); });
    // PeerJS gave up on this peer altogether.
    peer.on('close', () => {
      clearTimeout(lost);
      clearTimeout(retry);
      if (this.peer === peer) say('gone');
    });
  }

  /** Connect to the host with this room code. Resolves once the host says whether we play or watch. `token`: what we ask with (Channel.token). `watch`: we only want to watch. */
  async join(rawCode: unknown, token = '', watch = false): Promise<{ code: string; role: 'play' | 'watch' }> {
    const code = normalizeCode(rawCode);
    this.token = token;
    this.#watch = watch;
    if (!code) throw new JoinError('connect', 'empty-code', 'Type the room code your friend sees.');
    const Peer = await this.load();
    this.peer = await this.openWhileWanted(Peer);
    // Listening from the start: the host's answer can come the moment the connection opens.
    const welcome = new Promise<'play' | 'watch'>((resolve, reject) => { this.#welcome = { resolve, reject }; });
    welcome.catch(() => {}); // reported below, unless connecting fails first
    this.onStage('connect');
    const conn = this.peer.connect(this.net.roomPrefix + code, { reliable: true, serialization: 'json' });
    await this.attach(conn, true);
    this.onStage('answer');
    const timer = setTimeout(() => this.#welcome?.reject(new JoinError('answer', 'timeout',
      'Reached the host, but their game did not answer. Ask them to check it is still open on the Play online screen, then try again.')), this.net.connectTimeoutSeconds * 1000);
    try {
      const role = await welcome;
      this.joined = true;
      return { code, role };
    } finally {
      clearTimeout(timer);
    }
  }

  /** openPeer, unless the link was closed before it or while the server was answering: close() had no peer to destroy then. */
  async openWhileWanted(Peer: typeof PeerType, id?: string): Promise<PeerType> {
    const closed = () => new JoinError('server', 'closed', 'Cancelled.');
    if (this.#closed) throw closed();
    const peer = await this.openPeer(Peer, id);
    if (!this.#closed) return peer;
    peer.destroy();
    throw closed();
  }

  openPeer(Peer: typeof PeerType, id?: string): Promise<PeerType> {
    this.onStage('server');
    return new Promise((resolve, reject) => {
      const peer = id ? new Peer(id, this.net.peerjs) : new Peer(this.net.peerjs);
      const timer = setTimeout(() => {
        peer.destroy();
        reject(new JoinError('server', 'timeout', 'The matchmaking server did not answer. Check your internet connection and try again.'));
      }, this.net.connectTimeoutSeconds * 1000);
      // Only until it opens: later errors (the server link dropping) must not destroy the peer,
      // which would close the connection to the other player and the host's room code with it.
      const failed = (err: PeerError<string>) => {
        clearTimeout(timer);
        peer.destroy();
        reject(err?.type === 'unavailable-id' ? err : joinError('server', err));
      };
      peer.once('open', () => { clearTimeout(timer); peer.off('error', failed); resolve(peer); });
      peer.once('error', failed);
    });
  }

  /**
   * Wait for `conn` to open, and the keys channel beside it. The guest also listens for the
   * broker saying there is no such host. Resolves with 'watch' for the host when someone else
   * got the seat first, and this one was let in to watch or told that the room is full.
   */
  attach(conn: DataConnection, guest: boolean): Promise<'play' | 'watch'> {
    return new Promise((resolve, reject) => {
      const peer = this.peer!;
      let settled = false;
      const done = (err?: unknown, role: 'play' | 'watch' = 'play') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        peer.off('error', onPeerError);
        if (err === undefined) resolve(role);
        else reject(joinError('connect', err));
      };
      const timer = setTimeout(() => done(new JoinError('connect', 'timeout', NO_DIRECT)), this.net.connectTimeoutSeconds * 1000);
      const onPeerError = (err: PeerError<string>) => {
        if (err?.type === 'peer-unavailable') done(err);
        else if (!this.conn?.open) done(err);
      };
      if (guest) peer.on('error', onPeerError);
      let keys: RTCDataChannel;
      try {
        keys = conn.peerConnection.createDataChannel('keys', KEYS_CHANNEL);
      } catch (err) {
        done(err);
        return;
      }
      // Ready once both are open, whichever opens first, and the host once it has welcomed them:
      // nothing else may come before the welcome. (The other side may already talk on the
      // first: the host sends its welcome as soon as we ask, which we do as it opens.)
      let keysOpen = false;
      const ready = () => {
        if (settled || this.conn !== conn || !keysOpen) return;
        this.keys = keys;
        done();
      };
      if (!guest) {
        const ask = (token: string, watch: boolean) => {
          if (settled || !conn.open) return;
          const back = !!token && token === this.token && (this.kept || (this.joined && this.onReturn()));
          if (!back && (this.joined || this.kept || watch || this.#expectsOther(token))) { done(undefined, 'watch'); this.admitSpectator(conn, token, keys); return; }
          if (this.conn) { this.#late.push(() => ask(token, watch)); return; } // someone is taking the seat: soon we know whether they did
          this.conn = conn;
          this.token = token;
          conn.send({ type: 'welcome', role: 'play', ...(back && { back }) });
          ready();
        };
        whenAsked(conn, ask);
      }
      conn.on('open', () => {
        if (settled || !guest) return;
        this.conn = conn;
        conn.send({ type: 'ask', ...(this.token && { token: this.token }), ...(this.#watch && { watch: true }) } satisfies NetMessage); // the host answers once it hears from us (whenAsked)
        ready();
      });
      keys.addEventListener('open', () => { keysOpen = true; ready(); });
      // Closing either one ends the link. (The keys channel can't close on its own today: it
      // goes with the connection they share. But if it ever did, the match would stall unseen.)
      keys.addEventListener('close', () => {
        if (this.conn !== conn || this.keys !== keys) return;
        this.conn = null;
        this.keys = null;
        try { conn.close(); } catch { /* already gone */ }
        queueMicrotask(() => this.onClose());
      });
      keys.addEventListener('message', (e: MessageEvent) => {
        const data = this.conn === conn && this.keys === keys ? readKeys(e) : null;
        if (!data) return;
        if (this.#onMessage) this.#onMessage(data);
        else this.#queue.push(data);
      });
      const joiner = new PartJoiner();
      conn.on('data', (raw) => {
        if (this.conn !== conn) return;
        const data = joiner.take(raw);
        if (data === undefined) { this.onPart(); return; }
        if (!isReceived(data)) return; // not a message this build knows
        const w = this.#welcome;
        if (w) {
          this.#welcome = null;
          if (data.type === 'welcome') {
            this.back = data.back === true;
            w.resolve(data.role === 'watch' ? 'watch' : 'play');
          }
          else if (data.type === 'full') w.reject(new JoinError('answer', 'full', 'That game is full.'));
          else w.reject(new JoinError('answer', 'version', 'You and the host are running different versions of the game. Both reload the page, then host and join again.'));
          return;
        }
        if (this.#onMessage) this.#onMessage(data);
        else this.#queue.push(data);
      });
      conn.on('close', () => {
        if (settled) {
          if (this.conn === conn) { this.conn = null; this.keys = null; queueMicrotask(() => this.onClose()); }
          return;
        }
        // Closed before the link was ready: before it ever opened (PeerJS 1.5 doesn't say so
        // today: the timeout catches that), or while the host waited for them to ask.
        if (this.conn === conn) { this.conn = null; this.keys = null; }
        done(new JoinError('connect', 'closed', NO_DIRECT));
      });
      // Before it opens, an error is why it won't (ICE failed: no route between the two networks).
      conn.on('error', (err) => {
        if (!settled) done(err);
        else if (this.conn === conn) this.onError(errorKind(err));
      });
    });
  }

  send(msg: NetMessage): void {
    if (!this.joined) return;
    if (byKeysChannel(msg)) {
      sendKeys(this.keys, msg);
      return;
    }
    const conn = this.conn;
    if (conn?.open) for (const m of inParts(msg)) conn.send(m);
  }

  close(): void {
    const conn = this.conn;
    const peer = this.peer;
    this.conn = null; // a deliberate close is not reported through onClose
    this.keys = null;
    this.joined = this.kept = false;
    this.peer = null; // ...nor through onBroker
    this.#closed = true;
    this.onSpectator = null;
    this.#late = [];
    try { conn?.close(); } catch { /* already gone */ }
    try { peer?.destroy(); } catch { /* already gone */ }
  }
}
