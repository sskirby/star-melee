// Exploration cruiser: a rounded triangle of close-fitting tiles in two decks, ringed with lit windows. A long
// streamlined hull grows out of it aft, with one dark band of window round its brow, and a ring engine sits on each of
// the triangle's rear corners.

import * as THREE from 'three';
import { NAV, PI, V3 } from './kit.ts';
import type { HullBuilder, Toolkit, XYZ } from './kit.ts';
import { collar, ring, steel } from '../parts.ts';
import { sculpt } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** A deck in that shape. Its surface is `height(u)` high, from its middle (u = 0) to its edge (1). */
interface Deck {
  x: number;
  length: number;
  width: number;
  height: (u: number) => number;
}
const at = ({ x, length, width, height }: Deck, u: number, a: number): XYZ => [
  x + Math.cos(a) * edgeTowards(a) * length * u,
  Math.sin(a) * edgeTowards(a) * width * u,
  height(u),
];

/** How far out the edge of a rounded triangle is in this direction, as a share of the circle inside it. One corner points ahead. */
const edgeTowards = (a: number) => {
  const sides = [PI / 3, PI, -PI / 3].map((side) => Math.max(0, Math.cos(a - side)) ** 4.2);
  return sides.reduce((sum, s) => sum + s, 0) ** (-1 / 4.2);
};

const LOWER: Deck = { x: 0.16, length: 0.4, width: 0.44, height: (u) => 0.05 * (1 - u ** 2.2) },
  BELLY: Deck = { ...LOWER, height: (u) => -0.02 - 0.05 * (1 - u ** 2) },
  UPPER: Deck = { x: 0.2, length: 0.25, width: 0.25, height: (u) => 0.085 + 0.045 * (1 - u ** 2.2) };

/** The long hull: where it starts and ends, where it is widest and how wide, and how high it lies. */
const HULL = { tail: -0.78, widest: -0.12, nose: 0.62, radius: 0.19, end: 0.05, z: 0.065, squash: 0.72 };
/** Its radius at x: a pointed nose, then one long curve to the tail. */
const hullRadius = (x: number) => {
  const { tail, widest, nose, radius, end } = HULL;
  if (x > widest) return radius * Math.max(0, 1 - ((x - widest) / (nose - widest)) ** 2) ** (1 / 1.35);
  return end + (radius - end) * (1 - ((widest - x) / (widest - tail)) ** 2);
};
/** The window in its brow, from the front edge to the back, and how far round it goes to either side. */
const WINDOW = { front: 0.36, back: 0.24, round: 1.2 };

/** How far out the middle of a ring engine is: the corner of the triangle just reaches into its wall. */
const RING_Y = 0.85;

