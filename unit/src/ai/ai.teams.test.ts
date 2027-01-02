// Whole fights between teams of computer pilots (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { byId, config } from '../sim/arena.ts';
import { teams } from '../sim/team-fight.set-up.ts';
import { BLUE_TEAM, ORANGE_TEAM } from '../../../src/sim/world/sides.ts';
const [A, B, C, D, E] = ['chrome_raider', 'red_marlin', 'talon_interceptor', 'kharr_raptor', 'iron_swarm'].map(byId);

const teamFight = () => teams([BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM], [A, B, C, D], [E, D, C, B], config);

/** A copy of the fight as it is, sent over, goes on as another copy does, and is the same once it is loaded over again. */
function assertCopiesAlike(w: Fight, i: number): void {
  const state = JSON.parse(JSON.stringify(saveWorld(w))) as WorldState,
    copy = teamFight(),
    keys = w.ships.map(() => ({ thrust: true, left: i % 180 === 0, primary: true }));
  loadWorld(copy, state);
  const there = teamFight();
  loadWorld(there, state);
  for (let k = 0; k < 30; k++) {
    copy.step(keys);
    there.step(keys);
  }
  assert.equal(hashWorld(copy), hashWorld(there));
  loadWorld(copy, state);
  assert.equal(hashWorld(copy), hashWorld(w));
}

test('a fight of two teams goes the same way from a copy of it, at any moment', () => {
  const w = teamFight(),
    pilots = w.ships.map((s) => new AIPilot(w, s));
  for (let i = 0; i < 60 * 45; i++) {
    if (i % 90 === 0) assertCopiesAlike(w, i);
    w.step(pilots.map((p) => p.update()));
  }
  assert.ok(
    w.ships.some((s) => s.nth > 1),
    'somebody has had another ship',
  );
});
