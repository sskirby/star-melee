// Hull plating: what a ship's metal looks like close up. Each kind is one
// seamless tile, painted as a height field (which becomes the normal map), a
// colour, and how rough and how metallic each spot is, so seams are dark and
// dull, worn edges are bright and shiny, and paint sits in between. Plain
// numbers in, RGBA pixels out, like src/render/textures/surfacegen.ts, which turns heights
// into normals; the texture workers make them while the menu is up.

import { makeRng, type Rng } from '../../maths/util.ts';
import { blur, normalPixels } from './surfacegen.ts';
import { clamp01, lerp, rampUp } from '../../maths/curves.ts';

/** Plating is this many pixels square. */
export const PLATING_SIZE = 1024;

/**
 * `armour` is a warship's: heavy plates in several sizes with hatches,
 * grilles, machinery bays, rivets and painted marks. `sleek` is a clean hull
 * of close-fitting tiles that differ only in sheen and a shade of tone.
 * `scrap` is patched together: overlapping odd plates, weld beads, dents and rust.
 */
export type PlatingKind = 'armour' | 'sleek' | 'scrap';
export const PLATING_KINDS: PlatingKind[] = ['armour', 'sleek', 'scrap'];

/** A colour map, a normal map, and a finish map (green: how rough, blue: how metallic, as three.js reads them). */
export interface PlatingPixels {
  map: Uint8ClampedArray;
  normal: Uint8ClampedArray;
  finish: Uint8ClampedArray;
}

const N = PLATING_SIZE;
/** The tile wraps round, so a place past one edge is on the other. */
const at = (x: number, y: number) => (((y % N) + N) % N) * N + (((x % N) + N) % N);

/**
 * Smooth fractal noise that wraps round the tile, about -0.5 to 0.5: heights on
 * a lattice of `cells` by `cells`, blended, then finer lattices at half the
 * strength each. (Coarser than `tileNoise` and several times quicker, which counts at this size.)
 */
function blotches(seed: number, cells: number, octaves: number): (u: number, v: number) => number {
  const rng = makeRng(seed);
  const lattices = Array.from({ length: octaves }, (_, o) => {
    const n = cells << o;
    return { n, strength: 0.5 ** (o + 1), values: Float32Array.from({ length: n * n }, () => rng() * 2 - 1) };
  });
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (u, v) => {
    let sum = 0;
    for (const { n, strength, values } of lattices) {
      const x = u * n,
        y = v * n,
        x0 = Math.floor(x),
        y0 = Math.floor(y),
        fx = ease(x - x0),
        fy = ease(y - y0);
      const left = x0 % n,
        right = (x0 + 1) % n,
        top = (y0 % n) * n,
        bottom = ((y0 + 1) % n) * n;
      sum +=
        strength *
        lerp(
          lerp(values[top + left], values[top + right], fx),
          lerp(values[bottom + left], values[bottom + right], fx),
          fy,
        );
    }
    return sum;
  };
}

/** The tile while it is being painted. Colours and finishes multiply what is there; heights add to it. */
class Tile {
  height = new Float32Array(N * N).fill(0.5);
  /** Brightness of the paint. */
  tone = new Float32Array(N * N).fill(0.9);
  /** How far toward rust (or, below 0, toward cold steel) the paint's colour leans. */
  warmth = new Float32Array(N * N);
  rough = new Float32Array(N * N).fill(0.94);
  metal = new Float32Array(N * N).fill(0.8);

