// Watching a fight again (src/replay/replay.ts): whoever flies and whatever they press, it comes out the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { config, seated, ships } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { unpackInput } from '../../../src/replay/packed-input.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { assertPlaysOnAs, jumpTo, stepRecorded } from './replay.set-up.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { SKILLS } from '../../../src/config/skill.ts';

const ship = fc.constantFrom(...ships);

/** Flies the fight with these keys, or pilots where nobody plays, and records it, with the world's fingerprint after every step. */
function flyRecorded(setup: ConstructorParameters<typeof Recording>[0], seed: number, keys: [number, number][]) {
  const world = new Fight(config, setup.seats, { ...setup.options, seed });
  const pilots = world.ships.map((s, i) => (setup.seats[i].human ? null : new AIPilot(world, s, setup.seats[i].skill)));
  const recording = new Recording(setup, world);
  const hashes: number[] = [];
  for (const held of keys)
    for (let i = 0; i < 30 && !world.over; i++) {
      stepRecorded(
        recording,
        world,
        pilots.map((p, k) => p?.update() ?? unpackInput(held[k])),
      );
      hashes.push(hashWorld(world));
    }
  return { recording, hashes };
}

test('a replay plays every step as it was, wherever it jumps to, with people or computers flying, and from saved crew and energy', () =>
  check(
    fc.record({
      ships: fc.tuple(ship, ship),
      humans: fc.tuple(fc.boolean(), fc.boolean()),
      skills: fc.tuple(fc.constantFrom(...SKILLS), fc.constantFrom(...SKILLS)),
      seed: fc.nat(2 ** 32 - 1),
      hazardLevel: fc.constantFrom('low' as const, 'normal' as const, 'high' as const),
      crew: fc.option(fc.tuple(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }))),
      // Keys held for a quarter of a second at a time.
      keys: fc.array(fc.tuple(fc.nat(31), fc.nat(31)), { minLength: 1, maxLength: 40 }),
      // Where the timeline is dragged to, one place after another.
      jumps: fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { maxLength: 6 }),
    }),
    ({ seed, keys, crew, jumps, ...rest }) => {
      const setup = {
        game: config,
        seats: seated(rest.ships, { humans: rest.humans, skills: rest.skills, crew: crew ?? undefined }),
        options: { hazardLevel: rest.hazardLevel },
      };
      const { recording, hashes } = flyRecorded(setup, seed, keys);
      const replay = new Replay(recording);
      replay.land();
      assertPlaysOnAs(replay, hashes, 0, hashes.length);
      assert.ok(replay.over);
      // Going back and forth in it, before and after it was played that far, leads to the same fight.
      for (const r of [replay, new Replay(recording)])
        for (const to of jumps) {
          jumpTo(r, to);
          assertPlaysOnAs(r, hashes, to, 90);
        }
    },
    { runs: 40 },
  ));
