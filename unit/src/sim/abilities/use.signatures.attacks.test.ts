// Signatures that change a ship's shots, beams and keys: Rock drill, Thick plasma, Crossed wires, Deep cloak and Seeker pods.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { duel, run, crewLost, weightless, stillAsteroid } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { signed, both, shot } from './signatures.set-up.ts';

/** A still asteroid of radius 40 with 50 health. */
function asteroidAt(w: Fight, x: number, y = 400) {
  const asteroid = stillAsteroid(w, x, y, 40);
  asteroid.hp = 50;
  return asteroid;
}

/** A torpedo fired at an enemy past two asteroids: what each asteroid and the enemy lost, and the shots left. */
function drillPastTwoAsteroids(aCfg: ReturnType<typeof signed>) {
  const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 700;
  const asteroids = [150, 300].map((x) => asteroidAt(w, x));
  shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
  run(w, 2.5);
  return { asteroids: asteroids.map((r) => 50 - r.hp), hurt: crewLost(t), left: w.projectiles.length };
}

test('Rock drill: a torpedo flies through every asteroid in its way, and hits each once', () => {
  const [plain, drill] = both('talon_interceptor', drillPastTwoAsteroids);
  assert.deepEqual(
    [plain.asteroids, drill.asteroids],
    [
      [5, 0],
      [5, 5],
    ],
  );
});

test('Rock drill: a torpedo goes on through the asteroids to the enemy, and stops there', () => {
  const [plain, drill] = both('talon_interceptor', drillPastTwoAsteroids);
  assert.deepEqual([plain.hurt, plain.left, drill.hurt, drill.left], [0, 0, 5, 0]);
});

/** A drilling torpedo, changed by `patch`, fired at an asteroid: whether it flies on, whether it is past the asteroid, and the asteroid's health. */
function drillAnAsteroid(patch: object) {
  const plain = signed('talon_interceptor'),
    aCfg = {
      ...plain,
      secondary: { ...plain.secondary, ...patch } as typeof plain.secondary,
      ...('gear' in patch ? { gear: patch.gear as object } : {}),
    };
  const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 0;
  t.y = 1000;
  const asteroid = asteroidAt(w, 150);
  const p = shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
  if ('gear' in patch) p.banks = 1;
  run(w, 0.6);
  return [p.alive, p.x > 200, asteroid.hp];
}

for (const [what, patch] of [
  ['with Bank shot as well', { gear: { bankShot: { bounces: 1 } } }],
  ['that bounces', { bounces: 2 }],
  ['that comes back', { returns: { after: 5 } }],
  ['that blows up', { explode: { radius: 60, damage: 3 } }],
] as const)
  test(`Rock drill: a torpedo ${what} flies through asteroids too`, () => {
    assert.deepEqual(drillAnAsteroid(patch), [true, true, 45]);
  });

/** What hits a torpedo that hangs in the way, and the ship it comes from. */
type Hit = (w: Fight, t: Ship, p: Projectile) => unknown;
const bolt: Hit = (w, t, p) => shot(w, t, 'primary', { x: p.x + 60, y: 400, vx: -400, vy: 0 });
const beam: Hit = (w, t, p) => {
  t.x = p.x + 100;
  w.step([{}, { primary: true }]);
};
const bomb: Hit = (w, t, p) => shot(w, t, 'secondary', { x: p.x + 60, y: 400, vx: 0, vy: 0, lifetime: 0.05 });

/** Whether a Lantern's torpedo still flies after one such hit, and after a second. */
function fliesAfterTwo(aCfg: ReturnType<typeof signed>, enemy: string, hit: Hit): boolean[] {
  const { w, s, t } = duel('zealot_lantern', enemy, { aCfg, rules: weightless });
  t.x = 900;
  s.y = 900;
  t.angle = radians(Math.PI);
  const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 }),
    flies: boolean[] = [];
  for (let i = 0; i < 2; i++) {
    const there = p.alive;
    hit(w, t, p);
    run(w, 0.3);
    flies.push(p.alive);
    assert.ok(!there || w.projectiles.every((q) => q === p), 'whatever hit it is used up');
  }
  return flies;
}

for (const [by, enemy, hit] of [
  ['shots', 'talon_interceptor', bolt],
  ['beams', 'golden_improbability', beam],
] as const)
  test(`Thick plasma: a torpedo takes two hits by ${by} to shoot down`, () => {
    assert.deepEqual(
      both('zealot_lantern', (cfg) => fliesAfterTwo(cfg, enemy, hit)),
      [
        [false, false],
        [true, false],
      ],
    );
  });

test('Thick plasma: a blast still takes a torpedo at once', () => {
  assert.deepEqual(
    both('zealot_lantern', (cfg) => fliesAfterTwo(cfg, 'nova_ascendant', bomb)),
    [
      [false, false],
      [false, false],
    ],
  );
});

/** A shot of the enemy's, not used up by what it meets, flies past the torpedo. */
function flyPast(w: Fight, t: Ship) {
  shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
  run(w, 0.3);
}