  /** Raise (or sink) a rectangle, and shade it. */
  rect(x: number, y: number, w: number, h: number, raise: number, shade = 1): void {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = at(x + i, y + j);
        this.height[k] += raise;
        this.tone[k] *= shade;
      }
  }

  /** A round boss, bolt or port: domed if `dome`, otherwise flat. */
  round(cx: number, cy: number, r: number, raise: number, shade = 1, { dome = true }: { dome?: boolean } = {}): void {
    const reach = Math.ceil(r);
    for (let j = -reach; j <= reach; j++)
      for (let i = -reach; i <= reach; i++) {
        const d = Math.hypot(i, j) / r;
        if (d > 1) continue;
        const k = at(Math.round(cx) + i, Math.round(cy) + j);
        this.height[k] += raise * (dome ? Math.sqrt(1 - d * d) : 1);
        this.tone[k] *= shade;
      }
  }

  /**
   * A plate: its own height and shade, a dark seam `seam` pixels wide along its
   * top and left (the next plate's seam closes the other two sides), grime
   * gathered along its borders and paint worn off its rim in places.
   */
  plate(
    x: number,
    y: number,
    w: number,
    h: number,
    { raise = 0, shade = 1, seam = 4, depth = 0.25, grime = 0.12, wear = 0.5, sheen = 1 }: PlateLook,
    worn: (u: number, v: number) => number,
  ): void {
    const reach = Math.min(26, Math.min(w, h) / 3);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = at(x + i, y + j);
        if (i < seam || j < seam) {
          this.height[k] = 0.5 - depth;
          this.tone[k] = 0.34;
          this.rough[k] = 1;
          this.metal[k] = 0.5;
          continue;
        }
        const edge = Math.min(i - seam, j - seam, w - 1 - i, h - 1 - j);
        this.height[k] += raise;
        this.tone[k] *= shade * (1 - grime * (1 - rampUp(edge, reach)) ** 2);
        this.rough[k] *= sheen;
        if (edge < 3 && worn((x + i) / N, (y + j) / N) > 1 - wear) {
          this.tone[k] = Math.min(1, this.tone[k] * 1.22);
          this.rough[k] *= 0.72;
          this.metal[k] = 1;
        }
      }
  }

  /** Bolts along the inside of a rectangle's border. */
  bolts(x: number, y: number, w: number, h: number, inset: number, gap: number, r = 2.6): void {
    for (let t = inset; t <= w - inset; t += gap) {
      this.round(x + t, y + inset, r, 0.09, 1.08);
      this.round(x + t, y + h - inset, r, 0.09, 1.08);
    }
    for (let t = inset + gap; t <= h - inset - gap / 2; t += gap) {
      this.round(x + inset, y + t, r, 0.09, 1.08);
      this.round(x + w - inset, y + t, r, 0.09, 1.08);
    }
  }

  /** A flat sheet laid over whatever is there. */
  patch(x: number, y: number, w: number, h: number, shade: number): void {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = at(x + i, y + j);
        this.height[k] = 0.66;
        this.tone[k] = 0.9 * shade;
        this.rough[k] = 0.9;
        this.metal[k] = 0.85;
      }
  }

  /** A lumpy weld bead round a rectangle's border. */
  bead(x: number, y: number, w: number, h: number): void {
    for (let s = 0; s < w; s += 6) {
      this.round(x + s, y, 5, 0.1, 0.75);
      this.round(x + s, y + h, 5, 0.1, 0.75);
    }
    for (let s = 0; s < h; s += 6) {
      this.round(x, y + s, 5, 0.1, 0.75);
      this.round(x + w, y + s, 5, 0.1, 0.75);
    }
  }

  /** The finished maps. `grain` is fine noise over everything, `strength` how steep the relief reads. */
  pixels(
    grain: (u: number, v: number) => number,
    amount: number,
    strength: number,
    tint: [number, number, number],
  ): PlatingPixels {
    const map = new Uint8ClampedArray(N * N * 4),
      finish = new Uint8ClampedArray(N * N * 4);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const k = y * N + x,
          g = grain(x / N, y / N);
        const v = clamp01(this.tone[k] * (1 + g * amount)) * 255,
          warm = clamp01(this.warmth[k]);
        for (let c = 0; c < 3; c++) map[k * 4 + c] = lerp(v, v * tint[c], warm);
        finish[k * 4] = 255;
        finish[k * 4 + 1] = clamp01(this.rough[k] * (1 + g * amount * 0.8)) * 255;
        finish[k * 4 + 2] = clamp01(this.metal[k]) * (1 - warm * 0.8) * 255;
        map[k * 4 + 3] = finish[k * 4 + 3] = 255;
      }
    return { map, normal: normalPixels(blur(this.height, N), N, strength), finish };
  }
}
interface PlateLook {
  raise?: number;
  shade?: number;
  seam?: number;
  depth?: number;
  grime?: number;
  wear?: number;
  sheen?: number;
}

