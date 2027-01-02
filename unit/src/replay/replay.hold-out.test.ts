// A fight that is won by lasting, in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { jumpTo, playToEnd, stepRecorded } from './replay.set-up.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, calm } from '../sim/arena.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const SIDES = [OURS, OURS, THEIRS, THEIRS];

/** A fight that is won by lasting eight seconds, flown and recorded, with the world's fingerprint after every step. */
function recordedHoldOut() {
  const options = {
    teamFleets: [
      [A, B],
      [B, C],
    ],
    holdOut: { side: OURS, seconds: 8 },
  };
  const setup = {
    game: calm,
    seats: teamSeats(options.teamFleets, SIDES).map((s, i) => ({ ...s, human: true, arrives: [0, 0, 2, 5][i] })),
    options,
  };
  const w = new Fight(calm, setup.seats, { ...options, seed: 4 }),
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
    stepRecorded(recording, w, inputs);
    hashes.push(hashWorld(w));
  }
  return { w, recording, hashes };
}

test('it plays the same in a replay, also after going back in it', () => {
  const { w, recording, hashes } = recordedHoldOut();
  assert.ok(w.decided);
  const replay = new Replay(recording);
  assert.equal(playToEnd(replay), hashes.at(-1));
  for (const from of [60, hashes.length - 40]) {
    jumpTo(replay, from / recording.steps);
    assert.equal(playToEnd(replay), hashes.at(-1), `again from step ${from}`);
  }
});
