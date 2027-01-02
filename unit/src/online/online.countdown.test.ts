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
import { packInput, READY_BIT, START_BIT } from '../../../src/replay/packed-input.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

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
const goesAt = (r: Room) => r.all((g) => g.online!.fight.hostTicks!.goesAt);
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
    r.all((g) => g.online!.fight.hostTicks!.resyncs),
    r.all(() => 0),
  );
});

for (const who of ['host', 'guest'] as const)
  test(`an online fight does not start early for the ${who} alone, who is told to be ready`, async () => {
    const r = await countingDown();
    skip(r[who]);
    r.run(60);
    assert.ok(r[who].readyInCountdown(shipNumber(r[who].online!.flies)));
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

test('what the guest pressed before a pause does not count after it', async () => {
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

test('a guest cannot say who is ready, or that everyone is', async () => {
  const r = await countingDown(),
    { hostTicks } = r.host.online!.fight;
  hostTicks!.receive({
    type: 'in',
    w: hostTicks!.seed,
    t: hostTicks!.guests[0].theirsTo,
    b: [READY_BIT | START_BIT],
    at: 0,
    ack: 0,
  });
  assert.deepEqual(
    [...hostTicks!.inputs[1].values()].filter((keys) => keys & (READY_BIT | START_BIT)),
    [],
  );
});

test('the host waits for no computer to skip the countdown', () => {
  const host = new HostTicks({
    world: new Fight(calm, [ships[2], ships[5]], { seed: 7 }),
    me: PLAYER_1,
    delayTicks: 1,
    hashEvery: 60,
    send: () => {},
    computers: [1],
    countdown: 360,
  });
  host.autopilot = () => NONE;
  for (const held of [NONE, NONE, ONE_OF_EACH, ONE_OF_EACH]) host.advance(held);
  assert.ok(host.world.time > 0);
});

/** The host of a fight of three that counts down, with the other two in it and every key let go. */
function hostOfThree() {
  const host = new HostTicks({
    world: new Fight(calm, [ships[2], ships[5], ships[7]], { seed: 7 }),
    me: PLAYER_1,
    delayTicks: 1,
    hashEvery: 60,
    send: () => {},
    countdown: 360,
  });
  /** A tick goes by in which these players, or all, hold one key of each hand. */
  const hold = (...players: number[]) => {
    const held = (p: number) => (players.includes(p) ? ONE_OF_EACH : NONE);
    for (const g of host.guests) {
      g.begun = true;
      g.lastRemoteTick = host.tick;
      host.inputs[g.player].set(host.tick, packInput(held(g.player)));
    }
    host.advance(held(0));
  };
  hold();
  hold();
  return { host, hold };
}

test('the host waits for no player whose ship is lost to skip the countdown', () => {
  const { host, hold } = hostOfThree();
  host.world.ships[2].alive = false;
  hold(0, 1);
  hold(0, 1);
  assert.ok(host.goesAt <= host.tick);
});

test('a player who left and is back in the same countdown is no longer ready', () => {
  const { host, hold } = hostOfThree();
  hold(1);
  hold();
  host.cover(PLAYER_2);
  host.rejoin(PLAYER_2);
  hold(0, 2);
  hold(0, 2);
  assert.ok(host.goesAt > host.tick);
});

test('a guest who pressed a key with each hand while their screen still showed the pause sees that they are ready', async () => {
  const r = await countingDown();
  r.run(240);
  pause(r.host);
  r.run(20);
  resume(r.host);
  r.play(0.5, 60, 0.15, () => {
    const { tick, goesAt } = r.host.online!.fight.hostTicks!,
      since = goesAt && tick - (goesAt - 360);
    r.guest.held = since > 5 && since < 16 ? ONE_OF_EACH : NONE;
  });
  assert.ok(r.host.online!.fight.hostTicks!.ready.has(1));
  assert.ok(r.guest.readyInCountdown(shipNumber(1)));
});

test('a guest who was ready before a pause is no longer ready in the countdown after it', async () => {
  const r = await countingDown();
  skip(r.guest);
  r.run(20);
  r.guest.held = NONE;
  pause(r.host);
  r.run(20);
  resume(r.host);
  r.run(20);
  assert.equal(r.guest.readyInCountdown(shipNumber(1)), false);
});

test('keys held since before an online fight do not skip its countdown', async () => {
  const r = await meet(await browser({ 'config/campaign.json': { countdown: 3 } }), await browser());
  skip(r.host);
  skip(r.guest);
  r.ready();
  r.run(60);
  assert.deepEqual(
    [Math.max(...times(r)), r.host.readyInCountdown(shipNumber(0)), r.guest.readyInCountdown(shipNumber(1))],
    [0, false, false],
  );
});

test('a guest who pauses and goes on at once is shown as ready only if the host has them so', async () => {
  const r = await countingDown();
  skip(r.guest);
  r.run(20);
  r.guest.held = NONE;
  r.play(0.15, 60, 0.1);
  pause(r.guest);
  r.play(0.15, 60, 0.1);
  resume(r.guest);
  r.play(1, 60, 0.1);
  assert.ok(r.host.startsIn > 0);
  assert.deepEqual(
    [r.guest.readyInCountdown(shipNumber(1)), r.host.online!.fight.hostTicks!.ready.has(1)],
    [false, false],
  );
});

test('nobody is ready once the match is paused', () => {
  const { host, hold } = hostOfThree();
  hold(1);
  assert.deepEqual([...host.ready], [1]);
  host.pauseFor(PLAYER_1);
  assert.deepEqual([...host.ready], []);
});

test('a guest makes its guess afresh once as a player gets ready, not in every tick after that', async () => {
  const r = await countingDown();
  const ahead = r.guest.online!.fight.ahead!,
    { revisions } = ahead;
  skip(r.guest);
  r.run(60);
  assert.ok(r.guest.readyInCountdown(shipNumber(1)));
  assert.ok(ahead.revisions - revisions < 5, `${ahead.revisions - revisions} times`);
});
