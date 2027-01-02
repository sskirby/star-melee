// Online play: the connection between two browsers, peer to peer over WebRTC.
//
// NetLink finds the other player through a PeerJS signalling broker (the
// free public one unless config/net.json names another) using a short room
// code, then carries messages straight between the two browsers. Spectators, and the guests of a
// melee, join the host too, each on a channel of their own (PeerChannel). What went wrong when it fails: joinError.
//
// Keys travel on a channel of their own that never resends and keeps no order: a lost packet on a
// reliable channel holds up every later one until it is sent again, which stalls the game. NetLink itself
// only knows the messages of joining a room (`ask`, `welcome`, `full`) and which ones are keys. What all of them say: src/online/protocol.ts.
// How the match is kept the same on both sides: src/online/host-ticks.ts.

import type { DataConnection, Peer as PeerType, PeerError } from 'peerjs';
import { PartJoiner, inParts } from './message-parts.ts';
import { isReceived, type NetMessage, type Received } from './protocol.ts';
import type { RoomToReopen } from '../match/choices.ts';
import type { NetConfig } from '../config/types.ts';
import type { BrokerState } from '../match/online-room.ts';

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
   * Host: the other player has quit, or is given up on, so hang up on them and give the seat to whoever joins next. Says whether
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
  keepSeat?: (token?: string) => BrokerState;
  /** Host: hang up on the guest, and give the seat to nobody: whoever joins from now on comes through onSpectator, that guest too. Says as freeSeat, which opens the seat again. */
  closeSeat?: () => BrokerState;
  /** Host: the link to the matchmaking server, which the room code lives on. */
  readonly broker?: BrokerState;
  /** Host: the guest asks for its seat again though it still has it. Say whether it was lost, unnoticed until now, and the seat is kept for it (keepSeat). */
  onReturn?: () => boolean;
}

/** Hang up on someone, or try to get them back: it is no matter if the connection is gone already. */
function quietly(act: () => void): void {
  try {
    act();
  } catch {
    /* already gone */
  }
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
  let opened = false,
    asked = false,
    done = false,
    token = '',
    watch = false;
  const go = () => {
    if (done || !opened || !asked || !conn.open) return;
    done = true;
    conn.off('data', onData);
    answer(token, watch);
  };
  const onData = (raw: unknown) => {
    const ask = raw as { token?: unknown; watch?: unknown } | null,
      t = ask?.token;
    if (!asked && typeof t === 'string' && t.length <= MAX_TOKEN) token = t;
    if (!asked) watch = ask?.watch === true;
    asked = true;
    go();
  };
  conn.on('data', onData);
  conn.on('open', () => {
    opened = true;
    go();
  });
  conn.on('close', () => {
    done = true;
    conn.off('data', onData);
  });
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
    conn.on('close', () => {
      if (!this.closed) {
        this.closed = true;
        queueMicrotask(() => this.onClose());
      }
    });
    conn.on('error', (err) => {
      if (!this.closed) this.onError(errorKind(err));
    });
  }

  send(msg: NetMessage): void {
    if (byKeysChannel(msg)) {
      sendKeys(this.keys, msg);
      return;
    }
    if (this.conn.open) for (const m of inParts(msg)) this.conn.send(m);
  }

  close(): void {
    this.closed = true; // a deliberate close is not reported through onClose
    quietly(() => this.conn.close());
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
  'peer-unavailable',
  'full',
  'timeout',
  // One of the two has to reload.
  'older',
  'newer',
  'version',
  // The internet connection, also to the matchmaking server, once that was reached.
  'load',
  'lost',
  'network',
  'socket-closed',
  'disconnected',
  // No direct connection between the two networks, or one that dropped.
  'closed',
  'negotiation-failed',
  'connection-closed',
  'browser-incompatible',
]);

/** Those that are ours to mend if they come while the matchmaking server is still to be reached. */
const SERVER_UNREACHED: ReadonlySet<string> = new Set(['timeout', 'network', 'socket-closed', 'disconnected']);

/** Whether players can mend this kind of failure (at this step, if it was one of joining) themselves, so that it is no error of the game's. */
export const playersCanMend = (kind: string, stage?: string): boolean =>
  PLAYERS_TO_MEND.has(kind) && !(stage === 'server' && SERVER_UNREACHED.has(kind));

const SERVER_LOST = 'Lost touch with the matchmaking server. Check your internet connection and try again.';
const NO_DIRECT =
  'Could not open a direct connection to the other player. Some networks (strict firewalls, some office, school and mobile networks) block it: try again, or try another network such as a phone hotspot.';
