// How a singularity is drawn (src/render/fx/fields.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type * as THREE from 'three';
import { wellView } from '../../../../src/render/fx/fields.ts';
import { WellView } from '../../../../src/render/views/fields.ts';
import type { ViewHost } from '../../../../src/render/views/view.ts';
import { open, scene } from '../../sim/singularity.set-up.ts';

test('the hole is drawn as big as it is, also while it opens and collapses', () => {
  const core = 40,
    view = wellView('#8a5cff', 420, core),
    [, disc] = view.obj.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  for (const life of [0.01, 0.5, 0.99]) {
    view.update(1, life);
    assert.ok(Math.abs(disc.material.uniforms.horizon.value * view.obj.scale.x - core) < 1e-9, `${life}`);
  }
});

test("the view draws a mod's singularity at its own size", () => {
  const well = { ...open(scene().w, scene().t, 0, 0), r: 40 };
  const view = new WellView({ root: { add() {} } } as unknown as ViewHost, well);
  view.field.update(1, 0.5);
  const [, disc] = view.obj.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  assert.ok(Math.abs(disc.material.uniforms.horizon.value * view.obj.scale.x - 40) < 1e-9);
});
