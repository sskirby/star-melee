// Arrowhead capital ship: armoured terraces stepping up to a command tower,
// a canyon of machinery between them, turret batteries along the edges, a
// hangar cut into the belly and a bank of big engines behind armoured shrouds.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { blocks, dish, hatch, mast, pipe, plate, row, steel, vent } from '../parts.ts';

export const cruiser: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const pale = k.hull(new THREE.Color(m.color).multiplyScalar(1.12));
  const worn = k.hull(new THREE.Color(m.color).multiplyScalar(0.72));
  const A = k.hull(m.accent);
  const metal = steel(k);
  const deck = (nose: number, aftX: number, halfW: number, depth: number, z: number, mat: THREE.Material) => {
    const s = k.mirrored([
      [nose, 0],
      [aftX + 0.1, halfW],
      [aftX, halfW - 0.08],
      [aftX, 0],
    ]);
    return k.mesh(k.slab(s, depth, depth * 0.3), mat, [0, 0, z], g);
  };
  // Upper and lower hull, with a recessed band of machinery between them all the way round.
  deck(1.12, -0.98, 0.72, 0.045, 0.045, H);
  deck(1.06, -0.96, 0.68, 0.06, 0, k.dark());
  deck(1.12, -0.98, 0.72, 0.045, -0.045, worn);
  deck(0.8, -0.92, 0.48, 0.07, 0.1, pale);
  deck(0.35, -0.86, 0.28, 0.07, 0.17, A);
  deck(0.75, -0.9, 0.42, 0.08, -0.11, worn);
  /** Along the hull's edge: 0 at the bow, 1 at the stern corner; `inset` from it. */
  const edge = (t: number, inset: number, side: number): [number, number] => [
    1.12 - t * 2.0,
    side * Math.max(0, 0.72 * t - inset),
  ];
  const slope = Math.atan2(0.72, 2.0);

  for (const side of [1, -1]) {
    // The band's ribs and lights.
    for (let i = 0; i < 46; i++) {
      const [x, y] = edge(0.08 + (i / 45) * 0.9, 0.012, side);
      k.mesh(new THREE.BoxGeometry(0.012 + 0.01 * (i % 3), 0.03, 0.05), i % 4 ? metal : worn, [x, y, 0], g).rotation.z =
        -side * slope;
    }
    k.windows(g, [1.0, side * 0.045, 0.012], [-0.84, side * 0.71, 0.012], 60, 0.009);
    k.windows(g, [0.9, side * 0.08, -0.012], [-0.84, side * 0.71, -0.012], 44, 0.009);
    // A trench down the outer deck, bridged at intervals, with conduits in it.
    const trench = k.mesh(
      new THREE.BoxGeometry(1.62, 0.035, 0.012),
      k.dark({ color: '#15181c' }),
      [0.0, side * 0.335, 0.07],
      g,
    );
    trench.rotation.z = -side * slope;
    for (let i = 0; i < 17; i++) {
      const t = i / 16;
      k.mesh(
        new THREE.BoxGeometry(0.02, 0.045, 0.022),
        i % 2 ? metal : H,
        [0.74 - t * 1.5, side * (0.068 + t * 0.535), 0.076],
        g,
      ).rotation.z = -side * slope;
    }
    // Armour plates over the outer deck, with gaps between them.
    for (const [t0, t1] of [
      [0.18, 0.36],
      [0.375, 0.55],
      [0.565, 0.74],
      [0.755, 0.93],
    ]) {
      const [x0, y0] = edge(t0, 0.02, 1),
        [x1, y1] = edge(t1, 0.02, 1),
        w = 0.075;
      if (side > 0)
        plate(
          k,
          g,
          [
            [x0, y0],
            [x1, y1],
            [x1, y1 - w],
            [x0, y0 - w * 0.55],
          ],
          0.075,
          0.014,
          pale,
        );
    }
    // Turret batteries on barbettes along the first terrace, heavier toward the stern.
    for (let i = 0; i < 6; i++) {
      const t = 0.2 + i * 0.13;
      k.turret(g, [0.8 - t * 1.72, side * (0.48 * t - 0.035), 0.14], 0.02 + i * 0.0025, side * 0.35);
    }
    for (let i = 0; i < 9; i++) {
      const [x, y] = edge(0.25 + i * 0.075, 0.045, side);
      k.turret(g, [x, y, 0.082], 0.011, side * 0.9);
    }
    // Machinery on the terrace round the tower, and pipes running forward from it.
    pipe(
      k,
      g,
      [
        [0.28, side * 0.03, 0.215],
        [-0.1, side * 0.1, 0.215],
        [-0.3, side * 0.1, 0.215],
      ],
      0.006,
    );
    pipe(
      k,
      g,
      [
        [0.2, side * 0.045, 0.213],
        [-0.15, side * 0.125, 0.213],
        [-0.42, side * 0.125, 0.213],
      ],
      0.005,
    );
    vent(k, g, [-0.72, side * 0.33, 0.14], 0.16, 0.08, 9);
    vent(k, g, [-0.5, side * 0.29, 0.14], 0.12, 0.06, 7);
    hatch(k, g, [-0.86, side * 0.56, 0.072], 0.03);
    hatch(k, g, [-0.86, side * 0.48, 0.072], 0.03);
    dish(k, g, [-0.58, side * 0.2, 0.205], 0.03, side * 0.8);
    k.navLight(g, [-0.88, side * 0.72, 0.02], NAV(side), side > 0 ? 0 : 0.5);
  }
  blocks(
    k,
    g,
    [
      [0.14, 0.025],
      [-0.42, 0.13],
      [-0.52, 0.13],
      [-0.52, 0.025],
    ],
    0.205,
    { cell: 0.036, height: 0.045, material: worn },
  );
  blocks(
    k,
    g,
    [
      [-0.62, 0.22],
      [-0.82, 0.25],
      [-0.82, 0.13],
      [-0.62, 0.13],
    ],
    0.2,
    { cell: 0.034, height: 0.05, material: H },
  );
  blocks(
    k,
    g,
    [
      [-0.05, 0.19],
      [-0.55, 0.335],
      [-0.55, 0.29],
      [-0.05, 0.155],
    ],
    0.135,
    { cell: 0.03, height: 0.03, material: H, lit: 0.5 },
  );
  row(k, g, [0.62, 0, 0.142], [0.38, 0, 0.142], 7, [0.02, 0.06, 0.014], metal);
  k.mesh(new THREE.BoxGeometry(0.42, 0.018, 0.012), k.plain(m.accent), [0.55, 0, 0.138], g);

  // Command tower: a stepped neck, a wide bridge with a brow over its windows, and two sensor globes.
  k.mesh(k.rbox(0.3, 0.3, 0.1, 0.02), H, [-0.7, 0, 0.24], g);
  k.mesh(k.rbox(0.22, 0.2, 0.08, 0.02), worn, [-0.7, 0, 0.31], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.56, 0],
        [-0.58, 0.14],
        [-0.64, 0.3],
        [-0.74, 0.3],
        [-0.76, 0.12],
        [-0.76, 0],
      ]),
      0.05,
      0.012,
    ),
    pale,
    [0, 0, 0.37],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.6, 0],
        [-0.62, 0.12],
        [-0.67, 0.24],
        [-0.73, 0.24],
        [-0.74, 0],
      ]),
      0.02,
      0.006,
    ),
    A,
    [0, 0, 0.41],
    g,
  );
  for (const side of [1, -1]) {
    k.windows(g, [-0.55, side * 0.01, 0.375], [-0.565, side * 0.13, 0.375], 7, 0.011);
    k.windows(g, [-0.575, side * 0.15, 0.375], [-0.63, side * 0.29, 0.375], 7, 0.011);
    k.mesh(new THREE.IcosahedronGeometry(0.042, 1), metal, [-0.7, side * 0.2, 0.465], g);
    k.mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.04, 12).rotateX(PI / 2), k.dark(), [-0.7, side * 0.2, 0.43], g);
    k.windows(g, [-0.549, side * 0.02, 0.24], [-0.549, side * 0.13, 0.24], 6, 0.009);
    row(k, g, [-0.62, side * 0.155, 0.24], [-0.8, side * 0.155, 0.24], 7, [0.012, 0.014, 0.08], metal);
  }
  mast(k, g, [-0.72, 0, 0.42], 0.16, 4);
  row(k, g, [-0.62, 0, 0.425], [-0.68, 0, 0.425], 3, [0.012, 0.1, 0.012], metal);

  // Hangar in the belly.
  k.mesh(new THREE.BoxGeometry(0.42, 0.2, 0.02), k.dark({ color: '#0d0f12' }), [-0.25, 0, -0.155], g);
  k.mesh(new THREE.BoxGeometry(0.36, 0.14, 0.01), k.glow('#bcd8ff', 0.8, 0.6), [-0.25, 0, -0.162], g);

  // Engines: an armoured shroud over the bank, cooling fins between the bells.
  const engines = [];
  k.mesh(new THREE.BoxGeometry(0.1, 1.16, 0.13), k.dark(), [-0.98, 0, 0], g);
  k.mesh(k.rbox(0.1, 1.1, 0.03, 0.01), H, [-1.0, 0, 0.075], g);
  row(k, g, [-1.03, -0.58, 0], [-1.03, 0.58, 0], 30, [0.03, 0.01, 0.1], metal);
  for (const [y, r] of [
    [0, 0.12],
    [0.27, 0.1],
    [-0.27, 0.1],
    [0.48, 0.07],
    [-0.48, 0.07],
  ])
    engines.push(k.nozzle(g, -1.0, y, 0, r, r * 1.1));
  k.navLight(g, [1.12, 0, 0.02], '#ffffff', 0.25);
  return { group: g, engines };
};
