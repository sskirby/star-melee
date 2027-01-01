// Procedural textures: a planet's cube maps, the sky's nebulas and
// galaxies, and soft particle sprites. Planet and sky textures are made at the
// start of each match, from that match's theme (src/sim/world/theme.ts). Their pixels
// come from src/render/textures/planetgen.ts and src/render/textures/skygen.ts, made in Web Workers
// (src/render/textures/texture-jobs.ts), so they arrive a moment later, as promises.

import * as THREE from 'three';
import { PLANET_FACES } from './planetgen.ts';
import { SKY_H, SKY_W, type GalaxySpec, type SkySpec } from './skygen.ts';
import { runBands, runJob, runWhileWanted } from './texture-jobs.ts';
import type { Theme } from '../../sim/world/theme.ts';

export { makeNoise, type Noise } from './texgen.ts';

/** A canvas's 2D context (which a canvas always has). */
export function context2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas context');
  return ctx;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------- planet

/** A planet's cube maps (see PlanetPixels in src/render/textures/planetgen.ts for what they hold). */
export interface PlanetTextures {
  surface: THREE.CubeTexture;
  relief: THREE.CubeTexture;
  clouds: THREE.CubeTexture | null;
}

/** A cube map from the pixels of its six faces. */
function cubeTexture(
  faces: Uint8ClampedArray[],
  size: number,
  format: THREE.PixelFormat,
  colorSpace: THREE.ColorSpace,
): THREE.CubeTexture {
  const t = new THREE.CubeTexture(
    faces.map((px) => {
      const face = new THREE.DataTexture(new Uint8Array(px.buffer as ArrayBuffer), size, size, format);
      face.colorSpace = colorSpace;
      return face;
    }),
  );
  t.format = format;
  t.colorSpace = colorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * A planet's textures, its faces shared out among the workers, `size` pixels along each. They are all asked for at once,
 * or, given `wanted`, a few at a time while it says so: null once it doesn't.
 */
export async function planetTextures(
  p: Theme['centralBody'],
  size: number,
  wanted?: () => boolean,
): Promise<PlanetTextures | null> {
  const { look, colors, clouds, land, iceCaps, seed } = p,
    spec = { look, colors, clouds, land, iceCaps };
  const job = (face: number) => ({ kind: 'planet', spec, seed, face, size }) as const;
  const faces = await (wanted
    ? runWhileWanted(PLANET_FACES, job, wanted)
    : Promise.all(Array.from({ length: PLANET_FACES }, (_, face) => runJob(job(face)))));
  if (!faces) return null;
  return {
    surface: cubeTexture(
      faces.map((f) => f.surface),
      size,
      THREE.RGBAFormat,
      THREE.SRGBColorSpace,
    ),
    relief: cubeTexture(
      faces.map((f) => f.relief),
      size,
      THREE.RGBAFormat,
      THREE.NoColorSpace,
    ),
    clouds:
      faces[0].clouds &&
      cubeTexture(
        faces.map((f) => f.clouds!),
        size,
        THREE.RedFormat,
        THREE.NoColorSpace,
      ),
  };
}

// ---------------------------------------------------------------- space

/** RGBA pixels (bottom row first) as a texture that keeps their colours where alpha is 0, which a canvas would lose. */
function rawTexture(data: Uint8ClampedArray, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(data.buffer as ArrayBuffer), w, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The painting of nebulas that fills the sky (see skyPixels in src/render/textures/skygen.ts for how to blend it). */
export async function skyTexture(sky: SkySpec): Promise<THREE.DataTexture> {
  const all = new Uint8ClampedArray(SKY_W * SKY_H * 4);
  let at = 0;
  for (const part of await runBands(SKY_H, (y0, y1) => ({ kind: 'sky', sky, y0, y1 }))) {
    all.set(part, at);
    at += part.length;
  }
  return rawTexture(all, SKY_W, SKY_H);
}

/** A distant galaxy on black, for additive blending. */
export async function galaxyTexture(galaxy: GalaxySpec): Promise<THREE.DataTexture> {
  const t = rawTexture(await runJob({ kind: 'galaxy', galaxy }), galaxy.size, galaxy.size);
  // Most are drawn smaller than they are made.
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Soft round glow used for particles. */
export function glowSprite(size = 64): THREE.CanvasTexture {
  const c = canvas(size, size);
  const ctx = context2d(c);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, false);
}
