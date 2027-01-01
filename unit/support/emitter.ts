// The event emitter PeerJS's classes are built on (eventemitter3): on, once, off, emit. The fakes
// of PeerJS, in the page (e2e/support/fakes/) and in Node (unit/src/online/fakes/), all extend this one. Like
// PeerJS's, it ignores an 'error' nobody listens for (Node's own EventEmitter would throw), and
// off() also takes back a once() by the function given to it.
//
// It runs in the page from its source text (see e2e/support/fakes/peerjs.ts), so: no imports, no static
// fields.
export class Emitter {
  handlers = new Map<string, ((arg?: unknown) => void)[]>();

  on(ev: string, fn: (arg?: unknown) => void) {
    this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
    return this;
  }

  once(ev: string, fn: (arg?: unknown) => void) {
    const wrapper = Object.assign(
      (a?: unknown) => {
        this.off(ev, wrapper);
        fn(a);
      },
      { fn },
    );
    return this.on(ev, wrapper);
  }

  off(ev: string, fn: (arg?: unknown) => void) {
    this.handlers.set(
      ev,
      (this.handlers.get(ev) ?? []).filter((f) => f !== fn && (f as { fn?: unknown }).fn !== fn),
    );
    return this;
  }

  emit(ev: string, arg?: unknown) {
    for (const f of this.handlers.get(ev) ?? []) f(arg);
  }
}

/** What PeerJS's 'json' connections do with a message, whatever carries it. */
export class JsonConnection extends Emitter {
  /** The message's JSON; or null if PeerJS refuses it as too big: it says so in an 'error' and sends nothing. */
  encode(m: unknown): string | null {
    const json = JSON.stringify(m);
    if (new TextEncoder().encode(json).byteLength < 16300) return json;
    this.emit('error', { type: 'message-too-big', message: 'Message too big for JSON channel' });
    return null;
  }
}
