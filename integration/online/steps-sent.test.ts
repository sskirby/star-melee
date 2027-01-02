// That what the real Game notes of an online game (src/online/online-log.ts) reaches the service. In a file of its own, as from
// sendVisit on everything in the process is sent, here to a stand-in for the service.
import '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { connection } from '../../unit/src/online/room.ts';
import { sendVisit } from '../../src/app/usage-sender.ts';
import type { SentUsage } from '../../src/telemetry/usage-rows.ts';
import { PLAYER_2 } from '../../src/config/players.ts';

const told: string[] = [];
globalThis.fetch = (async (_: string, { body }: { body: string }) => {
  told.push(...((JSON.parse(body) as SentUsage).online_steps ?? []).map((s) => s.step_name));
  return Response.json({ kept: true }, { status: 202 });
}) as never;
Object.assign(globalThis, { innerWidth: 1280, innerHeight: 720 });

test('that a page closes in the middle of an online game is told as it goes', async () => {
  const p = await openGame();
  sendVisit('game');
  p.game.goingOnline.connect(connection()[0], PLAYER_2, 'ABCDEF');
  p.leave();
  assert.ok(told.includes('left'), told.join());
});