const NO_ANSWER =
  'Reached the host, but their game did not answer. Ask them to check it is still open on the Play online screen, then try again.';
const OTHER_VERSION =
  'You and the host are running different versions of the game. Both reload the page, then host and join again.';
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
    case 'browser-incompatible':
      return new JoinError(
        stage,
        kind,
        'This browser cannot make peer-to-peer connections. Try an up-to-date Chrome, Firefox or Safari.',
      );
    case 'peer-unavailable':
      return new JoinError(stage, kind, NO_GAME);
    case 'network':
    case 'socket-error':
    case 'socket-closed':
    case 'server-error':
    case 'disconnected':
      return new JoinError(stage, kind, SERVER_LOST);
    case 'webrtc':
    case 'negotiation-failed':
    case 'connection-closed':
      return new JoinError(stage, kind, NO_DIRECT);
    default: {
      const why = (err as { message?: unknown } | null)?.message;
      return new JoinError(
        stage,
        kind,
        `Could not connect${typeof why === 'string' && why ? ` (${why})` : ''}. Try again.`,
      );
    }
  }
}

/** How long a connection stays open after our last words, or they would never arrive. */
export const GOODBYE_MS = 200;

/** Seconds between tries to get the host's matchmaking link back. */
const RECONNECT_SECONDS = 2;
/** After a reload, how often and how long apart (ms) the host tries to get its old room code back before it takes a new one. */
const REOPEN_TRIES = 5,
  REOPEN_WAIT_MS = 1000;
/** ...and how long the seat is only for the guest who had it: they try again every few seconds (OnlineLobby.waitForHost). */
const EXPECTED_MS = 15_000;

/** Bytes of keys messages waiting to go out above which a frame's keys are not queued. */
export const KEYS_BUFFER_LIMIT = 4096;

/**
 * The channel for the guest's keys ('in' messages) and the ticks the host has played ('ticks'), opened on the same connection as
 * PeerJS's own, so it works whenever that does. Set up the same way on both ends
 * (negotiated, on a stream PeerJS never takes: it opens one channel, on stream 0 or 1),
 * so there is nothing more to agree. It never resends and keeps no order (HostTicks.flush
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
  } catch {
    return null;
  }
}
/** Each message repeats everything not yet acknowledged, so when the link is choked a queue of them only adds to the jam: skip this frame's and send the next. */
function sendKeys(keys: RTCDataChannel | null, msg: NetMessage): void {
  if (keys?.readyState === 'open' && keys.bufferedAmount <= KEYS_BUFFER_LIMIT) keys.send(JSON.stringify(msg));
}

