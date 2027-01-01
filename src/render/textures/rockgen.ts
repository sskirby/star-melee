// The shapes and surfaces of the asteroids: a small set of rocks, each modelled
// finely as "how far out is the surface this way", then baked into a mesh and
// the pictures that carry everything finer than the mesh (colour, which way
// the surface faces, how rough it is, and the cracks that glow as it is worn
// down). Plain numbers in and out, with no DOM or WebGL, so the texture
// workers (src/render/textures/texture-jobs.ts) can make them while the menu is up.
// src/render/models/rocks.ts turns them into three.js shapes and materials.
//
// The pictures are laid out as the six faces of a cube blown up into a ball, so
// nothing is stretched or pinched anywhere on the rock.

import { makeNoise, slopeNormal, smooth, type Noise } from './texgen.ts';
import { clamp01, lerp } from '../../maths/curves.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { makeRng, type Rng } from '../../maths/util.ts';

/**
 * What a rock is made of: `cratered` old stone, a `rubble` pile of boulders, a
 * `shard` split off something bigger, pitted `iron`, or dirty `ice`.
 */
export type RockKind = 'cratered' | 'rubble' | 'shard' | 'iron' | 'ice';
export interface RockSpec {
  kind: RockKind;
  seed: number;
}

/** Every rock there is. Each asteroid is one of these, turned, stretched and tinted its own way. */
export const ROCKS: RockSpec[] = [
  { kind: 'cratered', seed: 11 },
  { kind: 'cratered', seed: 25 },
  { kind: 'cratered', seed: 38 },
  { kind: 'rubble', seed: 41 },
  { kind: 'rubble', seed: 57 },
  { kind: 'shard', seed: 63 },
  { kind: 'shard', seed: 78 },
  { kind: 'iron', seed: 82 },
  { kind: 'ice', seed: 94 },
];

/** The rock (its place in ROCKS) that a roll from 0 to 1 picks: any of them, or any of one kind. */
export function pickRock(roll: number, kind?: RockKind): number {
  const choices = ROCKS.flatMap((r, i) => (kind === undefined || r.kind === kind ? [i] : []));
  return choices[Math.floor(roll * choices.length)];
}

/** Pixels along one cube face in the pictures, with its border. */
const FACE = 128;
/** Pixels of each face's border, which carry on over the edge so that no seam shows between faces. */
const BORDER = 4;
/** The pictures' size: three faces across, two down. */
export const ROCK_W = FACE * 3,
  ROCK_H = FACE * 2;
/** Mesh squares along one cube face (the rougher meshes use every second and every sixth corner). */
export const ROCK_GRID = 24;
const CORNERS = ROCK_GRID + 1;

export interface RockPixels {
  /** Corners of the mesh, x y z, in the order of `rockSphere`. The rock's average radius is 1. */
  position: Float32Array;
  /** Colour, to be multiplied by the asteroid's own. */
  map: Uint8ClampedArray;
  /** The way the surface faces, in the rock's own space. */
  normal: Uint8ClampedArray;
  /** Red: how open to the sky; green: roughness; blue: metalness. */
  finish: Uint8ClampedArray;
  /** Glow in the cracks. */
  heat: Uint8ClampedArray;
}

type Vec = [number, number, number];

/** The cube's faces: the middle of each, and the way its picture runs across and down. */
const FACES: [Vec, Vec, Vec][] = [
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, 1],
  ],
  [
    [0, 1, 0],
    [-1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, 0, 1],
    [0, 1, 0],
    [-1, 0, 0],
  ],
  [
    [0, 0, -1],
    [0, 1, 0],
    [1, 0, 0],
  ],
];

/** The direction of a spot on a face: `s` and `t` run from -1 to 1 across it, and a little past that over its edges. */
function direction(face: number, s: number, t: number, out: Vec): Vec {
  const [n, a, b] = FACES[face];
  // (tan spreads the spots evenly over the ball.)
  const x = Math.tan((s * Math.PI) / 4),
    y = Math.tan((t * Math.PI) / 4),
    l = 1 / Math.sqrt(1 + x * x + y * y);
  for (let i = 0; i < 3; i++) out[i] = (n[i] + a[i] * x + b[i] * y) * l;
  return out;
}

