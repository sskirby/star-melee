// What the guest of an online game sees: the fight as it will be once the host has played the keys pressed just now.
//
// The host decides everything, and its word on a tick takes the whole way there and back (HostTicks.delayTicks). So
// the guest keeps two worlds: the one that the host has told it all about (`truth`, HostTicks.world), and a guess at what
// comes next (`world`), a few ticks ahead of it, which is what it draws and hears. The guess is played with our own keys as they
// are scheduled, and with the others' as far as we know them: beyond that, it goes on holding the last ones.
//
// When the host's word turns out to be something else, the guess is made afresh: a copy of the truth, played on
// silently to where the picture was. The ships glide to their new places (`drift`), and what happened in it that we
// had not foreseen is shown and heard then. Until the host says so nobody loses their ship (World.spares), as nothing
// could bring it back. Once a fight is over nobody has keys any more, and the guess is all that goes on (`finish`).

import { normAngle, times, turned, type Radians } from '../maths/angles.ts';
import { rampUp, shareClosed } from '../maths/curves.ts';
import { loadWorld, saveWorld } from '../sim/netstate.ts';
import type { HostTicks } from './host-ticks.ts';
import { controlsOf, endsCountdown, FIRE_BITS, pauseFlip, requestsOf, unpackInput } from '../replay/packed-input.ts';
import type { Fight } from '../sim/fight.ts';
import type { World } from '../sim/world/world.ts';
import type { SimEvent } from '../sim/world/entities.ts';
import type { Input } from '../config/types.ts';
import type { Drift } from '../render/between-steps.ts';
import { shipNumber, type ShipNumber } from '../sim/world/seats.ts';
import { type PlayerNumber } from '../config/players.ts';

/** How much faster or slower than time the guess goes on, to stay with the keys we have scheduled. */
const PACE = 0.1;
/** With this many more ticks than that to play it has fallen behind (our page stood still, say): it plays them at once. */
const BEHIND = 12;
/** A key to fire counts as held, rather than tapped, once it has been down for this many ticks. */
const TAP = 18;
/** An event that a new guess, or the host's word, has within this many ticks of where the last guess had it is the same one... */
const SAME_WITHIN = 30;
/** ...and, if it doesn't say whose it is (a bump, say), within this distance. In arena units. */
const SAME_NEAR = 150;
/** A request of ours to pause or go on that came too late for its tick is still to come for this many ticks. */
const LATE = 120;
/** How fast a ship glides to its new place: the rate of `approach`. */
const GLIDE = 12;
/** Further away than this, it is somewhere else altogether (a jump that never was, say): it is just shown there. In arena units. */
const GLIDE_FROM = 150;
/** But this, where the guess goes on many ticks at once: a fast ship flies that far meanwhile. */
const GLIDE_LEAP = 300;
/** The most ticks that ships drift on in one frame after a fight. */
const COAST = 30;

/** Something that happened, as shown: at which step of the fight, where, and in which guess it was last. */
interface Shown {
  name: string;
  at: number;
  x?: number;
  y?: number;
  guess: number;
}

export class Foresight {
  readonly hostTicks: HostTicks;
  /** The guess, to be drawn. */
  readonly world: Fight;
  /** The tick it plays next. */
  tick: number;
  /** How far each ship is drawn from its place, by its id. */
  readonly drift = new Map<number, Drift>();
  /** The part of a step that has gone by since its last one, in seconds. */
  acc = 0;
  /** How many times the guess was made afresh. */
  revisions = 0;
  /** Seconds of the fight played in the last frame. */
  played = 0;
  /** The keys it was played with, all players' packed, from the truth's next tick on. */
  private readonly guessed = new Map<number, string>();
  /** What it showed that the host has not told us of yet, as long as it still may. */
  private shown: Shown[] = [];
  paused: boolean;
  /** Who paused it, or went on, last (HostTicks.pausedBy). */
  pausedBy: PlayerNumber;
  /** From which tick on the world moves (HostTicks.goesAt). */
  goesAt: number;
  /** The fight is over: the host has no more to say of it, and what the guess has is what happens. */
  private done = false;
  /** The truth's `loads` and its ships' fate when the guess was last made from it. */
  private loads: number;
  private fates: string;
  private readonly onEvent: (ev: SimEvent, world: World) => void;

  /** `world` is another world of the same match, in any state. */
  constructor(hostTicks: HostTicks, world: Fight, onEvent: (ev: SimEvent, world: World) => void) {
    this.hostTicks = hostTicks;
    this.world = world;
    this.onEvent = onEvent;
    this.tick = hostTicks.tick;
    this.paused = hostTicks.paused;
    this.pausedBy = hostTicks.pausedBy;
    this.goesAt = hostTicks.goesAt;
    this.loads = hostTicks.world.loads;
    this.fates = this.fate();
    loadWorld(world, saveWorld(hostTicks.world));
    world.spares = true;
  }

