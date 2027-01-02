// What the usage reports count of a gauntlet for two online (src/online/online-gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { countedWins } from './counted-wins.ts';
import { backAgain, addWatcher, bothTakeFirst } from './online-room.ts';
import type { FakeGame } from './fakes/game.ts';
import { run, win, bothPicked, finishAlone, firstWon } from './online-gauntlet.set-up.ts';

test('each run is counted once', async () => {
  clearReports();
  const r = await run();
  win(r, 0, 0);
  assert.deepEqual(countedWins(), ['gauntlet/coop-won-0']);
});

test('a run that a guest finishes alone is counted once too', async () => {
  clearReports();
  const r = await run();
  r.host.goingOnline.leave();
  r.settle();
  r.guest.online!.gauntlet.carryOn();
  finishAlone(r.guest, 0, 0);
  assert.deepEqual([r.guest.state, countedWins()], ['over', ['gauntlet/coop-won-0']]);
});

/** Which matches this browser told the usage service of (src/online/online-log.ts). */
const matchesTold = (g: FakeGame) => g.steps.map((s) => s.step_name).filter((s) => s.startsWith('match-'));

test('a spectator tells the usage service of a run once, not of each fight', async () => {
  const { r } = await bothPicked();
  r.runUntil(() => r.watchers[0].coop.run!.won === 1 && r.watchers[0].state === 'playing', 'they see the second fight');
  assert.deepEqual(matchesTold(r.watchers[0]), ['match-went-on']);
});

test('a spectator who comes between two fights tells the usage service that the run goes on, not that it began', async () => {
  const r = await firstWon(),
    late = await addWatcher(r);
  bothTakeFirst(r);
  r.runUntil(() => late.state === 'playing', 'they see the second fight');
  assert.deepEqual(matchesTold(late), ['match-went-on']);
});

test('a guest who is back between two fights tells the usage service that the run goes on', async () => {
  const r = await firstWon();
  r.hostLink.drop();
  assert.deepEqual(matchesTold(await backAgain(r)), ['match-went-on']);
});

test('a guest whose host is gone tells the usage service that they are on their way back', async () => {
  const r = await run();
  r.hostLink.drop();
  assert.ok(r.guest.steps.some((s) => s.step_name === 'coming-back'));
});
