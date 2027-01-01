// Ambushes (src/sim/ambush.ts): ships that lie in wait and come in on both sides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { starters } from '../../../src/sim/sides.ts';
import { byId, calm, run, weightless, seated } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.ambushes;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [0, 0, 1, 1];

/** Two ships with nobody else in sight, and three of the others in wait, for whom there are two seats. */
function battle(seed = 1, rules = weightless): World {
  const teamFleets = [
      [A, B],
      [B, A, B],
    ],
    w = new World(
      rules,
      seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals: SIDES.map((s) => (s ? spec.after : 0)) }),
      { seed, teamFleets, ambush: { side: 1, spec } },
    );
  for (const s of w.ships) s.invuln = 9999;
  return w;
}

/** A moment before the gates of the ambush are due. */
function waiting(seed: number): World {
  const w = battle(seed);
  run(w, spec.after - spec.warning - 0.1);
  return w;
}
/** The two gates have just opened. */
function gatesOpen(seed: number): World {
  const w = waiting(seed);
  run(w, 0.2);
  assert.equal(w.gates.length, 2, `seed ${seed}`);
  return w;
}
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

test('nobody is there at first, and the fight goes on', () => {
  for (const seed of SEEDS) {
    const w = waiting(seed);
    assert.deepEqual([w.gates.length, w.ships.filter((s) => s.alive).length, w.endTimer], [0, 2, null], `seed ${seed}`);
  }
});

test('then two gates open, one on each side of the ship', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed),
      [me] = w.ships;
    assert.deepEqual(w.gates.map((g) => Math.sign(w.arena.dx(me, g))).toSorted(), [-1, 1], `seed ${seed}`);
  }
});

test('the gates open some way off, to the sides of the ship', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed),
      [me] = w.ships;
    for (const g of w.gates) {
      const away = w.arena.distance(me, g);
      assert.ok(away > spec.away - 60 && away < spec.away * 1.25 + 60, `${away}`);
      assert.ok(Math.abs(w.arena.dx(me, g)) > Math.abs(w.arena.dy(me, g)), 'to the sides, where the screen is widest');
    }
  }
});

test('the gates open for as long as the warning lasts', () => {
  for (const seed of SEEDS)
    assert.deepEqual(
      gatesOpen(seed).gates.map((g) => g.open),
      [spec.warning, spec.warning],
      `seed ${seed}`,
    );
});

test('once the warning is over, the ships in wait come through', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed);
    run(w, spec.warning);
    assert.deepEqual(
      w.ships.map((s) => s.alive),
      [true, true, true, true],
      `seed ${seed}`,
    );
    assert.deepEqual(
      w.ships.map((s) => s.nth),
      [0, 1, 0, 1],
      `seed ${seed}`,
    );
  }
});

test('the ship after them comes in as in any fight', () => {
  const w = battle();
  run(w, spec.after + 1);
  w.ships[2].alive = false;
  w.ships[2].lostFor = 0;
  const { waitSeconds, openSeconds } = w.game.match.gate;
  run(w, waitSeconds - openSeconds - 0.1);
  assert.equal(w.gates.filter((g) => g.t > 0).length, 0);
  run(w, 0.2);
  assert.deepEqual(
    w.gates.filter((g) => g.t > 0).map((g) => g.open),
    [undefined],
  );
});

test('a gate that is still opening closes again if the fight is decided', () => {
  const w = battle();
  run(w, spec.after - 2);
  w.gates.forEach((g) => {
    assert.ok(g.t > w.game.match.gate.openSeconds, 'longer than any other gate is open');
  });
  w.endTimer = 9;
  run(w, 0.2);
  assert.equal(w.gates.length, 2);
  run(w, spec.warning);
  assert.equal(w.gates.length, 0);
});

test('it plays the same from a snapshot taken while the gates open', () => {
  const w = battle(3, calm),
    other = battle(3, calm);
  run(w, spec.after - 1);
  assert.equal(w.gates.length, 2);
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  run(w, 3);
  run(other, 3);
  assert.equal(hashWorld(other), hashWorld(w));
});