/** Where on a face pixel `i` of a row or column looks. */
const across = (i: number) => (i + 0.5 - FACE / 2) / (FACE / 2 - BORDER);

/** The plain ball every rock is a pushed-about copy of: its corners, where each is in the pictures, and the triangles of three meshes, from fine to rough. */
export function rockSphere(): {
  position: Float32Array;
  uv: Float32Array;
  fine: number[];
  coarse: number[];
  chunk: number[];
} {
  const position = new Float32Array(6 * CORNERS * CORNERS * 3),
    uv = new Float32Array(6 * CORNERS * CORNERS * 2);
  const d: Vec = [0, 0, 0];
  const inner = (FACE - 2 * BORDER) / FACE;
  let at = 0;
  for (let f = 0; f < 6; f++)
    for (let j = 0; j < CORNERS; j++)
      for (let i = 0; i < CORNERS; i++, at++) {
        const s = (i / ROCK_GRID) * 2 - 1,
          t = (j / ROCK_GRID) * 2 - 1;
        position.set(direction(f, s, t, d), at * 3);
        uv.set([((f % 3) + 0.5 + (s / 2) * inner) / 3, (Math.floor(f / 3) + 0.5 + (t / 2) * inner) / 2], at * 2);
      }
  const triangles = (step: number) => {
    const index: number[] = [];
    for (let f = 0; f < 6; f++)
      for (let j = 0; j < ROCK_GRID; j += step)
        for (let i = 0; i < ROCK_GRID; i += step) {
          const a = (f * CORNERS + j) * CORNERS + i,
            b = a + step,
            c = a + step * CORNERS,
            e = c + step;
          index.push(a, b, e, a, e, c);
        }
    return index;
  };
  return { position, uv, fine: triangles(1), coarse: triangles(2), chunk: triangles(6) };
}

/** Write a direction as a pixel of a normal map. */
function writeNormal(out: Uint8ClampedArray, i: number, x: number, y: number, z: number): void {
  out[i] = (x * 0.5 + 0.5) * 255;
  out[i + 1] = (y * 0.5 + 0.5) * 255;
  out[i + 2] = (z * 0.5 + 0.5) * 255;
  out[i + 3] = 255;
}

/** Where pixel (i, j) of a face is in the pictures' arrays. */
const pixelOf = (f: number, i: number, j: number): number =>
  ((Math.floor(f / 3) * FACE + j) * ROCK_W + (f % 3) * FACE + i) * 4;

/** The normal map of the plain ball, for a rock whose own isn't ready yet. */
export function ballNormals(): Uint8ClampedArray {
  const out = new Uint8ClampedArray(ROCK_W * ROCK_H * 4),
    d: Vec = [0, 0, 0];
  eachPixel((f, i, j, px) => {
    direction(f, across(i), across(j), d);
    writeNormal(out, px, ...d);
  });
  return out;
}

/** Call `at` for every pixel of the pictures, with its face, column and row there, and its place in the arrays. */
function eachPixel(at: (f: number, i: number, j: number, px: number) => void): void {
  for (let f = 0; f < 6; f++)
    for (let j = 0; j < FACE; j++)
      for (let i = 0; i < FACE; i++) {
        at(f, i, j, pixelOf(f, i, j));
      }
}

// ---------------------------------------------------------------- what rocks are made of

/** One spot of a rock's surface. */
interface Spot {
  /** How far out it is. */
  r: number;
  /** Colour, on top of the asteroid's own: 1 leaves it as it is. */
  red: number;
  green: number;
  blue: number;
  rough: number;
  metal: number;
  /** How deep in a crack, 0 to 1. */
  crack: number;
}
type Surface = (x: number, y: number, z: number, out: Spot) => void;

/** A round mark on the surface: a crater, a boulder, a dimple. `size` is its radius, in radians round the rock. */
export interface Mark {
  x: number;
  y: number;
  z: number;
  size: number;
  near: number;
  tone: number;
}

