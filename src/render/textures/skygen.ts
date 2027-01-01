// The pixel maths behind a match's sky: the painting of nebulas that fills it and the galaxies
// behind that. Plain numbers in, RGBA pixels out, no DOM or WebGL, so Web Workers can make them
// (src/render/textures/texgen.ts runs them as jobs).
//
// The painting is modelled on telescope pictures. Hot young stars light a cloud of gas, which glows; in
// front stands cold dust, which hides what is behind it, casts long shadows, and shines along the
// edges that face the light. What the dust is shaped like is the picture's `kind`: columns, as in
// the Pillars of Creation; one plume over a bank of dust in front of a streaked curtain of light,
// as in the Horsehead; drifting lanes, as in the Orion Nebula; or the wall of a hollow bubble.
//
// Two scales keep it quick. Everything broad (the light, its shadows, the dust's shape) is worked
// out on a grid of every GRID-th pixel and blended in between; only fine detail costs every pixel.
//
// Positions: x to the right and y up, in picture heights, from the middle of the picture.

import { Color } from 'three';
import { FULL_TURN } from '../../maths/angles.ts';
import { clamp01, lerp } from '../../maths/curves.ts';
import { makeRng, type Rng, clamp } from '../../maths/util.ts';
import type { Color as ColorString } from '../../config/types.ts';
import { smooth } from './texgen.ts';

/** The picture's size in pixels. */
export const SKY_W = 1920,
  SKY_H = 1080;
/** How many pixels apart the broad strokes are worked out. */
const GRID = 8;

export const NEBULA_KINDS = ['pillars', 'horsehead', 'lanes', 'bubble'] as const;
export type NebulaKind = (typeof NEBULA_KINDS)[number];

export interface SkySpec {
  kind: NebulaKind;
  /** Colour sets, each darkest to brightest: the main nebula's, the glow nearest its stars, a far one across the sky. */
  palettes: ColorString[][];
  seed: number;
}

/** The colour of empty space, behind everything else. */
export const EMPTY_SPACE = '#161c35';

/** How fast glowing gas hides what is behind it as it gets brighter. */
const GAS_HIDES = 25;

/** The brown that dust turns starlight, whatever the gas's colours. */
const EARTH = [1, 0.62, 0.36] as const;

type RGB = readonly [number, number, number];
/** The larger of two, with the crease between them rounded off over `k`: joins two shapes. */
const smoothMax = (a: number, b: number, k: number): number => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

type PlaneNoise = (x: number, y: number) => number;

/** Seeded 2D gradient noise, about -1 to 1. */
function gradientNoise(seed: number): PlaneNoise {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512),
    gx = new Float32Array(256),
    gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)),
      was = perm[i];
    perm[i] = perm[j];
    perm[j] = was;
  }
  for (let i = 0; i < 256; i++) {
    perm[i + 256] = perm[i];
    const a = rng() * FULL_TURN;
    gx[i] = Math.cos(a) * 1.5;
    gy[i] = Math.sin(a) * 1.5;
  }
  // Written out by hand (no helper calls): this runs tens of millions of times a picture.
  return (x, y) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      xf = x - xi,
      yf = y - yi;
    const X = xi & 255,
      Y = yi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10),
      v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const a = perm[X] + Y,
      b = perm[X + 1] + Y;
    const h00 = perm[a],
      h10 = perm[b],
      h01 = perm[a + 1],
      h11 = perm[b + 1];
    const n00 = gx[h00] * xf + gy[h00] * yf,
      n10 = gx[h10] * (xf - 1) + gy[h10] * yf;
    const n01 = gx[h01] * xf + gy[h01] * (yf - 1),
      n11 = gx[h11] * (xf - 1) + gy[h11] * (yf - 1);
    const n0 = n00 + (n10 - n00) * u,
      n1 = n01 + (n11 - n01) * u;
    return n0 + (n1 - n0) * v;
  };
}

/** `octaves` layers of a noise, each half as strong and twice as fine as the last. */
function fbm(noise: PlaneNoise, x0: number, y0: number, octaves: number): number {
  let x = x0,
    y = y0,
    sum = 0,
    amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y);
    x = x * 2.03 + 17.3;
    y = y * 2.03 + 9.1;
    amp *= 0.5;
  }
  return sum;
}

type Place = { x: number; y: number };
/** The direction from (x, y) to a light, and how far away it is. */
export function towards(light: Place, x: number, y: number): { dx: number; dy: number; dist: number } {
  const dx = light.x - x,
    dy = light.y - y,
    dist = Math.hypot(dx, dy) || 1;
  return { dx: dx / dist, dy: dy / dist, dist };
}
/** How much a slope faces the light in that direction (above 0: is lit by it), from how it rises to the right and upwards: it falls away towards what it faces. */
export const facing = (to: { dx: number; dy: number }, riseX: number, riseY: number): number =>
  -(riseX * to.dx + riseY * to.dy);

