// A fight with a convoy in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { jumpTo, playToEnd, stepRecorded } from './replay.set-up.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, calm, sendWorld } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  spec = campaign.convoys;
const SIDES = [OURS, OURS, THEIRS];

/**
 * A fight with a convoy, flown to its end and recorded. Once two transports are out, a second world takes a snapshot of it,
 * plays on beside it, and is checked to stay the same.
 */
function recordedWithSnapshot() {
  const options = { teamFleets: [[A, B], [B]], convoy: { side: THEIRS, count: 3, spec } };
  const setup = {
    game: calm,
    seats: teamSeats(options.teamFleets, SIDES).map((s) => ({ ...s, human: true })),
    options,
  };
  const w = new Fight(calm, setup.seats, { ...options, seed: 4 }),
    recording = new Recording(setup, w),
    hashes: number[] = [];
  // (What pilots did in the same fight. They draw from its random numbers, which a snapshot would not know of.)
  const flown = new Fight(calm, setup.seats, { ...options, seed: 4 }),
    pilots = flown.ships.map((s) => new AIPilot(flown, s, 'hard'));
  let other: Fight | null = null;
  while (!w.over && w.time < 90) {
    const inputs = pilots.map((p) => p.update());
    flown.step(inputs);
    stepRecorded(recording, w, inputs);
    other?.step(inputs);
    hashes.push(hashWorld(w));
    if (!other && w.transports.length === 2)
      sendWorld(w, (other = new Fight(calm, setup.seats, { ...options, seed: 4 })));
    if (other) assert.equal(hashWorld(other), hashes.at(-1), `snapshot at ${w.time}`);
  }
  return { w, other, recording, hashes };
}

// One test, as the fight with a convoy takes a while to fly.
test('it plays the same from a snapshot, and in a replay after going back in it', () => {
  const { w, other, recording, hashes } = recordedWithSnapshot();
  assert.ok(w.over && other && w.convoys[0].caught);
  const replay = new Replay(recording);
  assert.equal(playToEnd(replay), hashes.at(-1));
  jumpTo(replay, 0.4);
  assert.equal(playToEnd(replay), hashes.at(-1));
});