/** `count` marks strewn over the rock, mostly small ones between `min` and `max`. `reach` is how far a mark's effect goes, in its own sizes. */
export function strew(rng: Rng, count: number, min: number, max: number, reach = 1): Mark[] {
  return Array.from({ length: count }, () => {
    const z = rng() * 2 - 1,
      a = rng() * FULL_TURN,
      flat = Math.sqrt(1 - z * z);
    const size = lerp(min, max, rng() ** 3);
    return {
      x: Math.cos(a) * flat,
      y: Math.sin(a) * flat,
      z,
      size,
      near: Math.cos(Math.min(Math.PI, size * reach)),
      tone: rng(),
    };
  });
}

/** How far a spot is from a mark's middle, in the mark's own size; Infinity beyond its reach. */
export function from(m: Mark, x: number, y: number, z: number): number {
  const c = x * m.x + y * m.y + z * m.z;
  return c <= m.near ? Infinity : Math.acos(Math.min(1, c)) / m.size;
}

/** Thin, broken lines wandering over the rock: 1 in the middle of one, 0 off it. */
function cracks({ fbm, noise }: Noise, freq: number, width: number): (x: number, y: number, z: number) => number {
  return (x, y, z) => {
    const line = Math.abs(fbm(x * freq + 31, y * freq, z * freq, 3));
    if (line > width) return 0;
    return (1 - line / width) * smooth(-0.25, 0.2, noise(x * 1.7, y * 1.7 + 9, z * 1.7));
  };
}

const paint = (out: Spot, k: number, warmth = 0) => {
  out.red = k * (1 + warmth);
  out.green = k;
  out.blue = k * (1 - warmth);
};

/** How far in the deepest craters reach. */
const DEEPEST = 0.62;
/** `x` where it is well above 0, easing off to stay above 0 where it is not. */
const softly = (x: number) => (x + Math.sqrt(x * x + 0.012)) / 2;

