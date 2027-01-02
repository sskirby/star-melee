// The ark's help in a replay (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats, type Seat } from '../../../src/sim/world/seats.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { HELP_KINDS } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { jumpTo, playToEnd, stepRecorded } from './replay.set-up.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, config } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** A recorded fight in which player 1 thrusts, computers fly the rest, and the ark's help of this kind is called. */
function helped(kind: (typeof HELP_KINDS)[number]) {
  const options = {
      teamFleets: [
        [A, B, C, A],
        [B, B],
      ],
    },
    seats: Seat[] = [
      ...teamSeats(options.teamFleets, [OURS, OURS, OURS, THEIRS, THEIRS, OURS]).map((s, i) => ({
        ...s,
        human: !i,
        empty: i === 5,
      })),
      { ship: B, side: OURS, empty: true, turncoat: true },
    ];
  const setup = { game: config, seats, options, help };
  const world = new Fight(config, seats, { ...options, seed: 7 }),
    recording = new Recording(setup, world);
  const pilots = world.ships.map((s, i) => (i ? new AIPilot(world, s) : null));
  const play = (steps: number) => {
    for (let i = 0; i < steps; i++)
      stepRecorded(
        recording,
        world,
        pilots.map((p) => p?.update() ?? { thrust: true }),
      );
  };
  play(200);
  assert.ok(recording.call(kind));
  const called = recording.steps;
  play(400);
  return { recording, called, end: hashWorld(world) };
}

for (const kind of HELP_KINDS)
  test(`a replay has the ark's help "${kind}" at the same moment, also after a jump back`, () => {
    const { recording, called, end } = helped(kind),
      replay = new Replay(recording);
    assert.equal(playToEnd(replay), end);
    for (const from of [called - 100, called + 100]) {
      jumpTo(replay, from / recording.steps);
      assert.equal(playToEnd(replay), end, `again from step ${from}`);
    }
  });
