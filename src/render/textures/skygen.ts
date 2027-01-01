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
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
/** The larger of two, with the crease between them rounded off over `k`: joins two shapes. */
const smoothMax = (a: number, b: number, k: number): number => {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

/** Seeded 2D gradient noise, about -1 to 1. */
function gradientNoise(seed: number): (x: number, y: number) => number {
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
function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves: number): number {
  let sum = 0,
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

/** A rounded limb from one point to another, its half-width running from `r0` to `r1`. */
function limb(u: number, v: number, u0: number, v0: number, u1: number, v1: number, r0: number, r1: number): number {
  const du = u1 - u0,
    dv = v1 - v0;
  const t = clamp01(((u - u0) * du + (v - v0) * dv) / (du * du + dv * dv));
  return lerp(r0, r1, t) - Math.hypot(u - u0 - du * t, v - v0 - dv * t);
}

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
  const lightAt =
    kind === 'bubble'
      ? { u: 0, v: 0.42 }
      : kind === 'horsehead'
        ? { u: rng.range(-0.3, 0.3), v: 0.72 }
        : { u: rng.range(-0.35, 0.35), v: 0.7 };
  const light = { x: foot.x + lightAt.u * cos - lightAt.v * sin, y: foot.y + lightAt.u * sin + lightAt.v * cos };
  const shape = kind === 'pillars' ? pillars(rng) : kind === 'horsehead' ? horsehead(rng) : null;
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

/** Where the stars that light a painting are: right and up from its middle, in picture heights. */
export const skyLight = (spec: SkySpec): { x: number; y: number } => plan(spec).light;

/**
 * Rows y0..y1 (from the bottom) of the sky: how much light it adds, as sRGB, and in alpha how much
 * of what is behind it the dust and the glowing gas hide. So blend it as `picture + behind * (1 - alpha)`.
 * The gas hides empty space too, which would change the gas's colours, so that much of EMPTY_SPACE is in its light.
 */
export function skyPixels(spec: SkySpec, y0 = 0, y1 = SKY_H, H = SKY_H): Uint8ClampedArray {
  const W = Math.round((H * SKY_W) / SKY_H);
  const { broad, light, up, aspect, seed, kind } = plan(spec);
  const cols = Math.ceil(W / GRID) + 2,
    rows = Math.ceil(H / GRID) + 2;
  // The whole grid, whichever rows are wanted: a shadow can fall from anywhere.
  const FIELDS = 12,
    grid = new Float32Array(cols * rows * FIELDS);
  for (let j = 0, at = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, at += FIELDS) {
      const b = broad(((i * GRID) / W - 0.5) * aspect, (j * GRID) / H - 0.5);
      grid[at] = b.dust;
      grid[at + 1] = b.gas;
      grid[at + 2] = b.hue;
      grid[at + 3] = b.far;
      grid[at + 4] = b.warpX;
      grid[at + 5] = b.warpY;
      grid[at + 10] = b.thin;
      grid[at + 11] = b.heart;
    }
  // How much light reaches each place: look towards the stars and add up the dust in the way.
  const STEPS = 24,
    STEP = 0.018;
  for (let j = 0, at = 0; j < rows; j++)
    for (let i = 0; i < cols; i++, at += FIELDS) {
      const x = ((i * GRID) / W - 0.5) * aspect,
        y = (j * GRID) / H - 0.5;
      const to = towards(light, x, y),
        { dx, dy, dist: d } = to;
      let inTheWay = 0;
      for (let s = 1; s <= STEPS && s * STEP < d; s++) {
        const gi = Math.round((((x + dx * s * STEP) / aspect + 0.5) * W) / GRID),
          gj = Math.round(((y + dy * s * STEP + 0.5) * H) / GRID);
        if (gi < 0 || gj < 0 || gi >= cols || gj >= rows) break;
        inTheWay += clamp(grid[(gj * cols + gi) * FIELDS] + 0.004, 0, 0.06);
      }
      grid[at + 6] = Math.exp(-inTheWay * 14);
      grid[at + 7] = 1 / (1 + (d / 0.42) ** 2);
      // How steeply the dust and the gas fall away towards the stars: such slopes are lit.
      const l = i ? -FIELDS : 0,
        r = i < cols - 1 ? FIELDS : 0,
        b = j ? -FIELDS * cols : 0,
        t = j < rows - 1 ? FIELDS * cols : 0;
      const fall = (k: number) =>
        (facing(to, grid[at + r + k] - grid[at + l + k], grid[at + t + k] - grid[at + b + k]) / 2 / GRID) * H;
      grid[at + 8] = fall(0);
      grid[at + 9] = fall(1);
    }

  const palettes = spec.palettes.map((p) => p.map(rgb));
  const main = palettes[0],
    near = palettes[1 % palettes.length],
    farOff = palettes[2 % palettes.length];
  const ramp = (p: RGB[], t: number, k: 0 | 1 | 2) => {
    const at = clamp01(t) * (p.length - 1),
      i = Math.floor(at);
    return lerp(p[i][k], p[Math.min(p.length - 1, i + 1)][k], at - i);
  };

  const space = rgb(EMPTY_SPACE);
  const { f1, f2, lumps: lumpsAt, fine: fineAt } = texture(seed);
  const out = new Uint8ClampedArray(W * (y1 - y0) * 4);
  const f = new Float32Array(FIELDS),
    painted = [0, 0, 0];
  const sample = (px: number, py: number) => {
    const gx = px / GRID,
      gy = py / GRID,
      i = Math.floor(gx),
      j = Math.floor(gy),
      u = gx - i,
      v = gy - j;
    const a = (j * cols + i) * FIELDS,
      b = a + cols * FIELDS;
    for (let k = 0; k < FIELDS; k++) {
      const lo = grid[a + k] + (grid[a + FIELDS + k] - grid[a + k]) * u,
        hi = grid[b + k] + (grid[b + FIELDS + k] - grid[b + k]) * u;
      f[k] = lo + (hi - lo) * v;
    }
  };
  // The texture of dust and gas, a row at a time so that its slope can be read off its neighbours:
  // lumps like a cauliflower's, with round tops and creases between them, and a fine grain.
  type Row = {
    lumps: Float32Array;
    fine: Float32Array;
    /** 1 where nothing is painted, which saves most of the work. */
    empty: Uint8Array;
  };
  const row = (): Row => ({
    lumps: new Float32Array(W + 1),
    fine: new Float32Array(W + 1),
    empty: new Uint8Array(W + 1),
  });
  const fill = (py: number, into: Row) => {
    for (let px = 0; px <= W; px++) {
      sample(px, py);
      into.empty[px] = f[1] < 0.002 && f[3] < 0.002 && (f[0] < -0.12 || f[10] > 0.998) ? 1 : 0;
      if (into.empty[px]) {
        into.lumps[px] = into.fine[px] = 0;
        continue;
      }
      const x = (px / W - 0.5) * aspect + f[4] * TEXTURE_WARP,
        y = py / H - 0.5 + f[5] * TEXTURE_WARP;
      into.lumps[px] = lumpsAt(x, y);
      into.fine[px] = fineAt(x, y);
    }
  };
  let below = row(),
    here = row();
  fill(y0, below);
  const streaky = kind === 'horsehead' ? 0.5 : 0.14;
  const last = main.length - 1;
  for (let py = y0; py < y1; py++) {
    fill(py + 1, here);
    const grain = makeRng(seed + 7 + py); // a trace of noise, so that faint gradients don't show as steps
    for (let px = 0; px < W; px++) {
      if (below.empty[px]) continue;
      sample(px, py);
      const x = (px / W - 0.5) * aspect,
        y = py / H - 0.5;
      const lumps = below.lumps[px],
        fine = below.fine[px],
        height = f[0] + lumps * 0.03 + fine * 0.005,
        hue = f[2],
        far = f[3],
        lit = f[6],
        glow = f[7];
      const to = towards(light, x, y);

      // Glowing gas, its billows lit from the stars' side.
      const fall = (now: Float32Array, next: Float32Array) => facing(to, now[px + 1] - now[px], next[px] - now[px]) * H;
      const lumpFall = fall(below.lumps, here.lumps),
        fineFall = fall(below.fine, here.fine);
      let gas = f[1] * (1 + lumps * 0.5 + fine * 0.09);
      const relief = f[9] * 0.1 + lumpFall * 0.012 + fineFall * 0.002;
      // A curtain's folds: streaks that run towards the stars.
      const across = x * up.y - y * up.x + f[4] * 0.16,
        along = x * up.x + y * up.y;
      gas *=
        1 +
        streaky * (f2(across * 17, along * 1.3) + 0.6 * f1(across * 43, along * 2) + 0.35 * f2(across * 95, along * 3));
      gas = Math.max(0, gas) * (0.72 + 0.28 * lit);
      const glare = gas * (0.2 + 0.8 * gas) * (0.06 + 0.75 * f[11] + 0.2 * glow) * Math.max(0.45, 1 + relief);
      const bright = glare / (1 + 1.6 * glare); // held back, so that ships and shots stand out against it
      // Near the stars the gas takes on the second colour set.
      const mixNear = clamp01(glow * 1.7 - 0.6 + hue * 0.9);
      const farBody = far * (0.8 + lumps * 0.5 + fine * 0.1);

      // Dust: how much it hides, how its lumps catch the light, and the haze boiling off its lit edges.
      const cover = smooth(-0.006, 0.022, height) * (1 - f[10]);
      const steep = 0.1 + f[8] * 0.3 + lumpFall * 0.024 + fineFall * 0.0025;
      const slope = 0.5 * (steep + Math.sqrt(steep * steep + 0.02)); // no harsh line where a slope turns away
      const reach = lit * (0.15 + 1.1 * glow);
      const rim = cover * (1 - smooth(0.004, 0.03, height)) * slope * reach * 1.1;
      const haze = (1 - cover) * Math.exp(Math.min(0, height) * 40) * reach * 0.14 * (1 - f[10]);
      const skin =
        cover *
        ((0.0025 + 0.026 * glow * f[11]) * Math.max(0.25, 1 + lumps * 2 + fine * 0.3 + lumpFall * 0.03) +
          0.3 * slope * reach);

      const o = ((py - y0) * W + px) * 4,
        dither = grain() - 0.5;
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
    [below, here] = [here, below];
  }
  return out;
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

/** A distant galaxy, already tilted, on black (it is added to what is behind it): size x size RGBA pixels. */
export function galaxyPixels({ type, tint, seed, size }: GalaxySpec): Uint8ClampedArray {
  const rng = makeRng(seed),
    n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2);
  const out = new Uint8ClampedArray(size * size * 4);
  const tinted = rgb(tint);
  const squash = type === 'elliptical' ? rng.range(0.55, 0.95) : rng.range(0.35, 0.95); // the disc's tilt: 1 is face on
  const arms = type === 'barred' ? 2 : 2 + Math.floor(rng() * 2),
    wind = rng.range(2.6, 4.2),
    hand = rng() < 0.5 ? 1 : -1;
  const bar = 0.26,
    ringAt = rng.range(0.52, 0.66);
  const off = { x: rng.range(-0.15, 0.15), y: rng.range(-0.15, 0.15) };
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 2 - 1,
        y = ((py + 0.5) / size) * 2 - 1;
      const away = Math.hypot(x, y);
      const o = (py * size + px) * 4;
      out[o + 3] = 255;
      if (away >= 1) continue;
      // Where in the disc this is, and how far out.
      const dx = x,
        dy = y / squash,
        r = Math.hypot(dx, dy),
        turn = Math.atan2(dy, dx) * hand;
      const mottle = fbm(n1, dx * 7 + 20, dy * 7, 4);
      let old = 0,
        young = 0,
        pink = 0,
        dust = 0;
      // The bulge is a ball, so it is not squashed as flat as the disc.
      const ball = Math.hypot(x, y / (0.5 + squash / 2));
      if (type === 'elliptical') {
        old = 9 * Math.exp(-7.5 * Math.sqrt(r)) + 0.12 * Math.exp(-r * 4.5);
      } else if (type === 'edgeOn') {
        const warp = y + 0.03 * Math.sin(x * 3 + seed) * x,
          thick = Math.abs(warp);
        const along = Math.exp(-Math.abs(x) * 3);
        old = 1.1 * along * Math.exp(-thick / 0.045) + 1.6 * Math.exp(-Math.hypot(x, y * 1.5) / 0.075);
        young = 0.9 * Math.exp(-Math.abs(x) * 2) * Math.exp(-thick / 0.022) * (0.7 + 1.6 * fbm(n1, x * 14, y * 30, 4));
        dust =
          Math.exp(-(((warp + 0.012 * fbm(n2, x * 9, 3, 3)) / 0.016) ** 2)) *
          (1 - smooth(0.45, 0.8, Math.abs(x))) *
          (0.95 + fbm(n2, x * 22, y * 40, 3));
      } else if (type === 'irregular') {
        const cloud =
          Math.exp(-((Math.hypot(dx - off.x, dy - off.y) / 0.42) ** 2)) *
          clamp01(0.5 + 1.9 * fbm(n2, dx * 3, dy * 3, 5));
        old = 0.35 * Math.exp(-((r / 0.35) ** 2));
        young = 1.1 * cloud;
        pink = 1.6 * cloud * smooth(0.12, 0.5, mottle);
        dust = 0.7 * smooth(0.0, 0.45, fbm(n2, dx * 5 + 40, dy * 5, 5));
      } else if (type === 'ring') {
        const at = r + 0.05 * fbm(n2, dx * 3, dy * 3, 3),
          ring = Math.exp(-(((at - ringAt) / 0.075) ** 2));
        const spokes =
          0.12 *
          smooth(0.12, 0.3, r) *
          (1 - smooth(ringAt - 0.1, ringAt, r)) *
          clamp01(0.35 + 2.4 * fbm(n1, dx * 6 + 50, dy * 6, 4));
        old = 1.7 * Math.exp(-ball / 0.075) + 0.12 * Math.exp(-r * 3);
        young = ring * clamp01(0.6 + 1.8 * mottle) + spokes;
        pink = 1.3 * ring * smooth(0.1, 0.5, fbm(n2, dx * 11, dy * 11, 4));
      } else {
        const disc = Math.exp(-r / 0.3),
          smoothDisc = type === 'lenticular';
        old = 1.9 * Math.exp(-ball / (smoothDisc ? 0.09 : 0.075)) + (smoothDisc ? 0.3 : 0.4) * disc;
        if (type === 'barred') old += 0.9 * Math.exp(-(((dx / bar) ** 2) ** 2)) * Math.exp(-((dy / 0.05) ** 2));
        if (smoothDisc) {
          dust = 0.7 * Math.exp(-(((r - 0.33) / 0.03) ** 2)) * clamp01(0.5 + 2 * mottle);
        } else {
          // Arms wound tighter towards the middle, ragged, with dust along their inner edge.
          const start = type === 'barred' ? bar : 0.07;
          const wave =
            arms * (turn - wind * Math.log(Math.max(r, 0.02) / start)) + 2.6 * fbm(n2, dx * 2.6, dy * 2.6, 4);
          const inArm = (0.5 + 0.5 * Math.cos(wave)) ** 2.5,
            inDust = (0.5 + 0.5 * Math.cos(wave + 1.15)) ** 5;
          const begun = smooth(start * 0.7, start * 1.6, r) * (1 - smooth(0.72, 1, r));
          young = (2.1 * inArm * clamp01(0.55 + 2 * mottle) + 0.16) * begun * Math.exp(-r / 0.42);
          pink = 3 * begun * inArm * smooth(0.12, 0.5, fbm(n1, dx * 15 + 5, dy * 15, 4)) * Math.exp(-r / 0.5);
          dust = begun * clamp01(inDust * (0.8 + 2 * mottle) + 0.5 * smooth(0, 0.45, fbm(n2, dx * 9, dy * 9, 5)));
        }
      }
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
  return out;
}
