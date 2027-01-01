// Where a beam meets a hull as drawn (src/render/fx/hull-line.ts), on simple shapes. Real ships: integration/render/shots.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { hullAlong } from '../../../../src/render/fx/hull-line.ts';

const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-3, `${a}, not ${b}`);

/** A box 20 long (x), 40 wide (y) and 10 high, in a thing at (300, 100) that a beam is fired at from its left. */
function boxed(material: THREE.Material = new THREE.MeshStandardMaterial()) {
  const obj = new THREE.Group(),
    box = new THREE.Mesh(new THREE.BoxGeometry(20, 40, 10), material);
  obj.position.set(300, 100, 0);
  obj.add(box);
  return { obj, box, from: (x: number, y: number, angle = 0) => hullAlong(obj, obj, x, y, angle) };
}

test('a beam meets the near side of a hull, as it is turned, moved and sized now', () => {
  const { obj, box, from } = boxed();
  near(from(-100, 0), 90);
  near(from(0, 100, -Math.PI / 2), 80);
  near(from(0, 0), 0); // from inside it
  obj.rotation.z = Math.PI / 2;
  near(from(-100, 0), 80);
  obj.rotation.z = 0;
  box.position.x = -5;
  near(from(-100, 0), 85);
  box.scale.x = 2;
  near(from(-100, 0), 75);
  box.scale.x = 1;
  box.position.x = 0;
  box.rotation.y = Math.PI / 2; // on its end: only 10 long from above
  near(from(-100, 0), 95);
  box.rotation.set(Math.PI / 2, 0, 0); // rolled on its side: only 10 wide
  near(from(0, 100, -Math.PI / 2), 95);
});

test('a slanted side is met where the beam crosses it, and a shape without an index works too', () => {
  const wedge = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute([0, 30, 0, -20, -30, 0, 20, -30, 0], 3),
  );
  const obj = new THREE.Mesh(wedge, new THREE.MeshStandardMaterial());
  near(hullAlong(obj, obj, -100, 0, 0), 90);
  near(hullAlong(obj, obj, -100, 15, 0), 95);
});

test('a beam that passes a hull by ends level with the closest part of it', () => {
  const { obj, from } = boxed();
  obj.rotation.z = Math.PI / 4;
  near(from(-100, 50), 100 - 10 / Math.SQRT2);
  obj.rotation.z = 0;
  assert.equal(from(100, 0), null, 'it is behind');
});

test('flames, glows, effects and hidden parts are not hull, but a hull that shimmers out of view is', () => {
  assert.equal(boxed(new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending })).from(-100, 0), null);
  assert.equal(boxed(new THREE.ShaderMaterial()).from(-100, 0), null);
  const { obj, box, from } = boxed();
  obj.visible = false;
  near(from(-100, 0), 90);
  box.visible = false;
  assert.equal(from(-100, 0), null);
});
