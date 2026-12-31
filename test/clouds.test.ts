// Flak bursts and burning exhaust, each kind drawn as one batch (src/fx/clouds.ts). In a fight: test/scene.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color, Group, Mesh } from 'three';
import { Clouds, type CloudBatch } from '../src/fx/clouds.ts';

const RED = new Color('#ff0000');

/** The clouds of a frame with fire at these places. */
function fires(places: [number, number][], clouds = new Clouds(new Group())): Clouds {
  clouds.begin();
  places.forEach(([x, y], id) => clouds.fire(x, y, 10, RED, id, 0.5, 0.2));
  clouds.end();
  return clouds;
}
const row = (n: number) => Array.from({ length: n }, (_, i): [number, number] => [i * 10, 0]);
const drawn = ({ mesh }: CloudBatch) => mesh?.visible ? mesh.geometry.instanceCount : 0;
const placeOf = ({ mesh }: CloudBatch, i: number) => { const { place } = mesh!.geometry.attributes; return [place.getX(i), place.getY(i)]; };

test('a hundred fires are one mesh', () => {
  const clouds = fires(row(100));
  assert.equal(drawn(clouds.flames), 100);
  assert.equal(clouds.flames.root.children.filter((o) => o instanceof Mesh).length, 1);
});

test('a hundred flak bursts are two meshes: their smoke and their flash', () => {
  const clouds = new Clouds(new Group());
  clouds.begin();
  for (let id = 0; id < 100; id++) clouds.flak(id, 0, 10, RED, id, 0.5, 0.2);
  clouds.end();
  assert.deepEqual([drawn(clouds.smoke), drawn(clouds.flash)], [100, 100]);
  assert.equal(clouds.smoke.root.children.length, 2);
});

test('clouds keep their places when more come than there was room for', () => {
  const clouds = fires(row(3));
  fires(row(200), clouds);
  assert.deepEqual([0, 63, 64, 199].map((i) => placeOf(clouds.flames, i)), [[0, 0], [630, 0], [640, 0], [1990, 0]]);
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
  const { center, radius } = fires([[-1000, 0], [-400, 0]]).flames.mesh!.geometry.boundingSphere!;
  assert.equal(center.x, -700);
  assert.ok(radius > 317 && radius < 330, `${radius}`); // 300 to the middle of each, and 17 that a fire of 10 reaches
});

test('nothing is made until the first cloud', () => {
  assert.equal(fires([]).flames.root.children.length, 0);
});
