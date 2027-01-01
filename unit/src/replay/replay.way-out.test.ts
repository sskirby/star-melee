// Leaving a battle, in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { wayOutOf } from '../../../src/sim/way-out.ts';
import { byId, calm } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle } from '../sim/way-out.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [0, 0, 1, 1];

/** A fight that was recorded, with the way out called after a second and a half. */
function recorded() {
  const options = {
      seed: 2,
      teamFleets: [
        [A, B, B, A],
        [B, B, A],
      ],
      wayOut: campaign.retreat,
    },
    seats = teamSeats(options.teamFleets, SIDES).map((s) => ({ ...s, human: true }));
  const world = new World(calm, seats, options),
    recording = new Recording({ game: calm, seats, options }, world);
  for (let i = 0; i < 600; i++) {
    if (i === 90) assert.ok(recording.callWayOut());
    const inputs = world.ships.map(() => ({ thrust: i % 3 === 0 }));
    recording.addInputs(inputs);
    world.step(inputs);
  }
  return { world, recording };
}
const snapshot = (w: World) => JSON.parse(JSON.stringify(saveWorld(w)));

test('a recording calls the way out only once', () => {
  assert.ok(!recorded().recording.callWayOut());
});

test('a replay calls the way out at the same moment', () => {
  const { world, recording } = recorded(),
    replay = new Replay(recording);
  for (let i = 0; i < 600; i++) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  assert.equal(replay.world.leaving, 0);
});

test('a snapshot has the way out', () => {
  const { world } = recorded(),
    other = battle();
  loadWorld(other, snapshot(world));
  assert.deepEqual([other.leaving, wayOutOf(other, 0)], [0, wayOutOf(world, 0)]);
});

test('a snapshot with a side that cannot be leaving is refused', () => {
  const saved = snapshot(recorded().world);
  assert.throws(() => loadWorld(battle(), { ...saved, leaving: 7 }), /leaves/);
});
