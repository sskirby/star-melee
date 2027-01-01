// Watching a fight again (src/replay/replay.ts): whoever flies and whatever they press, it comes out the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { config, seated, ships } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { unpackInput } from '../../../src/replay/packed-input.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import { SKILLS } from '../../../src/config/skill.ts';

const ship = fc.constantFrom(...ships);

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
      const world = new World(config, setup.seats, { ...setup.options, seed });
      const pilots = world.ships.map((s, i) =>
        setup.seats[i].human ? null : new AIPilot(world, s, setup.seats[i].skill),
      );
      const recording = new Recording(setup, world);
      const hashes: number[] = [];
      for (const held of keys)
        for (let i = 0; i < 30 && !world.over; i++) {
          const inputs = pilots.map((p, k) => p?.update() ?? unpackInput(held[k]));
          recording.addInputs(inputs);
          world.step(inputs);
          hashes.push(hashWorld(world));
        }
      const replay = new Replay(recording);
      replay.land();
      hashes.forEach((h, i) => {
        replay.advance();
        if (hashWorld(replay.world) !== h) assert.fail(`differs from step ${i + 1} of ${hashes.length}`);
      });
      assert.ok(replay.over);
      // Going back and forth in it, before and after it was played that far, leads to the same fight.
      for (const r of [replay, new Replay(recording)])
        for (const to of jumps) {
          r.seek(to);
          while (!r.ready) r.catchUp(1000);
          r.land();
          for (let i = Math.round(to * hashes.length); i < hashes.length && i < to * hashes.length + 90; i++) {
            r.advance();
            if (hashWorld(r.world) !== hashes[i])
              assert.fail(`differs from step ${i + 1} of ${hashes.length} after going to ${to}`);
          }
        }
    },
    { runs: 40 },
  ));