/** Cut a rectangle in two again and again until `done` says a piece is small enough, and hand each piece to `leaf`. Cuts fall on a grid. */
function carve(
  rng: Rng,
  x: number,
  y: number,
  w: number,
  h: number,
  grid: number,
  done: (w: number, h: number, depth: number) => boolean,
  leaf: (x: number, y: number, w: number, h: number) => void,
  depth = 0,
): void {
  const across = w > h ? rng() < 0.85 : rng() < 0.15;
  const side = across ? w : h;
  const steps = Math.round(side / grid);
  if (done(w, h, depth) || steps < 2) {
    leaf(x, y, w, h);
    return;
  }
  const cut = Math.min(steps - 1, Math.max(1, Math.round(steps * (0.28 + rng() * 0.44)))) * grid;
  if (across) {
    carve(rng, x, y, cut, h, grid, done, leaf, depth + 1);
    carve(rng, x + cut, y, w - cut, h, grid, done, leaf, depth + 1);
  } else {
    carve(rng, x, y, w, cut, grid, done, leaf, depth + 1);
    carve(rng, x, y + cut, w, h - cut, grid, done, leaf, depth + 1);
  }
}

/** A louvred vent: a sunken tray of slats. */
function grille(t: Tile, x: number, y: number, w: number, h: number): void {
  t.rect(x, y, w, h, -0.12, 0.62);
  const long = w > h;
  for (let s = 4; s < (long ? w : h) - 5; s += 9) {
    if (long) t.rect(x + s, y + 3, 5, h - 6, 0.13, 1.45);
    else t.rect(x + 3, y + s, w - 6, 5, 0.13, 1.45);
  }
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function platingPixels(kind: PlatingKind): PlatingPixels {
  return { armour, sleek, scrap }[kind]();
}

function armour(): PlatingPixels {
  const t = new Tile(),
    rng = makeRng(1701);
  const worn = blotches(12, 18, 2);
  const chipped = (u: number, v: number) => worn(u, v) * 0.9 + 0.5;
  carve(
    rng,
    0,
    0,
    N,
    N,
    16,
    (w, h, depth) =>
      (w <= 80 && h <= 80) ||
      (depth > 3 && w * h < 34000 && rng() < 0.4) ||
      (depth > 1 && w * h < 60000 && rng() < 0.12),
    (x, y, w, h) => {
      t.plate(
        x,
        y,
        w,
        h,
        {
          raise: (rng() - 0.5) * 0.14,
          shade: 0.8 + rng() * 0.28,
          wear: 0.3 + rng() * 0.35,
          sheen: 0.88 + rng() * 0.12,
        },
        chipped,
      );
      fitOut(t, rng, { x, y, w, h });
      if (rng() < 0.35 && Math.min(w, h) > 40) t.bolts(x, y, w, h, 10, 18, 2.2);
    },
  );
  return t.pixels(blotches(9, 20, 4), 0.2, 7, [1, 1, 1]);
}

/** What is on a plate of heavy armour, by chance and if it is big enough: a hatch, a vent, machinery, a port, or only lines. */
function fitOut(t: Tile, rng: Rng, plate: Box): void {
  const { x, y, w, h } = plate,
    roll = rng(),
    small = Math.min(w, h);
  if (roll < 0.2 && small > 70) accessHatch(t, x, y, w, h);
  else if (roll < 0.36 && small > 44) {
    const m = 14 + Math.floor(rng() * 6);
    grille(t, x + m, y + m, w - 2 * m, Math.min(h - 2 * m, 60));
  } else if (roll < 0.5 && small > 60) machinery(t, rng, x + 13, y + 13, w - 26, h - 26);
  else if (roll < 0.58 && small > 60) boltedPort(t, x + (w >> 1), y + (h >> 1), Math.min(30, small * 0.3));
  else if (small > 56) scoredPlate(t, rng, plate);
}

/** An access hatch, bolted down, with a handle. */
function accessHatch(t: Tile, x: number, y: number, w: number, h: number): void {
  const m = 16;
  t.rect(x + m, y + m, w - 2 * m, h - 2 * m, 0.07, 1.06);
  t.rect(x + m + 5, y + m + 5, w - 2 * m - 10, h - 2 * m - 10, -0.035, 0.96);
  t.bolts(x + m - 6, y + m - 6, w - 2 * m + 12, h - 2 * m + 12, 9, 22);
  t.rect(x + (w >> 1) - 10, y + (h >> 1) - 2, 20, 5, 0.08, 0.6);
}

/** A bay of exposed machinery: a sunken tray full of little blocks and runs of pipe. */
function machinery(t: Tile, rng: Rng, x: number, y: number, w: number, h: number): void {
  t.rect(x, y, w, h, -0.16, 0.6);
  for (let n = (w * h) / 260; n > 0; n--) {
    const bw = 5 + Math.floor(rng() * 16),
      bh = 5 + Math.floor(rng() * 16);
    if (bw > w - 6 || bh > h - 6) continue;
    t.rect(
      x + 3 + Math.floor(rng() * (w - bw - 6)),
      y + 3 + Math.floor(rng() * (h - bh - 6)),
      bw,
      bh,
      0.05 + rng() * 0.05,
      0.92 + rng() * 0.3,
    );
  }
  for (let p = 6; p < Math.min(w, h) - 8; p += 14 + Math.floor(rng() * 20)) {
    if (w > h) t.rect(x + 2, y + p, w - 4, 4, 0.12, 1.25);
    else t.rect(x + p, y + 2, 4, h - 4, 0.12, 1.25);
  }
}

/** A round port with a bolted collar. */
function boltedPort(t: Tile, cx: number, cy: number, r: number): void {
  t.round(cx, cy, r, 0.08, 1.05, { dome: false });
  t.round(cx, cy, r * 0.68, -0.14, 0.6, { dome: false });
  for (let i = 0; i < 8; i++)
    t.round(cx + Math.cos((i * Math.PI) / 4) * r * 0.84, cy + Math.sin((i * Math.PI) / 4) * r * 0.84, 2.2, 0.07);
}

/** A plain plate, scored into smaller ones. */
function scoredPlate(t: Tile, rng: Rng, { x, y, w, h }: Box): void {
  const s = Math.round((0.3 + rng() * 0.4) * (w > h ? w : h));
  if (w > h) t.rect(x + s, y + 4, 2, h - 4, -0.1, 0.6);
  else t.rect(x + 4, y + s, w - 4, 2, -0.1, 0.6);
  if (rng() < 0.45) stencil(t, rng, x + 14, y + 14, Math.min(60, w - 28));
}

/** Painted marks: a few dashes of stencilled lettering, too small to read. */
function stencil(t: Tile, rng: Rng, x: number, y: number, w: number): void {
  const shade = rng() < 0.6 ? 0.45 : 1.25;
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < w; ) {
      const len = 3 + Math.floor(rng() * 9);
      if (i + len < w) t.rect(x + i, y + row * 8, len, 4, 0, shade);
      i += len + 3;
    }
}

