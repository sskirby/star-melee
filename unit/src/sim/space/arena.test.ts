// The arena's wraparound, rays, distances, closest approaches and angles (src/sim/space/arena.ts, src/sim/space/ray.ts,
// src/sim/space/motion.ts, src/maths/angles.ts). Rules that hold for any numbers: unit/src/sim/space/arena.property.test.ts.

import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Arena } from '../../../../src/sim/space/arena.ts';
import { Ray } from '../../../../src/sim/space/ray.ts';
import { angularRadius, fromDegrees, radians, within } from '../../../../src/maths/angles.ts';
import { separationAfter, speedToward, timeOfClosestApproach } from '../../../../src/sim/space/motion.ts';

const wrapping = () => new Arena(1600, 1000);

test("the short way between two points goes across the arena's edge when that is nearer", () => {
  const arena = wrapping(),
    a = { x: 700, y: 400 },
    b = { x: -700, y: -400 };
  assert.equal(arena.shortX(900), -700);
  assert.deepEqual([arena.dx(a, b), arena.dy(a, b)], [200, 200]); // across the right edge, not 1400 back to the left
  assert.equal(arena.distance(a, b), Math.hypot(200, 200));
});

test('a position past an edge of the arena is folded back in', () => {
  const arena = wrapping(),
    p = { x: 790, y: 0 };
  assert.deepEqual([arena.wrapX(810), arena.wrapX(-810)], [-790, 790]);
  arena.shift(p, 20, 0);
  assert.equal(p.x, -790);
  assert.deepEqual(arena.pointFrom({ x: 790, y: 0 }, radians(0), 20), { x: -790, y: 0 });
});

test("things touch across the arena's edge when within their radii, and any margin", () => {
  const arena = wrapping(),
    a = { x: 700, y: 400 },
    b = { x: -700, y: -400 };
  assert.ok(arena.touching({ ...a, r: 150 }, { ...b, r: 150 }));
  assert.ok(!arena.touching({ ...a, r: 100 }, { ...b, r: 100 }));
  assert.ok(arena.touching({ ...a, r: 100 }, { ...b, r: 100 }, 100));
});

/** A ray straight along +x from the middle of the arena. */
const alongX = () => new Ray(wrapping(), 0, 0, radians(0));

test('a ray says how far along and aside things are', () => {
  const ray = alongX(),
    asteroid = { x: 300, y: 40 };
  assert.equal(ray.along(asteroid), 300);
  assert.equal(ray.aside(asteroid), 40);
  assert.deepEqual(ray.pointAt(120), { x: 120, y: 0 });
});

/** A circle's centre, its radius and the length of a ray, and how far along the ray first touches it (null if it doesn't). */
const ENTRIES: [string, { x: number; y: number }, number, number, number | null][] = [
  ['touches a circle where it enters it, 30 short of the centre', { x: 300, y: 40 }, 50, 500, 270],
  ['passes to the side of a smaller circle', { x: 300, y: 40 }, 30, 500, null],
  ['can be too short to reach a circle', { x: 300, y: 40 }, 50, 200, null],
  ['touches at once a circle that it starts inside', { x: 10, y: 0 }, 50, 500, 0],
  ['touches at once a circle centred behind it that overlaps its start', { x: -40, y: 0 }, 50, 500, 0],
  ['touches a circle centred past its end that reaches back over it', { x: 530, y: 0 }, 50, 500, 480],
  // Within 50 of the end both along and aside, but 57 from the end point itself.
  ['misses a circle off a corner of its end', { x: 540, y: 40 }, 50, 500, null],
  ['misses a circle off a corner of its start', { x: -40, y: 40 }, 50, 500, null],
];
for (const [what, centre, radius, length, entry] of ENTRIES)
  test(`a ray ${what}`, () => assert.equal(alongX().entry(centre, radius, length), entry));

test("a ray measures the short way, across the arena's edge", () => {
  // 700 is only 100 away from -800 the short way.
  assert.equal(new Ray(wrapping(), 700, 0, radians(0)).along({ x: -700, y: 0 }), 200);
});

test('distance to a line segment is to its nearest point, ends included', () => {
  const arena = wrapping();
  const start = { x: 0, y: 0 }; // a wall from (0, 0) to (100, 0)
  assert.equal(arena.distanceToSegment({ x: 50, y: 30 }, start, 100, 0), 30);
  assert.equal(arena.distanceToSegment({ x: 130, y: 40 }, start, 100, 0), 50); // past the far end
  assert.equal(arena.distanceToSegment({ x: -30, y: -40 }, start, 100, 0), 50); // before the start
});

test('closest approach: when two things pass, and how near', () => {
  // An asteroid 100 ahead and 30 to the side, coming straight back at us at 50 a second.
  assert.equal(timeOfClosestApproach(100, 30, -50, 0), 2);
  assert.equal(separationAfter(100, 30, -50, 0, 2), 30);
});

test('closest approach: for things going apart it is past, and for things hardly moving it never comes', () => {
  assert.ok(timeOfClosestApproach(100, 30, 50, 0) < 0);
  assert.equal(timeOfClosestApproach(100, 30, 0.5, 0), Infinity);
});

test('a gap closes only by the part of the speed that points at it', () => {
  assert.equal(speedToward(30, 40, 100, 0, 100), 30);
  assert.equal(speedToward(-30, 40, 100, 0, 100), -30);
});

test('angular radius: how far off-centre you can aim and still be pointing at something', () => {
  assert.equal(angularRadius(100, 100), fromDegrees(45));
  assert.ok(angularRadius(20, 400) < angularRadius(20, 100)); // looks smaller from further away
  assert.ok(within(fromDegrees(-10), fromDegrees(15)));
  assert.ok(!within(fromDegrees(20), fromDegrees(15)));
});