/** An amount of light as the 0-255 number a picture stores. */
const srgb = (linear: number): number =>
  255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);
const rgb = (c: ColorString): RGB => {
  const { r, g, b } = new Color(c);
  return [r, g, b];
};

/** The broad strokes at one place, before shadows. */
interface Broad {
  x: number;
  y: number;
  dust: number;
  gas: number;
  hue: number;
  far: number;
  thin: number;
  heart: number;
  warpX: number;
  warpY: number;
}

/** How deep inside the dust a place is (negative outside), in the nebula's own frame: `u` across, `v` up from its foot. */
type Shape = (u: number, v: number, wobble: number) => number;

function pillars(rng: Rng): Shape {
  const count = 3 + Math.floor(rng() * 2),
    side = rng() < 0.5 ? 1 : -1;
  // The tallest at one side and each next one shorter, as in the famous picture.
  const columns = Array.from({ length: count }, (_, i) => ({
    at: side * (i - (count - 1) / 2) * rng.range(0.15, 0.2),
    height: rng.range(0.56, 0.64) * (1 - i * 0.2) + rng.range(-0.04, 0.04),
    width: rng.range(0.05, 0.068) * (1 - i * 0.12),
    lean: rng.range(-0.12, 0.12),
    bend: rng.range(-0.05, 0.05),
    phase: rng() * FULL_TURN,
  }));
  return (u, v, wobble) => {
    let s = 0.03 + wobble * 0.07 - v;
    for (const c of columns) {
      const t = clamp01(v / c.height);
      const mid = c.at + c.lean * v + c.bend * Math.sin(t * 4 + c.phase);
      // Broad at the foot, a narrow waist, a heavy head.
      const half = c.width * (1.5 - 1.15 * t + 0.62 * smooth(0.6, 0.95, t));
      s = smoothMax(s, half - Math.hypot(u - mid, Math.max(0, v - c.height)) + wobble * 0.02, 0.05);
    }
    return s;
  };
}

function horsehead(rng: Rng): Shape {
  const facing = rng() < 0.5 ? 1 : -1,
    size = rng.range(1.45, 1.75);
  return (u, v, wobble) => {
    const x = (u * facing) / size,
      y = v / size;
    let s = limb(x, y, -0.075, -0.05, -0.05, 0.12, 0.085, 0.056); // chest and neck
    s = smoothMax(s, limb(x, y, -0.05, 0.12, -0.005, 0.235, 0.056, 0.05), 0.05); // the arch of the crest
    s = smoothMax(s, limb(x, y, 0.005, 0.24, 0.06, 0.222, 0.05, 0.036), 0.03); // brow
    s = smoothMax(s, limb(x, y, 0.06, 0.222, 0.108, 0.172, 0.036, 0.027), 0.03); // muzzle
    s = smoothMax(s, limb(x, y, -0.015, 0.27, -0.03, 0.312, 0.02, 0.008), 0.02); // ears
    s = smoothMax(s * size, 0.02 + wobble * 0.05 + 0.03 * Math.sin(u * 5) - v, 0.07);
    return s + wobble * 0.018;
  };
}

/** A rounded limb from one point to another, its half-width running from `r0` to `r1`. */
function limb(u: number, v: number, u0: number, v0: number, u1: number, v1: number, r0: number, r1: number): number {
  const du = u1 - u0,
    dv = v1 - v0;
  const t = clamp01(((u - u0) * du + (v - v0) * dv) / (du * du + dv * dv));
  return lerp(r0, r1, t) - Math.hypot(u - u0 - du * t, v - v0 - dv * t);
}

/** The texture of a painting's dust and gas: lumps like a cauliflower's, with round tops and creases between them, and a fine grain. */
export function texture(seed: number) {
  const f1 = gradientNoise(seed + 5),
    f2 = gradientNoise(seed + 6);
  return {
    f1,
    f2,
    lumps: (x: number, y: number): number => {
      const a = f1(x * 11, y * 11),
        b = f2(x * 24, y * 24);
      return 0.5 - Math.sqrt(a * a + 0.03) - Math.sqrt(b * b + 0.03) * 0.5;
    },
    fine: (x: number, y: number): number => f1(x * 50 + 7, y * 50) + f2(x * 105, y * 105) * 0.5,
  };
}
/** How far the texture is dragged along by the broad swirls (see Broad's warp). */
export const TEXTURE_WARP = 0.1;

/** What the light falls on, in the kinds of painting that have such a thing. */
const SHAPES: Partial<Record<NebulaKind, (rng: Rng) => Shape>> = { pillars, horsehead };

