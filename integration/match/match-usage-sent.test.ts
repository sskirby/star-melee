// The way from a match in the real game to the usage service: what is told is in integration/match/match-usage.test.ts, how it is sent in unit/src/app/usage-sender.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { openGame } from '../support/bare-game.ts';
import { sendVisit } from '../../src/app/usage-sender.ts';
import type { SentUsage } from '../../src/telemetry/usage-rows.ts';

test('a match that ends in the game goes to the service, after the visit', async (t) => {
  const p = await openGame(),
    sent: SentUsage[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, { body }: { body: string }) => {
    sent.push(JSON.parse(body));
    return Response.json({}, { status: 202 });
  });
  Object.assign(globalThis, { innerWidth: 1280, innerHeight: 720 });
  sendVisit('game');
  p.game.startMatch();
  p.destroy(1);
  assert.deepEqual(
    sent.map((s) => s.match?.mode),
    [undefined, 'melee'],
  );
});
