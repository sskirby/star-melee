// A stand-in for PeerJS in Node, for the unit tests of NetLink: the tests drive it by hand.
// Each peer runs FakePeer.server's script as it is made (by default it reaches the matchmaking
// server at once); a connection and its keys channel open when the test calls opens().
import { Emitter, JsonConnection } from '../../../support/emitter.ts';
import { PeerChannel } from '../../../../src/online/net.ts';
import type { DataConnection } from 'peerjs';

/** The keys channel NetLink adds on the connection: it opens with it. */
export class FakeChannel extends EventTarget {
  readyState: RTCDataChannelState = 'connecting';
  bufferedAmount = 0;
  sent: string[] = [];
  send(m: string): void {
    this.sent.push(m);
  }
  opens(): void {
    this.readyState = 'open';
    this.dispatchEvent(new Event('open'));
  }
  /** The other side sent this on it. */
  hears(data: unknown): void {
    this.dispatchEvent(Object.assign(new Event('message'), { data }));
  }
  closes(): void {
    this.readyState = 'closed';
    this.dispatchEvent(new Event('close'));
  }
}

export class FakeConn extends JsonConnection {
  open = false;
  sent: unknown[] = [];
  keys: FakeChannel | null = null;
  peerConnection = { createDataChannel: () => (this.keys = new FakeChannel()) };
  send(m: unknown): void {
    if (this.encode(m) !== null) this.sent.push(m);
  }
  close(): void {
    if (this.open) {
      this.open = false;
      this.emit('close');
    }
  }
  /** The connection gets through: PeerJS's channel, and the keys channel beside it. */
  opens(): void {
    this.opensWithoutKeys();
    this.keys?.opens();
  }
  /** ...or only PeerJS's channel. */
  opensWithoutKeys(): void {
    this.open = true;
    this.emit('open');
  }
  /** The browser at the other end asks to be let in. */
  asks(more: object = {}): void {
    this.emit('data', { type: 'ask', ...more });
  }
}

/** A host's channel to whoever is on `conn`, as it has one to each spectator. */
export const channelOn = (conn: FakeConn): PeerChannel => new PeerChannel(conn as unknown as DataConnection);

export class FakePeer extends Emitter {
  /** Every peer made, oldest first. */
  static made: FakePeer[] = [];
  /** What the next peer does once made: the test's script for the matchmaking server. */
  static server: (peer: FakePeer) => void = (peer) => peer.emit('open');
  id: string | undefined;
  destroyed = false;
  disconnected = false;
  reconnects = 0;
  conns: FakeConn[] = [];
  /** The ids it called (connect), oldest first. */
  called: string[] = [];
  constructor(id?: unknown) {
    super();
    this.id = typeof id === 'string' ? id : undefined;
    FakePeer.made.push(this);
    queueMicrotask(() => FakePeer.server(this));
  }
  connect(id: string): FakeConn {
    this.called.push(id);
    const c = new FakeConn();
    this.conns.push(c);
    return c;
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('close');
  }
  reconnect(): void {
    this.disconnected = false;
    this.reconnects++;
  }
  /** The link to the matchmaking server drops: PeerJS reports a network error, then disconnects. */
  drop(): void {
    this.emit('error', { type: 'network', message: 'Lost connection to server.' });
    this.disconnected = true;
    this.emit('disconnected');
  }
}