  get truth(): Fight {
    return this.hostTicks.world;
  }

  /** Which ship each player has, and whether it lives. */
  private fate(): string {
    return this.truth.ships.map((s) => [s.nth, s.alive]).join();
  }

  /** The step of the fight that a world is at. (Ticks go on in a pause, and it doesn't.) */
  private stepOf(world: World): number {
    return Math.round(world.time / world.dt);
  }

  /** The event as we have shown it already, nearest in time, if we have. */
  private find(ev: SimEvent, at: number, among: (s: Shown) => boolean): Shown | undefined {
    const name = nameOf(ev);
    let best: Shown | undefined;
    for (const s of this.shown) {
      if (s.name !== name || !among(s)) continue;
      const apart = Math.abs(s.at - at);
      if (apart > SAME_WITHIN || (best && Math.abs(best.at - at) <= apart)) continue;
      if (namesNobody(ev) && this.elsewhere(ev, s)) continue;
      best = s;
    }
    return best;
  }

  /** Whether the event is too far from what was shown to be the same one, if both have a place. */
  private elsewhere(ev: SimEvent, { x, y }: Shown): boolean {
    return 'x' in ev && x !== undefined && y !== undefined && this.world.arena.distance(ev, { x, y }) > SAME_NEAR;
  }

  /** Something happened in the truth: only what the guess has not shown is news. */
  confirmed(ev: SimEvent): void {
    if (this.done) return;
    if (needsWord(ev)) {
      this.showEnd(ev);
      return;
    }
    const known = this.find(ev, this.stepOf(this.truth), () => true);
    if (known) this.shown.splice(this.shown.indexOf(known), 1);
    else this.show(ev); // the truth has gone past the guess
  }

  private show(ev: SimEvent): void {
    this.world.events.push(ev);
    this.onEvent(ev, this.world);
  }

  /** The host has said so: a ship is lost, or the fight is over. */
  private showEnd(ev: SimEvent): void {
    const ship = ev.type === 'explosion' && this.world.ships.find((s) => s.id === ev.id);
    if (!ship) {
      this.onEvent(ev, this.world);
      return;
    }
    this.show({ ...ev, x: ship.x, y: ship.y } as SimEvent); // where it is seen
  }

  /** Every player's packed keys for each tick from the truth's next one up to `to`: what we know of them, and our guess at the rest. */
  private *keysTo(to: number): Generator<[number, number[]]> {
    const { inputs, own, tick, me } = this.hostTicks,
      ours = inputs[me];
    let last = inputs.map((keys) => keys.get(tick - 1) ?? 0),
      known = true;
    let asked = 0;
    for (let t = tick - LATE; t < to; t++) {
      const told = ours.get(t),
        sent = own.get(t);
      if (told !== undefined) asked = stillAsked(asked, sent, told);
      if (t < tick) continue;
      const guessing = known && told === undefined; // (the host tells us of everybody's keys at once)
      if (guessing) known = false;
      last = last.map((keys, p) => {
        if (p === me) return told ?? (sent ?? controlsOf(keys)) | asked;
        return inputs[p].get(t) ?? (guessing ? this.holdsOn(shipNumber(p), keys, t) : keys);
      });
      if (told === undefined) asked = 0;
      yield [t, last];
    }
  }

  /** The keys another player probably goes on holding from tick `t`, after `last`. One to fire that was only just pressed is more likely tapped: holding it would show a second shot that never comes. */
  private holdsOn(player: ShipNumber, last: number, t: number): number {
    let held = controlsOf(last);
    for (let i = 2; i <= TAP && held & FIRE_BITS; i++)
      held &= ~FIRE_BITS | (this.hostTicks.inputs[player].get(t - i) ?? 0);
    return held;
  }

  /** Call before the truth goes on, and after: make the guess afresh if it was wrong. `each` is called after every tick played. */
  check(each: () => void = () => {}): void {
    this.forgetKeysBefore(this.hostTicks.tick);
    this.forget(this.stepOf(this.truth));
    if (this.wrong()) this.revise(each);
  }

  /** Whether the host's word is no longer what the guess was made from. */
  private wrong(): boolean {
    // (While a ship lives on by our leave only, every tick may bring word of its end.)
    if (
      this.loads !== this.truth.loads ||
      this.fates !== this.fate() ||
      this.world.spared ||
      this.tick < this.hostTicks.tick
    )
      return true;
    for (const [t, keys] of this.keysTo(this.tick)) if (this.guessed.get(t) !== together(keys)) return true;
    return false;
  }