for (const enemy of ['grid_lightjet', 'torch_corvette', 'bastion_carrier'])
  test(`Thick plasma: a shot of ${enemy} that is not used up hits a torpedo only once, however long they touch`, () => {
    const { w, s, t } = duel('zealot_lantern', enemy, { aCfg: signed('zealot_lantern'), rules: weightless });
    s.y = 900;
    t.x = 900;
    const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 });
    flyPast(w, t);
    assert.deepEqual([p.alive, p.hitPoints], [true, 1]);
    flyPast(w, t);
    assert.equal(p.alive, false);
  });

/** An Improbability's gun hits a Talon, which then turns left with its gun's key down, and fires again once that wears off. */
function crossedWires(aCfg: ReturnType<typeof signed>) {
  const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg, rules: weightless });
  t.angle = radians(Math.PI / 2);
  w.step([{ primary: true }, {}]);
  const angle = t.angle;
  w.step([{}, { left: true, primary: true }]);
  const looks = w.projectiles.map((p) => p.look),
    turned = Math.sign(t.angle - angle);
  run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
  w.projectiles.length = 0;
  w.step([{}, { primary: true }]);
  return { looks, turned, after: w.projectiles.map((p) => p.look) };
}

test('Crossed wires: the gun swaps left and right, as it does without the signature', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.turned, crossed.turned], [-1, -1]);
});

test('Crossed wires: the gun swaps the two abilities as well', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.looks, crossed.looks], [['bolt'], ['missile']]);
});

test('Crossed wires: the keys are back to normal once it wears off', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.after, crossed.after], [['bolt'], ['bolt']]);
});

/** An Arbiter whose keys are scrambled while it holds its storm in flight, the key still down. */
function scrambledMidFlight() {
  const { w, s, t } = duel('psion_arbiter', 'golden_improbability', { rules: weightless });
  t.x = 900;
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  s.status.scramble = 5;
  run(w, 0.1, [{ secondary: true }]);
  return { w, s };
}

test('a shot held in flight is let go of when its key means something else', () => {
  assert.equal(scrambledMidFlight().w.projectiles.length, 0, 'it has opened');
});

test('the other key, down when it now means a held shot, fires one, not one after another', () => {
  const { w, s } = scrambledMidFlight();
  s.energy = s.cfg.energy.max;
  run(w, 1.5, [{ primary: true }]);
  assert.equal(w.projectiles.length, 1);
});

test('a key held from before a shutdown is not a new press after it, for one whose keys are swapped', () => {
  const { w, s } = duel('scrap_krusha', 'dominion_wedge', { rules: weightless });
  s.status.scramble = 9;
  w.step([{ primary: true }]);
  s.status.shutdown = 0.1;
  w.step([{ primary: true }]);
  assert.deepEqual(s.heldOver, { primary: false, secondary: true });
});

/** A beam held for half a second at a cloaked Raptor: whether it was hurt, and whether it is still cloaked. */
function beamAtACloakedRaptor(bCfg: ReturnType<typeof signed>, enemy: string, slot: 'primary' | 'secondary') {
  const { w, t } = duel(enemy, 'kharr_raptor', { bCfg, rules: weightless });
  t.cloak = 5;
  run(w, 0.5, [{ [slot]: true }]);
  return [crewLost(t) > 0, t.cloak > 0];
}

for (const [what, enemy, slot] of [
  ['beams', 'golden_improbability', 'primary'],
  ['held beams', 'zealot_lantern', 'secondary'],
] as const)
  test(`Deep cloak: ${what} go through the cloaked ship`, () => {
    assert.deepEqual(
      both('kharr_raptor', (cfg) => beamAtACloakedRaptor(cfg, enemy, slot)),
      [
        [true, false],
        [false, true],
      ],
    );
  });

test('Deep cloak: shots hit the cloaked ship, and end its cloak', () => {
  const { w, s, t } = duel('talon_interceptor', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  t.cloak = 5;
  shot(w, s, 'primary', { x: 200, y: 400, vx: 400, vy: 0 });
  run(w, 0.3);
  assert.deepEqual([crewLost(t), t.cloak], [1, 0]);
});

test('Deep cloak: beams hit the ship while it can be seen', () => {
  const { w, t } = duel('golden_improbability', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  run(w, 0.1, [{ primary: true }]);
  assert.ok(crewLost(t) > 0);
});

/** The speed of a Bloom's first missile and where it starts from the ship, with an enemy below it. */
function missileLeaves(aCfg: ReturnType<typeof signed>, them: Partial<Ship> = {}) {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
  Object.assign(t, { x: s.x, y: s.y + 500, ...them });
  useAbility(w, s, 'primary');
  const [p] = w.projectiles;
  return [Math.round(p.vx), Math.round(p.vy), Math.round(p.x - s.x), Math.round(p.y - s.y)];
}

test('Seeker pods: the missiles leave toward the nearest enemy, whichever way the ship points', () => {
  assert.deepEqual(
    both('hex_bloom', (cfg) => missileLeaves(cfg)),
    [
      [320, 0, 36, 0],
      [0, 320, 0, 36],
    ],
  );
});

test('Seeker pods: the missiles leave ahead if there is no enemy to see', () => {
  assert.deepEqual(missileLeaves(signed('hex_bloom'), { cloak: 5 }), [320, 0, 36, 0]);
});
