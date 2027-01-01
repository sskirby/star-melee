// The pixel maths behind the planets: a world's lie of the land, colours, seas, lights
// and clouds, worked out for any spot on a ball and baked into pictures. Plain numbers
// in and out, with no DOM or WebGL, so the texture workers (src/render/textures/texture-jobs.ts) can make them.
// src/render/fx/planet.ts lights and draws them.
//
// The pictures are the six faces of a cube map, which the GPU looks up by direction from
// the middle: no seams, nothing pinched at the poles, and the clouds can turn on their own.
//
// Everything here works on the unit ball, with y through the poles. Noise is about -0.7 to 0.7.

import { Color } from 'three';
import { FULL_TURN } from '../../maths/angles.ts';
import { clamp01, lerp, rampDown } from '../../maths/curves.ts';
import { from, strew, type Mark } from './rockgen.ts';
import type { Theme } from '../../sim/world/theme.ts';
import { smooth, slopeNormal } from './texgen.ts';
import { lookUp, makeRng, type Rng } from '../../maths/util.ts';

/** What to make: see `variety.centralBodyTypes` (src/config/config-fields/game.ts) for what each field does. */
export type PlanetSpec = Partial<Pick<Theme['centralBody'], 'look' | 'colors' | 'clouds' | 'land' | 'iceCaps'>>;

/** One cube face of a planet's pictures, `size` pixels square. */
export interface PlanetPixels {
  /** Colour, and in alpha how much it glints (open water, bare ice). */
  surface: Uint8ClampedArray;
  /** The way the ground faces, and in alpha what glows by itself: city lights, lava. */
  relief: Uint8ClampedArray;
  /** How thick the clouds are, one byte a pixel; null for a world without any. */
  clouds: Uint8ClampedArray | null;
}

/** The six faces of a cube map, in the GPU's order: each names the directions of its middle, its picture's right and its picture's bottom. */
const FACES = [
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, -1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, 1],
    [0, -1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, 0, 1],
    [1, 0, 0],
    [0, -1, 0],
  ],
  [
    [0, 0, -1],
    [-1, 0, 0],
    [0, -1, 0],
  ],
] as const;
export const PLANET_FACES = FACES.length;

type Vec = [number, number, number];

/** The direction that pixel (i, j) of a cube face shows. Pixels past its edges carry on over the ball. */
export function faceDirection(face: number, size: number, i: number, j: number, out: Vec): Vec {
  const [mid, right, down] = FACES[face],
    s = (2 * i + 1) / size - 1,
    t = (2 * j + 1) / size - 1,
    l = 1 / Math.sqrt(1 + s * s + t * t);
  for (let k = 0; k < 3; k++) out[k] = (mid[k] + right[k] * s + down[k] * t) * l;
  return out;
}

// ---------------------------------------------------------------- noise

/** The numbers 0 to 255 in a random order, twice over. */
function shuffled(rng: Rng): Uint8Array {
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)),
      was = perm[i];
    perm[i] = perm[j];
    perm[j] = was;
  }
  perm.copyWithin(256, 0, 256);
  return perm;
}

type Noise3 = (x: number, y: number, z: number) => number;

/** Seeded 3D gradient noise: finer and less blocky than the value noise in src/render/textures/texgen.ts. */
function gradientNoise(seed: number): Noise3 {
  const rng = makeRng(seed),
    perm = shuffled(rng);
  // Which way each corner of the grid leans, by where its number stands in `perm` (one look-up less).
  const gx = new Float64Array(512),
    gy = new Float64Array(512),
    gz = new Float64Array(512);
  const lean = Array.from({ length: 256 }, () => {
    const z = rng() * 2 - 1,
      a = rng() * FULL_TURN,
      flat = Math.sqrt(1 - z * z);
    return [Math.cos(a) * flat * 1.5, Math.sin(a) * flat * 1.5, z * 1.5];
  });
  for (let i = 0; i < 512; i++) [gx[i], gy[i], gz[i]] = lean[perm[i]];
  // Written out by hand (no helper calls): this runs tens of millions of times a planet.
  return (x, y, z) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      zi = Math.floor(z),
      xf = x - xi,
      yf = y - yi,
      zf = z - zi;
    const X = xi & 255,
      Y = yi & 255,
      Z = zi & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10),
      v = yf * yf * yf * (yf * (yf * 6 - 15) + 10),
      w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
    const a = perm[X] + Y,
      b = perm[X + 1] + Y;
    const aa = perm[a] + Z,
      ab = perm[a + 1] + Z,
      ba = perm[b] + Z,
      bb = perm[b + 1] + Z;
    const x1 = xf - 1,
      y1 = yf - 1,
      z1 = zf - 1;
    const n000 = gx[aa] * xf + gy[aa] * yf + gz[aa] * zf,
      n100 = gx[ba] * x1 + gy[ba] * yf + gz[ba] * zf;
    const n010 = gx[ab] * xf + gy[ab] * y1 + gz[ab] * zf,
      n110 = gx[bb] * x1 + gy[bb] * y1 + gz[bb] * zf;
    const n001 = gx[aa + 1] * xf + gy[aa + 1] * yf + gz[aa + 1] * z1,
      n101 = gx[ba + 1] * x1 + gy[ba + 1] * yf + gz[ba + 1] * z1;
    const n011 = gx[ab + 1] * xf + gy[ab + 1] * y1 + gz[ab + 1] * z1,
      n111 = gx[bb + 1] * x1 + gy[bb + 1] * y1 + gz[bb + 1] * z1;
    const n00 = n000 + (n100 - n000) * u,
      n10 = n010 + (n110 - n010) * u,
      n01 = n001 + (n101 - n001) * u,
      n11 = n011 + (n111 - n011) * u;
    const n0 = n00 + (n10 - n00) * v,
      n1 = n01 + (n11 - n01) * v;
    return n0 + (n1 - n0) * w;
  };
}

