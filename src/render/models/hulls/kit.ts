// What a hull builder is, and small helpers the hulls share.
//
// A builder gets the ship's `model` block `m` (colors) and the toolkit `k`
// (materials, shapes, lights, greebles: see toolkit() in models.ts), builds the
// ship at unit size pointing along +X with +Z up, and returns
// { group, engines, update? }. `engines` are [x, y, z, radius] nozzle exits (the
// flames start there); the optional `update(time, ship)` animates moving parts
// and can show what the ship is doing (the transforming fighter unfolds).

import * as THREE from 'three';
import type { Toolkit, XYZ } from '../models.ts';
import type { Color } from '../../../config/types.ts';

export type { Engine, Hull, HullBuilder, Toolkit, XYZ } from '../models.ts';
export { makeNoise } from '../../textures/textures.ts';
export { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const PI = Math.PI;
/** Navigation light colour: red to port (left, +y), green to starboard. */
export const NAV = (side: number) => (side > 0 ? '#ff3030' : '#30ff60');

/** A thin glowing tube through points: seams, veins, circuit lines. */
export function line(k: Toolkit, g: THREE.Object3D, pts: THREE.Vector3[], r: number, color: Color, k2 = 1.6) {
  return k.mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 8), r, 5),
    k.glow(color, k2),
    [0, 0, 0],
    g,
  );
}

/** A gun barrel along +X (rotated by `angle` in the plane) starting at [x, y, z]. */
export function barrel(k: Toolkit, g: THREE.Object3D, [x, y, z]: XYZ, len: number, r: number, angle = 0) {
  const b = k.mesh(
    new THREE.CylinderGeometry(r, r * 1.15, len, 8),
    k.dark(),
    [x + (Math.cos(angle) * len) / 2, y + (Math.sin(angle) * len) / 2, z],
    g,
  );
  b.rotation.z = angle - PI / 2;
  return b;
}
