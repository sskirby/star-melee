// Two players on a gauntlet run online, for the tests of it.
import { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { browser, room, shipped, Room } from './room.ts';
import { newPage } from '../../support/fakes/page.ts';
import type { FakeGame } from './fakes/game.ts';
import type { OnlineGame } from '../../../src/online/online-game.ts';
import { inALine } from '../../support/helpers.ts';
import type { TweakFiles } from '../../../src/config/types.ts';

const CONCORD = 'concord_explorer',
  TALON = 'talon_interceptor';
beforeEach(() => {
  newPage();
}); // or the best runs of the test before would be there
type AnyRoom = Room<OnlineGame & { tick(dt: number): void }, OnlineGame & { tick(dt: number): void }>;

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
  const { hostTicks } = r.host.online!;
  hostTicks!.request = 'pause';
  r.runUntil(() => r.all((g) => g.online!.hostTicks!.paused).every(Boolean), 'all are paused');
  same(runs(r), 'run');
  same(
    r.all((g) => g.world!.ships.map((s) => [s.cfg.id, s.x, s.y, s.angle, s.crew, s.energy])),
    'ships',
  );
  assert.deepEqual(
    r.all((g) => g.online!.hostTicks!.resyncs),
    r.all(() => 0),
  );
  hostTicks!.request = 'resume';
  r.runUntil(() => !r.all((g) => g.online!.hostTicks!.paused).some(Boolean), 'all go on');
}
/** The guest is back, from a page of its own, and has what the host sent it. */
export async function backAgain(r: Room): Promise<FakeGame> {
  const guest = await browser();
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.absence === null, 'the guest has the match');
  r.settle();
  return guest;
}

// A test may choose which missions there are.
const { missions } = shipped.gauntlet;
afterEach(() => {
  inALine(shipped).gauntlet.missions = missions;
});
