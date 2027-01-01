// The surface detail on organic skins and ornate alien hulls: seamless height
// fields turned into normal maps and matching shading (hull plating is in
// src/render/textures/plating.ts, asteroid rock in src/render/textures/rockgen.ts). Plain numbers in, RGBA pixels out, with no DOM
// or WebGL, so the texture workers (src/render/textures/texture-jobs.ts) can make them while
// the menu is up. src/render/models/models.ts turns them into textures.

import { makeRng } from '../../maths/util.ts';
import { makeNoise } from './texgen.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { clamp01, lerp, rampUp } from '../../maths/curves.ts';

/** Skins are this many pixels square. */
export const SKIN_SIZE = 512;

export type SkinKind = 'flesh' | 'chitin' | 'filigree' | 'circuit' | 'nacre';
export const SKIN_KINDS: SkinKind[] = ['flesh', 'chitin', 'filigree', 'circuit', 'nacre'];

/** A skin's normal map, and a grey colour map that darkens its grooves. */
export interface SkinPixels {
  normal: Uint8ClampedArray;
  map: Uint8ClampedArray;
}

/** Turn a seamless height field (0..1, N x N) into a tangent-space normal map (RGBA pixels). */
export function normalPixels(h: Float32Array, N: number, strength: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)];
      const dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
      // Canvas rows run down while texture v runs up, hence +dy.
      let nx = -dx * strength,
        ny = dy * strength,
        nz = 1;
      const l = Math.hypot(nx, ny, nz);
      const i = (y * N + x) * 4;
      data[i] = ((nx / l) * 0.5 + 0.5) * 255;
      data[i + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      data[i + 2] = ((nz / l) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** Soften a height field with a wrapping 3x3 box blur. */
export function blur(h: Float32Array, N: number): Float32Array {
  const out = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) sum += h[((y + j + N) % N) * N + ((x + i + N) % N)];
      out[y * N + x] = sum / 9;
    }
  }
  return out;
}

/** Seamless fractal noise over the unit square (blends four offset copies). */
export function tileNoise(
  seed: number,
  freq: number,
  octaves: number,
  { ridged = false }: { ridged?: boolean } = {},
): (u: number, v: number) => number {
  const n = makeNoise(seed);
  const f = (x: number, y: number) => {
    let sum = 0,
      amp = 0.5,
      k = freq;
    for (let o = 0; o < octaves; o++) {
      const v = n.noise(x * k, y * k, o * 17.3);
      sum += amp * (ridged ? 1 - Math.abs(v) * 2 : v);
      k *= 2;
      amp *= 0.5;
    }
    return sum;
  };
  return (u: number, v: number) =>
    f(u, v) * (1 - u) * (1 - v) + f(u - 1, v) * u * (1 - v) + f(u, v - 1) * (1 - u) * v + f(u - 1, v - 1) * u * v;
}

/** How high a surface stands at each place of the unit square. */
type Relief = (u: number, v: number) => number;

/** Detail maps: `flesh` (wrinkled), `chitin` (ridged shell), `filigree`
 *  (flowing lines engraved into smooth, faintly hammered metal, for ornate
 *  alien hulls), `circuit` (panels and right-angled traces) and `nacre` (domed, overlapping plates). */
export function skinPixels(kind: SkinKind): SkinPixels {
  const N = SKIN_SIZE;
  const maps = (h: Float32Array, strength: number): SkinPixels => ({
    normal: normalPixels(h, N, strength),
    map: groovePixels(h, N),
  });
  if (kind === 'circuit') return maps(blur(circuitHeight(N), N), 10);
  if (kind === 'nacre') return maps(nacreHeight(N), 6);
  const relief = { flesh: fleshRelief, chitin: chitinRelief, filigree: filigreeRelief }[kind];
  return maps(heightField(relief(), N), { flesh: 3, chitin: 4, filigree: 5 }[kind]);
}

/** How dark the deepest groove of a skin is painted. */
const GROOVE_SHADE = 0.42;

/** A grey colour map from a height field: low places dark, high ones pale, with the few most extreme heights left out of the range. */
function groovePixels(h: Float32Array, N: number): Uint8ClampedArray {
  const sorted = h.filter((_, i) => i % 16 === 0).sort();
  const low = sorted[Math.floor(sorted.length * 0.02)],
    high = sorted[Math.floor(sorted.length * 0.9)];
  const data = new Uint8ClampedArray(N * N * 4);
  for (let k = 0; k < N * N; k++) {
    data[k * 4] = data[k * 4 + 1] = data[k * 4 + 2] = lerp(GROOVE_SHADE, 1, clamp01((h[k] - low) / (high - low))) * 255;
    data[k * 4 + 3] = 255;
  }
  return data;
}

/** Circuit skin: square panels split by fine seams, with traces running
 *  between them in right-angled steps and ending in round pads, all on a
 *  16-pixel grid so lines stay straight and crisp (for sleek digital hulls). */
