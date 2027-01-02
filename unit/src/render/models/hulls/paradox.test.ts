// The Paradox Box's clockwork (src/render/models/hulls/paradox.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fakeCanvas } from '../../../../support/fakes/canvas.ts';
import { buildShipModel } from '../../../../../src/render/models/models.ts';
import { byId } from '../../../sim/arena.ts';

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