/** `octaves` layers of a noise, each half as strong and twice as fine as the last. */
function fbm(noise: Noise3, x0: number, y0: number, z0: number, octaves: number): number {
  let x = x0,
    y = y0,
    z = z0,
    sum = 0,
    amp = 0.6;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y, z);
    x = x * 2.03 + 17.3;
    y = y * 2.03 + 9.1;
    z = z * 2.03 + 5.7;
    amp *= 0.5;
  }
  return sum;
}

/** Mountain chains: sharp crests, 0 to about 1, with the finer ones on the flanks of the bigger. */
function ridges(noise: Noise3, x0: number, y0: number, z0: number, octaves: number): number {
  let x = x0,
    y = y0,
    z = z0,
    sum = 0,
    amp = 0.55,
    on = 1;
  for (let i = 0; i < octaves; i++) {
    const crest = 1 - Math.min(1, Math.abs(noise(x, y, z)) * 1.7),
      sharp = crest * crest * on;
    sum += amp * sharp;
    on = Math.min(1, sharp * 1.6);
    x = x * 2.1 + 3.1;
    y = y * 2.1 + 7.7;
    z = z * 2.1 + 1.3;
    amp *= 0.5;
  }
  return sum;
}

// ---------------------------------------------------------------- worlds

/** One spot of a planet's surface. */
interface Spot {
  /** How high it stands above the ball, in planet radii (steeper than life: it is what the light catches). */
  height: number;
  /** Colour, in linear light. */
  r: number;
  g: number;
  b: number;
  gloss: number;
  glow: number;
}
type World = (x: number, y: number, z: number, out: Spot) => void;

interface Palette {
  low: Color;
  mid: Color;
  high: Color;
  accent: Color;
  /** A gas giant's great spot, and the colours of its odd belts. */
  storm: Color;
  warm: Color;
  cool: Color;
}

const paint = (out: Spot, c: Color, k = 1): void => {
  out.r = c.r * k;
  out.g = c.g * k;
  out.b = c.b * k;
};
/** Paint over what is there, `t` of the way. */
const over = (out: Spot, c: Color, t: number, k = 1): void => {
  out.r = lerp(out.r, c.r * k, t);
  out.g = lerp(out.g, c.g * k, t);
  out.b = lerp(out.b, c.b * k, t);
};
const shade = (out: Spot, k: number): void => {
  out.r *= k;
  out.g *= k;
  out.b *= k;
};

const REEF = new Color('#5fd8d0'),
  SAND = new Color('#e8d6a4');

/**
 * Seas and continents: deep water shoaling to turquoise along the coasts, forests where it rains and
 * deserts where it doesn't, rivers, snow-capped mountain chains, ice at the poles and, at night, the lights of cities.
 */
