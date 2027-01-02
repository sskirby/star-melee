// A stand-in for NetLink for online tests across several pages: what one page sends goes through
// the test (a function the test exposes on the page, window.__relay) to the other page's
// deliver(). No WebRTC and no matchmaking server.
import type { Page } from '@playwright/test';
import type { NetLink } from '../../../src/online/net.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import type { PlayerNumber } from '../../../src/config/players.ts';

/** The stand-in for a NetLink: messages go through the test (window.__relay) to the other page's deliver(). */
export interface FakeLink {
  send(m: NetMessage): void;
  close(): void;
  onClose: (() => void) | null;
  deliver(m: NetMessage): void;
  onMessage: ((m: NetMessage) => void) | null;
  onSpectator?: ((ch: FakeLink) => boolean) | null;
  freeSeat(): 'back';
}

declare global {
  interface Window {
    __link: FakeLink;
    __relay(json: string): Promise<void>;
    /** On the host: its channel to the spectator (`__spec`, `__spec2`... for more). */
    __spec: FakeLink;
    __relaySpec(json: string): Promise<void>;
  }
}

/** The host's channel to a spectator and the relay it sends through: '' for the first spectator, '2' for a second. */
export type SpecName = `__spec${string}`;
export type RelayName = `__relaySpec${string}`;

/** A fake link on this page (window[name]) that sends through window[relay] and queues what arrives until someone listens. */
export const fakeLink = (page: Page, name: '__link' | SpecName, relay: '__relay' | RelayName) =>
  page.evaluate(
    ([name, relay]) => {
      const queue: NetMessage[] = [];
      let handler: ((m: NetMessage) => void) | null = null;
      const w = window as unknown as Record<string, unknown>;
      w[name] = {
        send: (m: NetMessage) => (w[relay] as (json: string) => Promise<void>)(JSON.stringify(m)),
        close() {},
        // The next guest gets a fake link of its own.
        freeSeat() {
          handler = null;
          queue.length = 0;
          return 'back' as const;
        },
        onClose: null,
        onSpectator: null,
        deliver: (m: NetMessage) => (handler ? handler(m) : queue.push(m)),
        get onMessage() {
          return handler;
        },
        set onMessage(fn: ((m: NetMessage) => void) | null) {
          handler = fn;
          while (fn && queue.length) fn(queue.shift()!);
        },
      } satisfies FakeLink;
    },
    [name, relay] as const,
  );

/** This page's game is online over its fake link (fakeLink). `me`: this player's place, or SPECTATOR (src/config/players.ts). */
export const goOnlineOverFake = (page: Page, me: number, code: string) =>
  page.evaluate(
    ([me, code]) => window.starMelee.goingOnline.connect(window.__link as unknown as NetLink, me as PlayerNumber, code),
    [me, code] as const,
  );

/** This page's fake link keeps the seat of a player who drops, for them to come back to. */
export const keepsSeats = (page: Page) =>
  page.evaluate(() => {
    Object.assign(window.__link, { token: 'secret', keepSeat: () => 'back' });
  });