/** Everything about a painting that its seed settles, and the broad strokes made from it. */
export function plan({ kind, seed }: SkySpec) {
  const rng = makeRng(seed);
  const n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2);
  const aspect = SKY_W / SKY_H;
  // Stand it off to one side, clear of the middle where the central body is, rising from the bottom edge and leaning over the middle.
  const side = rng() < 0.5 ? 1 : -1;
  const turn = side * rng.range(-0.1, 0.4);
  const foot = { x: side * rng.range(0.3, 0.5), y: -0.36 };
  const cos = Math.cos(turn),
    sin = Math.sin(turn);
  const lightAt = lightAbove(rng, kind);
  const light = { x: foot.x + lightAt.u * cos - lightAt.v * sin, y: foot.y + lightAt.u * sin + lightAt.v * cos };
  const shape = SHAPES[kind]?.(rng) ?? null;
  const radius = rng.range(0.27, 0.34);
  const away = { x: -side * rng.range(0.45, 0.8), y: rng.range(-0.35, 0.35) };

  const heartAt = kind === 'horsehead' ? 0.38 : 0.45;

  const broad = (x: number, y: number): Broad => {
    const warpX = fbm(n1, x * 2.2 + 3.1, y * 2.2, 4),
      warpY = fbm(n1, x * 2.2, y * 2.2 + 41.7, 4);
    const wx = x + warpX * 0.35,
      wy = y + warpY * 0.35;
    const u = (x - foot.x) * cos + (y - foot.y) * sin,
      v = -(x - foot.x) * sin + (y - foot.y) * cos;
    const billow = fbm(n2, wx * 3, wy * 3, 5);
    const toLight = Math.hypot(wx - light.x, wy - light.y);
    let dust: number,
      gas = 0.66 + billow * 1.3 + 0.25 * Math.exp(-((toLight / 0.16) ** 2));
    if (shape) {
      dust = shape(u + warpX * 0.03, v + warpY * 0.03, billow * 2);
    } else if (kind === 'lanes') {
      // Folded sheets of dust, thickest where two folds meet.
      const fold = 1 - Math.abs(fbm(n2, wx * 2 + 9, wy * 2, 5)) * 5;
      dust = fold * 0.07 + fbm(n1, wx * 1.6 + 30, wy * 1.6, 4) * 0.22 - 0.035 - Math.max(0, 0.14 - toLight) * 0.5;
    } else {
      // The wind from the stars in the middle has swept the gas into a wall, torn into fingers on the inside.
      const r = toLight + billow * 0.05;
      gas = 0.25 + 1.5 * Math.exp(-(((r - radius) / 0.1) ** 2)) + billow;
      dust = 0.05 - Math.abs(r - radius - 0.11) * 0.8 + fbm(n1, wx * 5 + 30, wy * 5, 4) * 0.16;
    }
    const reach = 1 - smooth(0.32, 0.95, Math.min(toLight, Math.hypot(u, v - heartAt)) + warpX * 0.35);
    // A second, fainter cloud across the sky, so the far side isn't bare.
    const d = Math.hypot((wx - away.x) * 0.8, wy - away.y);
    const far = (1 - smooth(0.1, 0.62, d)) * clamp01(0.45 + 1.9 * fbm(n2, wx * 2.6 + 70, wy * 2.6, 5));
    // The dust thins out away from the nebula, in ragged wisps.
    const thin = smooth(0.38, 0.85, Math.hypot(u * 0.8, v - 0.25) + warpX * 0.45 + billow * 0.3);
    // The gas is brightest behind the dust, which stands dark against it.
    const heart = 1 / (1 + (Math.hypot(u, v - heartAt) / 0.4) ** 2);
    return {
      x,
      y,
      dust,
      gas: clamp01(gas) * reach,
      hue: fbm(n1, wx * 1.3 + 80, wy * 1.3, 3),
      far,
      thin,
      heart,
      warpX,
      warpY,
    };
  };
  return { broad, light, up: { x: -sin, y: cos }, aspect, seed, kind };
}

/** Where the stars that light a painting stand, in the nebula's own frame. */
function lightAbove(rng: Rng, kind: NebulaKind): { u: number; v: number } {
  if (kind === 'bubble') return { u: 0, v: 0.42 };
  return kind === 'horsehead' ? { u: rng.range(-0.3, 0.3), v: 0.72 } : { u: rng.range(-0.35, 0.35), v: 0.7 };
}

/** Where the stars that light a painting are: right and up from its middle, in picture heights. */
export const skyLight = (spec: SkySpec): { x: number; y: number } => plan(spec).light;

/** Where each of the broad strokes sits among the numbers that a place of the grid keeps. */
const DUST = 0,
  GAS = 1,
  HUE = 2,
  FAR = 3,
  WARP_X = 4,
  WARP_Y = 5,
  /** How much of the stars' light reaches the place, and how near it is to them. */
  LIT = 6,
  GLOW = 7,
  /** How steeply the dust and the gas fall away towards the stars. */
  DUST_FALL = 8,
  GAS_FALL = 9,
  THIN = 10,
  HEART = 11,
  FIELDS = 12;

type Painting = ReturnType<typeof plan>;

/** The broad strokes of a whole picture of W x H pixels: FIELDS numbers for every GRID-th pixel. */
interface BroadField {
  cols: number;
  rows: number;
  values: Float32Array;
  W: number;
  H: number;
  aspect: number;
}