function terran(p: Palette, seed: number, spec: PlanetSpec): World {
  const n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2);
  const water = spec.look === 'water',
    land = spec.land ?? (water ? -0.3 : 0.02),
    iceCaps = spec.iceCaps ?? 0.72;
  const abyss = p.low.clone().multiplyScalar(0.16),
    sea = p.low.clone().multiplyScalar(0.62),
    shelf = p.low.clone().lerp(REEF, 0.6).multiplyScalar(0.85);
  const forest = p.mid.clone().lerp(new Color('#1f7a2c'), 0.35).multiplyScalar(0.5),
    plain = p.mid.clone().lerp(p.high, 0.2).multiplyScalar(0.85);
  const desert = p.high.clone().lerp(SAND, 0.45),
    rock = p.high.clone().multiplyScalar(0.42),
    tundra = p.high.clone().lerp(p.accent, 0.3).multiplyScalar(0.5);
  return (x, y, z, out) => {
    const wx = fbm(n1, x * 1.7 + 11, y * 1.7, z * 1.7, 3),
      wy = fbm(n1, x * 1.7, y * 1.7 + 23, z * 1.7, 3),
      wz = fbm(n1, x * 1.7, y * 1.7, z * 1.7 + 37, 3);
    const px = x * 1.35 + wx * 0.7,
      py = y * 1.35 + wy * 0.7,
      pz = z * 1.35 + wz * 0.7;
    // How far above the waterline.
    let up = fbm(n2, px, py, pz, 7) + land;
    // Ocean worlds have few continents, but chains of islands wherever the sea floor rises.
    if (water) up = Math.max(up, ridges(n1, x * 2.4 + wx, y * 2.4 + wy, z * 2.4 + wz, 5) * 0.62 - 0.36 + wy * 0.35);
    const lat = Math.abs(y),
      grain = n2(x * 46, y * 46, z * 46);
    out.glow = 0;
    if (up < 0) {
      // Darkest over the deep; currents and banks show through where it is shallower.
      const deep = -up + n1(x * 5 + wx * 3, y * 5, z * 5) * 0.05;
      paint(out, abyss);
      over(out, sea, smooth(0.42, 0.06, deep));
      over(out, shelf, smooth(0.075, 0.004, deep) * 0.9);
      out.height = 0;
      out.gloss = 1;
      // Glowing plankton, stirred into streaks by the currents.
      if (water)
        out.glow =
          0.55 *
          smooth(0.13, 0.0, Math.abs(fbm(n1, x * 3 + wx * 2, y * 3 + wy * 2, z * 3, 4))) *
          smooth(0.0, 0.3, wx + 0.12);
    } else {
      const rain =
        fbm(n1, x * 2.1 + 51, y * 2.1, z * 2.1, 4) +
        smooth(0.2, 0, lat) * 0.3 -
        smooth(0.12, 0.3, lat) * smooth(0.62, 0.4, lat) * 0.22;
      const inland = smooth(0.02, 0.2, up),
        range = ridges(n2, x * 2.7 + wy, y * 2.7 + wz, z * 2.7 + wx, 6);
      const peak = range * smooth(0.0, 0.14, up) * smooth(-0.25, 0.25, wz + 0.05);
      paint(out, plain);
      over(out, forest, smooth(-0.1, 0.12, rain));
      over(out, desert, smooth(-0.1, -0.27, rain));
      over(out, tundra, smooth(iceCaps - 0.28, iceCaps - 0.06, lat));
      shade(out, 1 + grain * 0.35 + wx * 0.3);
      // Rivers find their way down to the sea, with green banks.
      const river = Math.abs(fbm(n1, x * 4.2 + wx * 1.5, y * 4.2 + 80, z * 4.2, 4)),
        wet = 1 - smooth(0.2, 0.5, peak);
      over(out, forest, smooth(0.05, 0.015, river) * wet * 0.6);
      over(out, sea, smooth(0.012, 0.004, river) * wet * (1 - inland * 0.4));
      over(out, rock, smooth(0.3, 0.55, peak));
      over(out, SAND, smooth(0.012, 0.0, up) * 0.7);
      over(out, p.accent, smooth(0.62, 0.74, peak + lat * 0.22 + grain * 0.06));
      out.height = up * 0.02 + peak * 0.034 + grain * 0.0007;
      out.gloss = 0;
      // Cities: towns strewn thickly round the coasts and along rivers, thinning out inland.
      const crowd =
        fbm(n2, x * 4 + 31, y * 4, z * 4, 3) + smooth(0.14, 0.01, up) * 0.24 + smooth(0.05, 0.0, river) * 0.12 - 0.1;
      const town = n1(x * 62, y * 62, z * 62) + n2(x * 31, y * 31 + 7, z * 31) * 0.5;
      out.glow =
        smooth(0.0, 0.3, crowd) *
        smooth(0.08, 0.5, town) *
        smooth(0.5, 0.25, peak) *
        smooth(iceCaps, iceCaps - 0.15, lat);
    }
    // Ice caps with ragged edges, breaking up into floes at sea.
    if (iceCaps >= 1) return;
    const edge = lat + fbm(n1, x * 5, y * 5, z * 5, 4) * 0.16 - iceCaps;
    const ice =
      up < 0
        ? smooth(0.0, 0.02, edge) * smooth(0.02, 0.05, Math.abs(n2(x * 17 + wx * 5, y * 17, z * 17)) + edge * 0.6)
        : smooth(-0.04, 0.05, edge);
    if (ice > 0) {
      over(out, p.accent, ice, 0.78 + wx * 0.16 + grain * 0.04);
      out.gloss *= 1 - ice;
      out.glow *= 1 - ice;
      out.height += ice * 0.004;
    }
  };
}

