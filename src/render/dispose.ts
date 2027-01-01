// Freeing what things in the arena hold on the GPU once they are gone, without
// freeing what other things still use.

import * as THREE from 'three';

/**
 * Mark a geometry or material that outlives any one thing (a shared shape, a
 * cached material, a cached prop's parts), so `freeTree` leaves it alone.
 */
export function markShared<T extends THREE.BufferGeometry | THREE.Material>(res: T): T {
  res.userData.shared = true;
  return res;
}

let renderer: THREE.WebGLRenderer | null = null;
/** The shaders (three.js program keys) a kept material holds on to: see `keepShadersOf`. */
const keptShaders = new Set<string>();
/** The kept materials, which stay however often they are freed (one can be on many meshes). */
const kept = new Set<THREE.Material>();

/**
 * Tell `freeMaterial` which renderer draws the arena. When three.js frees
 * the last material drawn with a shader it throws the compiled shader away,
 * and the next match or effect compiles it again: a hitch. So the first
 * material freed for each shader is kept instead, which keeps the shader.
 * Free every material with `freeMaterial`, never `dispose()`, or the shader
 * can still go.
 */
export function keepShadersOf(gl: THREE.WebGLRenderer): void {
  if (renderer === gl) return;
  renderer = gl;
  forgetKept();
}

/** The GPU was reset, and every shader went with it: keep the first material freed for each one again. */
export function forgetKept(): void {
  keptShaders.clear();
  kept.clear();
}

/**
 * Whether to keep this material rather than free it, because it is the first
 * one freed for a shader it was drawn with (a material can be drawn with more
 * than one, as lights or settings change).
 */
function keeps(m: THREE.Material): boolean {
  if (!renderer) return false;
  if (kept.has(m)) return true;
  const programs = (renderer.properties.get(m) as { programs?: Map<string, unknown> }).programs;
  let keep = false;
  for (const key of programs?.keys() ?? []) {
    if (keptShaders.has(key)) continue;
    keptShaders.add(key);
    keep = true;
  }
  if (keep) kept.add(m);
  return keep;
}

/**
 * Free the geometry and materials under `obj` that belong to it alone: what
 * `markShared` marked stays, and so does one material per shader (see
 * `keepShadersOf`). Textures stay too: the only ones on things in the arena
 * are the shared surface textures (plating, skins). `pictures` frees them too,
 * for what is drawn with pictures of its own (the sky); one behind a
 * shader's uniform still stays.
 *
 * three.js copies `userData` when it clones a geometry or material, so a
 * clone of a shared one is marked too: clear the mark on a copy that is the
 * thing's own.
 */
export function freeTree(obj: THREE.Object3D, { pictures = false } = {}): void {
  obj.traverse((node) => {
    const o = node as Partial<THREE.Mesh>;
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.userData.shared) continue;
      if (pictures) freePictures(m);
      freeMaterial(m);
    }
  });
}

/** Free a material's picture, and let go of it, since the material itself may be kept for its shader. */
function freePictures(m: THREE.Material & { map?: THREE.Texture | null }): void {
  if (m.map) {
    m.map.dispose();
    m.map = null;
  }
}

/** Free a material, unless it is the one kept for its shader (see `keepShadersOf`). */
export function freeMaterial(m: THREE.Material): void {
  if (!keeps(m)) m.dispose();
}