/** A room code as rooms are named by it, however it was typed. */
export function normalizeCode(code: unknown): string {
  return String(code)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** The room code an invite link in `text` carries, or null. It ends at the first thing that is not a letter or digit. */
export function linkCode(text: string): string | null {
  const code = /[?&]join=([A-Z0-9]+)/i.exec(text)?.[1];
  return code ? normalizeCode(code) : null;
}

/** A connection on its way to open, with its keys channel (NetLink.attach). */
interface Opening {
  readonly conn: DataConnection;
  readonly keys: RTCDataChannel;
  /** It has come to something: the link is ready, somebody else has the seat, or it failed. */
  readonly settled: boolean;
  /** It has now, unless it had before: to an error, if there is one. */
  done(err?: unknown, role?: 'play' | 'watch'): void;
  /** Go ahead if both of its channels are open and `conn` is the one we have. */
  ready(): void;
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
  /** Host: those who got through while the seat was being taken: each asks again (#seatOrAdmit) once we know whether it was. */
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

  get onMessage(): (msg: Received) => void {
    return this.#onMessage ?? (() => {});
  }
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
      throw new JoinError(
        'library',
        'load',
        'Could not load the online play part of the game. Check your internet connection, reload the page and try again.',
      );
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
      this.peer.on('connection', (conn: DataConnection) => this.#knocked(conn, onConnected));
      return code;
    }
    throw new JoinError('server', 'codes-taken', 'Could not get a free room code. Try again.');
  }

  /**
   * Host: somebody connects. The first whose connection gets through, and who asks, has the seat; the others watch. Not
   * the first to knock: a joiner who gave up and tried again sends no word that the first try
   * is over, and it must not keep the second one out.
   */
  #knocked(conn: DataConnection, onConnected: () => void): void {
    // (With the seat taken, this is a spectator, or the guest coming back: what they ask with tells.)
    if (!this.joined) this.knocks.add(conn);
    this.attach(conn, { asGuest: false }).then(
      (role) => {
        if (role === 'watch') this.knocks.delete(conn);
        else this.#seatTaken(onConnected);
      },
      (err) => this.#knockCameToNothing(conn, err),
    );
  }

  /** Host: whoever it was offered to has the seat now. */
  #seatTaken(onConnected: () => void): void {
    this.joined = true;
    this.kept = false;
    this.#expected = null;
    this.knocks.clear(); // the others may still get in, to watch, but most likely one is this joiner's own first try
    onConnected();
    this.askAgain();
  }

  /** Host: this connection never got through. */
  #knockCameToNothing(conn: DataConnection, err: unknown): void {
    const awaited = this.knocks.delete(conn);
    if (this.conn === conn) this.conn = this.keys = null; // free for the next
    quietly(() => conn.close());
    this.askAgain();
    if (awaited && !this.conn && !this.knocks.size) this.onKnockFailed(joinError('connect', err));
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
  #expectsOther(token = ''): boolean {
    return !!this.#expected && token !== this.#expected.token && performance.now() < this.#expected.until;
  }

  get seatFree(): boolean {
    return !this.conn && !this.kept && !this.knocks.size && !this.#expectsOther();
  }

  freeSeat(): BrokerState {
    this.kept = false;
    this.token = '';
    return this.#hangUp();
  }

  keepSeat(token = this.token): BrokerState {
    this.token = token;
    this.kept = true;
    return this.#hangUp();
  }

  closeSeat(): BrokerState {
    this.token = '';
    return this.keepSeat();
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
    setTimeout(() => quietly(() => conn?.close()), GOODBYE_MS);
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
    const say = (state: BrokerState) => {
      this.broker = state;
      this.onBroker(state);
    };
    const reconnect = () => {
      if (live() && peer.disconnected) quietly(() => peer.reconnect()); // (if it can't, it is tried again below)
    };
    peer.on('disconnected', () => {
      if (!live()) return;
      if (lost === undefined) {
        lost = setTimeout(() => {
          if (live()) say('gone');
        }, this.net.connectTimeoutSeconds * 1000);
        say('lost');
        setTimeout(reconnect);
        return;
      }
      clearTimeout(retry);
      retry = setTimeout(reconnect, RECONNECT_SECONDS * 1000);
    });
    peer.on('open', () => {
      if (lost === undefined || !live()) return;
      clearTimeout(lost);
      clearTimeout(retry);
      lost = undefined;
      say('back');
    });
    // Someone else took our code while we were away: it won't come back.
    peer.on('error', (err) => {
      if (lost !== undefined && err?.type === 'unavailable-id' && live()) say('gone');
    });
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
    const welcome = new Promise<'play' | 'watch'>((resolve, reject) => {
      this.#welcome = { resolve, reject };
    });
    welcome.catch(() => {}); // reported below, unless connecting fails first
    this.onStage('connect');
    const conn = this.peer.connect(this.net.roomPrefix + code, { reliable: true, serialization: 'json' });
    await this.attach(conn, { asGuest: true });
    this.onStage('answer');
    const timer = setTimeout(
      () => this.#welcome?.reject(new JoinError('answer', 'timeout', NO_ANSWER)),
      this.net.connectTimeoutSeconds * 1000,
    );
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
        reject(
          new JoinError(
            'server',
            'timeout',
            'The matchmaking server did not answer. Check your internet connection and try again.',
          ),
        );
      }, this.net.connectTimeoutSeconds * 1000);
      // Only until it opens: later errors (the server link dropping) must not destroy the peer,
      // which would close the connection to the other player and the host's room code with it.
      const failed = (err: PeerError<string>) => {
        clearTimeout(timer);
        peer.destroy();
        reject(err?.type === 'unavailable-id' ? err : joinError('server', err));
      };
      peer.once('open', () => {
        clearTimeout(timer);
        peer.off('error', failed);
        resolve(peer);
      });
      peer.once('error', failed);
    });
  }

  /**
   * Wait for `conn` to open, and the keys channel beside it. The guest also listens for the
   * broker saying there is no such host. Resolves with 'watch' for the host when someone else
   * got the seat first, and this one was let in to watch or told that the room is full.
   */
  attach(conn: DataConnection, { asGuest }: { asGuest: boolean }): Promise<'play' | 'watch'> {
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
      const timer = setTimeout(
        () => done(new JoinError('connect', 'timeout', NO_DIRECT)),
        this.net.connectTimeoutSeconds * 1000,
      );
      const onPeerError = (err: PeerError<string>) => {
        if (err?.type === 'peer-unavailable') done(err);
        else if (!this.conn?.open) done(err);
      };
      if (asGuest) peer.on('error', onPeerError);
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
      const opening: Opening = {
        conn,
        keys,
        get settled() {
          return settled;
        },
        done,
        ready,
      };
      if (!asGuest) whenAsked(conn, (token, watch) => this.#seatOrAdmit(opening, token, watch));
      conn.on('open', () => {
        if (asGuest && !settled) this.#askToJoin(opening);
      });
      keys.addEventListener('open', () => {
        keysOpen = true;
        ready();
      });
      this.#listenToKeys(opening);
      this.#listenToConn(opening);
    });
  }

  /** Host: whoever is on this connection asks to join. The seat is theirs if it is open, or kept for them. Else they watch, if there is room. */
  #seatOrAdmit(opening: Opening, token: string, watch: boolean): void {
    const { conn, keys } = opening;
    if (opening.settled || !conn.open) return;
    const back = this.#takeSeatBack(token);
    if (!back && (this.joined || this.kept || watch || this.#expectsOther(token))) {
      opening.done(undefined, 'watch');
      this.admitSpectator(conn, token, keys);
      return;
    }
    if (this.conn) {
      this.#late.push(() => this.#seatOrAdmit(opening, token, watch));
      return;
    } // someone is taking the seat: soon we know whether they did
    this.conn = conn;
    this.token = token;
    conn.send({ type: 'welcome', role: 'play', ...(back && { back }) });
    opening.ready();
  }

  /** Host: whoever has this token gets their seat back, if it is kept for them, or still theirs though they were lost (onReturn then puts the match on hold). Returns whether they do. */
  #takeSeatBack(token: string): boolean {
    return !!token && token === this.token && (this.kept || (this.joined && this.onReturn()));
  }

  /** Guest: the connection is open. The host answers once it hears from us (whenAsked). */
  #askToJoin({ conn, ready }: Opening): void {
    this.conn = conn;
    conn.send({
      type: 'ask',
      ...(this.token && { token: this.token }),
      ...(this.#watch && { watch: true }),
    } satisfies NetMessage);
    ready();
  }

  /** What comes on the keys channel, and its end. */
  #listenToKeys({ conn, keys }: Opening): void {
    const ours = () => this.conn === conn && this.keys === keys;
    // Closing either one ends the link. (The keys channel can't close on its own today: it
    // goes with the connection they share. But if it ever did, the match would stall unseen.)
    keys.addEventListener('close', () => {
      if (!ours()) return;
      this.#letGo();
      quietly(() => conn.close());
      queueMicrotask(() => this.onClose());
    });
    keys.addEventListener('message', (e: MessageEvent) => {
      const data = ours() ? readKeys(e) : null;
      if (data) this.#hand(data);
    });
  }

  /** What comes on the connection itself, and its end. */
  #listenToConn(opening: Opening): void {
    const { conn, done } = opening,
      joiner = new PartJoiner();
    conn.on('data', (raw) => {
      if (this.conn !== conn) return;
      const data = joiner.take(raw);
      if (data === undefined) {
        this.onPart();
        return;
      }
      if (!isReceived(data)) return; // not a message this build knows
      if (this.#welcome) this.#hostAnswered(data);
      else this.#hand(data);
    });
    conn.on('close', () => {
      const ours = this.conn === conn;
      if (ours) this.#letGo();
      // Closed before the link was ready: before it ever opened (PeerJS 1.5 doesn't say so
      // today: the timeout catches that), or while the host waited for them to ask.
      if (!opening.settled) done(new JoinError('connect', 'closed', NO_DIRECT));
      else if (ours) queueMicrotask(() => this.onClose());
    });
    // Before it opens, an error is why it won't (ICE failed: no route between the two networks).
    conn.on('error', (err) => {
      if (!opening.settled) done(err);
      else if (this.conn === conn) this.onError(errorKind(err));
    });
  }

  /** The connection to the other player is gone. */
  #letGo(): void {
    this.conn = null;
    this.keys = null;
  }

  /** Guest: the first thing that the host says is whether we play or watch, or that the room is full. */
  #hostAnswered(data: Received): void {
    const { resolve, reject } = this.#welcome!;
    this.#welcome = null;
    if (data.type === 'welcome') {
      this.back = data.back === true;
      resolve(data.role === 'watch' ? 'watch' : 'play');
    } else if (data.type === 'full') reject(new JoinError('answer', 'full', 'That game is full.'));
    else reject(new JoinError('answer', 'version', OTHER_VERSION));
  }

  /** A message for whoever listens, or for whoever will. */
  #hand(data: Received): void {
    if (this.#onMessage) this.#onMessage(data);
    else this.#queue.push(data);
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
    quietly(() => conn?.close());
    quietly(() => peer?.destroy());
  }
}
