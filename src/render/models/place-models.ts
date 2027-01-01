// The models of the places on the campaign's map (a mine, a station, a gate...), built of the same parts and lit like the ships.
// src/render/models/portraits.ts takes their pictures. +Z is up, and the map sees them from the front (-Y) and above. About 2 across.

import * as THREE from 'three';
import { FULL_TURN, QUARTER_TURN } from '../../maths/angles.ts';
import { markMoving, mergeHull } from './hull-merge.ts';
import { dish, hatch, mast, row, steel } from './parts.ts';
import { sculpt } from './shapes.ts';
import { layPlating, toolkit, type Toolkit, type XYZ } from './models.ts';
import { buildRock } from './rocks.ts';
import { ROCKS } from '../textures/rockgen.ts';
import type { Color, PlaceLook } from '../../config/types.ts';

const SIDES = [1, -1];
const PALE = '#b4bdca',
  GREY = '#7d8798',
  AMBER = '#ffb84a',
  WARM = '#ffe0a0',
  TEAL = '#6ff5dc',
  RED = '#ff5a46';

/** Adds the model to `g`. `seed` picks the rock it stands on, if there is one. */
type Builder = (k: Toolkit, g: THREE.Group, seed: number) => void;

/** A straight bar between two spots. */
function bar(k: Toolkit, g: THREE.Object3D, a: XYZ, b: XYZ, r: number, material: THREE.Material): void {
  const from = new THREE.Vector3(...a),
    to = new THREE.Vector3(...b),
    way = to.clone().sub(from);
  const m = k.mesh(new THREE.CylinderGeometry(r, r, way.length(), 8), material, from.lerp(to, 0.5).toArray(), g);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
}
/** A lamp in a halo of its light. */
const lamp = (k: Toolkit, g: THREE.Object3D, at: XYZ, r: number, color: Color, bright = 2) => {
  k.mesh(new THREE.SphereGeometry(r, 10, 8), k.glow(color, bright, 1), at, g);
  k.mesh(new THREE.SphereGeometry(r * 2.4, 12, 8), k.glow(color, 0.5, 0.35), at, g);
};
/** A tower of girders on a square foot, from `at` up. */
function tower(
  k: Toolkit,
  g: THREE.Object3D,
  [x, y, z]: XYZ,
  height: number,
  foot: number,
  top: number,
  material: THREE.Material,
  thick = 0.03,
  bays = 4,
): void {
  const corner = (i: number, t: number): XYZ => {
    const w = foot + (top - foot) * t;
    return [x + (i === 0 || i === 3 ? -w : w), y + (i < 2 ? -w : w), z + height * t];
  };
  for (let i = 0; i < 4; i++) {
    bar(k, g, corner(i, 0), corner(i, 1), thick, material);
    for (let b = 0; b < bays; b++) {
      bar(k, g, corner(i, b / bays), corner((i + 1) % 4, (b + 1) / bays), thick * 0.6, material);
      bar(k, g, corner(i, (b + 1) / bays), corner((i + 1) % 4, (b + 1) / bays), thick * 0.6, material);
    }
  }
}
/** An asteroid, stretched to `size`. It stays a mesh of its own: its shape may still be on its way, and it is lit as stretched. */
const rock = (g: THREE.Object3D, seed: number, size: XYZ, at: XYZ, color = '#a89a8c') => {
  const r = markMoving(buildRock(seed % ROCKS.length, color, 100));
  r.scale.set(...size);
  r.position.set(...at);
  g.add(r);
  return r;
};