export const saucer: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const color = new THREE.Color(m.color),
    accent = new THREE.Color(m.accent);
  const H = k.hull(color, { plating: 'sleek', roughness: 0.6, metalness: 0.3 }),
    blue = k.hull(accent, { plating: 'sleek' }),
    shade = k.hull(color.clone().lerp(accent, 0.3), { plating: 'sleek' }),
    seam = k.plain('#7d8694', { roughness: 0.7 }),
    bronze = k.plain('#b0703c', { metalness: 0.7 }),
    metal = steel(k),
    lit = k.glow(m.windows ?? '#ffe6b0', 1.2);

  // The two decks, with a dark band between them.
  for (const deck of [LOWER, UPPER])
    k.mesh(
      sculpt(24, 96, (u, v) => at(deck, u, v * FULL_TURN)),
      H,
      [0, 0, 0],
      g,
    );
  k.mesh(
    sculpt(12, 96, (u, v) => at(BELLY, u, -v * FULL_TURN)),
    H,
    [0, 0, 0],
    g,
  );
  const band = Array.from({ length: 60 }, (_, i) => at(UPPER, 0.94, (i / 60) * FULL_TURN)).map(
    ([x, y]): [number, number] => [x, y],
  );
  k.mesh(k.slab(k.outline(band), 0.09, 0), metal, [0, 0, 0.04], g);
  loop(k, g, LOWER, 1, 0.02, blue, -0.01);
  loop(k, g, LOWER, 0.8, 0.005, seam);
  lights(k, g, LOWER, 0.9, 90, lit);
  loop(k, g, UPPER, 1, 0.011, bronze, -0.01);
  lights(k, g, UPPER, 0.85, 50, lit);

  // A ring engine on each rear corner, its core held by three vanes.
  for (const side of [1, -1]) {
    const engine = new THREE.Group();
    engine.position.set(-0.22, side * RING_Y, 0.02);
    g.add(engine);
    k.mesh(
      k.lathe(
        [
          [-0.14, 0.172],
          [-0.135, 0.184],
          [-0.12, 0.194],
          [-0.09, 0.2],
          [0.08, 0.2],
          [0.115, 0.196],
          [0.135, 0.186],
          [0.14, 0.174],
          [0.135, 0.165],
          [0.12, 0.16],
          [0, 0.156],
          [-0.12, 0.158],
          [-0.135, 0.163],
          [-0.14, 0.172],
        ],
        64,
      ),
      H,
      [0, 0, 0],
      engine,
    );
    collar(k, engine, [-0.07, 0, 0], 0.2, 0.025, bronze);
    collar(k, engine, [0.07, 0, 0], 0.2, 0.025, blue);
    k.mesh(
      k.lathe(
        [
          [-0.2, 0.02],
          [-0.12, 0.06],
          [0.06, 0.06],
          [0.2, 0],
        ],
        20,
      ),
      metal,
      [0, 0, 0],
      engine,
    );
    k.mesh(new THREE.SphereGeometry(0.05, 14, 10), k.glow(m.engine, 1.8), [-0.16, 0, 0], engine);
    ring(
      3,
      0.11,
      (y, z, a) => {
        k.mesh(k.rbox(0.14, 0.11, 0.02, 0.005), shade, [0, y, z], engine).rotation.x = a;
      },
      0.25,
    );
    k.mesh(k.rbox(0.17, 0.11, 0.06, 0.02), H, [-0.17, side * 0.61, 0], g);
    k.navLight(g, [-0.18, side * (RING_Y + 0.205), 0.02], NAV(side), side > 0 ? 0 : 0.5);
  }

  // The long hull, its window, and the lines along it.
  const along = Array.from({ length: 55 }, (_, i) =>
    i <= 20
      ? lerp(HULL.tail, HULL.widest, i / 20)
      : HULL.widest + (HULL.nose - HULL.widest) * Math.sin(((i - 20) / 34) * (PI / 2)),
  );
  k.mesh(
    k.lathe([[HULL.tail, 0], ...along.map((x): [number, number] => [x, hullRadius(x)])], 48),
    H,
    [0, 0, HULL.z],
    g,
  ).scale.z = HULL.squash;
  const glass = new THREE.MeshStandardMaterial({
    color: '#15304f',
    roughness: 0.18,
    metalness: 0.75,
    emissive: '#1f5f9a',
    emissiveIntensity: 0.35,
  });
  k.mesh(
    sculpt(8, 48, (u, v) => {
      const a = (0.5 - v) * 2 * WINDOW.round;
      return onHull(swept(lerp(WINDOW.front, WINDOW.back, u), a), a, 0.006);
    }),
    glass,
    [0, 0, 0],
    g,
  );
  const draw = (points: THREE.Vector3[], r: number, material: THREE.Material) =>
    k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 60, r, 6), material, [0, 0, 0], g);
  for (const x of [WINDOW.front, WINDOW.back])
    draw(
      Array.from({ length: 30 }, (_, i) => {
        const a = (i / 29 - 0.5) * 2 * WINDOW.round;
        return V3(...onHull(swept(x, a), a, 0.006));
      }),
      0.006,
      blue,
    );
  const stripe = (a: number, x0: number, x1: number, r: number, material: THREE.Material) =>
    draw(
      Array.from({ length: 24 }, (_, i) => V3(...onHull(lerp(x0, x1, i / 23), a, 0.001))),
      r,
      material,
    );
  stripe(0, -0.72, 0.22, 0.011, blue);
  for (const side of [1, -1]) {
    stripe(side * 0.55, -0.7, 0.1, 0.004, seam);
    for (let i = 0; i < 18; i++)
      k.mesh(new THREE.BoxGeometry(0.014, 0.008, 0.008), lit, onHull(lerp(-0.6, 0.06, i / 17), side * 0.95, 0.002), g);
  }

  return {
    group: g,
    engines: [[-0.36, RING_Y, 0.02, 0.1], [-0.36, -RING_Y, 0.02, 0.1], k.nozzle(g, -0.76, 0, HULL.z, 0.055)],
  };
};

/** A line round a deck, this far out. */
function loop(k: Toolkit, g: THREE.Object3D, deck: Deck, u: number, r: number, material: THREE.Material, lift = 0) {
  const points = Array.from({ length: 90 }, (_, i) => V3(...at(deck, u, (i / 90) * FULL_TURN)).add(V3(0, 0, lift)));
  k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true), 150, r, 6, true), material, [0, 0, 0], g);
}

/** A ring of `n` windows round a deck, one in four of them dark. */
function lights(k: Toolkit, g: THREE.Object3D, deck: Deck, u: number, n: number, material: THREE.Material) {
  for (let i = 0; i < n; i++) {
    const [x, y, z] = at(deck, u, (i / n) * FULL_TURN);
    if (k.rng() < 0.75) k.mesh(new THREE.BoxGeometry(0.012, 0.012, 0.008), material, [x, y, z + 0.003], g);
  }
}

/** A spot on its skin: at x, this far round from the top. */
const onHull = (x: number, a: number, lift = 0): XYZ => {
  const r = hullRadius(x) + lift;
  return [x, Math.sin(a) * r, HULL.z + Math.cos(a) * r * HULL.squash];
};

/** Where an edge of the window is this far round: swept back. */
const swept = (x: number, a: number) => x - 0.096 * a * a;
