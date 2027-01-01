// Turning a hull built out of hundreds of small parts into a few meshes. A
// draw call costs the browser about the same for a rivet as for a whole deck,
// so detail is only cheap once every part that looks alike and never moves
// against its neighbours is one mesh.
//
// The parts themselves are kept to one side (`partsOf`), so an exploding ship
// still flies apart into them (src/render/explosions.ts).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** One part of a merged mesh: its own shape, and where it sits in that mesh. */
export interface HullPart {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

/** (Not in userData, which three.js copies through JSON whenever it clones an object.) */
const parts = new WeakMap<THREE.Object3D, HullPart[]>();

/** What a mesh made by `mergeHull` was made from (nothing, for any other mesh). */
export const partsOf = (mesh: THREE.Object3D): HullPart[] | undefined => parts.get(mesh);

/** Mark an object the hull's `update` moves, turns, scales or hides: it stays its own, and only what is inside it is merged together. (Set `userData.steady` on one that hardly moves, so that limpets sit on it: src/render/views/hull-seats.ts.) */
export function markMoving<T extends THREE.Object3D>(o: T): T {
  o.userData.moving = true;
  return o;
}

/** Mark a material the hull's `update` changes (a pulsing light): it is never swapped for another that starts out the same. */
export function markLive<T extends THREE.Material>(m: T): T {
  m.userData.live = true;
  return m;
}

const looks = new WeakMap<THREE.Material, string>();
/** The same for two materials that draw alike, so their meshes can be one. */
function lookOf(m: THREE.Material): string {
  if (m.userData.live || Object.hasOwn(m, 'onBeforeCompile')) return m.uuid; // (a shader of its own can't be compared)
  const known = looks.get(m);
  if (known) return known;
  const out: string[] = [m.type];
  for (const [key, v] of Object.entries(m)) {
    if (key === 'uuid' || key === 'name' || key === 'version' || key === 'userData') continue;
    if (v instanceof THREE.Texture) out.push(`${key}:${v.uuid}`);
    else if (v instanceof THREE.Color) out.push(`${key}:${v.r},${v.g},${v.b}`);
    else if (v instanceof THREE.Vector2) out.push(`${key}:${v.x},${v.y}`);
    else if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out.push(`${key}:${v}`);
  }
  const look = out.join(';');
  looks.set(m, look);
  return look;
}

/** A copy of `geometry` placed by `matrix`, with just the attributes `names` and always an index, ready to be joined to others. */
function placed(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, names: string[]): THREE.BufferGeometry {
  const count = geometry.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const from = geometry.attributes[name] as THREE.BufferAttribute | undefined;
    const size = from?.itemSize ?? (name === 'uv' ? 2 : 3);
    // (A part without colours of its own among parts that have them is white, which leaves the material's colour as it is.)
    const array = from ? new Float32Array(from.array) : new Float32Array(count * size).fill(name === 'color' ? 1 : 0);
    out.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  const index = geometry.index
    ? Uint32Array.from(geometry.index.array)
    : Uint32Array.from({ length: count }, (_, i) => i);
  // A mirrored shape is inside out until its faces are turned round.
  if (matrix.determinant() < 0)
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  out.setIndex(new THREE.BufferAttribute(index, 1));
  return out.applyMatrix4(matrix);
}

interface Batch {
  material: THREE.Material;
  meshes: { mesh: THREE.Mesh; matrix: THREE.Matrix4 }[];
}

/**
 * Join the meshes under `root` that look alike and keep still, in place. What
 * is marked with `markMoving` stays where it is, and what is inside it is
 * joined separately so that it still moves as one.
 */
export function mergeHull(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const movers: THREE.Object3D[] = [];
  const batches = new Map<string, Batch>();
  /** Take what keeps still under `parent` into the batches, leaving only movers and the empty groups that hold them. */
  const take = (parent: THREE.Object3D): void => {
    for (const o of [...parent.children]) {
      if (o.userData.moving) {
        movers.push(o);
        continue;
      }
      take(o);
      if (o instanceof THREE.Mesh && !Array.isArray(o.material)) {
        const look = `${lookOf(o.material)};${o.renderOrder}`;
        let batch = batches.get(look);
        if (!batch) batches.set(look, (batch = { material: o.material, meshes: [] }));
        batch.meshes.push({ mesh: o, matrix: new THREE.Matrix4().multiplyMatrices(toRoot, o.matrixWorld) });
      } else if (!(o instanceof THREE.Group)) continue; // (nothing this knows how to join: leave it be)
      parent.remove(o);
      if (o.children.length) {
        const holder = new THREE.Group();
        holder.applyMatrix4(o.matrix);
        holder.add(...o.children);
        parent.add(holder);
      }
    }
  };
  take(root);
  for (const { material, meshes } of batches.values()) {
    const names = new Set(meshes.flatMap(({ mesh }) => Object.keys(mesh.geometry.attributes)));
    const wanted = ['position', 'normal', 'uv', 'color'].filter((n) => names.has(n));
    const merged = new THREE.Mesh(
      mergeGeometries(meshes.map(({ mesh, matrix }) => placed(mesh.geometry, matrix, wanted))),
      material,
    );
    merged.renderOrder = meshes[0].mesh.renderOrder;
    parts.set(
      merged,
      meshes.map(({ mesh, matrix }) => ({ geometry: mesh.geometry, matrix })),
    );
    root.add(merged);
  }
  for (const mover of movers) mergeHull(mover);
}
