// Long armoured carrier: a blunt faceted head, a neck of bare machinery under
// curved armour ribs, twin flight pods open at the bow with lit landing decks
// inside and launch tubes down their outer flanks, flak turrets everywhere,
// and an engine block of armoured drums.

import * as THREE from 'three';
import { NAV, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { blocks, dish, hatch, mast, pipe, plate, row, steel, vent } from '../parts.ts';

export const carrier: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (f: number) => k.hull(new THREE.Color(m.color).multiplyScalar(f));
  const H = k.hull(m.color),
    pale = shade(1.12),
    worn = shade(0.68),
    A = k.hull(m.accent);
  const metal = steel(k),
    black = k.dark({ color: '#15181c' });

  // The head: an upper and a lower jaw with a lit band of decks between, stepping up to a ridge.
  k.mesh(
    k.slab(
      k.mirrored([
        [1.06, 0],
        [1.04, 0.13],
        [0.95, 0.215],
        [0.64, 0.27],
        [0.47, 0.19],
        [0.45, 0],
      ]),
      0.05,
      0.03,
    ),
    worn,
    [0, 0, -0.08],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [1.04, 0],
        [1.02, 0.13],
        [0.94, 0.21],
        [0.64, 0.265],
        [0.44, 0.17],
        [0.44, 0],
      ]),
      0.1,
      0.01,
    ),
    black,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [1.07, 0],
        [1.05, 0.13],
        [0.95, 0.22],
        [0.64, 0.275],
        [0.47, 0.2],
        [0.45, 0],
      ]),
      0.05,
      0.03,
    ),
    H,
    [0, 0, 0.07],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.98, 0],
        [0.965, 0.1],
        [0.88, 0.165],
        [0.64, 0.2],
        [0.5, 0.14],
        [0.48, 0],
      ]),
      0.03,
      0.015,
    ),
    pale,
    [0, 0, 0.14],
    g,
  );
  // Painted armour in four plates either side of the ridge, with bare seams between.
  plate(
    k,
    g,
    [
      [0.94, 0.03],
      [0.93, 0.085],
      [0.87, 0.135],
      [0.8, 0.145],
      [0.8, 0.03],
    ],
    0.165,
    0.014,
    A,
  );
  plate(
    k,
    g,
    [
      [0.78, 0.03],
      [0.78, 0.148],
      [0.65, 0.17],
      [0.58, 0.135],
      [0.58, 0.03],
    ],
    0.165,
    0.014,
    A,
  );
  k.mesh(k.rbox(0.44, 0.036, 0.04, 0.01), H, [0.75, 0, 0.175], g);
  row(k, g, [0.93, 0, 0.196], [0.58, 0, 0.196], 9, [0.014, 0.05, 0.01], metal);

  // The neck: a dark core, curved ribs of armour over it, a trunk of cable along the top.
  k.mesh(
    k.lathe(
      [
        [-0.66, 0],
        [-0.66, 0.165],
        [0.5, 0.165],
        [0.5, 0],
      ],
      24,
    ),
    black,
    [0, 0, 0],
    g,
  ).scale.z = 0.72;
  const rib = k.lathe(
    [
      [-0.031, 0.16],
      [-0.031, 0.2],
      [-0.02, 0.215],
      [0.02, 0.215],
      [0.031, 0.2],
      [0.031, 0.16],
    ],
    32,
  );
  for (let i = 0; i < 12; i++) {
    const x = 0.4 - i * 0.084;
    if (i === 5 || i === 6) continue; // the tower's saddle
    k.mesh(rib, i % 4 === 3 ? worn : H, [x, 0, 0], g).scale.z = 0.74;
    for (const side of [1, -1])
      k.mesh(new THREE.BoxGeometry(0.03, 0.022, 0.03), metal, [x - 0.042, side * 0.165, 0.05], g);
  }
  k.mesh(k.rbox(1.02, 0.07, 0.035, 0.01), worn, [-0.09, 0, 0.158], g);
  for (const y of [0.022, -0.022])
    pipe(
      k,
      g,
      [
        [0.44, y, 0.176],
        [0.12, y, 0.18],
      ],
      0.007,
    );
  row(k, g, [0.38, 0, 0.18], [0.18, 0, 0.18], 5, [0.016, 0.075, 0.016], A);

  // Command tower on its saddle: stepped decks, a lit bridge under a brow, aerials.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.045, 0],
        [0.04, 0.13],
        [0, 0.17],
        [-0.12, 0.17],
        [-0.15, 0.13],
        [-0.15, 0],
      ]),
      0.03,
      0.012,
    ),
    worn,
    [0, 0, 0.14],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.01, 0],
        [0, 0.08],
        [-0.03, 0.105],
        [-0.13, 0.105],
        [-0.145, 0.07],
        [-0.145, 0],
      ]),
      0.05,
      0.012,
    ),
    H,
    [0, 0, 0.19],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.01, 0],
        [-0.02, 0.06],
        [-0.05, 0.075],
        [-0.12, 0.075],
        [-0.12, 0],
      ]),
      0.03,
      0.012,
    ),
    pale,
    [0, 0, 0.245],
    g,
  );
  k.windows(g, [0.022, -0.065, 0.2], [0.022, 0.065, 0.2], 8, 0.01);
  mast(k, g, [-0.1, 0, 0.265], 0.1, 3);
  dish(k, g, [-0.05, 0.045, 0.265], 0.024, 0.6);

  // Engine block: a wide armoured box, four drums bulging through it, and machinery between them.
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.6, 0],
        [-0.62, 0.17],
        [-0.7, 0.235],
        [-0.9, 0.235],
        [-0.95, 0.2],
        [-0.95, 0],
      ]),
      0.13,
      0.02,
    ),
    worn,
    [0, 0, 0],
    g,
  );
  k.mesh(k.rbox(0.06, 0.4, 0.17, 0.02), black, [-0.96, 0, 0], g);
  for (const y of [0.115, -0.115]) {
    for (const z of [0.05, -0.055]) {
      k.mesh(
        k.lathe(
          [
            [-1.0, 0.07],
            [-1.0, 0.088],
            [-0.96, 0.094],
            [-0.72, 0.094],
            [-0.66, 0.075],
            [-0.64, 0],
          ],
          28,
        ),
        H,
        [0, y, z],
        g,
      );
      if (z > 0)
        for (const x of [-0.75, -0.94])
          k.mesh(
            k.lathe(
              [
                [-0.012, 0.09],
                [-0.012, 0.1],
                [0.012, 0.1],
                [0.012, 0.09],
              ],
              28,
            ),
            x < -0.9 ? A : metal,
            [x, y, z],
            g,
          );
    }
    for (let i = 0; i < 7; i++) {
      // cooling fins over each drum
      const a = (i - 3) * 0.28;
      k.mesh(
        new THREE.BoxGeometry(0.12, 0.007, 0.018),
        metal,
        [-0.85, y + Math.sin(a) * 0.098, 0.05 + Math.cos(a) * 0.098],
        g,
      ).rotation.x = -a;
    }
  }
  k.mesh(k.rbox(0.28, 0.05, 0.05, 0.012), worn, [-0.8, 0, 0.1], g);
  row(k, g, [-0.7, 0, 0.13], [-0.9, 0, 0.13], 6, [0.018, 0.04, 0.02], metal);
  vent(k, g, [-0.63, 0.1, 0.16], 0.05, 0.08, 4);
  vent(k, g, [-0.63, -0.1, 0.16], 0.05, 0.08, 4);

  const engines = [];
  for (const side of [1, -1]) {
    k.windows(g, [1.0, side * 0.175, 0.01], [0.66, side * 0.268, 0.01], 14, 0.011);
    k.windows(g, [1.0, side * 0.175, -0.018], [0.66, side * 0.268, -0.018], 12, 0.009);
    k.turret(g, [0.72, side * 0.225, 0.125], 0.026, side * 0.5);
    k.turret(g, [0.9, side * 0.185, 0.125], 0.022, side * 0.4);
    hatch(k, g, [1.02, side * 0.06, 0.124], 0.02);
    vent(k, g, [0.58, side * 0.2, 0.126], 0.09, 0.04, 6, side * 0.5);
    k.turret(g, [-0.65, side * 0.195, 0.085], 0.024, side * 0.9);
    pipe(
      k,
      g,
      [
        [-0.64, side * 0.05, 0.155],
        [-0.7, side * 0.035, 0.12],
        [-0.92, side * 0.035, 0.11],
      ],
      0.008,
    );

    // Two pylons carry the pod: a plated box, a strut in front and a cable behind.
    for (const x of [0.25, -0.36]) {
      k.mesh(k.rbox(0.13, 0.24, 0.07, 0.015), H, [x, side * 0.28, 0], g);
      k.mesh(new THREE.BoxGeometry(0.05, 0.22, 0.02), A, [x, side * 0.28, 0.036], g);
      row(k, g, [x, side * 0.2, 0.046], [x, side * 0.36, 0.046], 6, [0.09, 0.01, 0.012], metal);
      for (const [dx, bend] of [
        [0.075, 0.09],
        [-0.075, -0.09],
      ])
        pipe(
          k,
          g,
          [
            [x + dx, side * 0.17, 0.02],
            [x + bend, side * 0.28, 0.02],
            [x + dx, side * 0.39, 0.02],
          ],
          0.01,
        );
    }

    // The flight pod: roof and keel with an open deck between them, lit from inside.
    const y = side * 0.5;
    const pod: [number, number][] = [
      [0.8, 0.075],
      [0.75, 0.12],
      [-0.52, 0.12],
      [-0.6, 0.085],
    ];
    k.mesh(k.slab(k.mirrored(pod), 0.035, 0.018), H, [0, y, 0.06], g);
    k.mesh(k.slab(k.mirrored(pod), 0.035, 0.018), worn, [0, y, -0.06], g);
    k.mesh(new THREE.BoxGeometry(1.16, 0.205, 0.09), black, [0.03, y, 0], g);
    for (const s of [1, -1]) k.mesh(k.rbox(0.16, 0.024, 0.1, 0.006), H, [0.68, y + s * 0.112, 0], g);
    k.mesh(new THREE.BoxGeometry(0.012, 0.17, 0.05), k.glow(m.engine, 1, 0.8), [0.618, y, 0], g);
    k.windows(g, [0.78, y - 0.05, -0.024], [0.64, y - 0.05, -0.024], 4, 0.009, m.engine);
    k.windows(g, [0.78, y + 0.05, -0.024], [0.64, y + 0.05, -0.024], 4, 0.009, m.engine);
    // Launch tubes along the outer flank: framed ports with a lamp over every other one.
    row(k, g, [0.54, y + side * 0.106, 0], [-0.5, y + side * 0.106, 0], 22, [0.014, 0.032, 0.09], H);
    k.windows(g, [0.515, y + side * 0.108, 0.014], [-0.475, y + side * 0.108, 0.014], 21, 0.01, m.engine);
    row(k, g, [0.14, y - side * 0.106, 0], [-0.2, y - side * 0.106, 0], 9, [0.014, 0.032, 0.09], metal);
    // On the roof: a raised spine with the painted stripe, long plates, frames across.
    k.mesh(k.rbox(1.06, 0.1, 0.024, 0.008), worn, [0.06, y, 0.1], g);
    for (const x of [0.36, 0.04, -0.28]) {
      k.mesh(k.rbox(0.2, 0.05, 0.016, 0.005), A, [x, y, 0.114], g);
      k.mesh(k.rbox(0.028, 0.23, 0.03, 0.008), metal, [x + 0.16, y, 0.102], g);
    }
    for (const x0 of [0.55, 0.23, -0.09, -0.41])
      for (const s of [1, -1])
        k.mesh(
          k.rbox(x0 < 0 ? 0.13 : 0.25, 0.045, 0.014, 0.004),
          pale,
          [x0 + (x0 < 0 ? -0.02 : 0.02) - 0.02, y + s * 0.09, 0.102],
          g,
        );
    for (const x of [0.68, 0.2, -0.12, -0.5])
      k.turret(
        g,
        [x, y, x > 0.6 || x < -0.4 ? 0.096 : 0.108],
        x > 0.6 || x < -0.4 ? 0.034 : 0.026,
        x < -0.4 ? PI : side * 0.25,
      );
    vent(k, g, [-0.52, y - side * 0.08, 0.098], 0.08, 0.035, 5);
    hatch(k, g, [0.7, y + side * 0.085, 0.096], 0.018);
    k.mesh(
      k.lathe(
        [
          [-0.61, 0.06],
          [-0.61, 0.082],
          [-0.58, 0.085],
          [-0.55, 0.07],
        ],
        24,
      ),
      metal,
      [0, y, 0],
      g,
    );
    engines.push(k.nozzle(g, -0.6, y, 0, 0.06, 0.07));
    k.navLight(g, [0.79, y + side * 0.09, 0.075], NAV(side), side > 0 ? 0 : 0.5);
  }
  blocks(
    k,
    g,
    [
      [-0.68, 0.205],
      [-0.9, 0.205],
      [-0.9, 0.24],
      [-0.68, 0.24],
    ],
    0.08,
    { cell: 0.03, height: 0.04, material: H },
  );
  for (const [y, z] of [
    [0, 0],
    [0.115, 0.05],
    [-0.115, 0.05],
    [0.115, -0.055],
    [-0.115, -0.055],
  ])
    engines.push(k.nozzle(g, -0.99, y, z, y ? 0.066 : 0.045, 0.08));
  return { group: g, engines };
};
