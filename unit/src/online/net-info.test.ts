// The status line of an online game (src/online/net-info.ts), whatever goes on in the room.

import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netInfoText } from '../../../src/online/net-info.ts';
import type { OnlineSession } from '../../../src/online/online.ts';

/** The line for a guest in a room, with nothing else to tell but this. */
const line = (more: object = {}) => netInfoText({ watching: false, code: 'ABCDE', melee: null, me: 1, rtt: null, hostTicks: null, watcherCount: 0, ...more } as unknown as OnlineSession);

test('with nothing measured and nobody watching, the line is only the room', () => assert.equal(line(), 'Guest · room ABCDE'));

test('the line says how often the host\'s world had to be sent', () => assert.equal(line({ hostTicks: { resyncs: 2 } }), 'Guest · room ABCDE · resynced 2×'));

test('the line says so to whoever hosts the room', () => assert.equal(line({ me: 0 }), 'Host · room ABCDE'));

test('the line says so to a spectator', () => assert.equal(line({ me: -1, watching: true }), 'Spectator · room ABCDE'));
