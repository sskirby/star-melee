// What a ship comes apart into (src/render/explosions.ts). Each ship's own wreckage: unit/src/render/models/models.test.ts.
import '../../support/chance.ts';
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Explosions } from '../../../src/render/explosions.ts';
import { Ground } from '../../../src/render/fx/ground.ts';
import { Arena } from '../../../src/sim/space/arena.ts';
import { fakeCanvas } from '../../support/fakes/canvas.ts';
import { game } from '../sim/arena.ts';

fakeCanvas();

/** The pieces that `body` comes apart into: its own parts first, then the shards. */
function wreckageOf(body: THREE.Object3D): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] {
  const ground = new Ground(new Arena(4800, 2700), game.centralBody),
    explosions = new Explosions(new THREE.Group(), game, () => {}, ground);
  explosions.breakApart(body, { x: 0, y: 0 }, 40, { vx: 0, vy: 0 });
  return explosions.debris.map((d) => d.obj as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>);
}

/** Where the corners of a mesh are, rounded. */
function cornersOf(mesh: THREE.Mesh): string[] {
  (mesh.parent ?? mesh).updateMatrixWorld(true);
  const p = mesh.geometry.attributes.position;
  return Array.from({ length: p.count }, (_, i) =>
    new THREE.Vector3()
      .fromBufferAttribute(p, i)
      .applyMatrix4(mesh.matrixWorld)
      .toArray()
      .map((n) => Math.round(n * 1000))
      .join(),
  );
}

test('a part that is sheared and turned flies off from where it was, in its own shape', () => {
  const swept = new THREE.Group(),
    wing = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 0.2), new THREE.MeshStandardMaterial());
  swept.matrixAutoUpdate = false;
  swept.matrix.makeShear(0, 0, 0.4, 0, 0, 0);
  wing.position.set(1, 3, 0);
  wing.rotation.set(0.3, 0, 0.5);
  swept.add(wing);
  const before = cornersOf(wing);
  assert.deepEqual(cornersOf(wreckageOf(swept)[0]), before);
});

test('shards of a hull whose corners are painted have its paint', () => {
  const geometry = new THREE.BoxGeometry(),
    gold = new THREE.Color('#e0b260');
  const paint = Array.from({ length: geometry.attributes.position.count }, () => gold.toArray()).flat();
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3));
  const [, shard] = wreckageOf(
    new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 'white', vertexColors: true })),
  );
  assert.equal(shard.material.color.getHexString(), gold.getHexString());
});
