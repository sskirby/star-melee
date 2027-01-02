// Two players on a gauntlet run online, for the tests of it.
import type { Received } from '../../../src/online/protocol.ts';
import { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { room, shipped, Room } from './room.ts';
import { pause, resume, addWatcher, bothTakeFirst } from './online-room.ts';
export { backAgain } from './online-room.ts';
import { newPage } from '../../support/fakes/page.ts';
import type { OnlineGame } from '../../../src/online/online-game.ts';
import { inALine } from '../../support/helpers.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';

const CONCORD = 'concord_explorer',
  TALON = 'talon_interceptor';
beforeEach(() => {
  newPage();
}); // or the best runs of the test before would be there
export type AnyRoom = Room<OnlineGame & { tick(dt: number): void }, OnlineGame & { tick(dt: number): void }>;

// Runs here are a plain line of fights, unless it is tried what comes of a choice of ways: in the config of every browser ("shipped" is theirs), and in tweaks.
inALine(shipped);
const { fights } = shipped.gauntlet;
export const inLine = (tweaks: TweakFiles = {}): TweakFiles => ({
  ...tweaks,
  'config/gauntlet.json': { fights, ...(tweaks['config/gauntlet.json'] as object) },
});

/** Both in the picker of the gauntlet, with their ships. */
export function inPicker<R extends AnyRoom>(r: R): R {
  r.hostLink.token = r.guestLink.token = 'secret';
  r.host.setMode('gauntlet');
  r.settle();
  [CONCORD, TALON].forEach((ship, i) => {
    const g = i ? r.guest : r.host;
    g.picks[i].ship = ship;
    g.online!.sendPick();
  });
  r.settle();
  return r;
}
/** ...and in the first fight. */
export function fighting<R extends AnyRoom>(r: R): R {
  inPicker(r);
  r.ready();
  r.run(30);
  assert.deepEqual(
    r.all((g) => [g.state, g.world!.ships.length]),
    r.all(() => ['playing', 4]),
  );
  return r;
}
export const run = async (tweaks?: TweakFiles) => fighting(await room({ host: tweaks && inLine(tweaks) }));

/** Whoever says how the fight on this screen ends has it end with this much crew left on each player's ship. */
export function finish(g: OnlineGame, ...crew: number[]): void {
  const { ships } = g.world!;
  for (const [i, s] of ships.entries())
    if (crew[i]) Object.assign(s, { crew: crew[i], invuln: 99 });
    else s.alive = false;
  g.world!.endTimer = 0.5 * g.world!.dt;
}
export function win(r: AnyRoom, ...crew: number[]): void {
  finish(r.host, ...crew);
  r.runUntil(() => r.all((g) => g.state).every((s) => s !== 'playing'), 'the fight is over everywhere');
}
/** What everyone has of the run. */
export const runs = (r: AnyRoom) =>
  r.all(
    ({ coop: { run: c } }) =>
      c && [c.won, c.points, c.runs.map((o) => [o.base.id, o.crew, o.upgrades.map((u) => u.id), o.repairs]), c.picked],
  );
export const same = (all: unknown[], what: string) => {
  for (const one of all) assert.deepEqual(one, all[0], what);
};
/** Everyone has the same run, and the same fight: a pause stops it on the same tick for all. */
export function inStep(r: AnyRoom): void {
  pause(r.host);
  r.runUntil(() => r.all((g) => g.online!.fight.hostTicks!.paused).every(Boolean), 'all are paused');
  same(runs(r), 'run');
  same(
    r.all((g) => g.world!.ships.map((s) => [s.cfg.id, s.x, s.y, s.angle, s.crew, s.energy])),
    'ships',
  );
  assert.deepEqual(
    r.all((g) => g.online!.fight.hostTicks!.resyncs),
    r.all(() => 0),
  );
  resume(r.host);
  r.runUntil(() => !r.all((g) => g.online!.fight.hostTicks!.paused).some(Boolean), 'all go on');
}
export const odd = (r: AnyRoom) => r.all((g) => [...g.online!.odd]);

/** What the other side says to `g`, whatever it is. */
export const tell = (g: OnlineGame, msg: object) => g.online!.receive(msg as Received);
/** Whether any of these keys, by the tick they were pressed on, has something held down. */
export const anyPressed = (keys: Map<number, number>) => [...keys.values()].some(Boolean);

/** A run in its first fight, with someone watching. */
export async function watchedRun(): Promise<Room> {
  const r = await run();
  await addWatcher(r);
  return r;
}
/** ...won by the host's ship, with 9 crew left. The guest's was lost. */
export async function firstWon(): Promise<Room> {
  const r = await watchedRun();
  win(r, 9, 0);
  return r;
}
/** ...and both have picked their second offer or so, which starts the next fight. `taken`: what the host takes down. */
export async function bothPicked() {
  const r = await firstWon(),
    { taken } = r.host.online!.gauntlet;
  r.host.coop.choose(PLAYER_1, 1);
  r.guest.coop.choose(PLAYER_2, 2);
  r.settle();
  return { r, taken };
}

/** End the fight on this page, which nobody else plays along with, and play the frame that sees it. */
export function finishAlone(g: OnlineGame & { tick(dt: number): void }, ...crew: number[]): void {
  finish(g, ...crew);
  g.tick(1 / 60);
}

/** A run, with someone watching, in which the first fight is won. After it comes a ship or an ace, and after that a tug of war. */
export async function onAMap(): Promise<Room> {
  const [, second, third] = shipped.gauntlet.fights;
  second.stops = ['ship', 'ace'];
  third.stops = ['mission'];
  shipped.gauntlet.missions = missions.filter((m) => m.id === 'tug');
  const r = await watchedRun();
  win(r, 9, 9);
  return r;
}
/** ...and both have picked their upgrade, so that the ways are up. */
export async function atTheFork(): Promise<Room> {
  const r = await onAMap();
  bothTakeFirst(r);
  return r;
}
/** The guest picks this way, and then the host that one. */
export function pickWays(r: AnyRoom, guest: number, host: number): void {
  r.guest.coop.choose(PLAYER_2, guest);
  r.host.coop.choose(PLAYER_1, host);
  r.settle();
}

/** The ace is beaten: there are two picks each. */
export async function aceBeaten(): Promise<Room> {
  const r = await atTheFork(),
    way = r.host.coop.run!.map[1].findIndex((s) => s.kind === 'ace');
  pickWays(r, way, way);
  r.run(30);
  win(r, 9, 9);
  return r;
}

/** A run under the countdown of two seconds that its host has set, in its first fight. */
export async function countedDown(): Promise<Room> {
  const r = inPicker(await room({ host: inLine({ 'config/campaign.json': { countdown: 2 } }) }));
  r.ready();
  r.run(180);
  return r;
}

// A test may choose which missions there are.
export const { missions } = shipped.gauntlet;
afterEach(() => {
  inALine(shipped).gauntlet.missions = missions;
});
