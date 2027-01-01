// Several shapes as one, so that they are drawn in one go.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A box of this length, width and height around the spot (x, y, z), of which what is left out is 0. */
export const box = (
  [length, width, height]: [number, number, number],
  [x = 0, y = 0, z = 0]: number[] = [],
): THREE.BufferGeometry => new THREE.BoxGeometry(length, width, height).translate(x, y, z);

/** What `make` makes for the right side (-1) and for the left (1). */
export const bothSides = <T>(make: (side: number) => T[]): T[] => [-1, 1].flatMap(make);

/** One shape of all these, which are freed. Either all of them have an index or none. */
export function joined(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const one = mergeGeometries([...parts]);
  for (const p of parts) p.dispose();
  return one;
}

/** Add one mesh of all these shapes, with an index or without. */
export function addJoined(
  to: THREE.Object3D,
  material: THREE.Material,
  parts: readonly THREE.BufferGeometry[],
): THREE.Mesh {
  const mesh = new THREE.Mesh(joined(parts.map((p) => (p.index ? p.toNonIndexed() : p))), material);
  to.add(mesh);
  return mesh;
}