/** The broad strokes at a pixel, blended from the four places of the grid around it, into `into`. */
function sampleField({ cols, values }: BroadField, px: number, py: number, into: Float32Array): void {
  const gx = px / GRID,
    gy = py / GRID,
    i = Math.floor(gx),
    j = Math.floor(gy),
    u = gx - i,
    v = gy - j;
  const a = (j * cols + i) * FIELDS,
    b = a + cols * FIELDS;
  for (let k = 0; k < FIELDS; k++) {
    const lo = values[a + k] + (values[a + FIELDS + k] - values[a + k]) * u,
      hi = values[b + k] + (values[b + FIELDS + k] - values[b + k]) * u;
    into[k] = lo + (hi - lo) * v;
  }
}

/** One row of the texture of dust and gas, with one pixel to spare at its end. */
interface TextureRow {
  lumps: Float32Array;
  fine: Float32Array;
  /** 1 where nothing is painted, which saves most of the work. */
  empty: Uint8Array;
}

/** The colours that a sky is painted with. */
interface Tints {
  main: RGB[];
  near: RGB[];
  farOff: RGB[];
  space: RGB;
}

/** What the streaks of a painting's gas are made with. */
interface Curtain {
  /** The way up the nebula. */
  up: Place;
  streaky: number;
  f1: PlaneNoise;
  f2: PlaneNoise;
}

/** The fine detail at a pixel: where it is, its texture, and how steeply that falls away towards the stars. */
interface Detail {
  x: number;
  y: number;
  lumps: number;
  fine: number;
  lumpFall: number;
  fineFall: number;
}

/** What the light of a pixel is made of. */
interface Light {
  gas: number;
  bright: number;
  mixNear: number;
  farBody: number;
  cover: number;
  rim: number;
  haze: number;
  skin: number;
  /** A trace of noise, so that faint gradients don't show as steps. */
  dither: number;
  /** Red, green and blue, as they are put together. */
  painted: number[];
}

/**
 * Rows y0..y1 (from the bottom) of the sky: how much light it adds, as sRGB, and in alpha how much
 * of what is behind it the dust and the glowing gas hide. So blend it as `picture + behind * (1 - alpha)`.
 * The gas hides empty space too, which would change the gas's colours, so that much of EMPTY_SPACE is in its light.
 */
export function skyPixels(spec: SkySpec, y0 = 0, y1 = SKY_H, H = SKY_H): Uint8ClampedArray {
  const W = Math.round((H * SKY_W) / SKY_H);
  const painting = plan(spec),
    { aspect, seed } = painting;
  const field = broadField(painting, W, H);
  castShadows(field, painting.light);

  const brush = texture(seed),
    tints = tintsOf(spec);
  const curtain: Curtain = {
    up: painting.up,
    streaky: painting.kind === 'horsehead' ? 0.5 : 0.14,
    f1: brush.f1,
    f2: brush.f2,
  };
  const out = new Uint8ClampedArray(W * (y1 - y0) * 4);
  // All three are written over for every pixel.
  const f = new Float32Array(FIELDS),
    detail: Detail = { x: 0, y: 0, lumps: 0, fine: 0, lumpFall: 0, fineFall: 0 },
    light: Light = {
      gas: 0,
      bright: 0,
      mixNear: 0,
      farBody: 0,
      cover: 0,
      rim: 0,
      haze: 0,
      skin: 0,
      dither: 0,
      painted: [0, 0, 0],
    };
  // The texture of the row being painted and of the one above, so that its slope can be read off its neighbours.
  let below = textureRow(W),
    here = textureRow(W);
  fillTextureRow(field, brush, y0, below);
  for (let py = y0; py < y1; py++) {
    fillTextureRow(field, brush, py + 1, here);
    const grain = makeRng(seed + 7 + py);
    for (let px = 0; px < W; px++) {
      if (below.empty[px]) continue;
      sampleField(field, px, py, f);
      detail.x = (px / W - 0.5) * aspect;
      detail.y = py / H - 0.5;
      detail.lumps = below.lumps[px];
      detail.fine = below.fine[px];
      const to = towards(painting.light, detail.x, detail.y);
      detail.lumpFall = fallTowards(to, below.lumps, here.lumps, px) * H;
      detail.fineFall = fallTowards(to, below.fine, here.fine, px) * H;

      lightGas(light, curtain, f, detail);
      lightDust(light, f, detail);
      light.dither = grain() - 0.5;
      paintPixel(out, ((py - y0) * W + px) * 4, tints, light);
    }
    [below, here] = [here, below];
  }
  return out;
}

