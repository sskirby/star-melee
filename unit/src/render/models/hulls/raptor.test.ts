// The Kharr Raptor's hull (src/render/models/hulls/raptor.ts).
import '../../../../support/chance.ts';
import '../../../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fakeCanvas } from '../../../../support/fakes/canvas.ts';
import { buildHull } from '../../../../../src/render/models/models.ts';
import { byId } from '../../../sim/arena.ts';

fakeCanvas();

test('its wings reach equally far to both sides', () => {
  const { min, max } = new THREE.Box3().setFromObject(buildHull(byId('kharr_raptor')).group);
  assert.ok(max.y > 0.9);
  assert.ok(Math.abs(max.y + min.y) < 0.01, `${max.y} to port, ${-min.y} to starboard`);
});