function circuitHeight(N: number): Float32Array {
  const h = new Float32Array(N * N).fill(0.5);
  const rng = makeRng(2982);
  const at = (x: number, y: number) => ((y + N) % N) * N + ((x + N) % N);
  const box = (x0: number, y0: number, x1: number, y1: number, d: number) => {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) h[at(x, y)] = d;
  };
  // Panels: split the tile into rectangles on a 64-pixel grid; each panel sits
  // at its own height so neighbours catch the light differently.
  const G = 64;
  const split = (x: number, y: number, w: number, hh: number, depth: number): void => {
    if (depth > 4 || (depth > 1 && rng() < 0.35) || (w <= G && hh <= G)) {
      box(x, y, x + w - 1, y + hh - 1, 0.5 + (rng() - 0.5) * 0.06);
      box(x, y, x + w - 1, y + 1, 0.38);
      box(x, y, x + 1, y + hh - 1, 0.38);
      return;
    }
    const cut = (len: number) => G * (1 + Math.floor(rng() * (len / G - 1)));
    if (w > hh || (w === hh && rng() < 0.5)) {
      const c = cut(w);
      split(x, y, c, hh, depth + 1);
      split(x + c, y, w - c, hh, depth + 1);
    } else {
      const c = cut(hh);
      split(x, y, w, c, depth + 1);
      split(x, y + c, w, hh - c, depth + 1);
    }
  };
  split(0, 0, N, N, 0);
  // Traces: short walks that turn at right angles, grooved, with a pad at each end.
  const S = 16;
  const pad = (cx: number, cy: number) => {
    for (let j = -5; j <= 5; j++)
      for (let i = -5; i <= 5; i++) {
        const d = Math.hypot(i, j);
        if (d <= 5) h[at(cx + i, cy + j)] = d > 3 ? 0.42 : 0.52;
      }
  };
  const trace = () => {
    let x = Math.floor(rng() * (N / S)) * S,
      y = Math.floor(rng() * (N / S)) * S;
    let dir = Math.floor(rng() * 4);
    pad(x, y);
    const steps = 2 + Math.floor(rng() * 4);
    for (let s = 0; s < steps; s++) {
      const len = S * (1 + Math.floor(rng() * 4));
      const dx = [1, 0, -1, 0][dir],
        dy = [0, 1, 0, -1][dir];
      const nx = x + dx * len,
        ny = y + dy * len;
      box(x - 1, y - 1, nx + 1, ny + 1, 0.44);
      x = nx;
      y = ny;
      dir = (dir + (rng() < 0.5 ? 1 : 3)) % 4;
    }
    pad(x, y);
  };
  for (let n = 0; n < 70; n++) trace();
  return h;
}

/** Nacre skin: smooth, swollen plates that overlap like scales, each one domed
 *  and parted from its neighbours by a soft groove, with faint flow lines
 *  across them (for sleek, grown-looking alien hulls). Plates are cells
 *  around jittered points, stretched along u so they run along the hull. */
function nacreHeight(N: number): Float32Array {
  const h = new Float32Array(N * N);
  const rng = makeRng(4417);
  const pts: [number, number][] = [];
  const cols = 3,
    rows = 6;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) pts.push([(i + 0.15 + rng() * 0.7) / cols, (j + 0.15 + rng() * 0.7) / rows]);
  const flow = tileNoise(71, 2, 2),
    fine = tileNoise(72, 24, 2);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N,
        v = y / N;
      let f1 = Infinity,
        f2 = Infinity;
      for (const [px, py] of pts) {
        let dx = Math.abs(u - px),
          dy = Math.abs(v - py);
        if (dx > 0.5) dx = 1 - dx;
        if (dy > 0.5) dy = 1 - dy;
        const d = Math.hypot(dx * 0.55, dy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) f2 = d;
      }
      const edge = f2 - f1;
      const t = rampUp(edge, 0.03),
        rim = t * t * (3 - 2 * t);
      const streak = Math.sin((v * 3 + flow(u, v) * 0.6) * FULL_TURN * 9);
      h[y * N + x] = rim * 0.35 - f1 * f1 * 1.5 + streak * 0.006 + fine(u, v) * 0.01;
    }
  return h;
}

function fleshRelief(): Relief {
  const a = tileNoise(21, 14, 3, { ridged: true }),
    b = tileNoise(22, 32, 2);
  return (u, v) => a(u, v) * 0.6 + b(u, v) * 0.4;
}

function chitinRelief(): Relief {
  const a = tileNoise(33, 10, 3, { ridged: true }),
    b = tileNoise(34, 32, 2);
  return (u, v) => Math.pow(Math.max(0, a(u, v)), 3) * 0.8 + b(u, v) * 0.15;
}

/**
 * Grooves follow the zero lines of two smooth noises, so they curve and
 * swirl like engraving. Each noise is divided by its slope to get the
 * distance to its line, so lines keep one width everywhere. A raised lip
 * runs beside each groove and a faint hammered dimple covers the rest.
 */
function filigreeRelief(): Relief {
  const a = tileNoise(58, 3, 2),
    b = tileNoise(59, 7, 1),
    d = tileNoise(60, 40, 2),
    e = 1 / SKIN_SIZE;
  const dist = (n: Relief, u: number, v: number) => {
    const x = n(u, v);
    return Math.abs(x) / (Math.hypot(n(u + e, v) - x, n(u, v + e) - x) / e + 1e-6);
  };
  const line = (x: number, w: number) => Math.exp(-((x / w) ** 2));
  return (u, v) => {
    const x = dist(a, u, v),
      y = dist(b, u, v);
    return line(x, 0.012) * 0.35 - line(x, 0.004) - line(y, 0.003) * 0.6 + line(y, 0.009) * 0.25 + d(u, v) * 0.03;
  };
}

/** A relief as a height field of N x N. */
function heightField(relief: Relief, N: number): Float32Array {
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = relief(i / N, j / N);
  return h;
}