function sleek(): PlatingPixels {
  const t = new Tile(),
    rng = makeRng(2063);
  const none = () => 0;
  carve(
    rng,
    0,
    0,
    N,
    N,
    32,
    (w, h, depth) => w * h < 5000 || (depth > 5 && rng() < 0.35),
    (x, y, w, h) => {
      const tone = 0.93 + rng() * 0.17;
      t.plate(x, y, w, h, { shade: tone, seam: 2, depth: 0.05, grime: 0.03, sheen: 0.86 + rng() * 0.14 }, none);
      softenSeams(t, { x, y, w, h });
      if (w >= 64 && h >= 64 && rng() < 0.6) notch(t, rng, { x, y, w, h });
      if (rng() < 0.12 && Math.min(w, h) >= 64) sunkenStud(t, x + (w >> 1), y + (h >> 1));
      else if (rng() < 0.14 && w >= 64) slots(t, x + 12, y + 10);
    },
  );
  return t.pixels(blotches(9, 16, 3), 0.07, 6, [1, 1, 1]);
}

/** The seams along the top and left of a sleek tile, which nearly touches the next ones. */
function softenSeams(t: Tile, { x, y, w, h }: Box): void {
  for (let i = 0; i < w; i++) for (const j of [0, 1]) t.tone[at(x + i, y + j)] = 0.68;
  for (let j = 0; j < h; j++) for (const i of [0, 1]) t.tone[at(x + i, y + j)] = 0.68;
}

