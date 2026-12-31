import { test } from 'node:test';
import assert from 'node:assert/strict';
import { degrees, radians, toRadians } from '../../../src/maths/angles.ts';
import { pointOnBody, turnCourse } from '../../../src/sim/motion.ts';

/** Both numbers to nine places: what is left out is only rounding. */
const rounded = (...ns: number[]) => ns.map((n) => +n.toFixed(9) + 0);

test('a course turned a quarter to the left keeps its speed', () => {
  const body = { x: 5, y: 6, vx: 30, vy: 40 };
  turnCourse(body, toRadians(degrees(90)));
  assert.deepEqual(rounded(body.vx, body.vy), [-40, 30]);
});

test('a place on a body that faces right is so far to the right of it, and so far up', () => {
  const at = pointOnBody({ x: 100, y: 200 }, radians(0), 10, 3);
  assert.deepEqual(rounded(at.x, at.y), [110, 203]);
});

test('a place on a body goes round with its heading', () => {
  const at = pointOnBody({ x: 100, y: 200 }, toRadians(degrees(90)), 10, 3);
  assert.deepEqual(rounded(at.x, at.y), [97, 210]);
});