const surfaces: Record<RockKind, (noise: Noise, rng: Rng) => Surface> = {
  // Old grey stone: craters on craters, the newest with sharp pale rims and rays of
  // pale dust thrown out round them, dark dust lying in the old ones.
  cratered(noise, rng) {
    const { fbm } = noise,
      crack = cracks(noise, 2.1, 0.035);
    const craters = [...strew(rng, 6, 0.36, 0.62, 2.4), ...strew(rng, 60, 0.07, 0.3, 2.4)];
    return (x, y, z, out) => {
      const rugged = fbm(x * 5, y * 5 + 3, z * 5, 4),
        grit = fbm(x * 21, y * 21, z * 21 + 5, 3);
      let r = 1 + fbm(x * 1.15 + 7, y * 1.15, z * 1.15, 2) * 0.62 + rugged * 0.06 + grit * 0.02;
      let tone = 0.74 + fbm(x * 2.6, y * 2.6 - 4, z * 2.6, 4) * 0.55 + grit * 0.45;
      for (const c of craters) {
        const d = from(c, x, y, z);
        if (d === Infinity) continue;
        const wobbly = d + rugged * 0.1,
          depth = c.size * 0.4,
          fresh = c.tone > 0.62 ? 1 : 0.35;
        if (wobbly < 1) {
          // A bowl with a flattish floor.
          r += depth * (0.3 - 1.3 * Math.min(1, 1.15 * (1 - wobbly * wobbly)));
          tone -= 0.24 * smooth(0.8, 0.4, wobbly);
          tone += 0.3 * fresh * smooth(0.65, 0.95, wobbly);
        } else {
          const out = clamp01((wobbly - 1) / 1.4);
          r += depth * 0.3 * (1 - out) ** 3;
          tone +=
            fresh *
            (1 - out) ** 2 *
            (0.16 +
              0.3 *
                smooth(
                  0,
                  0.25,
                  noise.noise(((x - c.x) * 5) / c.size, ((y - c.y) * 5) / c.size, ((z - c.z) * 5) / c.size),
                ));
        }
      }
      const k = crack(x, y, z);
      // (Craters on craters never dig far into the rock.)
      out.r = DEEPEST + softly(r - DEEPEST) - k * 0.05;
      out.crack = k;
      out.rough = 0.95;
      out.metal = 0;
      paint(out, tone * (1 - k * 0.6), 0.05 * fbm(x * 1.6 + 40, y * 1.6, z * 1.6, 2));
    };
  },

  // Boulders of every size held together by not much, with dust and gravel in between.
  rubble(noise, rng) {
    const { fbm } = noise;
    const lobe = strew(rng, 1, 0, 0)[0],
      waist = 0.18 + rng() * 0.12;
    const boulders = [...strew(rng, 26, 0.26, 0.5), ...strew(rng, 150, 0.07, 0.24)];
    return (x, y, z, out) => {
      // Two lumps that came to rest against each other.
      const along = x * lobe.x + y * lobe.y + z * lobe.z;
      const grit = fbm(x * 19, y * 19, z * 19, 3),
        rugged = fbm(x * 6 + 2, y * 6, z * 6, 3);
      const base =
        0.84 + waist * (along * along * 1.7 - 0.45) + along * 0.07 + fbm(x * 1.4, y * 1.4 + 6, z * 1.4, 3) * 0.3;
      let top = 0,
        tone = 0.42,
        edge = 1;
      for (const b of boulders) {
        const d = from(b, x, y, z);
        if (d >= 1) continue;
        // Blunt blocks: steep sides, flattened tops.
        const h = b.size * (0.34 + b.tone * 0.3) * (1 - d ** 4) ** 0.7;
        if (h > top) {
          top = h;
          tone = 0.5 + b.tone * 0.75;
          edge = d;
        }
      }
      const gap = smooth(0.86, 1, edge);
      out.r = base + top + rugged * 0.07 + grit * 0.035;
      out.crack = gap * 0.6 * smooth(0.02, 0.3, fbm(x * 3 - 8, y * 3, z * 3, 2));
      out.rough = 0.95;
      out.metal = 0;
      paint(out, (tone + grit * 0.5 + rugged * 0.3) * (1 - gap * 0.45), 0.04 + 0.1 * rugged);
    };
  },

  // Splintered off something far bigger: flat broken faces, sharp edges, and
  // the layers it was laid down in showing in bands.
  shard(noise, rng) {
    const { fbm } = noise,
      crack = cracks(noise, 1.7, 0.03);
    const faces = strew(rng, 17, 1, 1).map((f) => ({ ...f, out: 0.8 + f.tone * 0.32, tone: rng() }));
    const layers = strew(rng, 1, 0, 0)[0],
      chips = strew(rng, 34, 0.06, 0.3);
    return (x, y, z, out) => {
      const rugged = fbm(x * 4, y * 4, z * 4 + 8, 4),
        grit = fbm(x * 23, y * 23, z * 23, 3);
      let r = 1.42,
        tone = 0.7,
        second = 1.42;
      for (const f of faces) {
        const c = x * f.x + y * f.y + z * f.z;
        if (c <= 0.05) continue;
        const d = f.out / c;
        if (d < r) {
          second = r;
          r = d;
          tone = 0.6 + f.tone * 0.32;
        } else if (d < second) second = d;
      }
      const edge = smooth(0.05, 0, second - r); // worn pale along the edges
      for (const c of chips) {
        const d = from(c, x, y, z);
        if (d < 1) {
          r -= c.size * 0.16 * (1 - d * d);
          tone += 0.1 * smooth(0.6, 1, d);
        }
      }
      const height = (x * layers.x + y * layers.y + z * layers.z) * r + rugged * 0.09;
      const band = height * 6.5 - Math.floor(height * 6.5),
        bed = noise.noise(Math.floor(height * 6.5) * 3.7, 0.5, 0.5);
      const k = crack(x, y, z);
      out.r = r + rugged * 0.07 + grit * 0.022 + (band - 0.5) * 0.028 - k * 0.055;
      out.crack = k;
      out.rough = 0.85;
      out.metal = 0;
      paint(
        out,
        (tone + bed * 0.2 + edge * 0.3 + grit * 0.35 - smooth(0.12, 0, band) * 0.22) * (1 - k * 0.6),
        0.06 * bed,
      );
    };
  },

  // The bare heart of a broken world: dark metal, melted into overlapping
  // thumbprints, bright where it is polished and rusty where it is not.
  iron(noise, rng) {
    const { fbm } = noise,
      crack = cracks(noise, 2.4, 0.028);
    const dimples = strew(rng, 95, 0.16, 0.42);
    return (x, y, z, out) => {
      let r = 1.08 + fbm(x * 1.2 + 3, y * 1.2, z * 1.2, 3) * 0.7,
        hollow = 0;
      for (const m of dimples) {
        const d = from(m, x, y, z);
        if (d < 1) hollow = Math.max(hollow, m.size * 0.42 * (1 - d * d));
      }
      const grit = fbm(x * 17, y * 17, z * 17, 3),
        rust = smooth(-0.02, 0.22, fbm(x * 2.8, y * 2.8, z * 2.8 + 12, 4));
      const k = crack(x, y, z);
      r -= hollow;
      out.r = r + grit * 0.012 * (1 + rust * 2) - k * 0.045;
      out.crack = k;
      out.rough = lerp(0.55, 0.9, rust) + grit * 0.2;
      out.metal = lerp(0.7, 0.15, rust);
      const tone = (0.95 - smooth(0.02, 0.12, hollow) * 0.25 + grit * 0.25) * (1 - k * 0.6);
      out.red = tone * lerp(1, 0.95, rust);
      out.green = tone * lerp(0.98, 0.62, rust);
      out.blue = tone * lerp(0.98, 0.42, rust);
    };
  },

  // A comet's crumb: pale ice, blue where it is deep, under a broken crust of dark dust.
  ice(noise, rng) {
    const { fbm } = noise,
      crack = cracks(noise, 1.9, 0.045);
    const pits = strew(rng, 30, 0.1, 0.4, 1.3);
    return (x, y, z, out) => {
      const rugged = fbm(x * 4.5, y * 4.5 + 1, z * 4.5, 4),
        grit = fbm(x * 20, y * 20, z * 20, 3);
      let r = 1.02 + fbm(x * 1.3, y * 1.3, z * 1.3 + 4, 3) * 0.6 + Math.abs(rugged) * 0.16;
      let crust = smooth(0.0, 0.12, fbm(x * 2.2 + 20, y * 2.2, z * 2.2, 5));
      for (const p of pits) {
        const d = from(p, x, y, z);
        if (d === Infinity) continue;
        // Steep-walled hollows where the ice has boiled away, clean at the bottom.
        r -= p.size * 0.3 * smooth(1.05, 0.7, d);
        crust *= smooth(0.6, 1.1, d);
      }
      const k = crack(x, y, z);
      out.r = r + crust * 0.03 + grit * lerp(0.008, 0.035, crust) - k * 0.05;
      out.crack = k;
      out.rough = lerp(0.42, 0.95, crust);
      out.metal = 0;
      const tone = 1.5 + rugged * 0.5,
        dust = 0.5 + grit * 0.5;
      out.red = lerp(tone * (0.86 - k * 0.5), dust, crust);
      out.green = lerp(tone * (1.0 - k * 0.3), dust * 0.94, crust);
      out.blue = lerp(tone * (1.16 - k * 0.1), dust * 0.88, crust);
    };
  },
};

