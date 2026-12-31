// A melee between two teams, each with one fleet that its players take turns to fly: where they start, who flies the next ship,
// and who has won (src/sim/sides.ts, src/sim/gates.ts). Who is a friend: unit/src/sim/sides.test.ts. The menu around it: integration/melee/teams.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { shipAfter, shipsToCome } from '../../../src/sim/gates.ts';
import { fightColors, TEAMS } from '../../../src/sim/sides.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { byId, config, run, weightless } from './arena.ts';

const { waitSeconds } = config.match.gate;
const [A, B, C, D, E] = ['chrome_raider', 'red_marlin', 'talon_interceptor', 'kharr_raptor', 'iron_swarm'].map(byId);

/** Players on these sides, with these ships for the two teams. */
function teams(sides: number[], blue: ShipConfig[], orange: ShipConfig[], rules: GameConfig = weightless, options: WorldOptions = {}): World {
  const teamFleets = [blue, orange];
  return new World(rules, teamSeats(teamFleets, sides), { seed: 3, teamFleets, ...options });
}
const lose = (w: World, ...players: number[]) => { for (const i of players) { const s = w.ships[i]; s.shield = s.invuln = s.arriving = 0; w.damageShip(s, 1000); } };
const flying = (w: World) => w.ships.map((s) => (s.alive ? s.cfg.id : ''));

test('partners start in the first ships of their team, on its side of the arena', () => {
  const w = teams([0, 1, 0, 1], [A, B, C], [D, E, C]);
  assert.deepEqual(flying(w), [A, D, B, E].map((s) => s.id));
  assert.deepEqual(w.ships.map((s) => [s.side, s.nth]), [[0, 0], [1, 0], [0, 1], [1, 1]]);
  // (Further out the same way, if a belt of rocks is there.)
  for (const s of w.ships) { const at = config.match.teamStartPositions[TEAMS[s.side]][s.nth]; assert.ok(Math.abs(s.x * at.y - s.y * at.x) < 1 && s.x * at.x > 0, `${s.player} at ${s.x}, ${s.y}`); }
  assert.deepEqual(w.ships.map((s) => s.x < 0), [true, false, true, false]);
});

test('three against one start apart from each other, whoever they are', () => {
  for (const sides of [[0, 0, 0, 1], [1, 1, 0, 1]]) {
    const w = teams(sides, [A, B, C, D], [E, D, C, B]);
    for (const s of w.ships) for (const o of w.ships) if (s !== o) assert.ok(w.arena.distance(s, o) > 300, `${s.player} and ${o.player}`);
  }
});

test('whoever loses a ship flies the next that nobody of their team has flown', () => {
  const w = teams([0, 0, 1], [A, B, C, D, E], [A, B]);
  lose(w, 1);
  assert.equal(shipAfter(w, w.ships[1]), C);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(flying(w), [A, C, A].map((s) => s.id));
  lose(w, 1);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(flying(w), [A, D, A].map((s) => s.id));
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(flying(w), [E, D, A].map((s) => s.id));
  assert.equal(shipsToCome(w, w.ships[0]), 0);
});

test('of two partners who wait at once the first to lose theirs has the first ship, or player 1 if it was in the same moment', () => {
  const w = teams([0, 0, 1], [A, B, C, D], [A, B]);
  lose(w, 1);
  run(w, 0.5);
  lose(w, 0);
  assert.deepEqual([0, 1].map((i) => shipAfter(w, w.ships[i])), [D, C]);
  assert.deepEqual([0, 1].map((i) => shipsToCome(w, w.ships[i])), [1, 2]);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(flying(w), [D, C, A].map((s) => s.id));
  const both = teams([0, 0, 1], [A, B, C, D], [A, B]);
  lose(both, 1, 0);
  run(both, waitSeconds + 0.1);
  assert.deepEqual(flying(both), [C, D, A].map((s) => s.id));
});

test('with one ship left for two who wait, the other partner is out, and the fight goes on', () => {
  const w = teams([0, 0, 1], [A, B, C], [A, B]);
  lose(w, 0, 1);
  run(w, waitSeconds + config.match.endDelay + 1);
  assert.deepEqual(flying(w), [C.id, '', A.id]);
  assert.equal(w.winner, null);
  lose(w, 0);
  run(w, config.match.endDelay + 0.1);
  assert.equal(w.winner, 1);
  assert.deepEqual(w.winners(), [2]);
});

test('the whole team wins, also who lost their last ship', () => {
  const w = teams([1, 0, 1, 0], [A, B], [C, D]);
  lose(w, 0);
  run(w, waitSeconds + 1);
  assert.deepEqual(w.winners(), []);
  lose(w, 1, 3);
  run(w, config.match.endDelay + 0.1);
  assert.deepEqual([w.winner, w.winners()], [1, [0, 2]]);
  const draw = teams([0, 1], [A], [B]);
  lose(draw, 0, 1);
  run(draw, config.match.endDelay + 0.1);
  assert.deepEqual([draw.winner, draw.winners()], [-1, []]);
});

test('a fight of two teams goes the same way from a copy of it, at any moment', () => {
  const world = () => teams([0, 1, 0, 1], [A, B, C, D], [E, D, C, B], config);
  const pilots = (w: World) => w.ships.map((s) => new AIPilot(w, s));
  const w = world(), ai = pilots(w);
  for (let i = 0; i < 60 * 45; i++) {
    if (i % 90 === 0) {
      const state = JSON.parse(JSON.stringify(saveWorld(w))) as WorldState, copy = world(), keys = w.ships.map(() => ({ thrust: true, left: i % 180 === 0, primary: true }));
      loadWorld(copy, state);
      const there = world();
      loadWorld(there, state);
      for (let k = 0; k < 30; k++) { copy.step(keys); there.step(keys); }
      assert.equal(hashWorld(copy), hashWorld(there));
      loadWorld(copy, state);
      assert.equal(hashWorld(copy), hashWorld(w));
    }
    w.step(ai.map((p) => p.update()));
  }
  assert.ok(w.ships.some((s) => s.nth > 1), 'somebody has had another ship');
});

test('each player has a colour of their team\'s, as in the config', () => {
  const { teamColors: { blue, orange }, playerColors } = config.render;
  assert.deepEqual(fightColors(teams([1, 0, 1, 1], [A], [B, C, D])), [orange[0], blue[0], orange[1], orange[2]]);
  assert.equal(new Set([...blue, ...orange]).size, 9);
  assert.equal(fightColors(new World(config, [A, B], { seed: 1 })), playerColors);
});
