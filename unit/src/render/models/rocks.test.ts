import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ballNormals,
  pickRock,
  ROCKS,
  ROCK_H,
  ROCK_W,
  rockPixels,
  rockSphere,
} from '../../../../src/render/textures/rockgen.ts';
import { near } from '../../../support/helpers.ts';

const ball = rockSphere();
const made = ROCKS.map((spec) => ({ name: `${spec.kind} ${spec.seed}`, ...rockPixels(spec) }));

test('every rock has full, opaque pictures', () => {
  for (const rock of made)
    for (const layer of ['map', 'normal', 'finish', 'heat'] as const) {
      assert.equal(rock[layer].length, ROCK_W * ROCK_H * 4);
      assert.ok(
        rock[layer].every((v, i) => i % 4 !== 3 || v === 255),
        `${rock.name} ${layer} has holes`,
      );
    }
});

test('a rock is the same every time it is made', () => {
  const again = rockPixels(ROCKS[0]);
  for (const layer of ['position', 'map', 'normal', 'finish', 'heat'] as const)
    assert.deepEqual(again[layer], made[0][layer]);
});

test('rocks are drawn about the size they are hit at', () => {
  for (const { name, position } of made) {
    const reach = Array.from({ length: position.length / 3 }, (_, i) =>
      Math.hypot(...position.subarray(i * 3, i * 3 + 3)),
    );
    const average = reach.reduce((a, b) => a + b) / reach.length;
    near(average, 1, 1e-3, name);
    assert.ok(
      Math.min(...reach) > 0.4 && Math.max(...reach) < 1.6,
      `${name} reaches from ${Math.min(...reach)} to ${Math.max(...reach)}`,
    );
  }
});

/** The corners of triangle `i` of a mesh. */
const corners = (position: Float32Array, triangles: number[], i: number) =>
  [0, 1, 2].map((k) => position.subarray(triangles[i + k] * 3, triangles[i + k] * 3 + 3));

/** For each edge of a mesh, how often faces run along it one way less how often the other. */
function edgeWays(position: Float32Array, triangles: number[]): Map<string, number> {
  const edges = new Map<string, number>();
  const key = (p: Float32Array) => Array.from(p, (v) => Math.round(v * 1e4) + 0).join();
  for (let i = 0; i < triangles.length; i += 3) {
    const at = corners(position, triangles, i).map(key);
    for (let k = 0; k < 3; k++) {
      const [a, b] = [at[k], at[(k + 1) % 3]],
        way = a < b ? 1 : -1,
        edge = way > 0 ? `${a} ${b}` : `${b} ${a}`;
      edges.set(edge, (edges.get(edge) ?? 0) + way);
    }
  }
  return edges;
}

/** How nearly the normal map agrees with the mesh on side `f` of the cube, on average: 1 if wholly. */
function agreement(position: Float32Array, normal: ArrayLike<number>, f: number): number {
  let sum = 0,
    count = 0;
  for (let i = (f * ball.fine.length) / 6; i < ((f + 1) * ball.fine.length) / 6; i += 3) {
    const [a, b, c] = corners(position, ball.fine, i);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
      l = Math.hypot(...n);
    const [s, t] = [0, 1].map(
      (k) =>
        (ball.uv[ball.fine[i] * 2 + k] + ball.uv[ball.fine[i + 1] * 2 + k] + ball.uv[ball.fine[i + 2] * 2 + k]) / 3,
    );
    const px = (Math.floor(t * ROCK_H) * ROCK_W + Math.floor(s * ROCK_W)) * 4;
    sum += n.reduce((d, x, k) => d + (x / l) * (normal[px + k] / 127.5 - 1), 0);
    count++;
  }
  return sum / count;
}

/** What the ball holds between this face and its middle: below 0 if the face looks inwards. */
function coneUnder([a, b, c]: Float32Array[]): number {
  return (
    (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
  );
}

test('a rock has no holes: every edge is shared by two faces, which run along it opposite ways', () => {
  for (const { name, position } of made)
    for (const triangles of [ball.fine, ball.coarse, ball.chunk]) {
      const edges = edgeWays(position, triangles);
      assert.equal(edges.size, triangles.length / 2, `${name}: edges`);
      assert.ok(
        [...edges.values()].every((n) => n === 0),
        `${name} has a hole`,
      );
    }
});

test('a rock is lit the way it is shaped: its normal map faces the way its mesh does', () => {
  for (const { name, position, normal } of made)
    for (let f = 0; f < 6; f++) {
      // (Each face of the cube by itself, since only some of them could be laid out wrongly.)
      const agreed = agreement(position, normal, f);
      assert.ok(agreed > 0.8, `${name}, side ${f}: ${agreed}`);
    }
});

test('every mesh faces outwards', () => {
  for (const triangles of [ball.fine, ball.coarse, ball.chunk]) {
    // Every face of a ball looks away from its middle, and together they hold about what a ball does.
    let volume = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      const part = coneUnder(corners(ball.position, triangles, i));
      assert.ok(part > 0, `triangle ${i / 3} is inside out`);
      volume += part;
    }
    const whole = (4 / 3) * Math.PI;
    assert.ok(volume > whole * 0.85 && volume < whole, `${volume}`);
  }
});

test("the plain ball's picture lines up with its mesh: a corner of the ball faces the way its spot in the normal map says", () => {
  const normals = ballNormals();
  for (let i = 0; i < ball.uv.length / 2; i++) {
    const x = Math.round(ball.uv[i * 2] * ROCK_W - 0.5),
      y = Math.round(ball.uv[i * 2 + 1] * ROCK_H - 0.5),
      px = (y * ROCK_W + x) * 4;
    for (let k = 0; k < 3; k++) near(normals[px + k] / 127.5 - 1, ball.position[i * 3 + k], 0.03, `corner ${i}`);
  }
});

test('any roll picks a rock, and a piece gets one of its own kind', () => {
  const picked = new Set(Array.from({ length: 100 }, (_, i) => pickRock(i / 100)));
  assert.equal(picked.size, ROCKS.length);
  for (const { kind } of ROCKS)
    for (const roll of [0, 0.5, 0.999]) assert.equal(ROCKS[pickRock(roll, kind)].kind, kind);
});
