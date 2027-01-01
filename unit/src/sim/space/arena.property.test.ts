// The arena, rays, angles and speeds everything else is built on, as rules that hold for any numbers.
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../../support/property.ts';
import { Arena } from '../../../../src/sim/space/arena.ts';
import { Ray } from '../../../../src/sim/space/ray.ts';
import { QUARTER_TURN, normAngle, radians, turned } from '../../../../src/maths/angles.ts';
import { limitSpeed, speedOf, turnToward } from '../../../../src/sim/space/motion.ts';
import { hypot } from '../../../../src/maths/trig.ts';
import { near } from '../../../support/helpers.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';

const W = 4800,
  H = 2700; // (different, so that mixing them up shows)
const arena = new Arena(W, H);

/** A number from `lo` to `hi`, any part of the range as likely as another. (Most of fc.double's lie next to 0.) */
const num = (lo: number, hi: number) =>
  fc.integer({ min: Math.ceil(lo * 1000), max: Math.floor(hi * 1000) }).map((n) => n / 1000);
const inside = fc.record({ x: num(-W / 2, W / 2 - 0.001), y: num(-H / 2, H / 2 - 0.001) });
const anywhere = fc.record({ x: num(-5 * W, 5 * W), y: num(-5 * H, 5 * H) });

test('arena: a body placed anywhere lands inside, as far from everything as it was', () =>
  check(
    fc.tuple(anywhere, inside),
    ([p, q]) => {
      const e = { x: 0, y: 0 };
      arena.place(e, p.x, p.y);
      assert.ok(e.x >= -W / 2 && e.x < W / 2 && e.y >= -H / 2 && e.y < H / 2, `outside at ${e.x},${e.y}`);
      near(arena.distance(e, q), arena.distance(p, q), 1e-6, 'distance');
    },
    { runs: 2000 },
  ));

test('arena: the way between two points is the shortest of all the ways round, and leads there', () =>
  check(
    fc.tuple(inside, inside),
    ([a, b]) => {
      let shortest = Infinity;
      for (const i of [-1, 0, 1])
        for (const j of [-1, 0, 1]) shortest = Math.min(shortest, Math.hypot(b.x + i * W - a.x, b.y + j * H - a.y));
      const d = arena.distance(a, b);
      near(d, shortest, 1e-6, 'distance');
      near(arena.distance(b, a), d, 1e-6, 'distance back');
      near(arena.distance(arena.pointFrom(a, arena.bearing(a, b), d), b), 0, 1e-6, 'miss');
    },
    { runs: 2000 },
  ));

// The quick ways through the sums must give the same to the last bit, or fights go differently. Any double at all, and the edges themselves.
const wrapped = (c: number, size: number) => ((((c + size / 2) % size) + size) % size) - size / 2;
const short = (d: number, size: number) => d - size * Math.round(d / size);
const exactly = (size: number) =>
  fc.oneof(
    fc.double({ min: -2 * size, max: 2 * size, noNaN: true }),
    num(-2 * size, 2 * size),
    fc.constantFrom(-size, -size / 2, -Number.MIN_VALUE, -0, 0, size / 2 - 2 ** -42, size / 2, size),
  );
const exactPoint = fc.record({ x: exactly(W), y: exactly(H) });

test('arena: wrapping a position gives exactly what the full sum gives', () =>
  check(
    exactPoint,
    (p) => {
      const e = { x: 0, y: 0 };
      arena.place(e, p.x, p.y);
      assert.deepEqual([e.x, e.y], [wrapped(p.x, W), wrapped(p.y, H)]);
    },
    { runs: 5000 },
  ));

test('arena: the short way gives exactly what the full sum gives', () =>
  check(
    exactPoint,
    (d) => {
      assert.deepEqual([arena.shortX(d.x), arena.shortY(d.y)], [short(d.x, W), short(d.y, H)]); // (0 and -0 differ here, as they do to a bearing)
    },
    { runs: 5000 },
  ));

test('arena: two things touch exactly when they are nearer than their sizes, also right at the edge of it', () => {
  const pair = fc.record({
    a: inside,
    r: num(1, 120),
    s: num(1, 120),
    slack: num(-20, 20),
    angle: fc.oneof(num(-4, 4), fc.constantFrom(0, Math.PI / 2)),
    off: fc.oneof(fc.constant(0), num(-1, 1), fc.double({ min: -1e-12, max: 1e-12, noNaN: true }), num(-150, 150)),
  });
  return check(
    pair,
    ({ a, r, s, slack, angle, off }) => {
      const b = arena.pointFrom(a, radians(angle), r + s + slack + off);
      const within = hypot(short(b.x - a.x, W), short(b.y - a.y, H)) < r + s + slack;
      assert.equal(arena.touching({ ...a, r }, { ...b, r: s }, slack), within);
    },
    { runs: 5000 },
  );
});

/** How far along the ray a walk in steps first comes within `radius` of `p`, or null if it never does. */
function walkInto(ray: Ray, p: Point, radius: number, length: number, step: number): number | null {
  for (let s = 0; s <= length; s += step) if (arena.distance(ray.pointAt(s), p) <= radius) return s;
  return null;
}

test('ray: it enters a circle where walking along it first touches', () => {
  const shot = fc.record({
    from: inside,
    angle: num(-4, 4),
    along: num(-200, 1100),
    aside: num(-150, 150),
    radius: num(1, 120),
    length: num(1, 900),
  });
  return check(
    shot,
    ({ from, angle, along, aside, radius, length }) => {
      const ray = new Ray(arena, from.x, from.y, radians(angle));
      const p = arena.pointFrom(
        arena.pointFrom(from, radians(angle), along),
        turned(radians(angle), QUARTER_TURN),
        aside,
      );
      const entry = ray.entry(p, radius, length);
      const step = 0.5;
      const walked = walkInto(ray, p, radius, length, step);
      if (walked !== null)
        assert.ok(
          entry !== null && entry <= walked + 1e-6 && entry > walked - step - 1e-6,
          `${entry}, walked ${walked}`,
        );
      else if (entry !== null) {
        // a graze between two steps
        assert.ok(entry <= length);
        near(arena.distance(ray.pointAt(entry), p), radius, 1e-3, 'distance at entry');
      }
    },
    { runs: 1000 },
  );
});

test('angles: normAngle keeps the direction, within half a turn; turnToward goes the short way and never past', () =>
  check(
    fc.tuple(num(-100, 100), num(-100, 100), num(0, 4)),
    ([a, b, most]) => {
      const n = normAngle(a);
      assert.ok(Math.abs(n) <= Math.PI);
      near(Math.cos(n), Math.cos(a), 1e-6, 'cos');
      near(Math.sin(n), Math.sin(a), 1e-6, 'sin');
      const left = Math.abs(normAngle(b - a));
      near(
        Math.abs(normAngle(b - turnToward(radians(a), radians(b), radians(most)))),
        Math.max(0, left - most),
        1e-6,
        `left of ${left} after ${most}`,
      );
    },
    { runs: 2000 },
  ));

test('motion: limitSpeed caps the speed and keeps the course', () =>
  check(
    fc.tuple(num(-900, 900), num(-900, 900), num(1, 900)),
    ([vx, vy, cap]) => {
      const e = { x: 0, y: 0, vx, vy };
      limitSpeed(e, cap);
      near(speedOf(e), Math.min(cap, Math.hypot(vx, vy)), 1e-6, 'speed');
      near(e.vx * vy, e.vy * vx, 1e-3, 'course');
      assert.ok(e.vx * vx >= 0 && e.vy * vy >= 0, 'turned round');
    },
    { runs: 2000 },
  ));