/** A frozen world, like Europa and Enceladus: old ice crossed by cracks with ridges heaved up on either side, bare blue ice, snow, and craters. */
function ice(p: Palette, seed: number): World {
  const n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2),
    rng = makeRng(seed + 3);
  const deep = p.low.clone().multiplyScalar(0.35),
    crack = p.low.clone().lerp(new Color('#6a3a28'), 0.4).multiplyScalar(0.45),
    blue = p.low.clone().lerp(new Color('#1fa4e0'), 0.5);
  const craters = [...strew(rng, 5, 0.1, 0.2, 5), ...strew(rng, 60, 0.02, 0.08, 2.4)];
  const arcs = strew(rng, 17, 1, 1).map((c) => ({
    ...c,
    off: (rng() - 0.5) * 1.1,
    bend: 0.08 + rng() * 0.22,
    width: 0.006 + 0.007 * rng() ** 2,
  }));
  return (x, y, z, out) => {
    const wx = fbm(n1, x * 1.5 + 5, y * 1.5, z * 1.5, 4),
      wy = fbm(n1, x * 1.5, y * 1.5 + 15, z * 1.5, 4),
      wz = fbm(n1, x * 1.5, y * 1.5, z * 1.5 + 25, 4);
    const lie = fbm(n2, x * 1.8 + wx, y * 1.8 + wy, z * 1.8 + wz, 6),
      grain = fbm(n1, x * 24, y * 24, z * 24, 3);
    paint(out, p.mid, 0.8);
    over(out, p.high, smooth(-0.05, 0.25, lie));
    over(out, deep, smooth(0.0, -0.36, lie) * 0.85);
    const bare = smooth(0.05, 0.3, wz - lie * 0.4);
    over(out, blue, bare * 0.7, 0.8);
    out.height = lie * 0.018 + grain * 0.0025;
    out.gloss = bare * 0.75;
    out.glow = 0;
    // Cracks: long doubled arcs right across the world, then a web of finer ones.
    let split = 0;
    const cut = (line: number, width: number, strength: number, relief: number): void => {
      if (line > width * 4 || strength <= 0) return;
      const core = smooth(width * 1.2, 0, line) * strength,
        lip = smooth(width * 4, width * 1.6, line) * smooth(width * 0.7, width * 1.5, line) * strength;
      out.height += (lip * 0.005 - core * 0.007) * relief;
      over(out, crack, smooth(width * 4, width, line) * strength * 0.3);
      over(out, crack, core * 0.9);
      over(out, p.accent, lip * 0.5);
      split = Math.max(split, core);
    };
    const jag = n1(x * 7, y * 7, z * 7) * 0.02;
    for (const a of arcs) {
      const line = Math.abs(x * a.x + y * a.y + z * a.z - a.off + wx * a.bend + wy * 0.06 + jag * 0.7);
      if (line < a.width * 4)
        cut(line, a.width * (0.75 + wz), smooth(-0.3, 0.1, n2(x * 1.3 + a.off * 40, y * 1.3, z * 1.3)), 0.85);
    }
    cut(Math.abs(n2(x * 3.1 + wy * 0.4, y * 3.1 + wx * 0.4, z * 3.1) + jag), 0.012, smooth(-0.02, 0.22, wy), 0.45);
    cut(Math.abs(n1(x * 6.5 + wx, y * 6.5 + wy, z * 6.5) + jag), 0.02, smooth(0.02, 0.28, wx), 0.3);
    for (const c of craters) {
      const d = from(c, x, y, z);
      if (d === Infinity) continue;
      const ragged = d + grain * 0.12;
      if (ragged < 1) {
        out.height += c.size * (0.05 * smooth(0.7, 1, ragged) - 0.09 * (1 - ragged * ragged));
        over(out, blue, smooth(1, 0.5, ragged) * 0.5, 0.75);
      } else out.height += c.size * 0.05 * rampDown(ragged - 1, 0.6) ** 2;
      // Fresh ice thrown out in rays.
      if (c.size > 0.09) {
        const far = clamp01((ragged - 1) / 4),
          ray = smooth(
            0.0,
            0.35,
            n1(
              ((x - c.x) * 2.2) / (c.size * d) + c.tone * 50,
              ((y - c.y) * 2.2) / (c.size * d),
              ((z - c.z) * 2.2) / (c.size * d),
            ),
          );
        if (ragged > 1) over(out, p.accent, (1 - far) ** 2 * (0.25 + 0.75 * ray) * 0.85);
      }
    }
    const lat = Math.abs(y),
      snow = smooth(0.66, 0.84, lat + lie * 0.35 + grain * 0.12);
    over(out, p.accent, snow);
    out.gloss *= 1 - snow;
    shade(out, 1 + grain * 0.22);
    // Light from the sea below, down in the cracks.
    out.glow = split * 0.55 * smooth(-0.05, 0.2, wx);
  };
}