// ---------------------------------------------------------------- baking

/** The brightest colour the pictures hold, on top of the asteroid's own (src/render/models/rocks.ts multiplies it back in). */
export const ROCK_BRIGHTEST = 1.8;
/** How far round each spot is looked at (in pixels) to tell a hollow from a ridge. */
const HOLLOW_REACH = 5;

type Pictures = Pick<RockPixels, 'map' | 'normal' | 'finish' | 'heat'>;

/** Each face is measured this far past its picture, to know the lie of the land at its edge. */
const MARGIN = HOLLOW_REACH;
/** Places along one side of what is measured of a face. */
const MEASURED = FACE + 2 * MARGIN;

/** What is measured of one face: for each place how far out it is, where that is, and how it looks (the rest of its `Spot`). */
interface Ground {
  reach: Float32Array;
  place: Float32Array;
  look: Float32Array;
}

/** Make one rock's mesh and pictures. */
export function rockPixels({ kind, seed }: RockSpec): RockPixels {
  const surface = surfaces[kind](makeNoise(seed), makeRng(seed + 1000));
  // Written over for every place of the surface that is looked at.
  const spot: Spot = { r: 1, red: 1, green: 1, blue: 1, rough: 1, metal: 0, crack: 0 };
  const position = rockMesh(surface, spot),
    pictures = blankPictures();
  const ground: Ground = {
    reach: new Float32Array(MEASURED * MEASURED),
    place: new Float32Array(MEASURED * MEASURED * 3),
    look: new Float32Array(MEASURED * MEASURED * 6),
  };
  for (let f = 0; f < 6; f++) {
    measureFace(ground, surface, spot, f);
    paintFace(pictures, ground, f);
  }
  return { position, ...pictures };
}