/** An interlocking notch on one side of a tile, in the neighbour's shade. */
function notch(t: Tile, rng: Rng, { x, y, w, h }: Box): void {
  const nw = w >> 1,
    nh = h >> 2,
    right = rng() < 0.5;
  t.rect(right ? x + w - nw : x + 2, y + (h >> 1) - (nh >> 1), nw - 2, nh, 0.008, rng() < 0.5 ? 0.92 : 1.08);
}

/** A small round stud in a hollow. */
function sunkenStud(t: Tile, cx: number, cy: number): void {
  t.round(cx, cy, 9, -0.05, 0.7, { dome: false });
  t.round(cx, cy, 5, 0.04, 1.2);
}

/** Four short slots side by side. */
function slots(t: Tile, x: number, y: number): void {
  for (let i = 0; i < 4; i++) t.rect(x + i * 10, y, 6, 3, -0.05, 0.55);
}

function scrap(): PlatingPixels {
  const t = new Tile(),
    rng = makeRng(4242);
  const worn = blotches(31, 22, 3),
    rust = blotches(32, 7, 4),
    dents = blotches(33, 9, 2);
  const chipped = (u: number, v: number) => worn(u, v) + 0.55;
  carve(
    rng,
    0,
    0,
    N,
    N,
    8,
    (w, h, depth) => w * h < 16000 || (depth > 2 && rng() < 0.3),
    (x, y, w, h) => {
      t.plate(
        x,
        y,
        w,
        h,
        { raise: (rng() - 0.5) * 0.2, shade: 0.62 + rng() * 0.5, seam: 5, depth: 0.32, grime: 0.35, wear: 0.6 },
        chipped,
      );
      if (rng() < 0.6) t.bolts(x, y, w, h, 13, 20 + Math.floor(rng() * 14), 3.6);
    },
  );
  weldPatches(t, rng);
  bloomRust(t, rust, dents);
  return t.pixels(blotches(9, 26, 4), 0.35, 7, [1, 0.62, 0.4]);
}

/** Patches slapped over the joins, each welded on with a lumpy bead. */
function weldPatches(t: Tile, rng: Rng): void {
  for (let n = 0; n < 34; n++) {
    const w = 50 + Math.floor(rng() * 110),
      h = 40 + Math.floor(rng() * 90),
      x = Math.floor(rng() * N),
      y = Math.floor(rng() * N);
    const shade = 0.7 + rng() * 0.45;
    t.patch(x, y, w, h, shade);
    t.bead(x, y, w, h);
    if (rng() < 0.5) t.bolts(x, y, w, h, 14, 24, 3.6);
    else if (w > 70 && h > 60) grille(t, x + 16, y + 16, w - 32, h - 32);
  }
}

/** Rust blooms in blotches, thickest where the plates sit low, and dents everywhere. */
function bloomRust(t: Tile, rust: (u: number, v: number) => number, dents: (u: number, v: number) => number): void {
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const k = y * N + x,
        u = x / N,
        v = y / N;
      const r = clamp01((rust(u, v) + (0.5 - t.height[k]) * 0.9 - 0.04) * 3.2);
      t.warmth[k] = r;
      t.tone[k] *= 1 - r * 0.2;
      t.rough[k] = lerp(t.rough[k], 1, r);
      t.height[k] += dents(u, v) * 0.22;
    }
}
