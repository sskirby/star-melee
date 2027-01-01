// How a model of the gallery stands on its turntable (src/pages/tools/model-turntable.ts).

import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { Model } from '../../../../src/pages/tools/model-catalogue.ts';
import { Turntable } from '../../../../src/pages/tools/model-turntable.ts';

const STILL = { fromAbove: false, turn: 0, yaw: 0, tilt: 0 };

/** A box of this size, whose middle is off by 100. */
const boxOf = (x: number, y: number) => new THREE.Mesh(new THREE.BoxGeometry(x, y, 1).translate(100, 0, 0));

function tableWith(stands: Model['stands'], root: THREE.Object3D, reach?: number) {
  return new Turntable({ stands }, { root, reach, free() {} });
}
/** From where to where the table's model reaches, as it is seen. */
function seen(table: Turntable) {
  const { min, max } = new THREE.Box3().setFromObject(table.obj, true);
  return [min.x, max.x, min.y, max.y].map((n) => Math.round(n * 100) / 100);
}

test('a model that faces the viewer fills its place, with its middle in the middle', () => {
  assert.deepEqual(seen(tableWith('upright', boxOf(40, 20))), [-1, 1, -0.5, 0.5]);
});

test('a model that turns stays within its place with its corners, too', () => {
  const table = tableWith('lying', boxOf(20, 20));
  table.pose({ ...STILL, fromAbove: true, yaw: Math.PI / 4 });
  assert.deepEqual(seen(table), [-1, 1, -1, 1]);
});

test('a model that says how far it reaches is as large as that', () => {
  const root = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2));
  assert.deepEqual(seen(tableWith('flat', root, 2)), [-0.5, 0.5, -0.5, 0.5]);
});

test('what lies is tipped towards the viewer', () => {
  const table = tableWith('lying', boxOf(20, 20));
  table.pose(STILL);
  assert.ok(table.obj.rotation.x < 0);
});

test('from above, nothing is tipped', () => {
  const table = tableWith('lying', boxOf(20, 20));
  table.pose({ ...STILL, fromAbove: true });
  assert.equal(table.obj.rotation.x, 0);
});

test('from above, models stand still, their noses up', () => {
  const table = tableWith('lying', boxOf(20, 10));
  table.pose({ ...STILL, fromAbove: true, turn: 1 });
  const [left, , low] = seen(table);
  assert.ok(low < left);
});

test('a drag turns and tilts what is upright', () => {
  const table = tableWith('upright', boxOf(20, 20));
  table.pose({ ...STILL, yaw: 0.3, tilt: 0.2 });
  assert.deepEqual([table.obj.rotation.x, table.obj.rotation.y], [0.2, 0.3]);
});

test('a drag leaves what is flat as it is', () => {
  const table = tableWith('flat', boxOf(20, 20));
  table.pose({ ...STILL, yaw: 0.3, tilt: 0.2 });
  assert.deepEqual([table.obj.rotation.x, table.obj.rotation.y], [0, 0]);
});