/** A painting's broad strokes on the grid, before any shadows. */
function broadField({ broad, aspect }: Painting, W: number, H: number): BroadField {
  const cols = Math.ceil(W / GRID) + 2,
    rows = Math.ceil(H / GRID) + 2;
  // The whole grid, whichever rows are wanted: a shadow can fall from anywhere.
  const values = new Float32Array(cols * rows * FIELDS);
  for (let j = 0, at = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, at += FIELDS) {
      const b = broad(((i * GRID) / W - 0.5) * aspect, (j * GRID) / H - 0.5);
      values[at + DUST] = b.dust;
      values[at + GAS] = b.gas;
      values[at + HUE] = b.hue;
      values[at + FAR] = b.far;
      values[at + WARP_X] = b.warpX;
      values[at + WARP_Y] = b.warpY;
      values[at + THIN] = b.thin;
      values[at + HEART] = b.heart;
    }
  return { cols, rows, values, W, H, aspect };
}

/** Lets the stars' light fall on the broad strokes: what reaches each place, and which slopes it lights. */
function castShadows(field: BroadField, light: Place): void {
  const { cols, rows, values, W, H, aspect } = field;
  for (let j = 0, at = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, at += FIELDS) {
      const x = ((i * GRID) / W - 0.5) * aspect,
        y = (j * GRID) / H - 0.5;
      const to = towards(light, x, y);
      values[at + LIT] = Math.exp(-dustTowards(field, x, y, to) * 14);
      values[at + GLOW] = 1 / (1 + (to.dist / 0.42) ** 2);
      lightSlopes(field, i, j, to);
    }
}

/** How much dust is in the way from a place to the stars. */
function dustTowards(field: BroadField, x: number, y: number, to: ReturnType<typeof towards>): number {
  const { cols, rows, values, W, H, aspect } = field,
    { dx, dy, dist } = to;
  const STEPS = 24,
    STEP = 0.018;
  let inTheWay = 0;
  for (let s = 1; s <= STEPS && s * STEP < dist; s++) {
    const gi = Math.round((((x + dx * s * STEP) / aspect + 0.5) * W) / GRID),
      gj = Math.round(((y + dy * s * STEP + 0.5) * H) / GRID);
    if (gi < 0 || gj < 0 || gi >= cols || gj >= rows) break;
    inTheWay += clamp(values[(gj * cols + gi) * FIELDS + DUST] + 0.004, 0, 0.06);
  }
  return inTheWay;
}

/** How steeply the dust and the gas fall away towards the stars at a place of the grid: such slopes are lit. */
function lightSlopes(
  { cols, rows, values, H }: BroadField,
  i: number,
  j: number,
  to: { dx: number; dy: number },
): void {
  const at = (j * cols + i) * FIELDS;
  const l = i ? -FIELDS : 0,
    r = i < cols - 1 ? FIELDS : 0,
    b = j ? -FIELDS * cols : 0,
    t = j < rows - 1 ? FIELDS * cols : 0;
  const fall = (k: number) =>
    (facing(to, values[at + r + k] - values[at + l + k], values[at + t + k] - values[at + b + k]) / 2 / GRID) * H;
  values[at + DUST_FALL] = fall(DUST);
  values[at + GAS_FALL] = fall(GAS);
}

function tintsOf({ palettes }: SkySpec): Tints {
  const all = palettes.map((p) => p.map(rgb));
  return { main: all[0], near: all[1 % all.length], farOff: all[2 % all.length], space: rgb(EMPTY_SPACE) };
}

const textureRow = (W: number): TextureRow => ({
  lumps: new Float32Array(W + 1),
  fine: new Float32Array(W + 1),
  empty: new Uint8Array(W + 1),
});

/** The texture of a row, dragged along by the broad strokes' swirls. */
function fillTextureRow(field: BroadField, brush: ReturnType<typeof texture>, py: number, into: TextureRow): void {
  const { W, H, aspect } = field,
    f = new Float32Array(FIELDS);
  for (let px = 0; px <= W; px++) {
    sampleField(field, px, py, f);
    into.empty[px] = f[GAS] < 0.002 && f[FAR] < 0.002 && (f[DUST] < -0.12 || f[THIN] > 0.998) ? 1 : 0;
    if (into.empty[px]) {
      into.lumps[px] = into.fine[px] = 0;
      continue;
    }
    const x = (px / W - 0.5) * aspect + f[WARP_X] * TEXTURE_WARP,
      y = py / H - 0.5 + f[WARP_Y] * TEXTURE_WARP;
    into.lumps[px] = brush.lumps(x, y);
    into.fine[px] = brush.fine(x, y);
  }
}

/** How much a row of the texture faces the light at a pixel, by how it rises to the next pixel and to the row above. */
const fallTowards = (to: { dx: number; dy: number }, row: Float32Array, above: Float32Array, px: number): number =>
  facing(to, row[px + 1] - row[px], above[px] - row[px]);