const BUILDERS: Partial<Record<PlaceLook, Builder>> = {
  // One big asteroid in a steel harness: a glowing pit with a drill tower over it, a crane, and ore in bins.
  mine(k, g, seed) {
    const yellow = k.plain('#d9962a', { metalness: 0.4, roughness: 0.55 }),
      metal = steel(k, '#8b95a5');
    rock(g, seed, [0.98, 0.8, 0.62], [0, 0.05, -0.3]);
    // The pit, in front, lit from inside.
    k.mesh(
      k.disc(
        [
          [0.36, -0.1],
          [0.42, 0.02],
          [0.36, 0.08],
          [0.29, 0.04],
          [0.27, -0.1],
        ],
        28,
      ),
      metal,
      [-0.3, -0.34, 0.24],
      g,
    ).rotation.x = 0.5;
    const pit = k.mesh(new THREE.CircleGeometry(0.29, 24), k.glow('#ff8a2a', 1.7, 1), [-0.3, -0.35, 0.26], g);
    pit.rotation.x = 0.5;
    k.mesh(new THREE.CircleGeometry(0.15, 20), k.glow('#ffe2a0', 1.6, 1), [-0.3, -0.355, 0.27], g).rotation.x = 0.5;
    tower(k, g, [-0.3, -0.3, 0.2], 1.05, 0.3, 0.09, yellow, 0.035);
    k.mesh(k.rbox(0.3, 0.3, 0.14, 0.03), metal, [-0.3, -0.3, 1.28], g);
    lamp(k, g, [-0.3, -0.3, 1.42], 0.05, RED);
    k.mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.95, 10).rotateX(QUARTER_TURN), metal, [-0.3, -0.3, 0.72], g);
    // The camp: a slab with huts, bins of ore, and an arm that reaches out for the freighter.
    k.mesh(k.rbox(0.72, 0.5, 0.12, 0.03), k.hull(GREY), [0.42, -0.1, 0.3], g);
    k.mesh(k.rbox(0.26, 0.24, 0.26, 0.03), k.hull(PALE), [0.28, 0, 0.48], g);
    k.windows(g, [0.18, -0.13, 0.5], [0.38, -0.13, 0.5], 3, 0.05, WARM);
    for (const [i, x] of [0.52, 0.7].entries()) {
      k.mesh(k.rbox(0.15, 0.3, 0.16, 0.02), yellow, [x, -0.14, 0.43], g);
      k.mesh(
        new THREE.DodecahedronGeometry(0.075),
        k.plain(i ? '#69d2ff' : '#ffc861', { emissive: i ? '#2a8fd0' : '#b06a10', emissiveIntensity: 0.9 }),
        [x, -0.16, 0.54],
        g,
      );
    }
    bar(k, g, [0.52, 0.12, 0.36], [0.52, 0.12, 1], 0.045, yellow);
    bar(k, g, [0.3, 0.12, 0.98], [1.08, -0.08, 0.98], 0.035, yellow);
    bar(k, g, [0.52, 0.12, 1.14], [1.05, -0.08, 0.98], 0.014, metal);
    bar(k, g, [0.96, -0.05, 0.98], [0.96, -0.05, 0.62], 0.012, metal);
    k.mesh(k.rbox(0.2, 0.18, 0.15, 0.02), k.hull('#4f7f9c'), [0.96, -0.05, 0.55], g);
    // Straps right round the rock.
    k.mesh(new THREE.TorusGeometry(0.9, 0.035, 8, 48), metal, [0, 0.05, -0.12], g).scale.set(1.02, 0.86, 1.6);
    for (let i = 0; i < 9; i++) {
      const a = FULL_TURN * (0.52 + i * 0.058);
      lamp(k, g, [Math.cos(a) * 0.95, 0.05 + Math.sin(a) * 0.82, -0.1], 0.022, WARM);
    }
  },

  // A wheel that turns for its gravity, round a spindle with laboratories, and solar wings above.
  station(k, g) {
    const pale = k.hull(PALE),
      grey = k.hull(GREY),
      metal = steel(k),
      cells = k.plain('#1b3d78', { metalness: 0.3, roughness: 0.6 });
    k.mesh(new THREE.TorusGeometry(0.88, 0.13, 14, 64), pale, [0, 0, 0], g);
    k.mesh(new THREE.TorusGeometry(0.88, 0.145, 8, 64), grey, [0, 0, -0.02], g).scale.z = 0.4;
    for (let i = 0; i < 8; i++) {
      const a = (FULL_TURN * i) / 8,
        s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      if (i % 2 === 0)
        k.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 10).rotateZ(QUARTER_TURN), metal, [0.5, 0, 0], s);
      k.mesh(k.rbox(0.3, 0.3, 0.24, 0.05), grey, [0.88, 0, 0.02], s);
      k.greebles(s, 4, [0.78, 0.98], [0.02, 0.12], 0.13, 0.08);
    }
    for (let i = 0; i < 40; i++) {
      const a = (FULL_TURN * i) / 40;
      k.mesh(
        new THREE.BoxGeometry(0.03, 0.07, 0.045),
        k.glow(WARM, 1.5, 1),
        [Math.cos(a) * 1.012, Math.sin(a) * 1.012, 0.03],
        g,
      ).rotation.z = a;
    }
    k.mesh(
      k.disc(
        [
          [0, -0.62],
          [0.1, -0.6],
          [0.14, -0.3],
          [0.26, -0.2],
          [0.3, 0],
          [0.26, 0.22],
          [0.16, 0.3],
          [0.16, 0.6],
          [0.22, 0.66],
          [0.22, 0.84],
          [0.1, 0.92],
          [0, 0.94],
        ],
        32,
      ),
      pale,
      [0, 0, 0],
      g,
    );
    for (const s of SIDES) {
      bar(k, g, [0, 0, 0.75], [s * 0.36, 0, 0.75], 0.03, metal);
      const wing = k.mesh(new THREE.BoxGeometry(0.62, 0.34, 0.02), cells, [s * 0.66, 0, 0.75], g);
      wing.rotation.x = 0.7;
      const frame = new THREE.Group();
      frame.position.set(s * 0.66, 0, 0.75);
      frame.rotation.x = 0.7;
      g.add(frame);
      row(k, frame, [-0.31, 0, 0.012], [0.31, 0, 0.012], 6, [0.014, 0.36, 0.03], metal);
      for (const y of [-0.17, 0, 0.17]) k.mesh(new THREE.BoxGeometry(0.64, 0.014, 0.03), metal, [0, y, 0.012], frame);
    }
    k.windows(g, [-0.16, -0.24, 0.1], [0.16, -0.24, 0.1], 5, 0.035, WARM);
    k.windows(g, [-0.12, -0.21, 0.76], [0.12, -0.21, 0.76], 4, 0.035, '#bfe6ff');
    for (const a of [-1.15, -2.6, 0.7]) {
      // (small ships that are docked at the wheel)
      const s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      bar(k, s, [1, 0, 0], [1.14, 0, 0], 0.035, metal);
      k.mesh(
        k.lathe(
          [
            [1.1, 0.07],
            [1.32, 0.075],
            [1.46, 0.03],
            [1.48, 0],
          ],
          16,
        ),
        k.hull('#c9803a'),
        [0, 0, 0],
        s,
      );
      k.mesh(
        k.slab(
          k.mirrored([
            [1.34, 0],
            [1.16, 0.17],
            [1.1, 0.17],
            [1.14, 0],
          ]),
          0.03,
        ),
        k.hull(PALE),
        [0, 0, 0],
        s,
      );
    }
    mast(k, g, [0, 0, 0.92], 0.35, 2);
    lamp(k, g, [0, 0, 1.3], 0.035, '#8fdcff');
    lamp(k, g, [0, 0, -0.66], 0.04, '#8fdcff');
  },

  // A great hull on the slip, plated at the bow and bare ribs astern with its decks and reactor open to see. Three arches of girders
  // stand over it, with lamps, welders at work, and a crane that brings the next plate.
  shipyard(k, g) {
    const orange = k.plain('#d08338', { metalness: 0.45, roughness: 0.5 }),
      metal = steel(k, '#5f6b7e'),
      dark = k.hull('#48515f'),
      plated = k.hull('#e6dcc8'),
      pale = k.hull('#f2ecde'),
      lamps = k.glow(WARM, 1.6, 1);
    // The slip: two long beams on struts, not a floor, so that space shows through; walkways, sheds and stores along them.
    for (const y of SIDES) {
      k.mesh(k.rbox(2.3, 0.2, 0.14, 0.03), dark, [0, y * 0.62, -0.46], g);
      row(k, g, [-1.1, y * 0.62, -0.37], [1.1, y * 0.62, -0.37], 24, [0.02, 0.2, 0.05], metal);
      bar(k, g, [-1.13, y * 0.73, -0.3], [1.13, y * 0.73, -0.3], 0.01, orange);
      row(k, g, [-1.12, y * 0.73, -0.36], [1.12, y * 0.73, -0.36], 17, [0.012, 0.012, 0.13], orange);
      k.windows(g, [-1.08, y * 0.62 - 0.105, -0.46], [1.08, y * 0.62 - 0.105, -0.46], 16, 0.035, WARM);
    }
    for (let i = 0; i < 7; i++) {
      const x = -1 + i / 3;
      bar(k, g, [x, -0.55, -0.46], [x, 0.55, -0.46], 0.03, metal);
      if (i < 6) bar(k, g, [x, -0.55, -0.46], [x + 1 / 3, 0.55, -0.46], 0.016, metal);
    }
    k.mesh(k.rbox(0.36, 0.17, 0.17, 0.03), pale, [-0.45, -0.63, -0.31], g);
    k.windows(g, [-0.58, -0.72, -0.3], [-0.32, -0.72, -0.3], 5, 0.035, WARM);
    for (const [i, x] of [0.28, 0.42, 0.56].entries())
      k.mesh(k.rbox(0.12, 0.14, 0.12, 0.015), k.hull(['#4f7f9c', '#a8553c', '#6f8a4c'][i]), [x, -0.62, -0.32], g);
    k.mesh(k.rbox(0.12, 0.14, 0.12, 0.015), k.hull('#c8963c'), [0.35, -0.62, -0.2], g);
    // The cradle that holds the hull.
    for (const x of [-0.7, -0.2, 0.3, 0.72])
      for (const y of SIDES) bar(k, g, [x, y * 0.56, -0.42], [x, y * 0.24, -0.2], 0.03, orange);
    const ship = new THREE.Group();
    ship.scale.setScalar(1.22);
    ship.position.set(-0.03, 0, 0.06);
    g.add(ship);
    // The bow, in bands of plates with a bridge, turrets and hatches, and a ragged edge where the plating stops.
    const flat = 0.72,
      bow = k
        .lathe(
          [
            [0.02, 0.36],
            [0.34, 0.35],
            [0.36, 0.33],
            [0.62, 0.27],
            [0.64, 0.25],
            [0.88, 0.14],
            [1.02, 0.05],
            [1.05, 0],
          ],
          36,
        )
        .scale(1, 1, flat);
    k.mesh(bow, plated, [0, 0, 0], ship);
    for (const [x, r] of [
      [0.1, 0.365],
      [0.35, 0.35],
      [0.63, 0.27],
    ])
      k.mesh(new THREE.TorusGeometry(r, 0.014, 6, 40).rotateY(QUARTER_TURN).scale(1, 1, flat), metal, [x, 0, 0], ship);
    for (let i = 0; i < 9; i++) {
      const a = (FULL_TURN * i) / 18,
        long = 0.08 + ((i * 7) % 5) * 0.035;
      k.mesh(
        k.rbox(long, 0.1, 0.02, 0.006),
        i % 3 ? plated : pale,
        [0.02 - long / 2, Math.cos(a) * 0.355, Math.sin(a) * 0.355 * flat],
        ship,
      ).rotation.x = a - QUARTER_TURN;
    }
    k.mesh(k.rbox(0.3, 0.2, 0.12, 0.03), pale, [0.26, 0, 0.29], ship);
    k.mesh(k.rbox(0.16, 0.14, 0.1, 0.03), pale, [0.24, 0, 0.38], ship);
    k.windows(ship, [0.18, -0.075, 0.39], [0.3, -0.075, 0.39], 4, 0.022, '#bfe6ff');
    k.turret(ship, [0.52, 0, 0.22], 0.05);
    for (const y of SIDES) k.turret(ship, [0.12, y * 0.24, 0.19], 0.04);
    k.greebles(ship, 9, [0.05, 0.5], [0.08, 0.2], 0.23, 0.05);
    for (const z of [0.02, 0.09]) k.windows(ship, [0.08, -0.36, z], [0.5, -0.31, z], 9, 0.02, WARM);
    // The stern: ribs, stringers, two decks and a reactor that already glows.
    for (let i = 0; i < 9; i++)
      k.mesh(
        new THREE.TorusGeometry(0.35 - i * 0.008, i % 2 ? 0.014 : 0.022, 6, 32).rotateY(QUARTER_TURN).scale(1, 1, flat),
        orange,
        [-0.08 - i * 0.1, 0, 0],
        ship,
      );
    for (let i = 0; i < 10; i++) {
      const a = (FULL_TURN * i) / 10;
      bar(
        k,
        ship,
        [-0.9, Math.cos(a) * 0.28, Math.sin(a) * 0.28 * flat],
        [0, Math.cos(a) * 0.35, Math.sin(a) * 0.35 * flat],
        0.011,
        orange,
      );
    }
    for (const z of [-0.1, 0.04]) k.mesh(new THREE.BoxGeometry(0.84, 0.5, 0.012), dark, [-0.46, 0, z], ship);
    k.mesh(
      k.lathe(
        [
          [-0.18, 0],
          [-0.17, 0.1],
          [0.17, 0.1],
          [0.18, 0],
        ],
        20,
      ),
      metal,
      [-0.42, 0, 0.1],
      ship,
    );
    for (const x of [-0.52, -0.42, -0.32])
      k.mesh(
        new THREE.TorusGeometry(0.102, 0.016, 6, 24).rotateY(QUARTER_TURN),
        k.glow('#5fd0ff', 1.5, 1),
        [x, 0, 0.1],
        ship,
      );
    for (const y of [-0.15, 0, 0.15]) k.nozzle(ship, -0.92, y, 0, 0.085);
    // The arches, with a rail for the crane along the tops of them.
    for (const x of [-1, 1]) {
      for (const y of SIDES) {
        tower(k, g, [x, y * 0.62, -0.4], 1.12, 0.06, 0.05, metal, 0.016, 6);
        lamp(k, g, [x, y * 0.5, 0.68], 0.03, WARM);
      }
      for (const z of [0.7, 0.8])
        for (const side of SIDES) bar(k, g, [x + side * 0.05, -0.66, z], [x + side * 0.05, 0.66, z], 0.016, orange);
      for (let i = 0; i < 8; i++)
        for (const side of SIDES)
          bar(
            k,
            g,
            [x + side * 0.05, -0.64 + i * 0.16, i % 2 ? 0.7 : 0.8],
            [x + side * 0.05, -0.48 + i * 0.16, i % 2 ? 0.8 : 0.7],
            0.01,
            orange,
          );
    }
    for (const y of SIDES) {
      bar(k, g, [-1.05, y * 0.6, 0.84], [1.05, y * 0.6, 0.84], 0.024, metal);
      row(k, g, [-0.98, y * 0.6, 0.87], [0.98, y * 0.6, 0.87], 9, [0.035, 0.035, 0.03], lamps);
    }
    k.mesh(k.rbox(0.14, 1.3, 0.07, 0.02), orange, [-0.4, 0, 0.9], g);
    k.mesh(k.rbox(0.2, 0.18, 0.13, 0.03), pale, [-0.4, -0.12, 0.98], g);
    for (const side of SIDES)
      bar(k, g, [-0.4 + side * 0.09, -0.12, 0.88], [-0.4 + side * 0.13, -0.12, 0.52], 0.007, metal);
    k.mesh(k.rbox(0.34, 0.24, 0.025, 0.01), plated, [-0.4, -0.12, 0.5], g).rotation.y = 0.12;
    for (const at of [
      [-0.12, -0.3, 0.14],
      [-0.62, -0.26, 0.16],
      [0.02, 0.1, 0.27],
    ] as XYZ[])
      lamp(k, ship, at, 0.026, '#a8e8ff', 2.6);
  },

  // A ring of heavy segments that stands up, with claws that hold the light in it.
  gate(k, g) {
    const pale = k.hull(PALE),
      dark = k.hull('#4b5669'),
      ring = new THREE.Group();
    ring.rotation.set(QUARTER_TURN * 0.62, 0.5, 0);
    g.add(ring);
    k.mesh(new THREE.TorusGeometry(0.86, 0.12, 12, 72), dark, [0, 0, 0], ring);
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Group();
      s.rotation.z = (FULL_TURN * i) / 12;
      ring.add(s);
      k.mesh(k.rbox(0.24, 0.3, 0.32, 0.04), i % 2 ? pale : dark, [0.88, 0, 0], s);
      if (i % 2) {
        k.mesh(new THREE.ConeGeometry(0.06, 0.2, 6).rotateZ(QUARTER_TURN), pale, [0.7, 0, 0], s);
        k.mesh(new THREE.BoxGeometry(0.1, 0.12, 0.34), k.glow(RED, 1.4, 1), [0.9, 0, 0], s);
      }
    }
    // The light in it: a disc that is white in the middle and dark blue at the rim, wound by its arms.
    const rim = new THREE.Color('#1238a8'),
      sky = new THREE.Color('#3f9bff'),
      white = new THREE.Color('#e6f7ff');
    const pool = sculpt(
      20,
      60,
      (u, v) => {
        const a = v * FULL_TURN,
          r = u * 0.78;
        return [Math.cos(a) * r, Math.sin(a) * r, -0.12 * (1 - u) ** 2];
      },
      (u, v) => {
        const arms = 0.5 + 0.5 * Math.cos((v * FULL_TURN - u * 3.4) * 5),
          t = 1 - u;
        return (t < 0.5 ? rim.clone().lerp(sky, t * 2) : sky.clone().lerp(white, t * 2 - 1)).multiplyScalar(
          0.62 + 0.45 * arms,
        );
      },
    );
    k.mesh(pool, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), [0, 0, 0], ring);
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Group();
      s.rotation.z = (FULL_TURN * i) / 6;
      ring.add(s);
      k.mesh(
        k.slab(
          k.mirrored([
            [1.2, 0],
            [1.18, 0.05],
            [1, 0.16],
            [0.96, 0],
          ]),
          0.1,
          0.03,
        ),
        pale,
        [0, 0, 0],
        s,
      );
      lamp(k, s, [1.2, 0, 0.02], 0.022, RED);
    }
    k.mesh(new THREE.TorusGeometry(0.76, 0.022, 8, 72), k.glow('#8fd8ff', 1.4, 1), [0, 0, 0.09], ring);
    for (const z of [0.1, -0.1]) k.mesh(new THREE.TorusGeometry(0.98, 0.018, 6, 72), steel(k), [0, 0, z], ring);
    for (let arm = 0; arm < 5; arm++) {
      const pts = Array.from({ length: 14 }, (_, i) => {
        const t = i / 13,
          a = (FULL_TURN * arm) / 5 + t * 2.6;
        return new THREE.Vector3(Math.cos(a) * (0.1 + t * 0.62), Math.sin(a) * (0.1 + t * 0.62), 0.03);
      });
      k.mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.011, 5),
        k.glow('#d6f2ff', 1, 0.6),
        [0, 0, 0],
        ring,
      );
    }
  },

  // A signal tower of the Dominion on an armoured foot, with red lamps and dishes on every side.
  relay(k, g) {
    const metal = steel(k, '#97a0ae'),
      dark = k.hull('#59606e'),
      red = k.glow(RED, 1.7, 1);
    k.mesh(
      k.disc(
        [
          [0, -0.62],
          [0.46, -0.6],
          [0.72, -0.44],
          [0.72, -0.34],
          [0.5, -0.24],
          [0, -0.22],
        ],
        6,
      ),
      dark,
      [0, 0, 0],
      g,
    );
    for (let i = 0; i < 6; i++) {
      const a = (FULL_TURN * (i + 0.5)) / 6,
        s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      k.mesh(new THREE.BoxGeometry(0.04, 0.34, 0.05), red, [0.63, 0, -0.39], s);
      k.mesh(k.rbox(0.3, 0.12, 0.1, 0.02), metal, [0.78, 0, -0.46], s);
    }
    k.mesh(k.rbox(0.42, 0.42, 0.22, 0.04), k.hull(GREY), [0, 0, -0.14], g);
    tower(k, g, [0, 0, -0.05], 1.2, 0.26, 0.06, metal, 0.032, 5);
    for (const [turn, z, r] of [
      [-2.3, 0.3, 0.3],
      [-0.75, 0.62, 0.24],
      [2, 0.8, 0.2],
    ]) {
      const d = new THREE.Group();
      d.rotation.z = turn;
      d.position.z = z;
      g.add(d);
      dish(k, d, [0.24, 0, -r], r);
    }
    k.greebles(g, 10, [-0.42, 0.42], [0.24, 0.44], -0.24, 0.1);
    for (const x of SIDES) {
      k.turret(g, [x * 0.44, -0.22, -0.26], 0.07, -QUARTER_TURN);
      mast(k, g, [x * 0.5, 0.2, -0.26], 0.4, 2);
    }
    k.windows(g, [-0.14, -0.215, -0.14], [0.14, -0.215, -0.14], 4, 0.04, RED);
    for (const z of [0.4, 0.8])
      k.mesh(new THREE.TorusGeometry(0.26 - z * 0.12, 0.03, 6, 4), metal, [0, 0, z], g).rotation.z = QUARTER_TURN / 2;
    k.mesh(new THREE.CylinderGeometry(0.015, 0.03, 0.3, 6).rotateX(QUARTER_TURN), metal, [0, 0, 1.28], g);
    lamp(k, g, [0, 0, 1.44], 0.085, RED, 2.2);
    for (const [i, r] of [0.34, 0.54].entries())
      for (const s of [0, 2])
        k
          .mesh(
            new THREE.TorusGeometry(r, 0.024, 6, 20, 1.1),
            k.glow(RED, 1.5 - i * 0.5, 0.95 - i * 0.3),
            [0, 0, 1.44],
            g,
          )
          .rotation.set(QUARTER_TURN * 0.62, 0, 0),
          g.children.at(-1)!.rotateZ(s * QUARTER_TURN - 0.55);
  },

  // A great dish on a rock, that listens, with a hut under it.
  listeningPost(k, g, seed) {
    const metal = steel(k, '#97a0ae');
    rock(g, seed, [0.85, 0.7, 0.42], [0, 0, -0.55]);
    k.mesh(
      k.disc(
        [
          [0, -0.25],
          [0.42, -0.25],
          [0.4, -0.12],
          [0.2, -0.06],
          [0.16, 0.18],
          [0, 0.18],
        ],
        24,
      ),
      k.hull(GREY),
      [-0.05, 0, 0],
      g,
    );
    const bowl = new THREE.Group();
    bowl.position.set(-0.12, 0.05, 0.5);
    bowl.rotation.set(0.62, 0.42, 0);
    bowl.scale.setScalar(0.88);
    g.add(bowl);
    k.mesh(
      k.disc(
        [
          [0, -0.2],
          [0.35, -0.13],
          [0.65, 0.05],
          [0.88, 0.32],
          [0.92, 0.32],
          [0.9, 0.35],
          [0.86, 0.34],
          [0.63, 0.1],
          [0.34, -0.07],
          [0, -0.13],
        ],
        48,
      ),
      k.plain('#c3cbd6', { metalness: 0.3, roughness: 0.6 }),
      [0, 0, 0],
      bowl,
    );
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Group();
      s.rotation.z = (FULL_TURN * i) / 12;
      bowl.add(s);
      bar(k, s, [0.1, 0, -0.1], [0.34, 0, -0.05], 0.01, metal);
      bar(k, s, [0.34, 0, -0.05], [0.63, 0, 0.12], 0.01, metal);
      bar(k, s, [0.63, 0, 0.12], [0.87, 0, 0.345], 0.01, metal);
    }
    for (let i = 0; i < 3; i++) {
      const a = (FULL_TURN * i) / 3 + 0.4;
      bar(k, bowl, [Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0.18], [0, 0, 0.82], 0.02, metal);
    }
    k.mesh(
      k.disc(
        [
          [0, 0],
          [0.1, 0],
          [0.07, 0.14],
          [0, 0.16],
        ],
        16,
      ),
      metal,
      [0, 0, 0.76],
      bowl,
    );
    lamp(k, bowl, [0, 0, 0.74], 0.045, '#8fe9ff', 2.2);
    k.mesh(k.rbox(0.44, 0.28, 0.22, 0.04), k.hull(PALE), [0.42, -0.5, -0.12], g);
    k.windows(g, [0.26, -0.645, -0.09], [0.58, -0.645, -0.09], 5, 0.045, WARM);
    mast(k, g, [0.3, -0.5, -0.02], 0.3, 2);
    lamp(k, g, [0.58, -0.5, 0.03], 0.03, RED);
    for (const [x, y, r, turn] of [
      [-0.6, -0.42, 0.15, -1.9],
      [-0.32, -0.6, 0.12, -1.4],
    ])
      dish(k, g, [x, y, -0.28], r, turn);
    k.mesh(
      k.disc(
        [
          [0, -0.3],
          [0.17, -0.3],
          [0.17, -0.25],
          [0, -0.25],
        ],
        24,
      ),
      metal,
      [0.02, -0.62, 0],
      g,
    );
    k.mesh(new THREE.TorusGeometry(0.12, 0.012, 6, 28), k.glow(AMBER, 1.5, 1), [0.02, -0.62, -0.24], g);
    k.greebles(g, 5, [0.2, 0.6], [0.05, 0.35], -0.2, 0.1, false);
  },

  // Freighters of all makes round one trading hall, with a lit roof, coloured lamps and goods lying about.
  market(k, g) {
    const metal = steel(k),
      colors = ['#ff6a5a', '#ffd060', '#6fe89a', '#6fc0ff', '#ff86dc'];
    k.mesh(
      k.disc(
        [
          [0, -0.2],
          [0.56, -0.2],
          [0.64, -0.1],
          [0.6, 0.02],
          [0, 0.04],
        ],
        8,
      ),
      k.hull('#6b5a4c', { plating: 'scrap' }),
      [0, 0, 0],
      g,
    );
    k.mesh(
      k.disc(
        [
          [0.36, 0],
          [0.38, 0.26],
          [0.3, 0.36],
          [0.12, 0.5],
          [0, 0.52],
        ],
        8,
      ),
      k.hull('#b5793e', { plating: 'scrap' }),
      [0, 0, 0],
      g,
    );
    for (let i = 0; i < 8; i++) {
      const a = (FULL_TURN * (i + 0.5)) / 8;
      const s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      k.mesh(new THREE.BoxGeometry(0.02, 0.18, 0.13), k.glow('#ffb347', 1.6, 1), [0.36, 0, 0.13], s);
    }
    for (const [i, a] of [0.35, 1.5, 2.65, 3.75, 4.71, 5.67].entries()) {
      const s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      bar(k, s, [0.5, 0, -0.08], [0.72, 0, -0.08], 0.05, metal);
      const body = k.hull(['#7a8f9c', '#a0605a', '#8f86a8', '#7f9468', '#5f82a8', '#b08a4a'][i], { plating: 'scrap' });
      k.mesh(k.rbox(0.44, 0.26, 0.24, 0.05), body, [0.92, 0, -0.06], s);
      k.mesh(k.rbox(0.16, 0.18, 0.16, 0.04), metal, [1.18, 0, -0.06], s);
      k.greebles(s, 4, [0.76, 1.06], [0.02, 0.1], 0.05, 0.08);
      k.windows(s, [1.14, -0.095, -0.02], [1.22, -0.095, -0.02], 2, 0.035, WARM);
      for (const y of SIDES) k.nozzle(s, 0.72, y * 0.2, -0.08, 0.05);
      k.mesh(new THREE.BoxGeometry(0.06, 0.27, 0.05), k.glow(colors[i % 5], 1.5, 1), [0.86, 0, 0.05], s);
    }
    for (let i = 0; i < 16; i++) {
      const a = (FULL_TURN * (i + k.rng() * 0.6)) / 16,
        r = 0.47 + k.rng() * 0.08;
      k.mesh(
        k.rbox(0.07, 0.07, 0.06 + k.rng() * 0.07, 0.01),
        k.hull(['#a8553c', '#4f7f9c', '#c8963c', '#6f8a4c'][i % 4]),
        [Math.cos(a) * r, Math.sin(a) * r, 0.08],
        g,
      ).rotation.z = a;
    }
    bar(k, g, [0, 0, 0.5], [0, 0, 1.02], 0.03, metal);
    k.mesh(
      new THREE.TorusGeometry(0.17, 0.035, 8, 24).rotateX(QUARTER_TURN * 0.62),
      k.glow('#ff5ad0', 1.7, 1),
      [0, 0, 1.12],
      g,
    );
    k.mesh(new THREE.OctahedronGeometry(0.08), k.glow('#ffe27a', 1.7, 1), [0, 0, 1.12], g);
    for (let line = 0; line < 6; line++)
      for (let i = 1; i < 6; i++) {
        const a = (FULL_TURN * line) / 6 + 0.35,
          t = i / 6;
        k.mesh(
          new THREE.SphereGeometry(0.034, 8, 6),
          k.glow(colors[(i + line) % 5], 1.7, 1),
          [Math.cos(a) * t * 0.95, Math.sin(a) * t * 0.95, 1 - t * 0.85 - Math.sin(t * Math.PI) * 0.16],
          g,
        );
      }
  },

  // What the precursors left: a needle split into four blades round a light, on carved steps under six bent horns, with writing that
  // glows in rings, and a door at the head of a stair.
  vault(k, g) {
    const carved = k.organic('filigree', 1.2, { color: '#92a8dc', metalness: 0.55, roughness: 0.45 }),
      stone = k.plain('#55699c', { metalness: 0.55, roughness: 0.42, flatShading: true });
    const gold = k.plain('#d3a650', { metalness: 0.6, roughness: 0.55 }),
      light = k.glow(TEAL, 1.5, 1),
      soft = k.glow(TEAL, 0.7, 0.35);
    // Three steps, each with a rim of gold and a ring of writing on it.
    for (const [i, r] of [1, 0.8, 0.6].entries()) {
      const z = -0.42 + i * 0.12;
      k.mesh(
        k.disc(
          [
            [0, z - 0.12],
            [r - 0.05, z - 0.12],
            [r, z - 0.08],
            [r, z - 0.02],
            [r - 0.025, z],
            [0, z],
          ],
          12,
        ),
        carved,
        [0, 0, 0],
        g,
      );
      k.mesh(
        k.disc(
          [
            [r - 0.02, z - 0.01],
            [r + 0.012, z - 0.012],
            [r + 0.012, z + 0.014],
            [r - 0.02, z + 0.016],
          ],
          12,
        ),
        gold,
        [0, 0, 0],
        g,
      );
      const letters = 44 - i * 8;
      for (let n = 0; n < letters; n++) {
        const s = new THREE.Group(),
          kind = Math.floor(k.rng() * 4);
        s.rotation.z = (FULL_TURN * n) / letters;
        g.add(s);
        if (kind === 3) continue;
        k.mesh(new THREE.BoxGeometry([0.07, 0.03, 0.07][kind], 0.016, 0.008), light, [r - 0.1, 0, z + 0.006], s);
        if (kind)
          k.mesh(new THREE.BoxGeometry(0.016, 0.045, 0.008), light, [r - [0, 0.1, 0.07][kind], 0, z + 0.006], s);
      }
    }
    // The horns: they rise from the lowest step and bend in over the needle.
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Group();
      s.rotation.z = (FULL_TURN * i) / 6;
      g.add(s); // (none of them before the door)
      const horn = (lift: number) =>
        [
          [0.88, -0.5],
          [1.03, -0.12],
          [0.95, 0.3],
          [0.7, 0.64],
        ].map(([x, z]) => new THREE.Vector3(x + lift, 0, z));
      k.mesh(k.taperTube(horn(0), 0.085, 0.022, 28, 6), stone, [0, 0, 0], s);
      k.mesh(k.taperTube(horn(0.06), 0.026, 0.012, 28, 5), light, [0, 0, 0], s);
      for (const [x, z, r] of [
        [1.005, -0.2, 0.09],
        [1.0, 0.12, 0.075],
        [0.88, 0.41, 0.06],
      ])
        k.mesh(new THREE.TorusGeometry(r, 0.016, 6, 16), gold, [x, 0, z], s).rotation.y = -0.2 - z;
      k.mesh(new THREE.OctahedronGeometry(0.05), light, [0.66, 0, 0.69], s).scale.z = 1.6;
    }
    // The needle: four blades of stone a little apart, with the light between them, and bands of gold.
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Group();
      s.rotation.z = (FULL_TURN * (i + 0.5)) / 4;
      g.add(s);
      const blade = k
        .slab(
          k.outline([
            [0.17, -0.2],
            [0.33, -0.1],
            [0.38, 0.18],
            [0.27, 0.75],
            [0.12, 1.3],
            [0.12, 0.6],
          ]),
          0.17,
          0.05,
          1,
        )
        .rotateX(QUARTER_TURN);
      k.mesh(blade, carved, [0, 0, 0], s);
      k.mesh(
        k
          .slab(
            k.outline([
              [0.24, -0.02],
              [0.335, 0.18],
              [0.24, 0.66],
              [0.2, 0.62],
              [0.27, 0.18],
              [0.2, 0.02],
            ]),
            0.07,
            0.012,
            1,
          )
          .rotateX(QUARTER_TURN),
        gold,
        [0.07, 0, 0],
        s,
      );
      for (let n = 0; n < 6; n++)
        for (const side of SIDES)
          k.mesh(
            new THREE.BoxGeometry(0.05 + 0.03 * k.rng(), 0.012, 0.018),
            light,
            [0.25 - n * 0.006, side * 0.138, 0.05 + n * 0.09],
            s,
          );
    }
    k.mesh(
      new THREE.CylinderGeometry(0.07, 0.15, 1.7, 12).rotateX(QUARTER_TURN),
      k.glow('#d8fff6', 1.5, 1),
      [0, 0, 0.45],
      g,
    );
    k.mesh(new THREE.CylinderGeometry(0.1, 0.32, 1.1, 24, 1, true).rotateX(QUARTER_TURN), soft, [0, 0, 0.3], g);
    // Over it a crown that floats: a crystal in two hoops.
    k.mesh(new THREE.OctahedronGeometry(0.11), k.glow('#d8fff6', 1.4, 1), [0, 0, 1.42], g).scale.z = 1.5;
    for (const [r, tip, turn] of [
      [0.25, 0.4, 0.3],
      [0.19, -0.7, 1.4],
    ])
      k.mesh(new THREE.TorusGeometry(r, 0.016, 8, 40), gold, [0, 0, 1.42], g).rotation.set(tip, turn * 0.3, turn);
    // The stair and the door, on our side.
    for (let i = 0; i < 9; i++)
      k.mesh(
        new THREE.BoxGeometry(0.3, 0.07, 0.04),
        i % 2 ? stone : carved,
        [0, -1.06 + i * 0.058, -0.5 + i * 0.04],
        g,
      );
    for (const side of SIDES) {
      k.mesh(k.rbox(0.05, 0.62, 0.08, 0.015), gold, [side * 0.18, -0.83, -0.31], g).rotation.x = 0.6;
      k.mesh(k.rbox(0.09, 0.1, 0.42, 0.02), stone, [side * 0.16, -0.52, 0], g);
      lamp(k, g, [side * 0.16, -0.54, 0.25], 0.03, TEAL);
    }
    k.mesh(k.rbox(0.46, 0.12, 0.08, 0.02), gold, [0, -0.52, 0.19], g);
    k.mesh(new THREE.BoxGeometry(0.24, 0.03, 0.34), k.glow('#c8fff2', 1.4, 1), [0, -0.5, -0.02], g);
    // Stones that have come loose, and hang there.
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4,
        r = 0.55 + (i % 3) * 0.14,
        m = k.mesh(
          new THREE.OctahedronGeometry(0.03 + (i % 4) * 0.011),
          stone,
          [Math.cos(a) * r, Math.sin(a) * r, 0.75 + (i % 5) * 0.13],
          g,
        );
      m.rotation.set(a, a * 2, 0);
      m.scale.z = 1.7;
    }
  },

  // A lifeboat adrift, its beacon lit.
  call(k, g) {
    const orange = k.hull('#d9772e'),
      pale = k.hull('#d5dbe4'),
      boat = new THREE.Group();
    boat.rotation.set(0.15, -0.3, 0.45);
    g.add(boat);
    k.mesh(
      k.lathe(
        [
          [-0.72, 0],
          [-0.7, 0.26],
          [-0.5, 0.36],
          [0.3, 0.36],
          [0.6, 0.24],
          [0.76, 0.08],
          [0.78, 0],
        ],
        32,
      ),
      orange,
      [0, 0, 0],
      boat,
    );
    for (const x of [-0.42, 0.22])
      k.mesh(
        k.lathe(
          [
            [-0.07, 0.36],
            [-0.05, 0.39],
            [0.05, 0.39],
            [0.07, 0.36],
          ],
          32,
        ),
        pale,
        [x, 0, 0],
        boat,
      );
    k.windows(boat, [-0.28, -0.3, 0.2], [0.1, -0.3, 0.2], 4, 0.07, WARM);
    hatch(k, boat, [-0.1, 0, 0.34], 0.14);
    k.nozzle(boat, -0.68, 0, 0, 0.18);
    for (const s of SIDES) k.mesh(k.rbox(0.3, 0.26, 0.05, 0.02), pale, [-0.5, s * 0.42, 0], boat);
    bar(k, g, [0.05, 0, 0.3], [0.05, 0, 0.92], 0.025, steel(k));
    lamp(k, g, [0.05, 0, 0.98], 0.1, AMBER, 2);
    for (const [i, r] of [0.34, 0.56].entries())
      for (const s of [0, 2]) {
        const m = k.mesh(
          new THREE.TorusGeometry(r, 0.026, 6, 20, 1.1),
          k.glow(AMBER, 1.5 - i * 0.4, 0.95 - i * 0.3),
          [0.05, 0, 0.98],
          g,
        );
        m.rotation.x = QUARTER_TURN * 0.62;
        m.rotateZ(s * QUARTER_TURN - 0.55);
      }
  },

  // The nest of a beast, which lies in the middle of it: eggs that glow, in a ring of ribs and slime.
  nest(k, g) {
    const flesh = k.organic('flesh', 1, { color: '#8c5a78', roughness: 0.5 }),
      shell = k.organic('flesh', 0.6, {
        color: '#9fd45a',
        roughness: 0.3,
        emissive: '#5d9c1c',
        emissiveIntensity: 0.7,
      }),
      horn = k.plain('#d8c8b0', { roughness: 0.5, metalness: 0.1 });
    for (let i = 0; i < 3; i++) {
      const pts = Array.from({ length: 25 }, (_, n) => {
        const a = (FULL_TURN * n) / 24 + i * 2,
          r = 0.86 + 0.07 * Math.sin(a * 3 + i * 2);
        return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, -0.12 + 0.06 * Math.sin(a * 5 + i));
      });
      k.mesh(k.taperTube(pts, 0.09, 0.05, 90, 8), flesh, [0, 0, 0], g);
    }
    for (let i = 0; i < 9; i++) {
      const a = (FULL_TURN * (i + 0.3)) / 9,
        big = 0.8 + ((i * 5) % 4) * 0.13,
        egg = new THREE.Group();
      egg.position.set(Math.cos(a) * 0.86, Math.sin(a) * 0.86, 0.06);
      egg.scale.setScalar(big);
      egg.rotation.set(0.25 * Math.sin(a), 0.25 * Math.cos(a), a);
      g.add(egg);
      k.mesh(k.lumpy(0.17, 0.12, i + 1, 3), shell, [0, 0, 0.05], egg).scale.z = 1.35;
      k.mesh(new THREE.TorusGeometry(0.15, 0.035, 6, 18), flesh, [0, 0, -0.08], egg);
      const b = a + 0.35;
      k.mesh(
        k.taperTube(
          [
            [0.9, -0.1],
            [1.08, 0.12],
            [1.02, 0.42],
          ].map(([r, z]) => new THREE.Vector3(Math.cos(b) * r, Math.sin(b) * r, z)),
          0.045,
          0.006,
          12,
          6,
        ),
        horn,
        [0, 0, 0],
        g,
      );
    }
  },

  // Three prison barges in a row, their containers barred, with an engine block and a lit bridge.
  convoy(k, g) {
    const metal = steel(k),
      cage = k.hull('#c8802f'),
      grey = k.hull('#7f8896');
    for (const [x, y, z] of [
      [-0.28, 0.72, 0.05],
      [0.3, 0, 0.1],
      [-0.3, -0.72, 0],
    ] as XYZ[]) {
      const s = new THREE.Group();
      s.position.set(x, y, z);
      s.scale.setScalar(0.72);
      s.rotation.z = 0.14;
      g.add(s);
      k.mesh(k.rbox(1.7, 0.26, 0.2, 0.05), metal, [0, 0, -0.05], s);
      for (const [i, at] of [-0.42, 0, 0.42].entries())
        for (const side of SIDES) {
          k.mesh(k.rbox(0.37, 0.34, 0.36, 0.03), (i + (side > 0 ? 1 : 0)) % 2 ? cage : grey, [at, side * 0.2, 0.08], s);
          if (side < 0) row(k, s, [at - 0.12, -0.38, 0.08], [at + 0.12, -0.38, 0.08], 4, [0.025, 0.03, 0.26], metal);
          k.mesh(new THREE.BoxGeometry(0.12, 0.04, 0.03), k.glow(AMBER, 1.6, 1), [at, side * 0.2, 0.28], s);
        }
      k.mesh(k.rbox(0.3, 0.5, 0.4, 0.07), k.hull(PALE), [0.86, 0, 0.1], s);
      k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.08), k.glow('#bfe6ff', 1.4, 1), [1.01, 0, 0.18], s);
      k.windows(s, [0.76, -0.26, 0.16], [0.94, -0.26, 0.16], 2, 0.07, '#bfe6ff');
      for (const side of SIDES) {
        k.nozzle(s, -0.84, side * 0.18, 0, 0.14);
        k.mesh(
          k.lathe(
            [
              [-0.6, 0],
              [-0.2, 0.09],
              [0, 0.11],
            ],
            12,
          ),
          k.glow('#ffb35a', 1.4, 0.75),
          [-0.98, side * 0.18, 0],
          s,
        );
      }
    }
  },

  // Whatever would fly: a liner, a barge, a tug, an ore carrier and a yacht, close together.
  refugees(k, g) {
    const ship = (at: XYZ, size: number, color: Color, make: (s: THREE.Group, hull: THREE.Material) => void) => {
      const s = new THREE.Group();
      s.position.set(...at);
      s.scale.setScalar(size);
      s.rotation.z = 0.12;
      g.add(s);
      make(s, k.hull(color));
    };
    const engines = (s: THREE.Group, x: number, y: number, r: number) => {
      k.nozzle(s, x, y, 0, r);
      k.mesh(
        k.lathe(
          [
            [-0.7, 0],
            [-0.25, r * 0.6],
            [0, r * 0.7],
          ],
          12,
        ),
        k.glow('#8fc8ff', 1.2, 0.6),
        [x - r, y, 0],
        s,
      );
    };
    const liner = (s: THREE.Group, hull: THREE.Material) => {
      k.mesh(
        k.lathe(
          [
            [-0.9, 0],
            [-0.88, 0.2],
            [-0.5, 0.27],
            [0.5, 0.25],
            [0.85, 0.12],
            [1, 0],
          ],
          28,
        ),
        hull,
        [0, 0, 0],
        s,
      );
      k.mesh(k.rbox(0.8, 0.22, 0.2, 0.06), k.hull('#e0e4ea'), [-0.1, 0, 0.27], s);
      for (const z of [0.12, 0.22]) k.windows(s, [-0.7, -0.25, z], [0.6, -0.24, z], 12, 0.05, WARM);
      engines(s, -0.88, 0, 0.16);
    };
    const barge = (s: THREE.Group, hull: THREE.Material) => {
      k.mesh(k.rbox(1.5, 0.5, 0.2, 0.05), steel(k), [0, 0, 0], s);
      for (const [i, x] of [-0.45, -0.05, 0.35].entries())
        k.mesh(k.rbox(0.36, 0.44, 0.3, 0.03), i % 2 ? hull : k.hull('#a86a45'), [x, 0, 0.2], s);
      k.mesh(k.rbox(0.24, 0.36, 0.36, 0.05), k.hull(PALE), [0.75, 0, 0.12], s);
      k.windows(s, [0.65, -0.2, 0.2], [0.85, -0.2, 0.2], 3, 0.05, WARM);
      for (const y of SIDES) engines(s, -0.76, y * 0.15, 0.11);
    };
    const yacht = (s: THREE.Group, hull: THREE.Material) => {
      k.mesh(
        k.lathe(
          [
            [-0.6, 0],
            [-0.55, 0.16],
            [0.1, 0.2],
            [0.9, 0],
          ],
          20,
        ),
        hull,
        [0, 0, 0],
        s,
      );
      k.mesh(
        k.slab(
          k.mirrored([
            [0.1, 0],
            [-0.6, 0.55],
            [-0.75, 0.5],
            [-0.5, 0],
          ]),
          0.05,
        ),
        hull,
        [0, 0, 0],
        s,
      );
      k.windows(s, [-0.1, -0.17, 0.12], [0.4, -0.12, 0.1], 4, 0.05, WARM);
      engines(s, -0.55, 0, 0.13);
    };
    ship([0.05, 0.1, 0.1], 0.78, '#9fb0c6', liner);
    ship([-0.55, -0.55, 0.05], 0.5, '#6f8f5c', barge);
    ship([0.55, -0.6, 0], 0.44, '#c08d4a', yacht);
    ship([0.75, 0.75, 0.1], 0.42, '#6f8f5c', barge);
    ship([-0.5, 0.85, 0.05], 0.44, '#a8748c', yacht);
  },
};

/** Is there a model of such a place? The rest are ships, wrecks and planets, which have models of their own. */
export const hasPlaceModel = (look: PlaceLook): boolean => !!BUILDERS[look];

/** Does such a place stand on a rock, so that `seed` makes a difference? */
export const standsOnRock = (look: PlaceLook): boolean => look === 'mine' || look === 'listeningPost';

/** How far (radians) some of them are turned to show a side. */
const TURNED: Partial<Record<PlaceLook, number>> = { shipyard: 0.32 };
/** How far the map's places are tipped towards the player: in radians. At 0 they would be seen from above. */
const TIPPED = 0.95;

/** The model of a place that has one, as the map sees it. `seed` picks the rock it stands on. */
export function placeModel(look: PlaceLook, seed: number): THREE.Group {
  const k = toolkit({ type: 'place', color: GREY, accent: AMBER, engine: '#8fc8ff', scale: 1 }, 7),
    g = new THREE.Group(),
    out = new THREE.Group();
  BUILDERS[look]!(k, g, seed);
  layPlating(g, 0.95);
  mergeHull(g);
  g.rotation.set(-TIPPED, 0, TURNED[look] ?? 0);
  out.add(g);
  return out;
}
