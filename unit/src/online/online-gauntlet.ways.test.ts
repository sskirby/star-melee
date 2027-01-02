// Choosing a way together in a gauntlet for two online (src/online/online-gauntlet.ts).
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import '../telemetry/fakes/reports.ts'; // (first: see there)
import { Room } from './room.ts';
import { backAgain, addWatcher } from './online-room.ts';
import { same, inStep, type AnyRoom, atTheFork, odd, onAMap, pickWays } from './online-gauntlet.set-up.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';

const progress = (r: AnyRoom) => r.all((g) => [g.state, g.coop.run!.ways, g.coop.run!.path]);

/** How often the host's own game sounds what its player does, from now on. */
const soundsOf = ({ host }: AnyRoom) => mock.method(host, 'acted', () => {}).mock;

test('an upgrade that is taken back makes no sound of one', async () => {
  const r = await onAMap();
  r.host.coop.choose(PLAYER_1, 0);
  const acted = soundsOf(r);
  r.host.coop.choose(PLAYER_1, 0);
  assert.equal(r.host.coop.run!.picked[0], null);
  assert.equal(acted.callCount(), 0);
});

test('picking a way is not heard as an upgrade', async () => {
  const r = await atTheFork(),
    acted = soundsOf(r);
  pickWays(r, 0, 0);
  assert.equal(r.host.coop.run!.ways.length, 0);
  assert.equal(acted.callCount(), 0);
});

test('once both have their upgrade, every screen has the choice of a way', async () => {
  const r = await atTheFork();
  assert.deepEqual(
    progress(r),
    r.all(() => ['between', [0, 1], [0]]),
  );
  assert.deepEqual(odd(r), [[], [], []]);
});

test('the way that both picked is flown on every screen', async () => {
  const r = await atTheFork();
  pickWays(r, 1, 1);
  assert.deepEqual(
    progress(r),
    r.all(() => ['playing', [], [0, 1]]),
  );
  r.run(60);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('online a press on a way only highlights it', async () => {
  const r = await atTheFork();
  r.guest.coop.lookAt(1);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [1, ...r.all(() => null)]);
});

test('online the button settles on the way that is highlighted', async () => {
  const r = await atTheFork();
  r.guest.coop.lookAt(1);
  r.settle();
  r.guest.coop.fly();
  r.settle();
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked[1]),
    r.all(() => 1),
  );
});

test('looking at another way online takes back the one that was settled on', async () => {
  const r = await atTheFork();
  r.guest.coop.choose(PLAYER_2, 1);
  r.settle();
  r.guest.coop.lookAt(0);
  r.settle();
  assert.deepEqual([r.guest.coop.choice[1], ...r.all((g) => g.coop.run!.picked[1])], [0, ...r.all(() => null)]);
});

test("two who can't agree on a way see the same one flown", async () => {
  const r = await atTheFork();
  pickWays(r, 1, 0);
  same(progress(r), 'way');
  assert.equal(r.host.state, 'playing');
  r.run(60);
  inStep(r);
});

/** ...where the guest has picked one, and someone has come to watch. */
async function watcherAtFork(): Promise<Room> {
  const r = await atTheFork();
  r.guest.coop.choose(PLAYER_2, 1);
  r.settle();
  await addWatcher(r);
  return r;
}

test('someone who comes to watch while the ways are up sees them', async () => {
  const r = await watcherAtFork();
  assert.deepEqual(
    progress(r),
    r.all(() => ['between', [0, 1], [0]]),
  );
  assert.deepEqual(
    r.all((g) => g.coop.run!.picked),
    r.all(() => [null, 1]),
  );
});

test('someone who came to watch while the ways were up sees the fight after', async () => {
  const r = await watcherAtFork();
  r.host.coop.choose(PLAYER_1, 1);
  r.settle();
  assert.deepEqual(
    progress(r),
    r.all(() => ['playing', [], [0, 1]]),
  );
  assert.deepEqual(
    odd(r),
    r.all(() => []),
  );
});

test('a guest who comes back while the ways are up picks one, and the run is in step', async () => {
  const r = await atTheFork();
  r.hostLink.drop();
  const guest = await backAgain(r);
  assert.deepEqual([guest.state, guest.coop.run!.ways], ['between', [0, 1]]);
  pickWays(r, 1, 1);
  r.run(60);
  inStep(r);
});

test('the computer goes along with the way that the host picks', async () => {
  const r = await atTheFork();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  assert.deepEqual(r.host.coop.run!.picked, [null, null], 'and picks none by itself');
  r.host.coop.choose(PLAYER_1, 1);
  assert.deepEqual([r.host.state, r.host.coop.run!.path], ['playing', [0, 1]]);
});

test('a guest left alone picks the way for both', async () => {
  const r = await atTheFork();
  r.guestLink.drop();
  r.guest.online!.gauntlet.carryOn();
  r.guest.coop.choose(PLAYER_2, 0);
  assert.deepEqual([r.guest.state, r.guest.coop.run!.path], ['playing', [0, 0]]);
});
