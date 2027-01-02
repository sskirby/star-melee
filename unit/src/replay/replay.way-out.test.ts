// Leaving a fight, in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { stepRecorded } from './replay.set-up.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { wayOutOf } from '../../../src/sim/gates/way-out.ts';
import { byId, calm, sendWorld } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight } from '../sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [OURS, OURS, THEIRS, THEIRS];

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
  const world = new Fight(calm, seats, options),
    recording = new Recording({ game: calm, seats, options }, world);
  for (let i = 0; i < 600; i++) {
    if (i === 90) assert.ok(recording.callWayOut());
    stepRecorded(
      recording,
      world,
      world.ships.map(() => ({ thrust: i % 3 === 0 })),
    );
  }
  return { world, recording };
}
test('a recording calls the way out only once', () => {
  assert.ok(!recorded().recording.callWayOut());
});

test('a replay calls the way out at the same moment', () => {
  const { world, recording } = recorded(),
    replay = new Replay(recording);
  for (let i = 0; i < 600; i++) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  assert.equal(replay.world.leaving, OURS);
});

test('a snapshot has the way out', () => {
  const { world } = recorded(),
    other = fight();
  sendWorld(world, other);
  assert.deepEqual([other.leaving, wayOutOf(other, OURS)], [OURS, wayOutOf(world, OURS)]);
});

test('a snapshot with a side that cannot be leaving is refused', () => {
  const saved = saveWorld(recorded().world);
  assert.throws(() => loadWorld(fight(), { ...saved, leaving: 7 }), /leaves/);
});
