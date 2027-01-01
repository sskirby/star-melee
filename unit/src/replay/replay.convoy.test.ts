// A fight with a convoy in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, calm } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  spec = campaign.convoys;
const SIDES = [0, 0, 1];

test('it plays the same from a snapshot, and in a replay after going back in it', () => {
  const options = { teamFleets: [[A, B], [B]], convoy: { side: 1, count: 3, spec } };
  const setup = {
    game: calm,
    seats: teamSeats(options.teamFleets, SIDES).map((s) => ({ ...s, human: true })),
    options,
  };
  const w = new World(calm, setup.seats, { ...options, seed: 4 }),
    recording = new Recording(setup, w),
    hashes: number[] = [];
  // (What pilots did in the same fight. They draw from its random numbers, which a snapshot would not know of.)
  const flown = new World(calm, setup.seats, { ...options, seed: 4 }),
    pilots = flown.ships.map((s) => new AIPilot(flown, s, 'hard'));
  let other: World | null = null;
  while (!w.over && w.time < 90) {
    const inputs = pilots.map((p) => p.update());
    flown.step(inputs);
    recording.addInputs(inputs);
    w.step(inputs);
    other?.step(inputs);
    hashes.push(hashWorld(w));
    if (!other && w.transports.length === 2)
      loadWorld(
        (other = new World(calm, setup.seats, { ...options, seed: 4 })),
        JSON.parse(JSON.stringify(saveWorld(w))),
      );
    if (other) assert.equal(hashWorld(other), hashes.at(-1), `snapshot at ${w.time}`);
  }
  assert.ok(w.over && other && w.convoys[0].caught);
  const replay = new Replay(recording),
    toEnd = () => {
      while (!replay.over) replay.advance();
      return hashWorld(replay.world);
    };
  assert.equal(toEnd(), hashes.at(-1));
  replay.seek(0.4);
  while (!replay.ready) replay.catchUp(1000);
  replay.land();
  assert.equal(toEnd(), hashes.at(-1));
});
