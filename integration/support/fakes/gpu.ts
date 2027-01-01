// A stand-in for the GPU, for the real Renderer (src/render/render.ts) under plain Node: only what making a Renderer,
// resizing it, handing it on and keeping its scene up to date ask for. It draws nothing and compiles no shader.
import * as THREE from 'three';
import type { Gpu } from '../../../src/render/render.ts';

export function fakeGpu(): Gpu {
  let ratio = 1;
  const gl = {
    getContext: () => ({ isContextLost: () => false }),
    setClearColor() {},
    setSize() {},
    dispose() {},
    initTexture() {},
    getPixelRatio: () => ratio,
    setPixelRatio(to: number) {
      ratio = to;
    },
    domElement: { width: 1280, height: 720 },
    getViewport() {},
    setViewport() {},
    getSize: (size: THREE.Vector2) => size.set(window.innerWidth, window.innerHeight),
    info: { programs: [] },
    properties: { get: () => ({}) }, // what three.js keeps on a material it has drawn
  };
  return { gl: gl as unknown as THREE.WebGLRenderer, environment: new THREE.Texture() }; // (made on the GPU, if there is none)
}