  private forgetKeysBefore(tick: number): void {
    for (const t of this.guessed.keys())
      if (t < tick) this.guessed.delete(t);
      else break;
  }

  /** What was shown long before `step` is no longer to come. */
  private forget(step: number): void {
    if (this.shown.some((s) => s.at < step - SAME_WITHIN))
      this.shown = this.shown.filter((s) => s.at >= step - SAME_WITHIN);
  }

  /** We go on with a match we were lost from: from the truth, wherever that is now. */
  startAgain(): void {
    this.tick = this.hostTicks.tick;
    this.revise(() => {});
  }

  /** From the truth, play on to where we were. */
  private revise(each: () => void): void {
    const { world } = this,
      was = this.paused,
      now = this.stepOf(world);
    this.moved(
      () => {
        this.revisions++;
        const waiting = world.events;
        world.events = [];
        this.copyTruth();
        if (this.done) this.driftOnTo(now, each);
        else this.playOnFromTruth(each);
        world.events.unshift(...waiting);
      },
      () => (was && !this.paused ? GLIDE_LEAP : GLIDE_FROM),
    );
  }

  private copyTruth(): void {
    loadWorld(this.world, saveWorld(this.truth));
    this.loads = this.truth.loads;
    this.fates = this.fate();
    this.world.spared = false;
    this.guessed.clear();
  }

  /** The fight is over: up to this step of it, nobody has keys. */
  private driftOnTo(step: number, each: () => void): void {
    this.paused = false;
    while (this.stepOf(this.world) < step) {
      this.stepOn(NO_KEYS);
      each();
    }
  }

  /** From the tick that the truth is at, up to ours. */
  private playOnFromTruth(each: () => void): void {
    const { hostTicks } = this;
    this.paused = hostTicks.paused;
    this.pausedBy = hostTicks.pausedBy;
    this.goesAt = hostTicks.goesAt;
    this.tick = Math.max(this.tick, hostTicks.tick);
    for (const [t, keys] of this.keysTo(this.tick)) {
      this.play(t, keys);
      each();
    }
  }

  /** `change` puts the ships somewhere else: they glide there, unless it is further than `from`. */
  private moved(change: () => void, from: () => number): void {
    const { ships, arena } = this.world,
      before = ships.map((s) => ({ ...this.drawnAt(s), alive: s.alive }));
    change();
    this.world.ships.forEach((s, i) => {
      const was = before[i],
        x = arena.dx(s, was),
        y = arena.dy(s, was);
      if (!s.alive || !was.alive || Math.hypot(x, y) > from()) this.drift.delete(s.id);
      else this.drift.set(s.id, { x, y, angle: normAngle(was.angle - s.angle) });
    });
  }

  private glide(dt: number): void {
    const share = 1 - shareClosed(GLIDE, dt);
    for (const d of this.drift.values()) {
      d.x *= share;
      d.y *= share;
      d.angle = times(d.angle, share);
    }
  }

  /** Where a ship is drawn. */
  private drawnAt(s: { id: number; x: number; y: number; angle: Radians }): { x: number; y: number; angle: Radians } {
    const d = this.drift.get(s.id);
    return d ? { x: s.x + d.x, y: s.y + d.y, angle: turned(s.angle, d.angle) } : { x: s.x, y: s.y, angle: s.angle };
  }

  /** Play tick `t`. */
  private play(t: number, keys: number[]): void {
    this.guessed.set(t, together(keys));
    const flip = pauseFlip(keys, this.paused);
    if (flip >= 0) {
      this.paused = !this.paused;
      this.pausedBy = flip;
      if (!this.paused) this.goesAt = t + this.hostTicks.countdown;
    } else if (!this.paused && endsCountdown(keys)) this.goesAt = Math.min(this.goesAt, t);
    if (!this.paused && t >= this.goesAt) this.stepOn(keys.map(unpackInput));
  }

  /** The guess goes on by a step. What happens in it is shown, unless it has been. */
  private stepOn(inputs: Input[]): void {
    const { world } = this,
      from = world.events.length;
    world.step(inputs);
    const at = this.stepOf(world);
    for (const ev of world.events.splice(from)) {
      if (this.done ? ev.type === 'over' : needsWord(ev)) continue;
      if (this.noteInGuess(ev, at)) this.show(ev);
    }
  }

