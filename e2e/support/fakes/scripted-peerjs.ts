// A stand-in for PeerJS that the test drives by hand: nothing connects on its own. A peer
// reaches the matchmaking server at once ('open'); after that the test makes everything happen
// by emitting PeerJS's events on the peers (window.__peers, newest last) and their connections.
// The keys channel NetLink opens beside each connection opens straight away.
//
// These classes run in the page from their source text (`scriptedPeerJsScript`, with the
// emitter's): no static fields, nothing imported but the emitter.
import { Emitter, JsonConnection } from '../../../unit/support/emitter.ts';

/** The keys channel NetLink adds on a connection: it opens as soon as it is made. */
class OpeningChannel extends EventTarget {
  readyState: RTCDataChannelState = 'connecting';
  constructor() {
    super();
    setTimeout(() => {
      this.readyState = 'open';
      this.dispatchEvent(new Event('open'));
    });
  }
  send() {}
}

/** PeerJS's DataConnection: it opens (and says so) only when the test emits 'open'. */
class ScriptedConnection extends JsonConnection {
  open = false;
  /** The peer it leads to. */
  to = '';
  /** Every message sent on it. */
  sent: unknown[] = [];
  peerConnection = { createDataChannel: () => new OpeningChannel() };
  send(m: unknown) {
    if (this.encode(m) !== null) this.sent.push(m);
  }
  close() {}
}

/** PeerJS's Peer. */
class ScriptedPeer extends Emitter {
  id?: string;
  destroyed = false;
  disconnected = false;
  reconnects = 0;
  /** The connections it opened to others (connect), oldest first. */
  conns: ScriptedConnection[] = [];
  constructor(id?: unknown) {
    super();
    this.id = typeof id === 'string' ? id : undefined;
    (window.__peers ??= []).push(this);
    setTimeout(() => this.emit('open'));
  }
  connect(to: string) {
    const c = new ScriptedConnection();
    c.to = to;
    this.conns.push(c);
    return c;
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit('close');
    }
  }
  reconnect() {
    this.disconnected = false;
    this.reconnects++;
  }
}

declare global {
  interface Window {
    ScriptedPeer: typeof ScriptedPeer;
    ScriptedConnection: typeof ScriptedConnection;
    /** Every ScriptedPeer made in this page, newest last. */
    __peers?: ScriptedPeer[];
  }
}

/** The classes above, to run in the page (page.addScriptTag or page.addInitScript). */
export const scriptedPeerJsScript = `${Emitter}\n${JsonConnection}\n${OpeningChannel}\n${ScriptedConnection}\n${ScriptedPeer}\nwindow.ScriptedPeer = ScriptedPeer;\nwindow.ScriptedConnection = ScriptedConnection;`;
