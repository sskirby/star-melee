// A battle that is won by lasting, in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, calm } from '../sim/arena.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const SIDES = [0, 0, 1, 1];

test('it plays the same in a replay, also after going back in it', () => {
  const options = {
    teamFleets: [
      [A, B],
      [B, C],
    ],
    holdOut: { side: 0, seconds: 8 },
  };
  const setup = {
    game: calm,
    seats: teamSeats(options.teamFleets, SIDES).map((s, i) => ({ ...s, human: true, arrives: [0, 0, 2, 5][i] })),
    options,
  };
  const w = new World(calm, setup.seats, { ...options, seed: 4 }),
    recording = new Recording(setup, w),
    hashes: number[] = [];
  while (!w.over && w.time < 20) {
    const inputs = w.ships.map((_, i) => ({
      left: i === 0,
      right: false,
      thrust: hashes.length % 90 < 30,
      primary: true,
      secondary: false,
    }));
    recording.addInputs(inputs);
    w.step(inputs);
    hashes.push(hashWorld(w));
  }
  assert.ok(w.held);
  const replay = new Replay(recording);
  const toEnd = () => {
    while (!replay.over) replay.advance();
    return hashWorld(replay.world);
  };
  assert.equal(toEnd(), hashes.at(-1));
  for (const from of [60, hashes.length - 40]) {
    replay.seek(from / recording.steps);
    while (!replay.ready) replay.catchUp(1000);
    replay.land();
    assert.equal(toEnd(), hashes.at(-1), `again from step ${from}`);
  }
});
