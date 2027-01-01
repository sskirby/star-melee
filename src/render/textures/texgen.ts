// The texture jobs that Web Workers do (src/render/textures/texture-worker.ts), several at once
// and off the main thread, so making a match's sky never freezes the page, and
// the noise most of them are made with. The pixel maths itself is in the *gen.ts
// files and src/render/textures/plating.ts: plain numbers in, pixel arrays out, with no DOM or WebGL.
// src/render/textures/textures.ts turns the pixels into three.js textures.

import { makeRng } from '../../maths/util.ts';
import { galaxyPixels, skyPixels, type GalaxySpec, type SkySpec } from './skygen.ts';
import { skinPixels, type SkinKind, type SkinPixels } from './surfacegen.ts';
import { platingPixels, type PlatingKind, type PlatingPixels } from './plating.ts';
import { rockPixels, type RockPixels, type RockSpec } from './rockgen.ts';
import { puffPixels } from './puffgen.ts';
import { planetPixels, type PlanetPixels, type PlanetSpec } from './planetgen.ts';
import { clamp01 } from '../../maths/curves.ts';

/** Seeded noise: noise() in [-1, 1], fbm() a fractal sum of it. */
export interface Noise {
  noise(x: number, y: number, z: number): number;
  fbm(x: number, y: number, z: number, octaves?: number, lacunarity?: number, gain?: number): number;
}

// ---------------------------------------------------------------- noise

/** Seeded 3D value noise with smooth interpolation, plus fractal sums. */
export function makeNoise(seed = 1): Noise {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) vals[i] = rng() * 2 - 1;
  // Written out by hand (no helper calls or closures): the rock
  // textures call this millions of times while the page loads. Same
  // arithmetic, in the same order, as fade(t) = t³(t(6t - 15) + 10) and
  // lerp(a, b, t) = a + (b - a)t, so the textures come out identical.
  function noise(x: number, y: number, z: number) {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      zi = Math.floor(z);
    const xf = x - xi,
      yf = y - yi,
      zf = z - zi;
    const X = xi & 255,
      Y = yi & 255,
      Z = zi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
    const a0 = perm[X] + Y,
      a1 = perm[X + 1] + Y;
    const b00 = perm[a0] + Z,
      b10 = perm[a1] + Z,
      b01 = perm[a0 + 1] + Z,
      b11 = perm[a1 + 1] + Z;
    const v000 = vals[perm[b00]],
      v100 = vals[perm[b10]],
      v010 = vals[perm[b01]],
      v110 = vals[perm[b11]];
    const v001 = vals[perm[b00 + 1]],
      v101 = vals[perm[b10 + 1]],
      v011 = vals[perm[b01 + 1]],
      v111 = vals[perm[b11 + 1]];
    const x00 = v000 + (v100 - v000) * u,
      x10 = v010 + (v110 - v010) * u;
    const x01 = v001 + (v101 - v001) * u,
      x11 = v011 + (v111 - v011) * u;
    const y0 = x00 + (x10 - x00) * v,
      y1 = x01 + (x11 - x01) * v;
    return y0 + (y1 - y0) * w;
  }
  function fbm(x: number, y: number, z: number, octaves = 5, lacunarity = 2.03, gain = 0.5) {
    let sum = 0,
      amp = 0.5,
      f = 1;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise(x * f, y * f, z * f);
      f *= lacunarity;
      amp *= gain;
    }
    return sum;
  }
  return { noise, fbm };
}

// ---------------------------------------------------------------- helpers

export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/**
 * Which way a surface faces, into `out` (not yet of length 1): square to its slopes from `across` numbers before
 * a point of `place` (x y z, point after point) to `across` after it, and likewise `down`.
 */
export function slopeNormal(place: Float32Array, at: number, across: number, down: number, out: number[]): void {
  const ux = place[at + across] - place[at - across],
    uy = place[at + across + 1] - place[at - across + 1],
    uz = place[at + across + 2] - place[at - across + 2];
  const vx = place[at + down] - place[at - down],
    vy = place[at + down + 1] - place[at - down + 1],
    vz = place[at + down + 2] - place[at - down + 2];
  out[0] = uy * vz - uz * vy;
  out[1] = uz * vx - ux * vz;
  out[2] = ux * vy - uy * vx;
}

// ---------------------------------------------------------------- jobs

/** One texture (or part of one) to make. */
export type TextureJob =
  | { kind: 'planet'; spec: PlanetSpec; seed: number; face: number; size: number }
  | {
      kind: 'sky';
      sky: SkySpec;
      y0: number;
      y1: number;
      /** The whole picture's, if not SKY_H. */
      height?: number;
    }
  | { kind: 'galaxy'; galaxy: GalaxySpec }
  | { kind: 'plating'; plating: PlatingKind }
  | { kind: 'skin'; skin: SkinKind }
  | { kind: 'rock'; rock: RockSpec }
  | { kind: 'puff'; which: number };

/** What a job makes: one face of a planet, a hull surface's maps, a rock, or one texture's pixels. */
export type JobResult<J extends TextureJob> = J extends { kind: 'planet' }
  ? PlanetPixels
  : J extends { kind: 'plating' }
    ? PlatingPixels
    : J extends { kind: 'skin' }
      ? SkinPixels
      : J extends { kind: 'rock' }
        ? RockPixels
        : Uint8ClampedArray;
type AnyResult = PlanetPixels | PlatingPixels | SkinPixels | RockPixels | Uint8ClampedArray;

/** Messages to and from src/render/textures/texture-worker.ts. */
export interface JobRequest {
  id: number;
  job: TextureJob;
}
export type JobReply = { id: number; result: AnyResult } | { id: number; error: string; name?: string; stack?: string };

/** Make a texture's pixels (src/render/textures/texture-worker.ts calls this; so does src/render/textures/texture-jobs.ts without workers). */
export function runHere(job: TextureJob): AnyResult {
  switch (job.kind) {
    case 'planet':
      return planetPixels(job.spec, job.seed, job.face, job.size);
    case 'sky':
      return skyPixels(job.sky, job.y0, job.y1, job.height);
    case 'galaxy':
      return galaxyPixels(job.galaxy);
    case 'plating':
      return platingPixels(job.plating);
    case 'skin':
      return skinPixels(job.skin);
    case 'rock':
      return rockPixels(job.rock);
    case 'puff':
      return puffPixels(job.which);
  }
}

/** The buffers in a job's result, to hand over to the other thread instead of copying. */
export function resultBuffers(result: AnyResult): ArrayBuffer[] {
  const arrays =
    result instanceof Uint8ClampedArray
      ? [result]
      : Object.values(result).filter((v) => v instanceof Uint8ClampedArray || v instanceof Float32Array);
  return arrays.map((a) => a.buffer as ArrayBuffer);
}