/** The nearest and second nearest of points strewn one to a unit cube of space: their gap is 0 on the border between two cells. */
function cells(
  seed: number,
): (x: number, y: number, z: number, out: { near: number; next: number; id: number }) => void {
  const rng = makeRng(seed),
    perm = shuffled(rng),
    at = Float32Array.from({ length: 256 * 3 }, () => rng());
  return (x, y, z, out) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      zi = Math.floor(z);
    let near = 9,
      next = 9,
      id = 0;
    for (let a = -1; a <= 1; a++)
      for (let b = -1; b <= 1; b++)
        for (let c = -1; c <= 1; c++) {
          const h = perm[perm[perm[(xi + a) & 255] + ((yi + b) & 255)] + ((zi + c) & 255)];
          const dx = xi + a + at[h * 3] - x,
            dy = yi + b + at[h * 3 + 1] - y,
            dz = zi + c + at[h * 3 + 2] - z,
            d = dx * dx + dy * dy + dz * dz;
          if (d < near) {
            next = near;
            near = d;
            id = h;
          } else if (d < next) next = d;
        }
    out.near = Math.sqrt(near);
    out.next = Math.sqrt(next);
    out.id = id / 255;
  };
}

/** A world of fire: plates of black crust adrift on lava that glows in the gaps, seas of it with rafts of slag, and volcanoes streaked with their own rivers. */
function magma(p: Palette, seed: number): World {
  const n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2),
    plates = cells(seed + 3),
    slag = cells(seed + 4),
    cell = { near: 0, next: 0, id: 0 };
  const volcanoes = strew(makeRng(seed + 5), 9, 0.12, 0.26, 2.2);
  const ash = p.mid.clone().multiplyScalar(2.8),
    glass = p.low.clone().multiplyScalar(0.55),
    baked = p.mid.clone().lerp(p.high, 0.16);
  return (x, y, z, out) => {
    const wx = fbm(n1, x * 2 + 5, y * 2, z * 2, 4),
      wy = fbm(n1, x * 2, y * 2 + 15, z * 2, 4),
      wz = fbm(n1, x * 2, y * 2, z * 2 + 25, 4);
    const lie = fbm(n2, x * 1.5 + wx * 0.6, y * 1.5 + wy * 0.6, z * 1.5 + wz * 0.6, 5),
      grain = fbm(n1, x * 22, y * 22, z * 22, 3),
      crags = ridges(n2, x * 4 + wx, y * 4 + wy, z * 4, 5);
    plates(x * 2.1 + wx * 0.55 + 40, y * 2.1 + wy * 0.55 + 40, z * 2.1 + wz * 0.55 + 40, cell);
    const gap = cell.next - cell.near,
      tone = cell.id;
    paint(out, p.low);
    over(out, ash, smooth(-0.15, 0.3, lie + (tone - 0.5) * 0.3));
    over(out, glass, smooth(0.1, 0.35, wz + tone * 0.2) * 0.8);
    out.height = lie * 0.014 + crags * 0.022 * smooth(0.02, 0.22, gap) + tone * 0.006 + grain * 0.003;
    out.gloss = 0;
    // Seams between the plates, some gaping and some healed over.
    const open = smooth(-0.22, 0.24, wy + 0.06),
      width = 0.012 + 0.075 * open;
    let heat = smooth(width, width * 0.15, gap) * lerp(0.28, 1, open);
    // Seas: rafts of slag jostling on the melt.
    const melt = smooth(-0.13, -0.2, lie);
    if (melt > 0) {
      slag(x * 9 + wx * 2 + 40, y * 9 + wy * 2 + 40, z * 9 + wz * 2 + 40, cell);
      const between = smooth(0.34, 0.04, cell.next - cell.near),
        hot = smooth(-0.2, -0.55, lie + n1(x * 5, y * 5, z * 5) * 0.12);
      heat = lerp(heat, Math.max(between * 0.85, hot), melt);
      out.height = lerp(out.height, -0.008 + (1 - between) * 0.003, melt);
    }
    // Finer cracks in the crust near anything hot.
    const fine = Math.abs(fbm(n2, x * 7 + wz, y * 7, z * 7, 3));
    heat = Math.max(heat, smooth(0.03, 0.004, fine) * smooth(0.3, 0.05, gap) * 0.55 * open);
    for (const v of volcanoes) {
      const d = from(v, x, y, z);
      if (d === Infinity) continue;
      const rough = d + grain * 0.2;
      if (rough < 0.17) {
        heat = Math.max(heat, smooth(0.17, 0.1, rough));
        out.height += v.size * 0.05;
        continue;
      }
      out.height += v.size * 0.13 * rampDown(rough, 1.7) ** 1.7;
      // Lava runs down the flanks, always outwards, cooling as it goes.
      const s = 1.3 / (v.size * d),
        way = d * 0.9,
        run = Math.abs(
          fbm(n1, (x - v.x) * s + v.tone * 90 + wx * 2 + way, (y - v.y) * s + wy * 2, (z - v.z) * s + wz * 2, 3),
        );
      heat = Math.max(heat, smooth(0.075 / (0.6 + rough), 0.012, run) * smooth(1.8, 0.3, rough) * 0.9);
      over(out, glass, smooth(2, 0.4, rough) * 0.6);
    }
    out.height -= heat * 0.006;
    over(out, baked, smooth(0.32, 0.05, gap) * 0.35 * open);
    shade(out, (1 + grain * 0.5) * (1 - heat * 0.8));
    out.glow = heat;
  };
}

