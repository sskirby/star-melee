// Skipping the countdown of an online fight: the host says when everyone is ready (HostTicks), and all start with the same tick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browser, meet, type Room } from './room.ts';
import { addWatcher, pause, resume } from './online-room.ts';
import { HostTicks } from '../../../src/online/host-ticks.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { calm, ships } from '../sim/arena.ts';
import type { FakeGame } from './fakes/game.ts';
import type { Input } from '../../../src/config/types.ts';
import { START_BIT } from '../../../src/replay/packed-input.ts';

const NONE: Input = { thrust: false, left: false, right: false, primary: false, secondary: false },
  ONE_OF_EACH: Input = { ...NONE, left: true, primary: true };

/** A duel that has just begun to count down from 3 seconds, which someone watches. */
async function countingDown(): Promise<Room> {
  const r = await meet(await browser({ 'config/campaign.json': { countdown: 3 } }), await browser());
  await addWatcher(r);
  r.ready();
  r.run(20);
  return r;
}
const times = (r: Room) => r.all((g) => g.shown!.time);
const goesAt = (r: Room) => r.all((g) => g.online!.hostTicks!.goesAt);
const skip = (g: FakeGame) => {
  g.held = ONE_OF_EACH;
};

test('an online fight starts early once both players have skipped their countdowns, with the same tick on every screen', async () => {
  const r = await countingDown();
  skip(r.host);
  skip(r.guest);
  r.run(40);
  assert.ok(Math.min(...times(r)) > 0, `${times(r)}`);
  assert.equal(new Set(goesAt(r)).size, 1);
  assert.deepEqual(
    r.all((g) => g.online!.hostTicks!.resyncs),
    r.all(() => 0),
  );
});

for (const who of ['host', 'guest'] as const)
  test(`an online fight does not start early for the ${who} alone, who is told to be ready`, async () => {
    const r = await countingDown();
    skip(r[who]);
    r.run(60);
    assert.ok(r[who].readyInCountdown(r[who].online!.flies));
    assert.equal(Math.max(...times(r)), 0);
  });

test('both can skip the countdown after a pause too', async () => {
  const r = await countingDown();
  r.run(240);
  pause(r.host);
  r.run(20);
  const [paused] = times(r);
  resume(r.host);
  r.run(20);
  skip(r.host);
  skip(r.guest);
  r.run(40);
  assert.ok(Math.min(...times(r)) > paused);
});

test('what both pressed before a pause skips nothing after it', async () => {
  const r = await countingDown();
  skip(r.guest);
  r.run(20);
  r.guest.held = NONE;
  pause(r.host);
  r.run(20);
  resume(r.host);
  r.run(20);
  skip(r.host);
  r.run(40);
  assert.equal(Math.max(...times(r)), 0);
});

test('a guest cannot say that everyone is ready', async () => {
  const r = await countingDown(),
    { hostTicks } = r.host.online!;
  hostTicks!.receive({
    type: 'in',
    w: hostTicks!.seed,
    t: hostTicks!.guests[0].theirsTo,
    b: [START_BIT],
    at: 0,
    ack: 0,
  });
  assert.deepEqual(
    [...hostTicks!.inputs[1].values()].filter((keys) => keys & START_BIT),
    [],
  );
});

test('the host waits for no computer to skip the countdown', () => {
  const host = new HostTicks({
    world: new Fight(calm, [ships[2], ships[5]], { seed: 7 }),
    me: 0,
    delayTicks: 1,
    hashEvery: 60,
    send: () => {},
    computers: [1],
    countdown: 360,
  });
  host.autopilot = () => NONE;
  for (let i = 0; i < 4; i++) host.advance(ONE_OF_EACH);
  assert.ok(host.world.time > 0);
});
