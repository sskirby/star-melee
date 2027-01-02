// The players' keys go on a WebRTC data channel of their own, on the connection PeerJS opens,
// that never resends and keeps no order; everything else stays on PeerJS's reliable one. Here
// two NetLinks (and a spectator's) connect for real, through RTCPeerConnections in one page,
// with PeerJS played by e2e/support/fakes/peerjs.ts.
import { test, expect, openGame } from '../support/fixtures.ts';
import { fakePeerJsScript } from '../support/fakes/peerjs.ts';
import type { Page } from '@playwright/test';
import type { Peer as PeerType } from 'peerjs';
import type { NetLink } from '../../src/online/net.ts';
import type { NetMessage } from '../../src/online/protocol.ts';

declare global {
  interface Window {
    __links: { host: NetLink; guest: NetLink; spectator: NetLink; got: Record<string, NetMessage[]> };
  }
}

/**
 * In the page: a host, then a guest and a spectator joining it, each a real NetLink on the fake
 * PeerJS. What each player receives is kept in `__links.got`.
 */
async function hostAndJoin() {
  const k = window.starMelee;
  const NetLinkClass = k.lobby.newLink('host').constructor as new (net: typeof k.config.net) => NetLink;
  const make = () => {
    const link = new NetLinkClass({ ...k.config.net, connectTimeoutSeconds: 5 });
    link.load = async () => window.FakePeer as unknown as typeof PeerType;
    return link;
  };
  const host = make(),
    guest = make(),
    spectator = make();
  const got: Record<string, NetMessage[]> = { host: [], guest: [], spectator: [] };
  // (The answer of Spectators.add to a spectator, in short.)
  host.onSpectator = (ch) => {
    ch.onMessage = (m) => got.host.push(m as NetMessage);
    ch.send({ type: 'welcome', role: 'watch' });
    return true;
  };
  const code = await host.host(() => {});
  const joined = await guest.join(code);
  const watching = await spectator.join(code);
  host.onMessage = (m) => got.host.push(m as NetMessage);
  guest.onMessage = (m) => got.guest.push(m as NetMessage);
  window.__links = { host, guest, spectator, got };
  return [joined.role, watching.role];
}

const keysChannel = (page: Page) =>
  page.evaluate(() => {
    const ch = window.__links.guest.keys!;
    return {
      label: ch.label,
      ordered: ch.ordered,
      maxRetransmits: ch.maxRetransmits,
      negotiated: ch.negotiated,
      open: ch.readyState,
    };
  });

/** Keys, a ping and a hash, both ways, counting from here what goes on PeerJS's own channel. */
const sendKeysAndOtherMessages = (page: Page) =>
  page.evaluate(() => {
    const { host, guest } = window.__links;
    window.FakeDataConnection.sentTypes.length = 0;
    guest.send({ type: 'in', w: 1, t: 12, b: [1, 2, 3], at: 0, ack: 12 });
    guest.send({ type: 'ping', ts: 7 });
    host.send({ type: 'ticks', w: 1, t: 12, b: [4, 0], ack: 15, came: 11 });
    host.send({ type: 'hash', t: 60, h: 5 });
  });

const sendAResyncOnTheKeysChannel = (page: Page) =>
  page.evaluate(() => {
    const { guest } = window.__links;
    guest.keys!.send(JSON.stringify({ type: 'resync' }));
    guest.send({ type: 'in', w: 1, t: 13, b: [0], at: 0, ack: 12 }); // (comes after it)
  });

test('keys travel on their own unordered channel that never resends, and nothing else does', async ({ page }) => {
  await page.addInitScript(fakePeerJsScript);
  await openGame(page);
  expect(await page.evaluate(hostAndJoin), 'the guest plays, the spectator watches').toEqual(['play', 'watch']);

  const keys = await keysChannel(page);
  expect(keys).toEqual({ label: 'keys', ordered: false, maxRetransmits: 0, negotiated: true, open: 'open' });

  await sendKeysAndOtherMessages(page);
  await expect
    .poll(() => page.evaluate(() => window.__links.got.host.length + window.__links.got.guest.length))
    .toBe(4);
  const { got, viaPeerJs } = await page.evaluate(() => ({
    got: window.__links.got,
    viaPeerJs: window.FakeDataConnection.sentTypes,
  }));
  expect(got.host).toEqual(
    expect.arrayContaining([
      { type: 'in', w: 1, t: 12, b: [1, 2, 3], at: 0, ack: 12 },
      { type: 'ping', ts: 7 },
    ]),
  );
  expect(got.guest).toEqual(
    expect.arrayContaining([
      { type: 'ticks', w: 1, t: 12, b: [4, 0], ack: 15, came: 11 },
      { type: 'hash', t: 60, h: 5 },
    ]),
  );
  expect(viaPeerJs.sort(), "only what is not keys went on PeerJS's reliable channel").toEqual(['hash', 'ping']);

  // Only keys are taken from the keys channel.
  await sendAResyncOnTheKeysChannel(page);
  await page.waitForFunction(() => window.__links.got.host.some((m) => m.type === 'in' && m.t === 13));
  expect(await page.evaluate(() => window.__links.got.host.map((m) => m.type))).not.toContain('resync');
});

test('the host says nothing until the joiner asks, so what Chromium loses before then is nothing: the guest and the spectator get in', async ({
  page,
}) => {
  await page.addInitScript(fakePeerJsScript);
  await page.addInitScript(() => {
    window.__fakeLosesUntilHeard = true;
  });
  await openGame(page);
  expect(await page.evaluate(hostAndJoin)).toEqual(['play', 'watch']);
});

/** A big message from the host, the guest and the spectator, and a small one behind the host's. Returns the big one's length. */
const sendBigMessages = (page: Page) =>
  page.evaluate(() => {
    const { host, guest, spectator } = window.__links;
    // (The size of a big fight's saved world. The message is only carried here, so its contents don't matter.)
    const big: NetMessage = {
      type: 'over',
      n: 9,
      s: { ships: Array.from({ length: 800 }, (_, i) => ({ id: i, name: 'Paradox "Box" 船', x: i / 7 })) },
    };
    host.send(big);
    host.send({ type: 'hash', t: 60, h: 5 });
    guest.send(big);
    spectator.send(big);
    return JSON.stringify(big).length;
  });

test('messages too big for PeerJS to send whole arrive, in order, between players and from a spectator', async ({
  page,
}) => {
  await page.addInitScript(fakePeerJsScript);
  await openGame(page);
  await page.evaluate(hostAndJoin);
  const size = await sendBigMessages(page);
  expect(size).toBeGreaterThan(16300);
  await expect.poll(() => page.evaluate(() => window.__links.got.guest.map((m) => m.type))).toEqual(['over', 'hash']);
  await expect.poll(() => page.evaluate(() => window.__links.got.host.map((m) => m.type))).toEqual(['over', 'over']);
  expect(
    await page.evaluate(() => (window.__links.got.guest[0] as Extract<NetMessage, { type: 'over' }>).s.ships.length),
  ).toBe(800);
});
