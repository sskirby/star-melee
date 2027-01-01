// Computer pilots whose ships come in through gates (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { MAX_BODIES } from '../../../src/sim/world/world.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { calm, config, run, ships, seated } from '../sim/arena.ts';
import { four, lose } from '../sim/gates/gates.set-up.ts';
const copy = (state: WorldState): WorldState => JSON.parse(JSON.stringify(state));

/** A fight of four between computer pilots in which the first two have lost a ship, and the gates of their next are open. */
function twoGates(seed: number) {
  const w = four(undefined, config, { seed }),
    pilots = w.ships.map((s) => new AIPilot(w, s));
  run(w, 2);
  lose(w, 0);
  lose(w, 1);
  while (w.gates.length < 2 && !w.over) w.step(pilots.map((p) => p.update()));
  assert.equal(w.gates.length, 2);
  return w;
}

/** What is too near to a gate of this world, by how much room each kind of thing needs from its middle. */
function tooNearGates({ arena, centralBody, asteroids, ships, gates }: Fight): string[] {
  const things = [
    { what: 'the central body', at: centralBody, room: centralBody.r + 300 },
    ...asteroids.map((r) => ({ what: 'a rock', at: r, room: r.r + 80 })),
    ...ships.filter((s) => s.alive).map((s) => ({ what: 'a ship', at: { x: s.x + s.vx, y: s.y + s.vy }, room: 480 })),
  ];
  return gates.flatMap((g) => {
    const others = gates.filter((other) => other !== g).map((at) => ({ what: 'another gate', at, room: 480 }));
    // (Not `<=`, by which a gate that is nowhere, at NaN, would be clear of everything.)
    return [...things, ...others].filter(({ at, room }) => !(arena.distance(g, at) > room)).map(({ what }) => what);
  });
}

test('a gate opens clear of the central body, the rocks, the ships and other gates', () => {
  for (let seed = 1; seed <= 60; seed++) assert.deepEqual(tooNearGates(twoGates(seed)), [], `seed ${seed}`);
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

type Fleets = ReturnType<typeof fourFleets>;

/** Which ships are there, and how many gates. */
const whoIsThere = (w: Fight) => [...w.ships.map((s) => `${s.nth}${s.alive}`), w.gates.length].join();

/** Plays the fight and its copy on by the same keys until other ships or gates are there, or for 400 steps: they stay the same. */
function playOnAlike(a: Fleets, b: Fleets): void {
  const before = whoIsThere(a.w);
  for (let i = 0; i < 400 && !a.w.over && whoIsThere(a.w) === before; i++) {
    const inputs = a.pilots.map((p) => ({ ...p.update() }));
    b.w.rng.state = a.w.rng.state; // (the pilots draw from it too)
    a.w.step(inputs);
    b.w.step(inputs);
    assert.equal(hashWorld(b.w), hashWorld(a.w), `after ${a.w.time.toFixed(2)} s`);
  }
}

/** Loads the fight as it is over its copy. */
function copyOver(a: Fleets, b: Fleets): void {
  loadWorld(b.w, copy(saveWorld(a.w)));
  b.w.ships.forEach((s) => assert.equal(s.cfg, b.w.fleets[s.player][s.nth]));
  assert.equal(hashWorld(b.w), hashWorld(a.w), 'just copied');
}

test('a fight of four with three ships each goes the same way from a copy of it, at any moment', () => {
  const a = fourFleets(),
    b = fourFleets(),
    ships = new Set<number>();
  let gates = 0;
  while (!a.w.over && a.w.time < 240) {
    playOnAlike(a, b);
    copyOver(a, b);
    a.w.ships.forEach((s) => ships.add(s.nth));
    gates += a.w.gates.length;
  }
  assert.ok(a.w.over, 'somebody won');
  assert.deepEqual([...ships].sort(), [0, 1, 2], 'copied with the first, second and third ships');
  assert.ok(gates > 0, 'copied with a gate open');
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
