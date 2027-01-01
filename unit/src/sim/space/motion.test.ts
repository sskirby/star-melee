import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { degrees, radians, toRadians } from '../../../../src/maths/angles.ts';
import { pointAheadAndLeft, turnCourse } from '../../../../src/sim/space/motion.ts';

/** Both numbers to nine places: what is left out is only rounding. */
const rounded = (...ns: number[]) => ns.map((n) => +n.toFixed(9) + 0);

test('turning a course turns both parts of it, and keeps the speed', () => {
  const body = { x: 5, y: 6, vx: 30, vy: 40 };
  turnCourse(body, toRadians(degrees(60)));
  assert.deepEqual(rounded(body.vx, body.vy), rounded(15 - 20 * Math.sqrt(3), 15 * Math.sqrt(3) + 20));
});

test('facing right, ahead is to the right and left is up', () => {
  const at = pointAheadAndLeft({ x: 100, y: 200 }, radians(0), 10, 3);
  assert.deepEqual(rounded(at.x, at.y), [110, 203]);
});

test('facing up, ahead is up and left is to the left', () => {
  const at = pointAheadAndLeft({ x: 100, y: 200 }, toRadians(degrees(90)), 10, 3);
  assert.deepEqual(rounded(at.x, at.y), [97, 210]);
});
