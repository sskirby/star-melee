// A stand-in for what the renderer gives its effects (FxHost), for tests of them.
import * as THREE from 'three';
import type { FxHost } from '../../../../../src/render/fx/beams.ts';

/** Nothing has a hull, sparks go nowhere and there is no arena, unless `more` says otherwise. */
export const standInHost = (more: Partial<FxHost> = {}): FxHost => ({
  root: new THREE.Object3D(),
  sprite: new THREE.Texture(),
  rng: () => 0.5,
  particles: () => {},
  arena: null as never,
  toHull: (_on, _x, _y, _angle, length) => length,
  ...more,
});
