// Aces and missions in a gauntlet for two online (src/online/online-gauntlet.ts), also as the host's page reloads between two fights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { countedWins } from './counted-wins.ts';
import { browser, Room } from './room.ts';
import { backAgain, addWatcher, bothTakeFirst } from './online-room.ts';
import type { FakeGame } from './fakes/game.ts';
import { win, runs, same, inStep, aceBeaten, pickWays, tell } from './online-gauntlet.set-up.ts';
import { THEIRS } from '../../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';

test('after an ace both pick twice, and then the next fight begins', async () => {
  const r = await aceBeaten();
  bothTakeFirst(r);
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.picksLeft]),
    r.all(() => ['between', 1]),
  );
  bothTakeFirst(r);
  same(runs(r), 'run');
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
  r.run(30);
  inStep(r);
});

test('the second pick after an ace starts from the first offer again', async () => {
  const r = await aceBeaten();
  r.host.coop.choose(PLAYER_1, 1);
  r.guest.coop.choose(PLAYER_2, 2);
  r.settle();
  assert.deepEqual(
    r.all((g) => [g.coop.run!.picksLeft, g.coop.choice]),
    r.all(() => [1, [0, 0]]),
  );
});

/** The mission after it is under way. */
async function missionFlown(): Promise<Room> {
  const r = await aceBeaten();
  bothTakeFirst(r);
  bothTakeFirst(r);
  r.run(30);
  return r;
}
/** ...and has failed, though both ships are still there. */
async function missionFailed(): Promise<Room> {
  const r = await missionFlown(),
    { world } = r.host;
  for (const [i, s] of world!.ships.entries()) if (i < 2) Object.assign(s, { alive: false, flewOff: true }); // (as when the others have towed the wreck away)
  world!.endTimer = 0.5 * world!.dt;
  r.runUntil(() => r.all((g) => g.state).every((s) => s !== 'playing'), 'the mission is over everywhere');
  return r;
}

test('a failed mission is one on every screen, and the run goes on', async () => {
  const r = await missionFailed();
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.failed, g.coop.run!.won]),
    r.all(() => ['between', true, 3]),
  );
  pickWays(r, 0, 0);
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
});

test('a guest who comes back after a failed mission has the run as it stands', async () => {
  const r = await missionFailed();
  r.hostLink.drop();
  await backAgain(r);
  same(runs(r), 'run');
  assert.ok(r.guest.coop.run!.failed);
});

/** The host's page reloads, and the guest and a spectator come back to it. */
async function hostReloaded(r: Room): Promise<void> {
  assert.equal(r.reload(await browser()), true, 'the host has the run');
  await backAgain(r);
  await addWatcher(r);
}

test('a host whose page reloads between two picks still has the first, and so has everyone', async () => {
  const r = await aceBeaten();
  bothTakeFirst(r);
  const before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(
    runs(r),
    r.all(() => before),
  );
  assert.deepEqual(
    r.all((g) => [g.state, g.coop.run!.picksLeft]),
    r.all(() => ['between', 1]),
  );
  bothTakeFirst(r);
  assert.deepEqual(
    r.all((g) => g.state),
    r.all(() => 'playing'),
  );
  r.run(30);
  inStep(r);
});

test('a mission is counted once, also if the host reloads after it', async () => {
  clearReports();
  const r = await missionFailed(),
    countedFailures = () => counted.filter((c) => /^gauntlet\/coop-.*-failed$/.test(c)).length;
  assert.equal(countedFailures(), 1);
  await hostReloaded(r);
  assert.equal(countedFailures(), 1);
});

test('a run whose host reloaded between two fights is counted once it is over', async () => {
  clearReports();
  const r = await aceBeaten();
  await hostReloaded(r);
  bothTakeFirst(r);
  bothTakeFirst(r);
  r.run(30);
  win(r, 0, 0);
  assert.equal(r.host.state, 'over');
  assert.deepEqual(countedWins(), [`gauntlet/coop-won-${r.host.coop.run!.won}`]);
});

test('a host whose page reloads after a failed mission has it failed still, as has everyone', async () => {
  const r = await missionFailed(),
    before = runs(r)[0];
  await hostReloaded(r);
  assert.deepEqual(
    runs(r),
    r.all(() => before),
  );
  assert.deepEqual(
    r.all((g) => g.coop.run!.failed),
    r.all(() => true),
  );
});

test('someone who comes to watch after a failed mission sees the run as it stands, also in the next fight', async () => {
  const r = await missionFailed();
  pickWays(r, 0, 0);
  await addWatcher(r);
  same(runs(r), 'run');
  assert.deepEqual(
    r.watchers.map((g) => g.state),
    ['playing', 'playing'],
  );
});

/** This page missed that a bigger ship had come to the other side: there it is still a tiny one. Returns its place among the ships. */
function missedBiggerShip(g: FakeGame): number {
  const seat = g.world!.ships.findIndex((s) => s.side === THEIRS);
  g.world!.ships[seat].crewMax = 1;
  return seat;
}

test('whoever watches hears how a mission ended, even if their page missed that a bigger ship had come', async () => {
  const r = await missionFlown(),
    [watcher] = r.watchers,
    seat = missedBiggerShip(watcher);
  const crew = watcher.world!.ships.map((_, i) => (i === seat ? 5 : 0));
  tell(watcher, { type: 'duel', k: watcher.online!.match!.results.length, crew, energy: crew.map(() => 0) });
  assert.equal(watcher.state, 'over');
});
