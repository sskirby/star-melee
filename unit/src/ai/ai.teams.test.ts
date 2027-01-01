// Whole fights between teams of computer pilots (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { byId, config } from '../sim/arena.ts';
import { teams } from '../sim/team-fight.set-up.ts';
const [A, B, C, D, E] = ['chrome_raider', 'red_marlin', 'talon_interceptor', 'kharr_raptor', 'iron_swarm'].map(byId);

test('a fight of two teams goes the same way from a copy of it, at any moment', () => {
  const world = () => teams([0, 1, 0, 1], [A, B, C, D], [E, D, C, B], config);
  const pilots = (w: World) => w.ships.map((s) => new AIPilot(w, s));
  const w = world(),
    ai = pilots(w);
  for (let i = 0; i < 60 * 45; i++) {
    if (i % 90 === 0) {
      const state = JSON.parse(JSON.stringify(saveWorld(w))) as WorldState,
        copy = world(),
        keys = w.ships.map(() => ({ thrust: true, left: i % 180 === 0, primary: true }));
      loadWorld(copy, state);
      const there = world();
      loadWorld(there, state);
      for (let k = 0; k < 30; k++) {
        copy.step(keys);
        there.step(keys);
      }
      assert.equal(hashWorld(copy), hashWorld(there));
      loadWorld(copy, state);
      assert.equal(hashWorld(copy), hashWorld(w));
    }
    w.step(ai.map((p) => p.update()));
  }
  assert.ok(
    w.ships.some((s) => s.nth > 1),
    'somebody has had another ship',
  );
});
