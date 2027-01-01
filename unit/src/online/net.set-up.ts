// What the tests of joining a room share.
import '../../support/chance.ts';
import { beforeEach, afterEach, mock } from 'node:test';
import type { NetConfig } from '../../../src/config/types.ts';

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

// Time passes only when a test says so.
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { setTimeout } = globalThis;
  globalThis.setTimeout = ((fn: () => void, ms = 0) => setTimeout(fn, ms)) as typeof setTimeout; // (node's own never runs one without a time)
});
afterEach(() => {
  mock.timers.reset();
});
