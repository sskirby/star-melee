// What the tests of joining and hosting a room share: a NetLink on the stand-in for PeerJS (fakes/peerjs.ts).
// A test begins with no peer made and a matchmaking server that answers at once, and time passes only when it says so.
import '../../support/chance.ts';
import { beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { NetLink, JoinError, type JoinStage } from '../../../src/online/net.ts';
import type { RoomToReopen } from '../../../src/match/choices.ts';
import type { NetConfig } from '../../../src/config/types.ts';
import type { Peer as PeerType } from 'peerjs';
import { FakeConn, FakePeer } from './fakes/peerjs.ts';

export const NET: NetConfig = {
  peerjs: {},
  roomPrefix: 'test-',
  roomCodeLength: 5,
  roomCodeAlphabet: 'ABCDEFGHJKMNPQRSTUVWXYZ23456789',
  inputDelayMs: 100,
  adaptiveDelay: true,
  minInputDelayMs: 50,
  maxInputDelayMs: 300,
  delayMarginMs: 30,
  delayWindowSeconds: 10,
  hashCheckSeconds: 1,
  waitingNoticeSeconds: 0.5,
  connectTimeoutSeconds: 60,
  pingSeconds: 1,
  awaySeconds: 60,
  rejoinSeconds: 30,
  maxSpectators: 8,
};
/** For a test that waits for the timeout. */
export const IMPATIENT: NetConfig = { ...NET, connectTimeoutSeconds: 0.05 };

const answers = FakePeer.server;
beforeEach(() => {
  FakePeer.made = [];
  FakePeer.server = answers;
  mock.timers.enable({ apis: ['setTimeout'] });
  const { setTimeout } = globalThis;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => setTimeout(fn, ms)) as typeof setTimeout; // (node's own never runs one without a time)
});
afterEach(() => {
  mock.timers.reset();
});

export const sleep = async (ms: number) => {
  mock.timers.tick(ms);
  await new Promise(setImmediate);
};
export const tick = () => sleep(1); // (what a timer without a time takes)

export class TestLink extends NetLink {
  stages: JoinStage[] = [];
  constructor(net: NetConfig = NET) {
    super(net);
    this.onStage = (s) => this.stages.push(s);
  }
  override async load(): Promise<typeof PeerType> {
    this.onStage('library');
    return FakePeer as unknown as typeof PeerType;
  }
}

export const newestPeer = (): FakePeer => FakePeer.made.at(-1)!;

export const assertSays = (text: string, part: string) =>
  assert.ok(text.includes(part), `"${part}" is not in: ${text}`);

export async function failure(p: Promise<unknown>): Promise<JoinError> {
  const err = await p.then(
    () => assert.fail('should not have connected'),
    (e: unknown) => e,
  );
  assert.ok(err instanceof JoinError, `a JoinError, not ${String(err)}`);
  return err;
}

/** ...once it has run out of time (IMPATIENT). */
export async function timeout(p: Promise<unknown>): Promise<JoinError> {
  const failed = failure(p);
  await tick();
  await sleep(100);
  return failed;
}

// ---------------------------------------------------------------- a guest

/** Join, and give the test the guest's peer and connection once they exist. */
export async function joining(link = new TestLink(), code = 'ABCDE', token?: string, watch?: boolean) {
  const result = link.join(code, token, watch);
  result.catch(() => {});
  await tick();
  await tick();
  const peer = newestPeer();
  return { link, result, peer, conn: peer.conns[0] };
}

/** A guest that has joined a game as a player. */
export async function joined() {
  const { link, result, conn } = await joining();
  conn.opens();
  await tick();
  conn.emit('data', { type: 'welcome', role: 'play' });
  await result;
  return { link, conn, keys: conn.keys! };
}

// ---------------------------------------------------------------- a host

/**
 * A host with its room open (`again`: opened again after a reload). `begun.joins`: the sessions it has begun (`onJoin`: what
 * such a session does as it begins). `failed`: those who knocked and never got through.
 */
export async function hosting(
  net: NetConfig = NET,
  { again, onJoin }: { again?: RoomToReopen; onJoin?: (link: TestLink) => void } = {},
) {
  const link = new TestLink(net);
  const begun = { joins: 0 };
  const failed: JoinError[] = [];
  link.onKnockFailed = (e) => failed.push(e);
  await link.host(() => {
    begun.joins++;
    onJoin?.(link);
  }, again);
  const peer = newestPeer();
  /** Someone calls the host: their connection to it, not through yet. */
  const arrives = () => {
    const conn = new FakeConn();
    peer.emit('connection', conn);
    return conn;
  };
  /** Someone gets through to the host and asks to be let in, with this in what they ask (token, watch). */
  const knocks = async (more: object = {}) => {
    const conn = arrives();
    conn.opens();
    conn.asks(more);
    await tick();
    return conn;
  };
  return { link, peer, begun, failed, arrives, knocks };
}
