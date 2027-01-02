// An online game between browsers without a page in one process (not a test file itself): a host, a
// guest and any spectators, each a FakeGame with a real OnlineSession. (One of them can be the real Game of
// integration/support/bare-game.ts instead: integration/online/screens.*.test.ts.) What one sends is on its
// way until settle() (or a frame of run()) delivers it, so a test can make messages cross: act on
// both sides, then settle. Time stands still but for pass(). Every room closes when its test ends.
import { afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { GOODBYE_MS, type Channel } from '../../../src/online/net.ts';
import type { BrokerState } from '../../../src/match/online-room.ts';
import { FakeGame } from './fakes/game.ts';
import { readJson } from '../../support/helpers.ts';
import type { NetMessage, Received } from '../../../src/online/protocol.ts';
import type { RoomToReopen } from '../../../src/match/choices.ts';
import type { OnlineGame } from '../../../src/online/online-game.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { PLAYER_1, PLAYER_2, SPECTATOR } from '../../../src/config/players.ts';

let now = 1;
performance.now = () => now; // (not mock.method, which would remember every call)
mock.timers.enable({ apis: ['setInterval', 'setTimeout'] }); // the sessions' pings, and hanging up after a goodbye
const { setTimeout: mocked } = globalThis;
globalThis.setTimeout = ((done: () => void, ms = 0) => mocked(done, ms)) as typeof setTimeout; // (Node's stand-in runs one without a time after all the others)
// The host draws the same seed for every match: with a random one, a ship nobody steers would now and then hit
// a rock while a test looks at its crew. This one is of a planet without mines or a platform, for the same reason.
mock.method(crypto, 'getRandomValues', (a: Uint32Array) => a.fill(9));

/** Time goes by for every browser, whichever room it is in. No frames are played. */
export function wait(ms: number): void {
  now += ms;
  mock.timers.tick(ms);
}

/** This much time goes by while no page's timers run: they are all asleep. */
export function sleepThrough(ms: number): void {
  now += ms;
}

/** The config files, but with no countdown: a match begins at once, and goes on at once after a pause. */
export const shipped = loadConfig(readJson);
shipped.campaign.countdown = 0;

/** One end of a connection between two browsers. Like a NetLink, it keeps what arrives before anyone listens. */
export class RoomLink implements Channel {
  other!: RoomLink;
  /** What this end has sent that has not arrived yet: JSON, as it travels. */
  sending: string[] = [];
  /** Whether to lose a message this end sends. */
  loses: (m: NetMessage) => boolean = () => false;
  closed = false;
  #waiting: Received[] = [];
  #listener: ((m: Received) => void) | null = null;
  onClose: () => void = () => {};
  onPart?: () => void;
  onSpectator: ((ch: Channel) => boolean) | null = null;
  /** Nothing this end has sent arrives for now: it stays on its way. */
  stuck = false;

  get onMessage(): (m: Received) => void {
    return this.#listener ?? (() => {});
  }
  set onMessage(listener: (m: Received) => void) {
    this.#listener = listener;
    while (this.#waiting.length) listener(this.#waiting.shift()!);
  }

  send(m: NetMessage): void {
    if (!this.closed && !this.loses(m)) this.sending.push(JSON.stringify(m));
  }

  /** The next message this end sent arrives at the other. False if there is none. */
  deliver(): boolean {
    if (this.stuck) return false;
    const json = this.sending.shift();
    if (json === undefined) return false;
    const m = JSON.parse(json) as Received,
      to = this.other;
    if (to.closed) return true;
    if (to.#listener) to.#listener(m);
    else to.#waiting.push(m);
    return true;
  }

  /** From now on all that this end sends is lost, and nothing says it has gone: a browser that has stopped. */
  silence(): void {
    this.loses = () => true;
  }

  /** Everything this end has sent arrives at the other. The answers are still on their way. */
  deliverAll(): void {
    while (this.deliver());
  }

  /** The host's link to the matchmaking server, which its room code lives on. */
  broker: BrokerState = 'back';
  seatFree = false;
  /** What the guest asked for the seat with (NetLink.token). Without one, as here at first, nobody comes back to a match. */
  token = '';
  onReturn: () => boolean = () => false;
  /** Host: the seat is kept, for Room.rejoin. */
  kept = false;
  /** Guest: back in it. */
  back = false;
  keepSeat(token = this.token): BrokerState {
    const state = this.freeSeat();
    this.token = token;
    this.seatFree = false;
    this.kept = true;
    return state;
  }
  /** Host: the seat goes to nobody: Room.watch, from now on. */
  closeSeat(): BrokerState {
    const state = this.freeSeat();
    this.seatFree = false;
    return state;
  }
  /** Host: the seat is free, for Room.join. What was sent before still arrives. */
  freeSeat(): BrokerState {
    this.kept = false;
    this.token = '';
    while (this.deliver());
    const last = new RoomLink(); // takes over this end of the connection, to hang up a moment later as a NetLink does
    last.other = this.other;
    last.other.other = last;
    last.closed = this.closed;
    this.closed = this.seatFree = true;
    this.sending = [];
    this.#listener = null;
    this.#waiting = [];
    this.onClose = () => {};
    setTimeout(() => last.close(), GOODBYE_MS);
    return this.broker;
  }

  /** Hang up: the other end hears of it. */
  close(): void {
    if (this.closed) return;
    this.closed = this.other.closed = true;
    this.other.onClose();
  }

  /** The connection is gone (a crash, a lost network): both ends hear of it. */
  drop(): void {
    this.close();
    this.onClose();
  }
}

/** One end of a connection that nothing comes out of, and that hears nothing. */
export const muteChannel = (): Channel => ({ send() {}, close() {}, onMessage() {}, onClose() {} });

/** Both ends of a new connection. */
export function connection(): [RoomLink, RoomLink] {
  const a = new RoomLink(),
    b = new RoomLink();
  a.other = b;
  b.other = a;
  return [a, b];
}

/** A browser with these tweaks saved, not online yet. */
export async function browser(files: TweakFiles = {}): Promise<FakeGame> {
  const config = Object.keys(files).length ? loadConfig(tweakedReadJson(readJson, files)) : shipped;
  if (!files['config/campaign.json']) config.campaign.countdown = 0;
  return new FakeGame(config, { files });
}

/** Whoever sits at one of the browsers. */
type Player = OnlineGame & { tick(dt: number): void };

/**
 * Delivers what is sent on these links so long after it was sent: call what this returns after every frame, with the
 * time in seconds. (What is on its way already comes at once.)
 */
function delayed(links: RoomLink[], lag: number | ((at: number) => number)): (at: number) => void {
  const due = new Map<RoomLink, number[]>(links.map((l) => [l, l.sending.map(() => 0)]));
  return (at) => {
    for (const [l, times] of due) {
      while (times.length < l.sending.length) times.push(at + (typeof lag === 'number' ? lag : lag(at)));
      while (times.length && times[0] <= at) {
        times.shift();
        l.deliver();
      }
    }
  };
}

export class Room<H extends Player = FakeGame, G extends Player = FakeGame, W extends Player = FakeGame> {
  host: H;
  guest: G;
  /** The host's and the guest's end of their connection. */
  hostLink!: RoomLink;
  guestLink!: RoomLink;
  watchers: W[] = [];
  /** Every end of every connection. */
  links: RoomLink[] = [];

  constructor(host: H, guest: G) {
    this.host = host;
    this.guest = guest;
    this.connect();
  }

  /** Join host and guest. */
  connect(): void {
    [this.hostLink, this.guestLink] = connection();
    this.links.push(this.hostLink, this.guestLink);
    this.host.goingOnline.connect(this.hostLink, PLAYER_1, 'TEST');
    this.guest.goingOnline.connect(this.guestLink, PLAYER_2, 'TEST');
  }

  /** Someone takes the free seat in the host's room. */
  join(guest: G): void {
    this.guest = guest;
    this.guestLink = new RoomLink();
    this.guestLink.other = this.hostLink;
    this.hostLink.other = this.guestLink;
    this.hostLink.closed = this.hostLink.seatFree = false;
    this.links.push(this.guestLink);
    this.host.goingOnline.connect(this.hostLink, PLAYER_1, 'TEST');
    guest.goingOnline.connect(this.guestLink, PLAYER_2, 'TEST');
  }

  /** The guest, lost in the middle of a match, takes its seat again: from a page of its own, `guest`. */
  rejoin(guest: G): void {
    assert.ok(this.hostLink.kept || this.hostLink.onReturn(), 'the seat is kept for them');
    this.guest = guest;
    this.guestLink = new RoomLink();
    this.guestLink.token = this.hostLink.token;
    this.guestLink.back = true;
    this.guestLink.other = this.hostLink;
    this.hostLink.other = this.guestLink;
    this.hostLink.closed = this.hostLink.kept = false;
    this.links.push(this.guestLink);
    this.host.online!.guestSeat.guestBack();
    guest.goingOnline.connect(this.guestLink, PLAYER_2, 'TEST');
  }

  /**
   * The host's page reloads: another one, `host`, opens the room again with what the last one kept. Returns whether it is back in the match.
   * The others have heard, and are still to join again (rejoin, watch).
   */
  reload(host: H): boolean {
    const kept = JSON.parse(JSON.stringify(this.host.online!.reload.roomToReopen)) as RoomToReopen;
    this.host.online!.close(true);
    this.settle();
    wait(GOODBYE_MS);
    this.host = host;
    [this.hostLink] = connection();
    this.hostLink.seatFree = true;
    this.links = [this.hostLink];
    this.watchers = [];
    return host.goingOnline.reopen(this.hostLink, kept);
  }

  /** Someone joins to watch. `heardFirst`: the host's first words arrive before their session begins. `token`: what they asked with. */
  watch(watcher: W, { heardFirst = false, token = '' } = {}): RoomLink {
    const [hosts, theirs] = connection();
    hosts.token = token;
    this.links.push(hosts, theirs);
    this.watchers.push(watcher);
    assert.ok(this.hostLink.onSpectator!(hosts), 'the host takes them');
    if (heardFirst) while (hosts.deliver());
    watcher.goingOnline.connect(theirs, SPECTATOR, 'TEST');
    return theirs;
  }

  /** Deliver everything on its way, and the answers to it. Spectators show the picker as it is by then. */
  settle(): void {
    for (let moved = true; moved; ) {
      moved = false;
      for (const l of this.links) while (l.deliver()) moved = true;
      // (A moment later in a browser: HostsPicker.came. In a melee they may have something to say to it.)
      if (!moved)
        for (const g of [this.guest, ...this.watchers])
          if (g.online?.hostsPicker.newest) {
            g.online.hostsPicker.showPending();
            moved = true;
          }
    }
  }

  /** Settle, after which this must be so. */
  settleTo(so: () => boolean, what: string): void {
    this.settle();
    assert.ok(so(), `not so: ${what}`);
  }

  /** Everyone plays this many frames of 1/60 s. */
  run(frames: number): void {
    for (let i = 0; i < frames; i++) {
      for (const g of [this.host, this.guest, ...this.watchers]) g.tick(1 / 60);
      this.settle();
    }
  }

  /**
   * Everyone plays for this long on a screen of `rate` frames a second, with each message (pings too) under way for `lag`
   * seconds, or as long as it says for one sent then. `seen` is called after each frame.
   * The guest draws only every `guestFrames`th of them, and the host every `hostFrames`th. While `stands` says so, the
   * page of player 0 or 1 stands still, and then has one long frame, as the real loop plays it (Game.frame).
   */
  play(
    seconds: number,
    rate: number,
    lag: number | ((at: number) => number),
    seen: () => void = () => {},
    {
      guestFrames = 1,
      hostFrames = 1,
      stands = () => false,
    }: { guestFrames?: number; hostFrames?: number; stands?: (at: number, player: number) => boolean } = {},
  ): void {
    const missed = [0, 0];
    const tick = (p: 0 | 1, dt: number) => {
      if (stands(i / rate, p)) {
        missed[p] += dt;
        return;
      }
      const g = p ? this.guest : this.host,
        passed = missed[p] + dt;
      missed[p] = 0;
      if (g.online) g.online.fight.pace.asleep += Math.max(0, passed - 0.1);
      g.tick(Math.min(0.1, passed));
    };
    let i = 0;
    const deliverDue = delayed(this.links, lag);
    for (; i < seconds * rate; i++) {
      const at = i / rate;
      wait(1000 / rate);
      if (i % hostFrames === 0) tick(0, hostFrames / rate);
      for (const g of this.watchers) g.tick(1 / rate);
      if (i % guestFrames === 0) tick(1, guestFrames / rate);
      deliverDue(at);
      seen();
    }
  }

  /** Run until `done`. */
  runUntil(done: () => boolean, what: string): void {
    for (let i = 0; !done(); i++) {
      assert.ok(i < 2000, `still waiting until ${what}`);
      this.run(1);
    }
  }

  /** Both players press ready. */
  ready(): void {
    this.host.online!.setReady();
    this.guest.online!.setReady();
    this.settle();
  }

  /** `seconds` go by, with a ping (and its answer) each second. No frames are played. */
  pass(seconds: number): void {
    for (let i = 0; i < seconds; i++) {
      wait(1000);
      this.settle();
    }
  }

  /** `f` of everyone, host first. */
  all<T>(f: (g: H | G | W) => T): T[] {
    return [this.host, this.guest, ...this.watchers].map(f);
  }
}

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
  mock.timers.tick(1000);
});

/** These two, joined, with the guest playing by the host's config. */
export async function meet<H extends Player, G extends Player, W extends Player = FakeGame>(
  host: H,
  guest: G,
): Promise<Room<H, G, W>> {
  const r = new Room<H, G, W>(host, guest);
  open.push(() =>
    r.all((g) => {
      if (g.online) g.goingOnline.leave();
    }),
  );
  r.settleTo(
    () => r.guest.online?.sameGame.settled === true && r.host.online!.sameGame.otherHasOurRules,
    "the guest has the host's config",
  );
  return r;
}

/** A host and a guest, joined, with the guest playing by the host's config. */
export async function room({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}): Promise<Room> {
  return meet(await browser(host), await browser(guest));
}
