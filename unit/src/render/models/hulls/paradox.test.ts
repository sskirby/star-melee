// The Paradox Box's clockwork (src/render/models/hulls/paradox.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fakeCanvas } from '../../../../support/fakes/canvas.ts';
import { meshedWith } from '../../../../../src/render/models/hulls/paradox.ts';
import { buildShipModel } from '../../../../../src/render/models/models.ts';
import { byId } from '../../../sim/arena.ts';
import { FULL_TURN } from '../../../../../src/maths/angles.ts';

fakeCanvas();

/** The hands on top of the box, which are the only unlit things there that turn. */
function handsOnTop() {
  const box = buildShipModel(byId('paradox_box'));
  const hands = box.moving.filter((o) => {
    const [mesh] = o.children;
    return mesh instanceof THREE.Mesh && mesh.material.vertexColors && mesh.material instanceof THREE.MeshBasicMaterial;
  });
  const [hour, minute] = hands.slice(0, 2);
  const turnedIn = (seconds: number) => {
    box.update(0);
    const before = [hour.rotation.z, minute.rotation.z];
    box.update(seconds);
    return [hour.rotation.z - before[0], minute.rotation.z - before[1]];
  };
  return { turnedIn };
}

test('the clock hands on the Paradox Box go round clockwise', () => {
  const [hour, minute] = handsOnTop().turnedIn(1);
  assert.ok(hour < 0 && minute < 0);
});

test('the minute hand goes round twelve times as fast as the hour hand', () => {
  const [hour, minute] = handsOnTop().turnedIn(1);
  assert.ok(Math.abs(minute / hour - 12) < 1e-6);
});

test('there is clockwork on all sides of the Paradox Box but the one beneath', () => {
  const { root, moving } = buildShipModel(byId('paradox_box'));
  root.updateMatrixWorld(true);
  // Each side's cage, like all that turns there, turns about the way that the side faces.
  const ways = moving.map((o) => new THREE.Vector3(0, 0, 1).transformDirection(o.parent!.matrixWorld).round());
  const facing = (x: number, y: number, z: number) => ways.some((w) => w.equals(new THREE.Vector3(x, y, z)));
  assert.ok(facing(0, 0, 1) && facing(0, 1, 0) && facing(0, -1, 0) && facing(1, 0, 0) && facing(-1, 0, 0));
});

/** A wheel of 20 teeth, turned a little, and one of 30 that is set against it in the direction 0.8. */
function pair() {
  const wheel = { x: 0.1, y: 0, teeth: 20, turned: 0.3, rate: 1 };
  return { wheel, next: meshedWith(wheel, 30, 0.8) };
}

test('wheels that mesh turn opposite ways, tooth by tooth', () => {
  const { wheel, next } = pair();
  assert.ok(Math.abs(next.rate * next.teeth + wheel.rate * wheel.teeth) < 1e-9);
});

test('where two wheels meet, a tooth of one is in a gap of the other', () => {
  const { wheel, next } = pair();
  /** How far past the middle of a tooth a wheel's edge is in this direction, in teeth. */
  const phase = (w: typeof wheel, towards: number) => ((towards - w.turned) * w.teeth) / FULL_TURN;
  const apart = phase(wheel, 0.8) + phase(next, 0.8 + Math.PI);
  assert.ok(Math.abs(apart - Math.floor(apart) - 0.5) < 1e-6, `${apart}`);
});

test('under its painted tones the metal of the Paradox Box is gold, as its shards are not painted', () => {
  const box = byId('paradox_box'),
    metals = new Set<string>();
  buildShipModel(box).body.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.vertexColors)
      metals.add(`#${o.material.color.getHexString()}`);
  });
  assert.deepEqual([...metals], [box.model.color]);
});
