// The texture jobs that Web Workers do (src/render/textures/texture-worker.ts), several at once
// and off the main thread, so making a match's sky never freezes the page.
// The pixel maths itself is in the other *gen.ts files and src/render/textures/plating.ts: plain numbers in, pixel arrays out, with no DOM or WebGL.
// src/render/textures/textures.ts turns the pixels into three.js textures.

import { galaxyPixels, skyPixels, type GalaxySpec, type SkySpec } from './skygen.ts';
import { skinPixels, type SkinKind, type SkinPixels } from './surfacegen.ts';
import { platingPixels, type PlatingKind, type PlatingPixels } from './plating.ts';
import { rockPixels, type RockPixels, type RockSpec } from './rockgen.ts';
import { puffPixels } from './puffgen.ts';
import { planetPixels, type PlanetPixels, type PlanetSpec } from './planetgen.ts';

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
