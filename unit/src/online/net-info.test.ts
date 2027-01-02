// The status line of an online game (src/online/net-info.ts), whatever goes on in the room.

import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netInfoText } from '../../../src/online/net-info.ts';
import type { OnlineSession } from '../../../src/online/online.ts';
import { SPECTATOR } from '../../../src/config/players.ts';

/** The line for a guest in a room, with nothing else to tell but this. */
const line = ({ resyncs, ...more }: { resyncs?: number; me?: number } = {}) =>
  netInfoText({
    code: 'ABCDE',
    melee: null,
    me: 1,
    inTouch: { rtt: null },
    fight: { hostTicks: resyncs ? { resyncs } : null },
    watcherCount: 0,
    ...more,
  } as unknown as OnlineSession);

test('with nothing measured and nobody watching, the line is only the room', () =>
  assert.equal(line(), 'Guest · room ABCDE'));

test("the line says how often the host's world had to be sent", () =>
  assert.equal(line({ resyncs: 2 }), 'Guest · room ABCDE · resynced 2×'));

for (const [role, me] of [
  ['Host', 0],
  ['Guest', 1],
  ['Spectator', SPECTATOR],
] as const)
  test(`the line begins with "${role}" for a ${role.toLowerCase()}`, () =>
    assert.equal(line({ me }), `${role} · room ABCDE`));