/** Turns a place on the ball about an axis through its middle, by `angle` (Rodrigues' formula). */
function turnAbout(place: Vec, axis: { x: number; y: number; z: number }, angle: number): void {
  const px = place[0],
    py = place[1],
    pz = place[2],
    cs = Math.cos(angle),
    sn = Math.sin(angle);
  const dot = (px * axis.x + py * axis.y + pz * axis.z) * (1 - cs),
    cx = axis.y * pz - axis.z * py,
    cy = axis.z * px - axis.x * pz,
    cz = axis.x * py - axis.y * px;
  place[0] = px * cs + cx * sn + axis.x * dot;
  place[1] = py * cs + cy * sn + axis.y * dot;
  place[2] = pz * cs + cz * sn + axis.z * dot;
}

/** A gas giant: belts and zones sheared into streamers where they slide past each other, stirred by storms of every size and one great one. */
function gas(p: Palette, seed: number): World {
  const n1 = gradientNoise(seed + 1),
    n2 = gradientNoise(seed + 2),
    rng = makeRng(seed + 3);
  const belts = 2.2 + rng() * 1.6,
    pale = p.accent.clone().multiplyScalar(0.85),
    dark = p.high,
    heart = p.storm.clone().multiplyScalar(0.55),
    pole = p.cool.clone().lerp(p.high, 0.4).multiplyScalar(0.6);
  const storm = (lat: number, size: number, a = rng() * FULL_TURN): Mark & { spin: number } => {
    const flat = Math.sqrt(1 - lat * lat);
    return {
      x: Math.cos(a) * flat,
      y: lat,
      z: Math.sin(a) * flat,
      size,
      near: Math.cos(Math.min(Math.PI, size * 2.6)),
      tone: rng(),
      spin: lat > 0 ? 1 : -1,
    };
  };
  // The great one is in the north, which leans towards the eye and is never behind the rings, and starts out in the sun, facing the eye.
  const great = storm(0.17 + rng() * 0.13, 0.25 + rng() * 0.05, FULL_TURN * (0.27 + rng() * 0.08));
  const storms = [great, ...Array.from({ length: 46 }, () => storm((rng() * 2 - 1) * 0.93, 0.025 + 0.06 * rng() ** 2))];
  // Belts of uneven widths: what is at a latitude, before anything stirs it.
  const belt = (y: number) => n1(3.3, y * belts * 2.2, 7.7) * 1.25 + n1(9.1, y * belts * 6.1, 2.2) * 0.45;
  // Some belts have a colour of their own: above 0 a warm one, below 0 a cool one.
  const hue = (y: number) => n2(5.1, y * belts * 3.1, 1.9) * 1.3 + n2(2.7, y * belts * 7.3, 8.4) * 0.6;
  const curlOf = (x: number, y: number, z: number) => n1(x * 9, y * 22, z * 9) * 0.35;
  // Both are written over for every spot: where what is at a spot lay before the storms wound it up, and what of them shows there.
  const unwound: Vec = [0, 0, 0],
    marks = { eye: 0, middle: 0, collar: 0, white: 0 };
  // Wind the spot back round each storm it is in: whatever lay there comes out as a spiral.
  const unwind = (x: number, y: number, z: number): void => {
    unwound[0] = x;
    unwound[1] = y;
    unwound[2] = z;
    marks.eye = marks.middle = marks.collar = marks.white = 0;
    for (const s of storms) {
      const px = unwound[0],
        py = unwound[1],
        pz = unwound[2];
      // (Storms are ovals, stretched along the belts.)
      const dy = py - s.y,
        squash = 1 + 0.75 * (s === great ? 1 : 0.4);
      const c = px * s.x + py * s.y + pz * s.z;
      if (c <= s.near) continue;
      const d = Math.sqrt(Math.max(0, 2 - 2 * c) + dy * dy * (squash * squash - 1)) / s.size;
      if (d >= 2.4) continue;
      // Turn about the storm's own middle.
      turnAbout(unwound, s, s.spin * (s === great ? 5 : 3.6) * (1 - d / 2.4) ** 2);
      if (s === great) {
        const rough = d + curlOf(unwound[0], unwound[1], unwound[2]) * 0.22;
        marks.eye = smooth(1.04, 0.8, rough);
        marks.middle = smooth(0.95, 0.15, rough);
        marks.collar = smooth(1.5, 1.15, d) * smooth(0.8, 1.0, d);
      } else if (s.tone > 0.55) marks.white = Math.max(marks.white, smooth(1.1, 0.3, d));
    }
  };
  return (x, y, z, out) => {
    unwind(x, y, z);
    const px = unwound[0],
      py = unwound[1],
      pz = unwound[2];
    const { eye, middle, collar, white } = marks;
    // Streamers: noise drawn out along the belts and folded over itself.
    const wx = fbm(n2, px * 2.6, py * 9, pz * 2.6, 4),
      wy = fbm(n2, px * 2.6 + 31, py * 9, pz * 2.6, 4);
    const here = belt(py),
      edge = Math.min(1, Math.abs(belt(py + 0.02) - belt(py - 0.02)) * 5);
    const lat = py + (wx * 0.05 + fbm(n1, px * 7 + wy * 2.4, py * 20 + wx * 2, pz * 7, 4) * 0.028) * (0.35 + edge);
    const b = belt(lat),
      streak = fbm(n2, px * 5 + wy * 1.6, py * 42 + wx * 5, pz * 5 + wx * 1.6, 5),
      curl = fbm(n1, px * 11 + wx * 5, py * 26 + wy * 6, pz * 11, 4);
    paint(out, p.low);
    over(out, p.mid, smooth(-0.25, 0.2, b));
    over(out, dark, smooth(-0.12, -0.5, b + streak * 0.25));
    over(out, pale, smooth(0.28, 0.62, b + streak * 0.2) * 0.8);
    const tint = hue(lat) + streak * 0.2 + wx * 0.15;
    over(out, p.warm, smooth(0.08, 0.36, tint) * 0.85);
    over(out, p.cool, smooth(-0.08, -0.36, tint) * 0.8);
    over(out, dark, smooth(0.12, 0.42, curl) * edge * 0.55);
    over(out, pale, smooth(0.1, 0.42, -curl) * edge * 0.5);
    shade(out, 1 + streak * 0.42 + curl * 0.2);
    over(out, pole, smooth(0.74, 0.97, Math.abs(y) + wx * 0.12) * 0.75);
    over(out, pale, white * 0.75);
    over(out, pale, collar * 0.8);
    if (eye > 0) {
      over(out, p.storm, eye * 0.95, 1.12 + streak * 0.9 + curl * 0.6);
      over(out, heart, middle * 0.6 * smooth(-0.4, 0.2, curl + 0.1));
      over(out, p.warm, eye * smooth(0.02, 0.4, streak + curl * 0.6) * 0.5);
    }
    out.height = (here - b) * 0.002 + streak * 0.0035 + curl * 0.002 + white * 0.003 + eye * 0.006;
    out.gloss = 0;
    out.glow = 0;
  };
}

