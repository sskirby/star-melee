// Whole fights between computer pilots: they end, and go the same way from a copy (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ships, game } from '../sim/arena.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';

/** Whether a fight between computer pilots of these two of the ships is over within 3 minutes. */
function finishes(a: number, b: number): boolean {
  const w = new Fight(game, [ships[a], ships[b]], { seed: 3 });
  const ai = w.ships.map((s) => new AIPilot(w, s));
  for (let i = 0; i < 180 / w.dt && !w.over; i++) w.step(ai.map((p) => p.update()));
  return w.over;
}

for (const [a, b] of [
  [0, 1],
  [1, 2],
  [0, 2],
  [3, 11],
  [5, 8],
  [6, 10],
  [4, 9],
  [7, 2],
]) {
  test(`a fight between a computer ${ships[a].name} and ${ships[b].name} comes to an end`, () => {
    assert.ok(finishes(a, b));
  });
}

/** Every order of fields that the ships, rocks, shots and so on of these worlds have, by kind of thing. */
function fieldOrders(all: Iterable<Fight>): Record<string, string[]> {
  const orders: Record<string, Set<string>> = {};
  for (const w of all)
    for (const e of [
      ...w.ships,
      ...w.asteroids,
      ...w.projectiles,
      ...w.drones,
      ...w.mines,
      ...w.platforms,
      ...w.powerUps,
    ])
      (orders[e.kind] ??= new Set()).add(Object.keys(e).join());
  return Object.fromEntries(Object.entries(orders).map(([kind, found]) => [kind, [...found]]));
}
/** A fight between computer pilots, after each of its steps. */
function* fought(i: number, seconds: number) {
  const w = new Fight(game, [ships[i], ships[(i + 1) % ships.length]], { seed: i + 1 });
  const pilots = w.ships.map((s) => new AIPilot(w, s));
  for (let n = 0; n < seconds / w.dt; n++) {
    w.step(pilots.map((p) => p.update()));
    yield w;
  }
}

// Things of one kind that differ in which fields they have, or in their order, make every step much slower (EveryField, src/sim/world/entities.ts).
test('all things of a kind have the same fields in the same order, whatever happens in a fight', () => {
  const orders = fieldOrders(
    (function* () {
      for (let i = 0; i < ships.length; i++) yield* fought(i, 15);
    })(),
  ); // (one test for all ships, as this takes a few seconds)
  for (const kind of ['ship', 'asteroid', 'projectile', 'drone']) assert.ok(orders[kind], `no ${kind}`);
  for (const [kind, found] of Object.entries(orders)) assert.equal(found.length, 1, `${kind}: ${found.join('\n')}`);
});

test('ships, rocks and shots keep all their fields when a saved world is loaded over their own', () => {
  let w!: Fight;
  for (w of fought(0, 5));
  const { ship, asteroid, projectile } = fieldOrders([w]);
  assert.ok(ship && asteroid && projectile);
  loadWorld(w, saveWorld(w));
  const after = fieldOrders([w]);
  assert.deepEqual([after.ship, after.asteroid, after.projectile], [ship, asteroid, projectile]);
});
