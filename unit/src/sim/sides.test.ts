// Ships that fight on the same side (Ship.side): who counts as an enemy, and when a fight is over.
// Everywhere else in the tests each player is a side of their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { collideWalls } from '../../../src/sim/fields.ts';
import { shootDown } from '../../../src/sim/projectiles.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { BuffAbility, Input } from '../../../src/config/types.ts';
import { byId, calm, run, ships, weightless, seated } from './arena.ts';
import { allies, launched } from './sides.set-up.ts';

const FIRE: Partial<Input> = { primary: true, secondary: true };

test('without sides, every player is a side of their own', () => {
  const w = new World(calm, [byId('talon_interceptor'), byId('talon_interceptor'), byId('talon_interceptor')], {
    seed: 1,
  });
  assert.deepEqual(
    w.ships.map((s) => s.side),
    [0, 1, 2],
  );
});

test('no ship can hurt an ally with its weapons, whatever they are', () => {
  let hurtAsEnemy = 0;
  for (const { id } of ships) {
    for (const sides of [
      [0, 0, 1],
      [0, 1, 1],
    ]) {
      const { w, s, ally } = allies(id, sides);
      for (let i = 0; i < 4 / w.dt; i++) {
        s.energy = s.cfg.energy.max;
        // Held for a second, then let go for a moment, so that what fires on release does.
        w.step([(i * w.dt) % 1.2 < 1 ? FIRE : {}]);
        for (const well of w.wells) well.r = 0; // (a singularity is a body, not a weapon: like the central body it hurts whoever flies into it)
        // (Pinned, so that they stay in each other's reach.)
        Object.assign(s, { x: 0, y: 800, vx: 0, vy: 0, angle: radians(0) });
        Object.assign(ally, { x: 250, y: 800, vx: 0, vy: 0 });
      }
      if (sides[1] === 0) assert.equal(ally.crew, ally.crewMax, `${id} leaves its ally alone`);
      else if (ally.crew < ally.crewMax) hurtAsEnemy++;
    }
  }
  // The same shots do hurt an enemy in that place, for most ships.
  assert.ok(hurtAsEnemy > ships.length * 0.7, `${hurtAsEnemy} of ${ships.length} hurt an enemy there`);
});

test('a ram bounces off an ally like any other ship, and is kept for an enemy', () => {
  for (const [sides, crew, kept] of [
    [[0, 0, 1], 'little', true],
    [[0, 1, 1], 'much', false],
  ] as const) {
    const w = new World(
      weightless,
      seated(['basilica_dreadnought', 'bastion_carrier', 'bastion_carrier'].map(byId), { sides }),
      { seed: 2 },
    );
    const [s, other, far] = w.ships;
    Object.assign(s, { x: 0, y: 800, angle: radians(0) });
    Object.assign(other, { x: s.r + other.r + 20, y: 800, vx: 0, vy: 0 });
    Object.assign(far, { x: -1500, y: 800 });
    w.step([{ secondary: true }]);
    assert.ok(s.buff?.ab.ramDamage, 'ready to ram');
    Object.assign(s, { vx: 300, vy: 0 });
    Object.assign(other, { vx: 0, vy: 0 });
    run(w, 0.3);
    assert.ok(other.vx > 0, 'they met');
    const lost = other.crewMax - other.crew,
      { ramDamage } = byId('basilica_dreadnought').secondary as BuffAbility;
    assert.ok(crew === 'little' ? lost > 0 && lost < ramDamage! : lost > ramDamage!, `${crew}: lost ${lost}`);
    assert.equal(!!s.buff, kept);
  }
});

test('a pulse pushes an enemy away, but not an ally', () => {
  for (const [sides, moves] of [
    [[0, 0, 1], false],
    [[0, 1, 1], true],
  ] as const) {
    const w = new World(
      weightless,
      seated(['concord_explorer', 'bastion_carrier', 'bastion_carrier'].map(byId), { sides }),
      { seed: 2 },
    );
    const [s, other] = w.ships;
    Object.assign(s, { x: 0, y: 800, vx: 0, vy: 0 });
    Object.assign(other, { x: 120, y: 800, vx: 0, vy: 0 });
    w.step([{ secondary: true }]);
    assert.equal(other.vx > 0, moves);
  }
});

test('a light wall stops an enemy, its drones and its shots, and lets allies through', () => {
  for (const allied of [true, false]) {
    for (const what of ['other', 'drone', 'shot'] as const) {
      const all = launched('grid_lightjet', allied),
        { w, s } = all,
        body = all[what];
      Object.assign(body, { x: 0, y: 700, vx: 0, vy: 0 });
      w.walls.push({
        id: w.nextId++,
        kind: 'wall',
        owner: s,
        x: -10,
        y: 700,
        dx: 20,
        dy: 0,
        t: 1,
        duration: 1,
        damage: 100,
        color: '#fff',
        alive: true,
      });
      collideWalls(w);
      assert.deepEqual([body.alive, w.walls[0].alive], [allied, allied], `${allied ? 'an ally' : 'an enemy'}: ${what}`);
    }
  }
});

test("a bomb kills an enemy's drones, and spares an ally's", () => {
  for (const allied of [true, false]) {
    const { w, s, drone } = launched('ragnarok_ark', allied);
    Object.assign(w.ships[2], { x: s.x + 300, y: s.y }); // near enough to beam it over to
    w.useAbility(s, 'secondary');
    const bomb = w.projectiles.find((p) => p.owner === s)!;
    Object.assign(drone, { x: bomb.x, y: bomb.y });
    shootDown(w, bomb);
    assert.equal(drone.alive, allied);
  }
});

test('a fight goes on until one side is left, and that side wins, however many of it live', () => {
  const four = ['talon_interceptor', 'talon_interceptor', 'talon_interceptor', 'talon_interceptor'].map(byId);
  const w = new World(calm, seated(four, { sides: [0, 1, 0, 1] }), { seed: 1 });
  const lose = (n: number) => w.damageShip(w.ships[n], 1000);
  lose(1);
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  run(w, 0.5);
  assert.equal(w.endTimer, null, 'three ships, two sides: it goes on');
  lose(3);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, 0]);
});

test('a fight that both sides lose at once is a draw', () => {
  const w = new World(
    calm,
    seated(['talon_interceptor', 'talon_interceptor', 'talon_interceptor'].map(byId), { sides: [0, 0, 1] }),
    { seed: 1 },
  );
  for (const s of w.ships) w.damageShip(s, 1000);
  run(w, calm.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, -1]);
});

test('a finished fight can be saved and loaded, whatever number the winning side has', () => {
  const make = () =>
    new World(
      calm,
      seated(['talon_interceptor', 'talon_interceptor', 'talon_interceptor'].map(byId), { sides: [7, 7, 8] }),
      { seed: 1 },
    );
  const w = make(),
    copy = make();
  w.damageShip(w.ships[2], 1000);
  run(w, calm.match.endDelay + 0.1);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(copy.winner, 7);
});

test('a saved world keeps the sides, and one with others is refused', () => {
  const saved = JSON.parse(JSON.stringify(saveWorld(allies('talon_interceptor').w)));
  const { w } = allies('talon_interceptor');
  loadWorld(w, saved);
  assert.deepEqual(
    w.ships.map((s) => s.side),
    [0, 0, 1],
  );
  assert.throws(() => loadWorld(allies('talon_interceptor', [0, 1, 1]).w, saved), /other ships in it/);
});
