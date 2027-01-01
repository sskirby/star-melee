// Computer pilots whose ships come in through gates (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { MAX_BODIES } from '../../../src/sim/world.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { calm, config, run, ships, seated } from '../sim/arena.ts';
import { four, lose } from '../sim/gates.set-up.ts';
const copy = (state: WorldState): WorldState => JSON.parse(JSON.stringify(state));

/** A fight of four between computer pilots in which the first two have lost a ship, and the gates of their next are open. */
function twoGates(seed: number) {
  const w = four(undefined, config, { seed }),
    pilots = w.ships.map((s) => new AIPilot(w, s));
  run(w, 2);
  lose(w, 0);
  lose(w, 1);
  while (w.gates.length < 2 && !w.over) w.step(pilots.map((p) => p.update()));
  return w;
}

test('a gate opens clear of the central body, the rocks, the ships and other gates', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = twoGates(seed),
      [a, b] = w.gates,
      { arena } = w;
    for (const g of w.gates) {
      assert.ok(arena.distance(g, w.centralBody) > w.centralBody.r + 300, `seed ${seed}: the central body`);
      for (const r of w.asteroids) assert.ok(arena.distance(g, r) > r.r + 80, `seed ${seed}: a rock`);
      for (const s of w.ships)
        if (s.alive) assert.ok(arena.distance(g, { x: s.x + s.vx, y: s.y + s.vy }) > 480, `seed ${seed}: a ship`);
    }
    assert.ok(arena.distance(a, b) > 480, `seed ${seed}: each other`);
  }
});

/** A fight of four computer pilots with three ships each. */
function fourFleets() {
  const w = new Fight(
    config,
    seated([ships[0], ships[5], ships[9], ships[14]], {
      reserves: [
        [ships[1], ships[2]],
        [ships[6], ships[7]],
        [ships[10], ships[11]],
        [ships[15], ships[16]],
      ],
    }),
    { seed: 11, maxBodies: MAX_BODIES },
  );
  return { w, pilots: w.ships.map((s) => new AIPilot(w, s)) };
}

test('a fight of four with three ships each goes the same way from a copy of it, at any moment', () => {
  const a = fourFleets(),
    b = fourFleets(),
    seen = new Set<string>();
  let last = '';
  for (let i = 0; !a.w.over && i < 240 / a.w.dt; i++) {
    const inputs = a.pilots.map((p) => ({ ...p.update() }));
    b.w.rng.state = a.w.rng.state; // (the pilots draw from it too)
    a.w.step(inputs);
    b.w.step(inputs);
    assert.equal(hashWorld(b.w), hashWorld(a.w), `step ${i}`);
    // Copied over at each change, and now and then.
    const now = [a.w.ships.map((s) => `${s.nth}${s.alive}`), a.w.gates.length].join();
    if (now === last && i % 400) continue;
    last = now;
    a.w.ships.forEach((s) => seen.add(`ship ${s.nth}`));
    if (a.w.gates.length) seen.add('gate');
    if (a.w.projectiles.some((p) => !a.w.ships.includes(p.owner))) seen.add('a shot of a ship that is gone');
    loadWorld(b.w, copy(saveWorld(a.w)));
    b.w.ships.forEach((s) => assert.equal(s.cfg, b.w.fleets[s.player][s.nth]));
    assert.equal(hashWorld(b.w), hashWorld(a.w), 'just copied');
  }
  assert.ok(a.w.over, 'somebody won');
  for (const what of ['ship 0', 'ship 1', 'ship 2', 'gate']) assert.ok(seen.has(what), what);
});

/**
 * An easy pilot that was holding its fire, owing much energy, has lost its ship, and its player's next one has just come in:
 * where that is.
 */
function nextShipIn() {
  const w = four(undefined, calm),
    pilot = new AIPilot(w, w.ships[0], 'easy');
  pilot.holdingFire = pilot.gunFirst = true;
  pilot.spent = 1000;
  lose(w, 0);
  while (!w.ships[0].alive) w.step([pilot.update()]);
  const { x, y } = w.ships[0];
  pilot.update();
  return { w, pilot, cameIn: { x, y } };
}

test("a computer pilot flies its player's next ship", () => {
  const { w, pilot, cameIn } = nextShipIn();
  assert.equal(pilot.ship, w.ships[0]);
  let pressed = false;
  for (let i = 0; i < 3 / w.dt; i++) {
    const keys = pilot.update();
    pressed ||= keys.thrust || keys.left || keys.right;
    w.step([keys]);
  }
  assert.ok(pressed && w.arena.distance(w.ships[0], cameIn) > 100);
});

test("a computer pilot holds none of its last ship's spending against the next one", () => {
  const { pilot } = nextShipIn();
  assert.deepEqual([pilot.holdingFire, pilot.gunFirst], [false, false]);
  assert.ok(pilot.spent < 1);
});