const worlds: Record<string, (p: Palette, seed: number, spec: PlanetSpec) => World> = {
  terran,
  water: terran,
  ice,
  magma,
  gas,
};

// ---------------------------------------------------------------- clouds

/** How many storms each look has. The others have none. */
const STORMS: Record<string, number> = { water: 7, terran: 4 };

/** Weather: fronts and streaks drawn out by the winds, fair-weather puffs, and a few great spiral storms. Gives how thick the cloud is, 0 to 1. */
function weather(seed: number, amount: number, look: string): (x: number, y: number, z: number) => number {
  const n1 = gradientNoise(seed + 71),
    n2 = gradientNoise(seed + 72),
    rng: Rng = makeRng(seed + 73);
  const storms = Array.from({ length: STORMS[look] ?? 0 }, (_, i) => {
    const lat = (i % 2 ? 1 : -1) * (0.22 + rng() * 0.38),
      a = rng() * FULL_TURN,
      flat = Math.sqrt(1 - lat * lat),
      size = 0.16 + rng() * 0.13;
    return {
      x: Math.cos(a) * flat,
      y: lat,
      z: Math.sin(a) * flat,
      size,
      near: Math.cos(size * 1.5),
      east: a,
      turn: lat > 0 ? 1 : -1,
    };
  });
  const bar = lerp(0.42, -0.06, amount);
  return (x, y, z) => {
    let clear = 0,
      arms = 0;
    const wx = fbm(n1, x * 1.8, y * 2.6, z * 1.8, 4),
      wy = fbm(n1, x * 1.8 + 40, y * 2.6, z * 1.8, 4);
    for (const s of storms) {
      const c = x * s.x + y * s.y + z * s.z;
      if (c <= s.near) continue;
      const d = Math.acos(Math.min(1, c)) / s.size,
        inside = smooth(1.5, 0.75, d);
      // Where round the storm: east and north of its middle.
      const e = -x * Math.sin(s.east) + z * Math.cos(s.east),
        n = (y - s.y * c) / Math.sqrt(1 - s.y * s.y);
      const round = Math.atan2(n, e) * s.turn,
        arm = 0.5 + 0.5 * Math.sin(2 * round + 7 * Math.log(d + 0.12) + wx * 1.6);
      const wisps = 0.5 + 0.5 * Math.sin(5 * round + 15 * Math.log(d + 0.12) + wx * 5),
        rough = fbm(n2, x * 15, y * 15, z * 15, 4);
      const thick =
        smooth(0.2, 0.95, arm * 0.62 + wisps * 0.25 + rough * 0.6 + smooth(0.62, 0.22, d) * 0.75) *
        smooth(1.45, 0.45, d + wy * 0.4 + rough * 0.3) *
        smooth(0.045, 0.085, d);
      clear = Math.max(clear, inside);
      arms = Math.max(arms, thick);
    }
    // Wet round the equator and in the stormy belts either side, dry in between.
    const belt = 0.09 * Math.cos(y * 9);
    const front = fbm(n2, x * 2.2 + wx * 1.9, y * 4 + wy * 1.4, z * 2.2 + wx * 1.4, 7),
      puffs = fbm(n1, x * 13 + wx * 3, y * 15, z * 13 + wy * 3, 4);
    const sheet = smooth(bar, bar + 0.36, front + belt + puffs * 0.3),
      fluff = smooth(0.12, 0.42, puffs + wy * 0.5 + belt - bar * 0.6) * 0.65;
    return Math.min(
      1,
      lerp(Math.max(sheet, fluff), 0, clear) * smooth(0, 0.12, amount) + arms * Math.min(1, amount * 1.6),
    );
  };
}

