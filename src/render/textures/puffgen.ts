// The puffs of flame and smoke that explosions are drawn with (src/render/explosions.ts).
// Plain numbers in, RGBA pixels out; the texture workers make them.

import { makeNoise } from './texgen.ts';
import { clamp01 } from '../../maths/curves.ts';

/** How many different puffs there are, and how many pixels square each is. */
export const PUFFS = 3;
export const PUFF_SIZE = 256;

/** Puff number `which`: soft and noisy, grey on transparent, bottom row first. */
export function puffPixels(which: number): Uint8ClampedArray {
  const N = PUFF_SIZE,
    noise = makeNoise(500 + which),
    px = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = ((x + 0.5) / N) * 2 - 1,
        dy = 1 - ((y + 0.5) / N) * 2;
      const r = Math.hypot(dx, dy);
      const n = noise.fbm(dx * 2.2 + which * 9, dy * 2.2, which * 3.1, 5);
      // Billowy edge: the noise pushes the outline in and out.
      const edge = 1 - clamp01((r - 0.55 - n * 0.35) / 0.3);
      const i = (y * N + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = (0.75 + n * 0.5) * 255;
      px[i + 3] = edge * Math.max(0, 1 - r) ** 0.5 * (0.75 + n * 0.5) * 255;
    }
  }
  return px;
}
