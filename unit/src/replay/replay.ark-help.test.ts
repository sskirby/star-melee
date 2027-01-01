// The ark's help in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats, type Seat } from '../../../src/sim/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { HELP_KINDS } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, config } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

test("a replay has the ark's help in it at the same moment, also after a jump back", () => {
  for (const kind of HELP_KINDS) {
    const options = {
        teamFleets: [
          [A, B, C, A],
          [B, B],
        ],
      },
      seats: Seat[] = [
        ...teamSeats(options.teamFleets, [0, 0, 0, 1, 1, 0]).map((s, i) => ({ ...s, human: !i, empty: i === 5 })),
        { ship: B, side: 0, empty: true, turncoat: true },
      ];
    const setup = { game: config, seats, options, help };
    const world = new World(config, seats, { ...options, seed: 7 }),
      recording = new Recording(setup, world);
    const pilots = world.ships.map((s, i) => (i ? new AIPilot(world, s) : null));
    const play = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        const keys = pilots.map((p) => p?.update() ?? { thrust: true });
        recording.addInputs(keys);
        world.step(keys);
      }
    };
    play(200);
    assert.ok(recording.call(kind));
    const called = recording.steps;
    play(400);
    const end = hashWorld(world),
      replay = new Replay(recording);
    const toEnd = () => {
      while (!replay.over) replay.advance();
      return hashWorld(replay.world);
    };
    assert.equal(toEnd(), end, kind);
    for (const from of [called - 100, called + 100]) {
      replay.seek(from / recording.steps);
      while (!replay.ready) replay.catchUp(1000);
      replay.land();
      assert.equal(toEnd(), end, `${kind}, again from step ${from}`);
    }
  }
});
