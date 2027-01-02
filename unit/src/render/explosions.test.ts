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

/** `body` blown up: its own parts come first in the debris, then the shards. */
function blownUp(body: THREE.Object3D): Explosions {
  const ground = new Ground(new Arena(4800, 2700), game.centralBody),
    explosions = new Explosions(new THREE.Group(), game, () => {}, ground);
  explosions.breakApart(body, { x: 0, y: 0 }, 40, { vx: 0, vy: 0 });
  return explosions;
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

/** A wing that is turned inside a group that is sheared. */
function sweptWing() {
  const swept = new THREE.Group(),
    wing = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 0.2), new THREE.MeshStandardMaterial());
  swept.matrixAutoUpdate = false;
  swept.matrix.makeShear(0, 0, 0.4, 0, 0, 0);
  wing.position.set(1, 3, 0);
  wing.rotation.set(0.3, 0, 0.5);
  swept.add(wing);
  return { swept, wing };
}

test('a part that is sheared and turned flies off from where it was, in its own shape', () => {
  const { swept, wing } = sweptWing(),
    before = cornersOf(wing);
  assert.deepEqual(cornersOf(blownUp(swept).debris[0].obj), before);
});

test('the shape made for a sheared part is freed with the wreckage, and that of the ship is kept', () => {
  const { swept, wing } = sweptWing(),
    explosions = blownUp(swept),
    freed: string[] = [];
  explosions.debris[0].obj.geometry.addEventListener('dispose', () => freed.push('the piece'));
  wing.geometry.addEventListener('dispose', () => freed.push('the ship'));
  explosions.clear();
  assert.deepEqual(freed, ['the piece']);
});