/** The rock's mesh: the plain ball's corners pushed out to its surface, and sized to an average radius of 1. */
function rockMesh(surface: Surface, spot: Spot): Float32Array {
  const { position } = rockSphere();
  let sum = 0;
  for (let i = 0; i < position.length; i += 3) {
    surface(position[i], position[i + 1], position[i + 2], spot);
    sum += spot.r;
    for (let k = 0; k < 3; k++) position[i + k] *= spot.r;
  }
  const size = position.length / 3 / sum;
  for (let i = 0; i < position.length; i++) position[i] *= size;
  return position;
}

function blankPictures(): Pictures {
  const pixels = () => new Uint8ClampedArray(ROCK_W * ROCK_H * 4);
  return { map: pixels(), normal: pixels(), finish: pixels(), heat: pixels() };
}

function measureFace(ground: Ground, surface: Surface, spot: Spot, f: number): void {
  const { reach, place, look } = ground,
    d: Vec = [0, 0, 0];
  for (let j = 0; j < MEASURED; j++)
    for (let i = 0; i < MEASURED; i++) {
      const at = j * MEASURED + i;
      direction(f, across(i - MARGIN), across(j - MARGIN), d);
      surface(d[0], d[1], d[2], spot);
      reach[at] = spot.r;
      for (let k = 0; k < 3; k++) place[at * 3 + k] = d[k] * spot.r;
      look.set([spot.red, spot.green, spot.blue, spot.rough, spot.metal, spot.crack], at * 6);
    }
}

/** Paints one face's part of the pictures from what was measured of it. */
function paintFace({ map, normal, finish, heat }: Pictures, { reach, place, look }: Ground, f: number): void {
  const around = smear(smear(reach, MEASURED, MARGIN, 1), MEASURED, MARGIN, MEASURED),
    n: Vec = [0, 0, 0];
  for (let j = 0; j < FACE; j++)
    for (let i = 0; i < FACE; i++) {
      const at = (j + MARGIN) * MEASURED + i + MARGIN,
        px = pixelOf(f, i, j);
      slopeNormal(place, at * 3, 3, MEASURED * 3, n);
      const l = 1 / Math.hypot(n[0], n[1], n[2]);
      writeNormal(normal, px, n[0] * l, n[1] * l, n[2] * l);
      // Hollows are darker and ridges paler, as if lit from all round.
      const open = clamp01(0.8 + (reach[at] - around[at]) * 9),
        shade = lerp(0.5, 1.12, open);
      const o = at * 6,
        crack = look[o + 5];
      for (let k = 0; k < 3; k++) map[px + k] = toByte((look[o + k] * shade) / ROCK_BRIGHTEST);
      finish[px] = lerp(0.35, 1, open) * 255;
      finish[px + 1] = look[o + 3] * 255;
      finish[px + 2] = look[o + 4] * 255;
      // White-hot down the middle of a crack, red at its lips.
      heat[px] = toByte(crack * 1.6);
      heat[px + 1] = toByte(crack * crack * 0.7);
      heat[px + 2] = toByte(crack ** 4 * 0.3);
      map[px + 3] = finish[px + 3] = heat[px + 3] = 255;
    }
}

/** Average each value with those up to `n` either side along the rows (`step` 1) or columns (`step` the width). */
function smear(from: Float32Array, size: number, n: number, step: number): Float32Array {
  const out = new Float32Array(from.length);
  const line = step === 1 ? size : 1;
  for (let l = 0; l < size; l++)
    for (let i = n; i < size - n; i++) {
      let sum = 0;
      for (let k = -n; k <= n; k++) sum += from[l * line + (i + k) * step];
      out[l * line + i * step] = sum / (2 * n + 1);
    }
  return out;
}

/** A linear 0..1 brightness as an sRGB byte. */
const toByte = (v: number) => clamp01(v) ** (1 / 2.2) * 255;