// ---------------------------------------------------------------- baking

/** Linear light as the byte a picture stores (sRGB), looked up by its square root, which spreads the darks out. */
const BYTES = Uint8Array.from({ length: 2048 }, (_, i) => {
  const v = (i / 2047) ** 2;
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
});
const toByte = (linear: number): number => BYTES[Math.round(Math.sqrt(clamp01(linear)) * 2047)];

/** A planet's colours, from its spec's: those that it leaves out are as the others. */
function paletteOf(colors: PlanetSpec['colors']): Palette {
  const [low, mid = low, high = mid, accent = '#ffffff', storm = '#c23a1c', warm = high, cool = low] = colors ?? [
    '#3366aa',
    '#448855',
    '#ccbb88',
    '#ffffff',
  ];
  const color = (c: string) => new Color(c);
  return {
    low: color(low),
    mid: color(mid),
    high: color(high),
    accent: color(accent),
    storm: color(storm),
    warm: color(warm),
    cool: color(cool),
  };
}

/**
 * Writes which way the ground faces at each pixel of a face `size` pixels square, from where it and its neighbours
 * stand: `place` has x y z for each pixel and for one more past each edge.
 */
function writeNormals(relief: Uint8ClampedArray, place: Float32Array, size: number): void {
  const N = size + 2,
    normal: Vec = [0, 0, 0];
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const at = ((j + 1) * N + i + 1) * 3,
        px = (j * size + i) * 4;
      // (Down first: a cube face's rows run the other way round from a rock's.)
      slopeNormal(place, at, N * 3, 3, normal);
      const nx = normal[0],
        ny = normal[1],
        nz = normal[2],
        l = 127.5 / Math.hypot(nx, ny, nz);
      relief[px] = nx * l + 127.5;
      relief[px + 1] = ny * l + 127.5;
      relief[px + 2] = nz * l + 127.5;
    }
}

/** Make one cube face (0 to 5) of a planet's pictures, `size` pixels square. An unknown look is drawn as terran. */
export function planetPixels(spec: PlanetSpec, seed: number, face: number, size: number): PlanetPixels {
  const look = spec.look && lookUp(worlds, spec.look) ? spec.look : 'terran';
  const world = worlds[look](paletteOf(spec.colors), seed, spec);
  const amount = spec.clouds ?? 0.75,
    cloud = amount > 0 ? weather(seed, Math.min(1, amount), look) : null;
  const surface = new Uint8ClampedArray(size * size * 4),
    relief = new Uint8ClampedArray(size * size * 4),
    clouds = cloud && new Uint8ClampedArray(size * size);
  const spot: Spot = { height: 0, r: 0, g: 0, b: 0, gloss: 0, glow: 0 },
    d: Vec = [0, 0, 0];
  // Measured one pixel past each edge, to know the lie of the land there.
  const N = size + 2,
    place = new Float32Array(N * N * 3);
  for (let j = -1; j <= size; j++)
    for (let i = -1; i <= size; i++) {
      const [x, y, z] = faceDirection(face, size, i, j, d);
      world(x, y, z, spot);
      const r = 1 + spot.height,
        at = ((j + 1) * N + i + 1) * 3;
      place[at] = x * r;
      place[at + 1] = y * r;
      place[at + 2] = z * r;
      if (i < 0 || j < 0 || i === size || j === size) continue;
      const px = (j * size + i) * 4;
      surface[px] = toByte(spot.r);
      surface[px + 1] = toByte(spot.g);
      surface[px + 2] = toByte(spot.b);
      surface[px + 3] = clamp01(spot.gloss) * 255;
      relief[px + 3] = clamp01(spot.glow) * 255;
      if (clouds) clouds[px / 4] = cloud!(x, y, z) * 255;
    }
  writeNormals(relief, place, size);
  return { surface, relief, clouds };
}
