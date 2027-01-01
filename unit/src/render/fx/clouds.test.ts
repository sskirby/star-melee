// Flak bursts and burning exhaust, each kind drawn as one batch (src/render/fx/clouds.ts). In a fight: integration/render/scene.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import { AdditiveBlending, Color, Group, Mesh, NormalBlending } from 'three';
import type { InstancedBufferAttribute } from 'three';
import { Clouds, type CloudBatch } from '../../../../src/render/fx/clouds.ts';

const RED = new Color('#ff0000');

/** The clouds of a frame in which `draw` is drawn. */
function frame(draw: (clouds: Clouds) => void, clouds = new Clouds(new Group())): Clouds {
  clouds.begin();
  draw(clouds);
  clouds.end();
  return clouds;
}
/** The clouds of a frame with fire at these places. */
const fires = (places: [number, number][], clouds?: Clouds): Clouds =>
  frame((c) => places.forEach(([x, y], id) => c.fire({ x, y, radius: 10, id }, RED, 0.5, 0.2)), clouds);
const row = (n: number) => Array.from({ length: n }, (_, i): [number, number] => [i * 10, 0]);
const drawn = ({ mesh }: CloudBatch) => (mesh?.visible ? mesh.geometry.instanceCount : 0);
type Numbers = 'place' | 'moment' | 'look';
/** What the shader is told of cloud `i`, to three decimals. */
const told = ({ mesh }: CloudBatch, name: Numbers, i = 0) => {
  const a = mesh!.geometry.attributes[name];
  return [a.getX(i), a.getY(i), a.getZ(i), a.getW(i)].map((n) => Math.round(n * 1000) / 1000);
};
/** One flak burst of radius 10 at (3, 4), blue, this far through a life of 2 seconds. */
const flak = (life: number, id = 2): Clouds =>
  frame((c) => c.flak({ x: 3, y: 4, radius: 10, id }, new Color(0, 0.25, 1), life * 2, life));

test('a hundred fires are one mesh', () => {
  const clouds = fires(row(100));
  assert.equal(drawn(clouds.flames), 100);
  assert.equal(clouds.flames.root.children.filter((o) => o instanceof Mesh).length, 1);
});

test('a hundred flak bursts are two meshes: their smoke and their flash', () => {
  const clouds = frame((c) => {
    for (let id = 0; id < 100; id++) c.flak({ x: id, y: 0, radius: 10, id }, RED, 0.5, 0.2);
  });
  assert.deepEqual([drawn(clouds.smoke), drawn(clouds.flash)], [100, 100]);
  assert.equal(clouds.smoke.root.children.length, 2);
});

test('clouds keep their places when more come than there was room for', () => {
  const clouds = fires(row(3));
  fires(row(200), clouds);
  assert.deepEqual(
    [0, 63, 64, 199].map((i) => told(clouds.flames, 'place', i).slice(0, 2)),
    [
      [0, 0],
      [630, 0],
      [640, 0],
      [1990, 0],
    ],
  );
});

test('a cloud past the room there was is as bright and as coloured as the first', () => {
  const { flames } = fires(row(98)); // (the 98th has the first one's part of the noise again)
  assert.deepEqual(told(flames, 'moment', 97), told(flames, 'moment'));
  assert.deepEqual(told(flames, 'look', 97), told(flames, 'look'));
});

test('a shape that grows is freed, or three.js draws only as many as before', () => {
  const clouds = fires(row(3));
  let freed = 0;
  clouds.flames.mesh!.geometry.addEventListener('dispose', () => {
    freed++;
  });
  fires(row(200), clouds);
  assert.equal(freed, 1);
});

test("all of a frame's clouds are sent to the GPU", () => {
  const clouds = fires(row(3)),
    sent = () =>
      (['place', 'moment', 'look'] as const).map(
        (name) => clouds.flames.mesh!.geometry.attributes[name] as InstancedBufferAttribute,
      ),
    was = sent().map((a) => a.version);
  fires(row(5), clouds);
  assert.deepEqual(
    sent().map((a, i) => [a.version - was[i], a.updateRanges]),
    [1, 1, 1].map((n) => [n, [{ start: 0, count: 20 }]]),
  );
});

test('a flak burst is a quarter wider than it hurts, and turned its own way', () => {
  const { smoke, flash } = flak(0.5);
  assert.deepEqual(
    [told(smoke, 'place'), told(flash, 'place')],
    [
      [3, 4, 12.5, 0.96],
      [3, 4, 12.5, 0.96],
    ],
  );
});

test('a cloud has its own colour, and its own part of the noise', () => {
  assert.deepEqual(told(flak(0.5).smoke, 'look'), [0, 0.25, 1, 3.42]);
});

// Its age, how much of it is left to see, how far it has spread and how hot it is.
for (const [when, life, moment] of [
  ['bursts hot and small', 0, [0, 1, 0.45, 1]],
  ['has spread and cooled halfway', 0.5, [1, 1, 1, 0]],
  ['is gone at its end', 1, [2, 0, 1, 0]],
] as const)
  test(`a flak burst ${when}`, () => {
    assert.deepEqual(told(flak(life).flash, 'moment'), moment);
  });

for (const [when, life, moment] of [
  ['starts hot', 0, [0, 0.75, 1, 1]],
  ['cools before it fades', 0.4, [0.8, 0.75, 1, 0]],
  ['is gone at its end', 1, [2, 0, 1, 0]],
] as const)
  test(`a fire ${when}`, () => {
    const clouds = frame((c) => c.fire({ x: 0, y: 0, radius: 10, id: 1 }, RED, life * 2, life));
    assert.deepEqual(told(clouds.flames, 'moment'), moment);
  });

test('flak smoke dims what is behind it, and its flash adds light over it', () => {
  const { smoke, flash } = flak(0.5);
  assert.deepEqual([smoke.mesh!.material.blending, flash.mesh!.material.blending], [NormalBlending, AdditiveBlending]);
  assert.ok(smoke.mesh!.renderOrder < 0 && flash.mesh!.renderOrder > 0);
});

test('fire goes over the glass of a ship, whichever of the two is newer', () => {
  assert.ok(fires(row(1)).flames.mesh!.position.z > 0);
});

test('a batch is gone from the picture once its last cloud is', () => {
  const clouds = fires(row(3));
  fires([], clouds);
  assert.equal(drawn(clouds.flames), 0);
});

test('a batch comes back with the next cloud', () => {
  const clouds = fires(row(3));
  fires([], clouds);
  fires(row(1), clouds);
  assert.equal(drawn(clouds.flames), 1);
});

test('the bounds of a batch hold all of its clouds, and little more', () => {
  const { center, radius } = fires([
    [-1000, 200],
    [-400, 200],
  ]).flames.mesh!.geometry.boundingSphere!;
  assert.deepEqual([center.x, center.y], [-700, 200]);
  assert.ok(radius > 317 && radius < 330, `${radius}`); // 300 to the middle of each, and 17 that a fire of 10 reaches
});

test('nothing is made until the first cloud', () => {
  assert.equal(fires([]).flames.root.children.length, 0);
});
