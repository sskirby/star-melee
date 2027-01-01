// Martian corvette: a lean, practical stack of chamfered hull segments with
// dark necks of plumbing between them, bolted-on armour, torpedo tubes in the
// wedge of the bow, PDC turrets on every quarter, radiator panels on booms, a
// trussed fusion drive, and the keel railgun's coiled barrel running out past
// the nose.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, dish, hatch, jets, mast, pipe, plate, row, steel, vent } from '../parts.ts';
import { loft } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

/** A cross-section with cut corners, `w` by `h` in half sizes. */
const chamfered = (w: number, h: number): [number, number][] => [
  [0, -h],
  [w * 0.62, -h],
  [w, -h * 0.4],
  [w, h * 0.4],
  [w * 0.62, h],
  [0, h],
];

export const corvette: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (f: number) => k.hull(new THREE.Color(m.color).multiplyScalar(f), { metalness: 0.4 });
  const H = shade(1.15),
    pale = shade(1.45),
    worn = shade(0.72);
  const A = k.plain(m.accent, { roughness: 0.6, metalness: 0.3 });
  const metal = steel(k),
    black = k.dark({ color: '#15181c' }),
    panel = k.plain('#3a3f45', { roughness: 0.8 });

  // Core of machinery, and the hull segments round it, tail to nose: [from, to, half width and height at each end].
  k.mesh(
    loft([
      [-0.58, chamfered(0.1, 0.075)],
      [0.7, chamfered(0.1, 0.075)],
    ]),
    black,
    [0, 0, 0],
    g,
  );
  for (const [x0, x1, w0, h0, w1, h1, mat] of [
    [-0.52, -0.27, 0.135, 0.09, 0.17, 0.11, worn],
    [-0.23, 0.09, 0.185, 0.115, 0.185, 0.115, H],
    [0.13, 0.4, 0.17, 0.11, 0.155, 0.1, H],
    [0.44, 0.66, 0.145, 0.095, 0.125, 0.085, pale],
  ] as const) {
    const b = 0.012; // the ends' bevel
    k.mesh(
      loft([
        [x0, chamfered(w0 - b, h0 - b)],
        [x0 + b, chamfered(w0, h0)],
        [x1 - b, chamfered(w1, h1)],
        [x1, chamfered(w1 - b, h1 - b)],
      ]),
      mat,
      [0, 0, 0],
      g,
    );
  }
  k.mesh(
    loft([
      [0.69, chamfered(0.108, 0.072)],
      [0.7, chamfered(0.118, 0.08)],
      [0.84, chamfered(0.09, 0.062)],
      [0.94, chamfered(0.05, 0.04)],
      [0.95, chamfered(0.04, 0.03)],
    ]),
    H,
    [0, 0, 0],
    g,
  );
  // Plumbing round each neck.
  for (const x of [-0.25, 0.11, 0.42, 0.675])
    for (let i = 0; i < 7; i++) k.mesh(new THREE.BoxGeometry(0.03, 0.012, 0.02), metal, [x, (i - 3) * 0.03, 0.076], g);

  // Command deck: a low slab with a lit slit of a bridge, amber chevron and sensor mast.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.64, 0],
        [0.63, 0.04],
        [0.58, 0.07],
        [0.46, 0.075],
        [0.45, 0],
      ]),
      0.024,
      0.008,
    ),
    worn,
    [0, 0, 0.1],
    g,
  );
  k.windows(g, [0.642, -0.034, 0.106], [0.642, 0.034, 0.106], 5, 0.012, '#cfe8ff');
  mast(k, g, [0.5, 0, 0.12], 0.09, 3);
  plate(
    k,
    g,
    [
      [0.86, 0.004],
      [0.78, 0.06],
      [0.745, 0.06],
      [0.82, 0.004],
    ],
    0.071,
    0.006,
    A,
  );

  // Backbone: a cable duct down the middle, the painted stripe, vents and a hatch.
  k.mesh(k.rbox(0.23, 0.05, 0.022, 0.006), worn, [0.265, 0, 0.114], g);
  k.mesh(k.rbox(0.2, 0.026, 0.012, 0.004), A, [0.265, 0, 0.128], g);
  k.mesh(k.rbox(0.3, 0.06, 0.03, 0.008), worn, [-0.07, 0, 0.124], g);
  row(k, g, [0.05, 0, 0.142], [-0.19, 0, 0.142], 9, [0.012, 0.045, 0.01], metal);
  vent(k, g, [-0.38, 0, 0.115], 0.13, 0.08, 6).rotation.y = -0.08;

  const engines = [];
  for (const side of [1, -1]) {
    // Bolt-on armour over the shoulders, with gaps between the plates.
    if (side > 0) {
      plate(
        k,
        g,
        [
          [0.07, 0.05],
          [0.07, 0.105],
          [-0.05, 0.105],
          [-0.05, 0.05],
        ],
        0.121,
        0.012,
        pale,
      );
      plate(
        k,
        g,
        [
          [-0.07, 0.05],
          [-0.07, 0.105],
          [-0.21, 0.105],
          [-0.21, 0.05],
        ],
        0.121,
        0.012,
        pale,
      );
      plate(
        k,
        g,
        [
          [0.38, 0.04],
          [0.37, 0.085],
          [0.24, 0.092],
          [0.24, 0.04],
        ],
        0.111,
        0.01,
        H,
      );
    }
    k.mesh(k.rbox(0.2, 0.02, 0.07, 0.008), worn, [-0.07, side * 0.188, 0], g);
    k.mesh(k.rbox(0.16, 0.018, 0.06, 0.008), A, [0.27, side * 0.164, 0], g);
    hatch(k, g, [-0.02, side * 0.198, 0], 0.028).rotation.x = (-side * PI) / 2; // airlock
    k.windows(g, [0.6, side * 0.134, 0.01], [0.48, side * 0.143, 0.01], 4, 0.011, '#cfe8ff');
    // Torpedo tubes in the bow's cheeks.
    for (const y of [0.065, 0.098]) {
      k.mesh(
        k.lathe(
          [
            [0.62, 0.015],
            [0.76, 0.015],
            [0.765, 0.011],
            [0.74, 0.009],
          ],
          16,
        ),
        metal,
        [0, side * y, 0.055 - (y - 0.065) * 0.9],
        g,
      );
      k.mesh(new THREE.CircleGeometry(0.01, 12).rotateY(PI / 2), black, [0.75, side * y, 0.055 - (y - 0.065) * 0.9], g);
    }
    jets(k, g, [0.56, side * 0.145, -0.02], 0.035, side);
    jets(k, g, [-0.46, side * 0.15, 0.0], 0.04, side);
    pipe(
      k,
      g,
      [
        [0.13, side * 0.125, 0.09],
        [0.0, side * 0.155, 0.085],
        [-0.2, side * 0.155, 0.085],
        [-0.32, side * 0.12, 0.09],
      ],
      0.008,
    );
    dish(k, g, [-0.3, side * 0.075, 0.105], 0.028, side * 0.7);

    // Radiators: three ribbed panels on booms, with coolant lines and a warm edge.
    for (let i = 0; i < 3; i++) {
      const x = -0.27 - i * 0.095,
        y = side * (0.27 - i * 0.008);
      k.mesh(k.rbox(0.074, 0.2, 0.012, 0.004), panel, [x, y, 0], g);
      row(k, g, [x, y - 0.085, 0.008], [x, y + 0.085, 0.008], 9, [0.07, 0.006, 0.008], metal);
      k.mesh(new THREE.BoxGeometry(0.012, 0.21, 0.02), worn, [x + 0.038, y, 0], g);
      k.mesh(new THREE.BoxGeometry(0.06, 0.006, 0.006), k.glow('#ff6a3a', 0.9, 0.8), [x, y + side * 0.103, 0], g);
      pipe(
        k,
        g,
        [
          [x, side * 0.12, 0],
          [x, side * 0.19, 0],
        ],
        0.01,
      );
    }
    k.navLight(g, [-0.5, side * 0.16, 0.05], NAV(side), side > 0 ? 0 : 0.5);

    // The drive's truss, and fuel spheres nested in it.
    for (const z of [0.07, -0.07])
      pipe(
        k,
        g,
        [
          [-0.5, side * 0.1, z],
          [-0.68, side * 0.075, z * 0.9],
        ],
        0.011,
      );
    k.mesh(new THREE.SphereGeometry(0.042, 20, 14), pale, [-0.575, side * 0.085, 0.0], g);
    k.mesh(new THREE.TorusGeometry(0.043, 0.005, 6, 24), metal, [-0.575, side * 0.085, 0.0], g);
  }
  // PDC turrets on the corners.
  for (const [x, y, z] of [
    [0.52, 0.1, 0.092],
    [-0.13, 0.13, 0.112],
    [0.18, 0.125, 0.095],
  ])
    for (const side of [1, -1]) k.turret(g, [x, side * y, z], 0.032, side * 0.4);

  // Keel railgun along the belly, out past the nose: a trough, coils, and the two lit rails.
  k.mesh(k.rbox(0.98, 0.07, 0.05, 0.01), black, [0.19, 0, -0.125], g);
  for (let i = 0; i < 10; i++)
    k.mesh(k.rbox(0.022, 0.095, 0.07, 0.008), i % 3 ? metal : A, [-0.2 + i * 0.1, 0, -0.125], g);
  const live = k.live(k.glow('#9fdcff', 1, 0.8));
  for (const side of [1, -1]) {
    k.mesh(k.rbox(0.62, 0.02, 0.05, 0.006), metal, [0.8, side * 0.034, -0.12], g);
    k.mesh(new THREE.BoxGeometry(0.5, 0.008, 0.02), live, [0.83, side * 0.02, -0.11], g);
  }
  for (const x of [0.98, 1.09])
    for (const side of [1, -1]) k.mesh(k.rbox(0.03, 0.022, 0.07, 0.006), worn, [x, side * 0.046, -0.12], g);

  // The drive: a banded thrust chamber and the great bell.
  k.mesh(
    k.lathe(
      [
        [-0.7, 0.1],
        [-0.69, 0.115],
        [-0.62, 0.105],
        [-0.55, 0.07],
        [-0.5, 0.06],
      ],
      32,
    ),
    black,
    [0, 0, 0],
    g,
  );
  collar(k, g, [-0.67, 0, 0], 0.112, 0.022, A);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * FULL_TURN;
    pipe(
      k,
      g,
      [
        [-0.6, Math.sin(a) * 0.09, Math.cos(a) * 0.09],
        [-0.7, Math.sin(a) * 0.128, Math.cos(a) * 0.128],
        [-0.76, Math.sin(a) * 0.128, Math.cos(a) * 0.128],
      ],
      0.006,
    );
  }
  engines.push(k.nozzle(g, -0.66, 0, 0, 0.15, 0.24));
  return {
    group: g,
    engines,
    update(t) {
      live.opacity = 0.45 + 0.35 * Math.abs(wave(t, 1.7));
    },
  };
};