/** The glowing gas at a pixel: lumpy, streaked like a curtain's folds that run towards the stars, and lit from their side. */
function lightGas(light: Light, { up, streaky, f1, f2 }: Curtain, f: Float32Array, detail: Detail): void {
  const { x, y, lumps, fine, lumpFall, fineFall } = detail,
    glow = f[GLOW];
  let gas = f[GAS] * (1 + lumps * 0.5 + fine * 0.09);
  const relief = f[GAS_FALL] * 0.1 + lumpFall * 0.012 + fineFall * 0.002;
  const across = x * up.y - y * up.x + f[WARP_X] * 0.16,
    along = x * up.x + y * up.y;
  gas *=
    1 + streaky * (f2(across * 17, along * 1.3) + 0.6 * f1(across * 43, along * 2) + 0.35 * f2(across * 95, along * 3));
  gas = Math.max(0, gas) * (0.72 + 0.28 * f[LIT]);
  const glare = gas * (0.2 + 0.8 * gas) * (0.06 + 0.75 * f[HEART] + 0.2 * glow) * Math.max(0.45, 1 + relief);
  light.gas = gas;
  light.bright = glare / (1 + 1.6 * glare); // held back, so that ships and shots stand out against it
  // Near the stars the gas takes on the second colour set.
  light.mixNear = clamp01(glow * 1.7 - 0.6 + f[HUE] * 0.9);
  light.farBody = f[FAR] * (0.8 + lumps * 0.5 + fine * 0.1);
}

/** The dust at a pixel: how much it hides, how its lumps catch the light, and the haze boiling off its lit edges. */
function lightDust(light: Light, f: Float32Array, { lumps, fine, lumpFall, fineFall }: Detail): void {
  const height = f[DUST] + lumps * 0.03 + fine * 0.005,
    glow = f[GLOW];
  const cover = smooth(-0.006, 0.022, height) * (1 - f[THIN]);
  const steep = 0.1 + f[DUST_FALL] * 0.3 + lumpFall * 0.024 + fineFall * 0.0025;
  const slope = 0.5 * (steep + Math.sqrt(steep * steep + 0.02)); // no harsh line where a slope turns away
  const reach = f[LIT] * (0.15 + 1.1 * glow);
  light.cover = cover;
  light.rim = cover * (1 - smooth(0.004, 0.03, height)) * slope * reach * 1.1;
  light.haze = (1 - cover) * Math.exp(Math.min(0, height) * 40) * reach * 0.14 * (1 - f[THIN]);
  light.skin =
    cover *
    ((0.0025 + 0.026 * glow * f[HEART]) * Math.max(0.25, 1 + lumps * 2 + fine * 0.3 + lumpFall * 0.03) +
      0.3 * slope * reach);
}

/** Puts a pixel's light together in the sky's colours, into `out` at `o`. */
function paintPixel(
  out: Uint8ClampedArray,
  o: number,
  { main, near, farOff, space }: Tints,
  { gas, bright, mixNear, farBody, cover, rim, haze, skin, dither, painted }: Light,
): void {
  const last = main.length - 1;
  let gasLight = 0; // its brightest colour's
  for (let k = 0 as 0 | 1 | 2; k < 3; k++) {
    const gasColor = ramp(main, gas * 0.72, k) * (1 - mixNear) + ramp(near, gas * 0.72, k) * mixNear;
    const glowing = gasColor * bright * 0.95 + ramp(farOff, farBody * 0.62, k) * farBody * 0.34;
    gasLight = Math.max(gasLight, glowing);
    painted[k] =
      glowing * (1 - cover * 0.97) +
      rim * main[last][k] +
      haze * (main[last][k] + main[Math.max(0, last - 1)][k]) * 0.6 +
      skin * (main[Math.max(0, last - 1)][k] * 0.5 + 0.5 * EARTH[k]);
  }
  // Things behind shine through the thin gas and are lost in the thick, or they would look as if they were in front of it.
  const pastDust = 1 - cover * 0.97,
    pastGas = Math.exp(-gasLight * GAS_HIDES);
  for (let k = 0; k < 3; k++) out[o + k] = srgb(painted[k] + space[k] * pastDust * (1 - pastGas)) + dither;
  out[o + 3] = (1 - pastDust * pastGas) * 255;
}

/** One channel of the colour `t` of the way along a palette. */
function ramp(p: RGB[], t: number, k: 0 | 1 | 2): number {
  const at = clamp01(t) * (p.length - 1),
    i = Math.floor(at);
  return lerp(p[i][k], p[Math.min(p.length - 1, i + 1)][k], at - i);
}

// ---------------------------------------------------------------- galaxies

export const GALAXY_TYPES = ['spiral', 'barred', 'elliptical', 'edgeOn', 'irregular', 'ring', 'lenticular'] as const;
export type GalaxyType = (typeof GALAXY_TYPES)[number];

export interface GalaxySpec {
  type: GalaxyType;
  tint: ColorString;
  seed: number;
  size: number;
}

/** Old stars are yellow, young ones blue, and the gas around the youngest glows pink. */
const OLD = [1, 0.74, 0.46] as const,
  YOUNG = [0.5, 0.68, 1] as const,
  PINK = [1, 0.22, 0.4] as const;

