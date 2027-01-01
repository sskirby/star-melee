// The replay of the fight that is over, as a player steers it: its timeline, its keys, and what it does behind the settings (src/app/rewatch.ts).
// The timeline under a real pointer: e2e/match/replay.spec.ts. What is drawn after a jump: integration/replay/picture.test.ts. The highlights: integration/match/highlights.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { openGame, type BareGame } from '../support/bare-game.ts';

/** The result of a duel of a few seconds, in which nobody flew. */
async function result() {
  const p = await openGame(),
    { game } = p;
  game.startMatch({ ships: ['bastion_carrier', 'talon_interceptor'], humans: [true, true], seed: 1 });
  p.tick(300);
  p.destroy(1);
  return p;
}

/** Its replay, as it starts to play. */
async function replaying() {
  const p = await result(),
    { rewatch } = p.game;
  rewatch.watch();
  p.tickUntil(() => p.game.world === rewatch.replay?.world, 200);
  return { p, game: p.game, rewatch, replay: rewatch.replay! };
}

/** Move the timeline there, from 0 to 1, and play the frames until the replay has got there. */
function drag(p: BareGame, position: number): void {
  p.game.rewatch.seek(position);
  p.tickUntil(() => !p.game.rewatch.replay!.jumped, 200);
}

test('a replay that is watched is counted', async () => {
  const p = await result();
  clearReports();
  p.game.rewatch.watch();
  assert.deepEqual(counted, ['replay']);
});

test('a paused replay whose timeline is dragged to its very end stays there, paused', async () => {
  const { p, rewatch, replay } = await replaying();
  p.press('Space');
  rewatch.hold(true);
  drag(p, 1);
  rewatch.hold(false);
  p.tick(5);
  assert.ok(p.shows('replay'));
  assert.equal(replay.paused, true);
});

test('a replay whose timeline is dragged to the end and back again plays on once it is let go', async () => {
  const { p, rewatch, replay } = await replaying();
  rewatch.hold(true);
  drag(p, 1);
  drag(p, 0.3);
  rewatch.hold(false);
  const { position } = replay;
  p.tick(10);
  assert.ok(replay.position > position);
});

test('H while a replay is paused shows at once that it is at half speed', async () => {
  const { p } = await replaying();
  p.press('Space');
  assert.equal(p.pressed('id="btn-replay-slow"'), false);
  p.press('KeyH');
  assert.equal(p.pressed('id="btn-replay-slow"'), true);
});

test('a jump cuts to the new moment, even while the replay is paused', async () => {
  const { p, game } = await replaying(),
    { view } = game.renderer;
  p.press('Space');
  game.setRendering(true);
  const places = [0, 0.8].map((position) => {
    drag(p, position);
    return [view.x, view.y];
  });
  assert.notDeepEqual(places[0], places[1]);
});

test('no sound goes on from before a jump', async (t) => {
  const { p, game } = await replaying(),
    { mock } = t.mock.method(game.sound, 'newFight', () => {});
  drag(p, 0.5);
  assert.equal(mock.callCount(), 1);
});

test('the sounds of a replay are held behind the settings', async (t) => {
  const { p, game } = await replaying(),
    { mock } = t.mock.method(game.sound, 'hold', (_on: boolean) => {});
  game.openSidePage('settings');
  p.tick();
  assert.equal(mock.calls.at(-1)?.arguments[0], true);
});

test('the picture of a replay stands still behind the settings', async (t) => {
  const { p, game } = await replaying();
  game.setRendering(true);
  game.openSidePage('settings');
  p.tick(2);
  const { mock } = t.mock.method(game.renderer, 'render');
  p.tick(30);
  /** The seconds that the pictures moved on by in all. */
  const passed = mock.calls.reduce((sum, call) => sum + call.arguments[1], 0);
  assert.equal(passed, 0);
});
