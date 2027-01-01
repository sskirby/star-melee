// What each match rolls from its seed: the central body and its look, and the asteroid field (src/sim/world/theme.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { rollTheme, samePower } from '../../../../src/sim/world/theme.ts';
import { config, ships, game } from '../arena.ts';
import { near } from '../../../support/helpers.ts';
import type { CentralBodyType } from '../../../../src/config/types.ts';

const { centralBodyRadiusMultiplier, massExponent, centralBodyTypes } = config.variety ?? {};
/** What the first 200 seeds roll. */
const rolls = () => Array.from({ length: 200 }, (_, i) => rollTheme(config, i + 1));
/** The shipped range of asteroid counts. */
function countRange(): [number, number] {
  const count = config.asteroids.count;
  assert.ok(Array.isArray(count), 'game.json rolls the asteroid count from a range');
  return count;
}

test('game.json sets every variety field', () => {
  assert.ok(centralBodyRadiusMultiplier && massExponent && centralBodyTypes);
});

test('the same seed rolls the same planet and asteroids', () => {
  for (let seed = 1; seed <= 200; seed++)
    assert.deepEqual(rollTheme(config, seed), rollTheme(config, seed), `seed ${seed}`);
});

test("a planet is of one of the types in game.json, and of that type's kind", () => {
  for (const { centralBody: p } of rolls())
    assert.equal(p.kind, centralBodyTypes!.find((t) => t.type === p.type)!.kind ?? 'planet');
});

test("a planet's size is rolled from the range", () => {
  for (const { centralBody: p } of rolls())
    assert.ok(p.size >= centralBodyRadiusMultiplier![0] && p.size <= centralBodyRadiusMultiplier![1], `size ${p.size}`);
});

test("a planet's size sets its radius and mass", () => {
  for (const { centralBody: p } of rolls()) {
    const rolled: CentralBodyType = centralBodyTypes!.find((t) => t.type === p.type)!;
    near(p.radius, config.centralBody.radius * p.size, 1e-9, 'radius');
    near(p.mass, config.centralBody.mass * p.size ** massExponent! * (rolled.densityMultiplier ?? 1), 1e-3, 'mass');
  }
});

test('the asteroid count is rolled from its range', () => {
  const [least, most] = countRange();
  for (const { asteroidCount } of rolls())
    assert.ok(asteroidCount >= least && asteroidCount <= most, `${asteroidCount}`);
});

test('every type of planet comes up', () => {
  const looks = new Set(rolls().map((t) => t.centralBody.type));
  assert.deepEqual([...looks].sort(), centralBodyTypes!.map((t) => t.type).sort());
});

test('every asteroid count in the range comes up', () => {
  const [least, most] = countRange();
  assert.equal(new Set(rolls().map((t) => t.asteroidCount)).size, most - least + 1);
});

test('asteroids come as a belt or as a shower', () => {
  assert.deepEqual([...new Set(rolls().map((t) => t.asteroidField.layout))].sort(), ['belt', 'shower']);
});

/** How the central body and the asteroids of a theme look. */
const looks = ({ centralBody: b, asteroidColor }: ReturnType<typeof rollTheme>) => ({
  name: b.name,
  kind: b.kind,
  look: b.look,
  colors: b.colors,
  atmosphereColor: b.atmosphereColor,
  clouds: b.clouds,
  rotationSpeed: b.rotationSpeed,
  asteroidColor,
});
const GREYS = ['#555555', '#888888', '#aaaaaa', '#dddddd'];
/** What seed 1 rolls with only these types of central body. */
const rolledFrom = (centralBodyTypes: CentralBodyType[]) =>
  rollTheme({ ...game, variety: { ...game.variety, centralBodyTypes } }, 1);

test('a type that leaves its looks out gets the defaults', () => {
  assert.deepEqual(looks(rolledFrom([{ type: 'rock' }])), {
    name: 'rock',
    kind: 'planet',
    look: 'rock',
    colors: GREYS,
    atmosphereColor: '#ffffff',
    clouds: 0.75,
    rotationSpeed: 6,
    asteroidColor: '#888888',
  });
});

test('no types of central body at all gives a plain grey planet', () => {
  const none = rolledFrom([]).centralBody;
  assert.equal(none.look, 'terran');
  assert.deepEqual(none.colors, GREYS);
});

/** A world from seed 12345. */
const world = (rules = config) => new Fight(rules, [ships[0], ships[1]], { seed: 12345 });

test("the world uses the rolled planet's size and gravity, and the rolled asteroid count", () => {
  const w = world(),
    t = rollTheme(config, 12345);
  assert.equal(w.centralBody.r, t.centralBody.radius);
  assert.equal(w.GM, config.physics.gravitationalConstant * t.centralBody.mass);
  assert.equal(w.asteroids.length, t.asteroidCount);
});

test('one plain type at size 1 has the radius and pull of centralBody as given', () => {
  const fixed = world(game);
  assert.equal(fixed.centralBody.r, game.centralBody.radius);
  assert.equal(fixed.GM, config.physics.gravitationalConstant * game.centralBody.mass);
  assert.equal(fixed.theme.centralBody.kind, 'planet');
});

test('with one type of planet the asteroid count is still rolled', () => {
  assert.equal(world(game).asteroids.length, rollTheme(game, 12345).asteroidCount);
});

test('an asteroid count of [n, n] is an exact count', () => {
  assert.equal(world({ ...game, asteroids: { ...game.asteroids, count: [7, 7] } }).asteroids.length, 7);
});

// Multiplication is rounded the same way on every engine; Math.pow is not.
const SIZES = [0.7, 0.8317, 1, 1.1, 1.2345678, 1.4];

test('a whole power of a size is multiplied out rather than left to Math.pow', () => {
  for (const size of SIZES) {
    assert.equal(samePower(size, 3), size * size * size);
    assert.equal(samePower(size, 2), size * size);
    assert.equal(samePower(size, 1), size);
    assert.equal(samePower(size, 0), 1);
  }
});

test('a power that is not whole is rounded to single precision, where engines agree', () => {
  for (const size of SIZES) {
    const rough = samePower(size, 2.5);
    assert.equal(rough, Math.fround(rough));
    near(rough, size ** 2.5, 1e-6 * rough);
  }
});

/** `size` to a whole power, by multiplication alone. */
function multipliedOut(size: number, exponent: number): number {
  let power = 1;
  for (let i = 0; i < exponent; i++) power *= size;
  return power;
}

test("game.json keeps massExponent whole, so that a planet's mass is multiplied out", () => {
  const exponent = config.variety!.massExponent!;
  assert.ok(Number.isInteger(exponent));
  for (let seed = 1; seed <= 50; seed++) {
    const { size, mass, type } = rollTheme(config, seed).centralBody;
    const power = multipliedOut(size, exponent);
    const density = config.variety!.centralBodyTypes!.find((t) => t.type === type)!.densityMultiplier ?? 1;
    assert.equal(mass, config.centralBody.mass * power * density, `seed ${seed}`);
  }
});