/** What the seed of a galaxy settles about its shape. */
interface Galaxy {
  n1: PlaneNoise;
  n2: PlaneNoise;
  seed: number;
  /** The disc's tilt: 1 is face on. */
  squash: number;
  arms: number;
  wind: number;
  /** Which way round the arms go: 1 or -1. */
  hand: number;
  bar: number;
  ringAt: number;
  off: Place;
}

/** A place in a galaxy: on the picture (x and y, -1 to 1), and in its disc (dx, dy, how far out and how far round). */
interface DiscPlace {
  x: number;
  y: number;
  dx: number;
  dy: number;
  r: number;
  turn: number;
  /** How far out in the bulge. */
  ball: number;
  mottle: number;
}

/** How much there is of each kind of thing at a place. */
interface Starlight {
  old: number;
  young: number;
  pink: number;
  dust: number;
}

function ellipticalGalaxy(_: Galaxy, { r }: DiscPlace, light: Starlight): void {
  light.old = 9 * Math.exp(-7.5 * Math.sqrt(r)) + 0.12 * Math.exp(-r * 4.5);
}

function edgeOnGalaxy({ n1, n2, seed }: Galaxy, { x, y }: DiscPlace, light: Starlight): void {
  const warp = y + 0.03 * Math.sin(x * 3 + seed) * x,
    thick = Math.abs(warp);
  const along = Math.exp(-Math.abs(x) * 3);
  light.old = 1.1 * along * Math.exp(-thick / 0.045) + 1.6 * Math.exp(-Math.hypot(x, y * 1.5) / 0.075);
  light.young = 0.9 * Math.exp(-Math.abs(x) * 2) * Math.exp(-thick / 0.022) * (0.7 + 1.6 * fbm(n1, x * 14, y * 30, 4));
  light.dust =
    Math.exp(-(((warp + 0.012 * fbm(n2, x * 9, 3, 3)) / 0.016) ** 2)) *
    (1 - smooth(0.45, 0.8, Math.abs(x))) *
    (0.95 + fbm(n2, x * 22, y * 40, 3));
}

function irregularGalaxy({ n2, off }: Galaxy, { dx, dy, r, mottle }: DiscPlace, light: Starlight): void {
  const cloud =
    Math.exp(-((Math.hypot(dx - off.x, dy - off.y) / 0.42) ** 2)) * clamp01(0.5 + 1.9 * fbm(n2, dx * 3, dy * 3, 5));
  light.old = 0.35 * Math.exp(-((r / 0.35) ** 2));
  light.young = 1.1 * cloud;
  light.pink = 1.6 * cloud * smooth(0.12, 0.5, mottle);
  light.dust = 0.7 * smooth(0.0, 0.45, fbm(n2, dx * 5 + 40, dy * 5, 5));
}

function ringGalaxy({ n1, n2, ringAt }: Galaxy, { dx, dy, r, ball, mottle }: DiscPlace, light: Starlight): void {
  const at = r + 0.05 * fbm(n2, dx * 3, dy * 3, 3),
    ring = Math.exp(-(((at - ringAt) / 0.075) ** 2));
  const spokes =
    0.12 *
    smooth(0.12, 0.3, r) *
    (1 - smooth(ringAt - 0.1, ringAt, r)) *
    clamp01(0.35 + 2.4 * fbm(n1, dx * 6 + 50, dy * 6, 4));
  light.old = 1.7 * Math.exp(-ball / 0.075) + 0.12 * Math.exp(-r * 3);
  light.young = ring * clamp01(0.6 + 1.8 * mottle) + spokes;
  light.pink = 1.3 * ring * smooth(0.1, 0.5, fbm(n2, dx * 11, dy * 11, 4));
}

/** The old stars of a disc galaxy: a bulge of size `core`, and a disc as bright as `disc`. */
function bulgeAndDisc({ r, ball }: DiscPlace, light: Starlight, core: number, disc: number): void {
  light.old = 1.9 * Math.exp(-ball / core) + disc * Math.exp(-r / 0.3);
}

/** Arms from `start` out, wound tighter towards the middle, ragged, with dust along their inner edge. */
function spiralArms({ n1, n2, arms, wind }: Galaxy, at: DiscPlace, light: Starlight, start: number): void {
  const { dx, dy, r, turn, mottle } = at;
  const wave = arms * (turn - wind * Math.log(Math.max(r, 0.02) / start)) + 2.6 * fbm(n2, dx * 2.6, dy * 2.6, 4);
  const inArm = (0.5 + 0.5 * Math.cos(wave)) ** 2.5,
    inDust = (0.5 + 0.5 * Math.cos(wave + 1.15)) ** 5;
  const begun = smooth(start * 0.7, start * 1.6, r) * (1 - smooth(0.72, 1, r));
  light.young = (2.1 * inArm * clamp01(0.55 + 2 * mottle) + 0.16) * begun * Math.exp(-r / 0.42);
  light.pink = 3 * begun * inArm * smooth(0.12, 0.5, fbm(n1, dx * 15 + 5, dy * 15, 4)) * Math.exp(-r / 0.5);
  light.dust = begun * clamp01(inDust * (0.8 + 2 * mottle) + 0.5 * smooth(0, 0.45, fbm(n2, dx * 9, dy * 9, 5)));
}