  /** Take down that this guess has the event at this step. Returns whether it is news: no earlier guess had shown it. */
  private noteInGuess(ev: SimEvent, at: number): boolean {
    const place = 'x' in ev ? { x: ev.x, y: ev.y } : {},
      known = this.find(ev, at, (s) => s.guess !== this.revisions);
    if (known) Object.assign(known, place, { at, guess: this.revisions });
    else this.shown.push({ name: nameOf(ev), at, ...place, guess: this.revisions });
    return !known;
  }

  /** How far between the world's last two steps to draw it, 0 to 1. */
  get share(): number {
    return rampUp(this.acc, this.world.dt);
  }

  /** The fight is over, and the truth is how it ended: the ships drift on from there, up to where we were, and nobody has more to say about it. */
  finish(each: () => void = () => {}): void {
    if (this.done) return;
    this.done = true;
    this.world.spares = false;
    this.revise(each);
  }

  /** After a fight: `dt` seconds go by, and the ships drift on without keys. */
  coast(dt: number, each: () => void = () => {}): void {
    const { world } = this;
    this.finish(each);
    this.glide(dt);
    this.forget(this.stepOf(world));
    this.acc = Math.min(this.acc + dt, COAST * world.dt);
    for (; this.acc >= world.dt; this.acc -= world.dt) {
      this.stepOn(NO_KEYS);
      each();
    }
  }

  /** `dt` seconds go by: play on, up to the keys we have scheduled. `each` is called after every tick. */
  step(dt: number, each: () => void = () => {}): void {
    const { world, hostTicks } = this;
    this.glide(dt);
    this.check(each);
    this.takeTime(dt);
    const from = this.tick,
      fellBehind = hostTicks.scheduledTo - from - BEHIND > this.acc / world.dt;
    if (fellBehind) {
      this.moved(
        () => this.playTo(hostTicks.scheduledTo, each),
        () => GLIDE_LEAP,
      );
      this.acc = 0;
    } else {
      this.playTo(Math.min(hostTicks.scheduledTo, from + Math.floor(this.acc / world.dt)), each);
      this.spendTime(this.tick - from);
    }
    this.played = this.secondsPlayedFrom(from);
  }

  /** `dt` more seconds to play: a little more or less than that, to have about as many ticks to play as we have scheduled keys for. */
  private takeTime(dt: number): void {
    const step = this.world.dt,
      ahead = this.hostTicks.scheduledTo - this.tick - this.acc / step - dt / step;
    const slower = ahead < 0 ? -PACE : 0;
    this.acc += dt * (1 + (ahead > 1 ? PACE : slower));
  }

  /** These ticks were played. (What is left for want of keys is no more than one.) */
  private spendTime(ticks: number): void {
    const step = this.world.dt;
    this.acc = Math.min(Math.max(0, this.acc - ticks * step), step);
  }

  /** Play our next ticks, up to and without `to`. */
  private playTo(to: number, each: () => void): void {
    for (const [t, keys] of this.keysTo(to)) {
      if (t < this.tick) continue;
      this.play(t, keys);
      this.tick++;
      each();
    }
  }

  /** How long the world has moved for since this tick: not in a pause, nor while it is counted in after one. */
  private secondsPlayedFrom(tick: number): number {
    return this.paused ? 0 : Math.max(0, this.tick - Math.max(tick, this.goesAt)) * this.world.dt;
  }
}

/** What makes an event the same as one in another guess. (Not its place: that is what changes.) */
const nameOf = (ev: SimEvent) =>
  [
    ev.type,
    'id' in ev ? ev.id : '',
    'owner' in ev ? ev.owner : '',
    'slot' in ev ? ev.slot : '',
    'player' in ev ? ev.player : '',
    'phase' in ev ? ev.phase : '',
    'what' in ev ? ev.what : '',
    'spent' in ev ? ev.spent : '',
  ].join();

const namesNobody = (ev: SimEvent) => !('id' in ev && ev.id !== undefined) && !('owner' in ev) && !('player' in ev);

/** What is shown only once the host has said so: a ship's end, and the fight's. (A platform goes off like a ship, but names none.) */
const needsWord = (ev: SimEvent) =>
  ev.type === 'over' || (ev.type === 'explosion' && ev.what === 'ship' && ev.id !== undefined);

/**
 * What we have asked for, to pause or go on, that the host has yet to do: it was too late for its tick, so the host does it
 * with the next one. `asked` before, and then what we `sent` for a tick and what the host has `told` it took. Of two asks, the last counts.
 */
const stillAsked = (asked: number, sent: number | undefined, told: number): number =>
  (requestsOf(sent ?? 0) || asked) & ~requestsOf(told);

const NO_KEYS: Input[] = [];
/** As one text, with a letter for each player: a number has no room for more than seven. */
export const together = (keys: readonly number[]) => String.fromCharCode(...keys);