function spiralGalaxy(galaxy: Galaxy, at: DiscPlace, light: Starlight): void {
  bulgeAndDisc(at, light, 0.075, 0.4);
  spiralArms(galaxy, at, light, 0.07);
}

function barredGalaxy(galaxy: Galaxy, at: DiscPlace, light: Starlight): void {
  const { bar } = galaxy;
  bulgeAndDisc(at, light, 0.075, 0.4);
  light.old += 0.9 * Math.exp(-(((at.dx / bar) ** 2) ** 2)) * Math.exp(-((at.dy / 0.05) ** 2));
  spiralArms(galaxy, at, light, bar);
}

/** A smooth disc without arms, with one thin ring of dust. */
function lenticularGalaxy(_: Galaxy, at: DiscPlace, light: Starlight): void {
  bulgeAndDisc(at, light, 0.09, 0.3);
  light.dust = 0.7 * Math.exp(-(((at.r - 0.33) / 0.03) ** 2)) * clamp01(0.5 + 2 * at.mottle);
}

const GALAXY_SHAPES: Record<GalaxyType, (galaxy: Galaxy, at: DiscPlace, light: Starlight) => void> = {
  spiral: spiralGalaxy,
  barred: barredGalaxy,
  elliptical: ellipticalGalaxy,
  edgeOn: edgeOnGalaxy,
  irregular: irregularGalaxy,
  ring: ringGalaxy,
  lenticular: lenticularGalaxy,
};

/** A distant galaxy, already tilted, on black (it is added to what is behind it): size x size RGBA pixels. */
export function galaxyPixels({ type, tint, seed, size }: GalaxySpec): Uint8ClampedArray {
  const rng = makeRng(seed),
    n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2);
  const out = new Uint8ClampedArray(size * size * 4);
  const tinted = rgb(tint);
  const squash = type === 'elliptical' ? rng.range(0.55, 0.95) : rng.range(0.35, 0.95);
  const arms = type === 'barred' ? 2 : 2 + Math.floor(rng() * 2),
    wind = rng.range(2.6, 4.2),
    hand = rng() < 0.5 ? 1 : -1;
  const bar = 0.26,
    ringAt = rng.range(0.52, 0.66);
  const off = { x: rng.range(-0.15, 0.15), y: rng.range(-0.15, 0.15) };
  const galaxy: Galaxy = { n1, n2, seed, squash, arms, wind, hand, bar, ringAt, off };
  const shape = GALAXY_SHAPES[type];
  // Both are written over for every pixel.
  const at: DiscPlace = { x: 0, y: 0, dx: 0, dy: 0, r: 0, turn: 0, ball: 0, mottle: 0 },
    light: Starlight = { old: 0, young: 0, pink: 0, dust: 0 };
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 2 - 1,
        y = ((py + 0.5) / size) * 2 - 1;
      const away = Math.hypot(x, y);
      const o = (py * size + px) * 4;
      out[o + 3] = 255;
      if (away >= 1) continue;
      placeInDisc(galaxy, x, y, at);
      light.old = light.young = light.pink = light.dust = 0;
      shape(galaxy, at, light);
      paintStarlight(out, o, light, tinted, away);
    }
  return out;
}

function placeInDisc({ n1, squash, hand }: Galaxy, x: number, y: number, into: DiscPlace): void {
  const dx = x,
    dy = y / squash;
  into.x = x;
  into.y = y;
  into.dx = dx;
  into.dy = dy;
  into.r = Math.hypot(dx, dy);
  into.turn = Math.atan2(dy, dx) * hand;
  into.mottle = fbm(n1, dx * 7 + 20, dy * 7, 4);
  // The bulge is a ball, so it is not squashed as flat as the disc.
  into.ball = Math.hypot(x, y / (0.5 + squash / 2));
}

/** The colour of a pixel of a galaxy, `away` from its middle, fading out towards the picture's edge. */
function paintStarlight(out: Uint8ClampedArray, o: number, light: Starlight, tinted: RGB, away: number): void {
  const { old, young, pink, dust } = light;
  const fade = 1 - smooth(0.72, 1, away),
    clear = 1 - 0.85 * clamp01(dust);
  for (let k = 0 as 0 | 1 | 2; k < 3; k++) {
    const blue = YOUNG[k] * 0.55 + tinted[k] * 0.45,
      red = 1 - (1 - clear) * (0.75 + k * 0.125); // dust lets red through best
    out[o + k] = srgb(
      Math.max(0, (OLD[k] * old + blue * Math.max(0, young)) * red + PINK[k] * pink * clear) * fade * 0.55,
    );
  }
}
