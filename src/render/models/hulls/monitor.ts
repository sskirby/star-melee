// Fleet monitor: a blunt armoured slab built round one enormous weapon. The
// disruptor projector lies along its spine in a cradle, ringed with field
// coils and fed by banks of capacitors through heavy cables; green armour
// decks flank it, heat sinks and a bridge tower stand aft, and lattice booms
// hold the aiming sensors out to either side.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { blocks, dish, hatch, mast, pipe, plate, row, steel, vent } from '../parts.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const monitor: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (f: number) => k.hull(new THREE.Color(m.color).multiplyScalar(f));
  const H = k.hull(m.color),
    pale = shade(1.25),
    worn = shade(0.62);
  const A = k.hull(new THREE.Color(m.accent).multiplyScalar(1.25), { roughness: 0.6 });
  const metal = steel(k),
    black = k.dark({ color: '#15181c' }),
    copper = k.plain('#9a5f38', { metalness: 0.7, roughness: 0.5 });

  // Hull: keel and deck slabs with a dark band of machinery between, split at the bow round the muzzle.
  const lines: [number, number][] = [
    [0.8, 0],
    [0.86, 0.17],
    [0.82, 0.29],
    [0.6, 0.44],
    [-0.78, 0.49],
    [-0.92, 0.36],
    [-0.94, 0],
  ];
  k.mesh(k.slab(k.mirrored(lines), 0.05, 0.035), worn, [0, 0, -0.085], g);
  k.mesh(k.slab(k.mirrored(lines), 0.1, 0.004), black, [0, 0, 0], g);
  k.mesh(k.slab(k.mirrored(lines), 0.04, 0.035), H, [0, 0, 0.075], g);
  const deck = 0.13;
  // The well down the middle that the projector lies in.
  k.mesh(new THREE.BoxGeometry(1.44, 0.32, 0.01), black, [0.08, 0, deck + 0.002], g);
  row(k, g, [0.74, 0, deck + 0.01], [-0.6, 0, deck + 0.01], 22, [0.022, 0.31, 0.016], metal);

  // The projector: breech, field chamber, stepped barrel and a flared muzzle with the great lens set in it.
  const z = 0.27;
  k.mesh(
    k.lathe(
      [
        [-0.46, 0],
        [-0.46, 0.09],
        [-0.42, 0.125],
        [-0.26, 0.135],
        [-0.24, 0.12],
        [0.2, 0.12],
        [0.22, 0.108],
        [0.56, 0.1],
        [0.6, 0.115],
        [0.66, 0.135],
        [0.78, 0.15],
        [0.8, 0.144],
        [0.79, 0.126],
        [0.72, 0.115],
        [0.72, 0],
      ],
      40,
    ),
    worn,
    [0, 0, z],
    g,
  );
  for (let i = 0; i < 7; i++) {
    // field coils: copper windings between iron cheeks
    const x = -0.18 + i * 0.062;
    k.mesh(new THREE.TorusGeometry(0.123, 0.017, 10, 36).rotateY(PI / 2), copper, [x, 0, z], g);
    k.mesh(new THREE.TorusGeometry(0.124, 0.006, 6, 36).rotateY(PI / 2), metal, [x + 0.031, 0, z], g);
  }
  for (const [x, r, w] of [
    [-0.34, 0.133, 0.05],
    [0.255, 0.11, 0.03],
    [0.53, 0.103, 0.05],
  ])
    k.mesh(
      k.lathe(
        [
          [-w / 2, r - 0.01],
          [-w / 2, r + 0.014],
          [-w * 0.3, r + 0.022],
          [w * 0.3, r + 0.022],
          [w / 2, r + 0.014],
          [w / 2, r - 0.01],
        ],
        36,
      ),
      A,
      [x, 0, z],
      g,
    );
  for (let i = 0; i < 12; i++) {
    // ribs along the muzzle, and a sight line of slots lit from inside the barrel
    const a = (i / 12) * FULL_TURN;
    k.mesh(
      k.rbox(0.17, 0.014, 0.024, 0.004),
      pale,
      [0.69, Math.sin(a) * 0.139, z + Math.cos(a) * 0.139],
      g,
    ).rotation.set(-a, 0, 0);
  }
  row(k, g, [0.31, 0, z + 0.106], [0.47, 0, z + 0.102], 5, [0.018, 0.04, 0.012], k.glow(m.engine, 0.9, 0.9));
  k.mesh(
    new THREE.SphereGeometry(0.118, 32, 12, 0, FULL_TURN, 0, PI / 2).scale(1, 0.45, 1).rotateZ(-PI / 2),
    k.glow(m.engine, 1, 0.8),
    [0.722, 0, z],
    g,
  );
  const charge = k.mesh(
    new THREE.TorusGeometry(0.135, 0.012, 8, 40).rotateY(PI / 2),
    k.live(k.glow('#ff6040', 1.6)),
    [0.798, 0, z],
    g,
  );
  // The cradle that carries it: three yokes across the well.
  for (const x of [-0.34, 0.255, 0.53])
    for (const side of [1, -1]) {
      k.mesh(
        k
          .slab(
            k.outline([
              [0, 0],
              [0.13, 0],
              [0.13, 0.03],
              [0.05, 0.15],
              [0, 0.15],
            ]),
            0.05,
            0.008,
          )
          .rotateX(PI / 2),
        H,
        [x, side * 0.115, deck],
        g,
      ).rotation.z = (side * PI) / 2;
      k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.07, 14).rotateZ(PI / 2), metal, [x, side * 0.145, z - 0.01], g);
    }

  // Bridge tower astern of the breech: stepped, with a lit bridge under a brow.
  k.mesh(k.rbox(0.24, 0.27, 0.16, 0.025), H, [-0.63, 0, deck + 0.08], g);
  k.mesh(k.rbox(0.17, 0.2, 0.09, 0.02), worn, [-0.64, 0, deck + 0.2], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.53, 0],
        [-0.545, 0.1],
        [-0.6, 0.15],
        [-0.7, 0.15],
        [-0.72, 0.09],
        [-0.72, 0],
      ]),
      0.03,
      0.012,
    ),
    pale,
    [0, 0, deck + 0.27],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.57, 0],
        [-0.58, 0.07],
        [-0.62, 0.1],
        [-0.69, 0.1],
        [-0.7, 0],
      ]),
      0.012,
      0.005,
    ),
    A,
    [0, 0, deck + 0.304],
    g,
  );
  k.windows(g, [-0.519, -0.09, deck + 0.268], [-0.519, 0.09, deck + 0.268], 8, 0.012);
  mast(k, g, [-0.68, 0, deck + 0.3], 0.13, 4);

  const engines = [];
  for (const side of [1, -1]) {
    // Armour decks beside the well: green slabs with gaps, a pale shield over the bow's cheek.
    if (side > 0) {
      plate(
        k,
        g,
        [
          [0.78, 0.2],
          [0.76, 0.26],
          [0.58, 0.385],
          [0.5, 0.39],
          [0.5, 0.2],
        ],
        deck + 0.005,
        0.03,
        pale,
      );
      plate(
        k,
        g,
        [
          [0.47, 0.32],
          [0.47, 0.4],
          [0.17, 0.41],
          [0.17, 0.32],
        ],
        deck + 0.005,
        0.03,
        A,
      );
      plate(
        k,
        g,
        [
          [0.14, 0.32],
          [0.14, 0.41],
          [-0.18, 0.425],
          [-0.18, 0.32],
        ],
        deck + 0.005,
        0.03,
        A,
      );
      plate(
        k,
        g,
        [
          [-0.21, 0.32],
          [-0.21, 0.425],
          [-0.5, 0.435],
          [-0.5, 0.32],
        ],
        deck + 0.005,
        0.03,
        A,
      );
      plate(
        k,
        g,
        [
          [0.68, 0.225],
          [0.64, 0.29],
          [0.55, 0.34],
          [0.55, 0.225],
        ],
        deck + 0.028,
        0.012,
        A,
      );
    }
    // Capacitor banks: four ribbed drums a side, joined by a busbar, each cabled into the field chamber.
    for (let i = 0; i < 4; i++) {
      const x = 0.33 - i * 0.18,
        y = side * 0.24;
      k.mesh(new THREE.CapsuleGeometry(0.044, 0.07, 6, 20).rotateZ(PI / 2), H, [x, y, deck + 0.045], g);
      for (const dx of [-0.03, 0, 0.03])
        k.mesh(
          new THREE.TorusGeometry(0.045, 0.006, 6, 24).rotateY(PI / 2),
          dx ? metal : copper,
          [x + dx, y, deck + 0.045],
          g,
        );
      k.mesh(k.rbox(0.1, 0.11, 0.03, 0.006), black, [x, y, deck + 0.012], g);
      if (i)
        pipe(
          k,
          g,
          [
            [x + 0.09, side * 0.24, deck + 0.05],
            [x + 0.09, side * 0.185, deck + 0.09],
            [0.16 - i * 0.09, side * 0.118, z + 0.0],
          ],
          0.012,
          black,
        );
      k.windows(g, [x, side * 0.292, deck + 0.03], [x, side * 0.292, deck + 0.03], 1, 0.012, '#ff8a50');
    }
    // Heat sinks aft: tall fins in a tray, and vents behind them.
    k.mesh(k.rbox(0.26, 0.17, 0.03, 0.008), black, [-0.68, side * 0.3, deck + 0.012], g);
    row(k, g, [-0.57, side * 0.3, deck + 0.045], [-0.79, side * 0.3, deck + 0.045], 11, [0.008, 0.15, 0.07], metal);
    for (const y of [0.225, 0.375]) k.mesh(k.rbox(0.27, 0.018, 0.06, 0.006), pale, [-0.68, side * y, deck + 0.03], g);
    vent(k, g, [-0.86, side * 0.22, deck + 0.0], 0.06, 0.16, 4);
    // The machinery band along the side: ribs and lit decks.
    const flank = (x: number) => side * (0.44 + (0.6 - x) * 0.036);
    for (let i = 0; i < 30; i++) {
      const x = 0.58 - i * 0.046;
      k.mesh(new THREE.BoxGeometry(i % 5 ? 0.012 : 0.04, 0.05, 0.1), i % 5 ? metal : H, [x, flank(x), 0], g);
      if (i % 5 && i % 3)
        k.windows(
          g,
          [x - 0.02, flank(x) + side * 0.004, 0.012],
          [x - 0.02, flank(x) + side * 0.004, 0.012],
          1,
          0.013,
          '#ffd88a',
        );
    }
    // Close defence, hatches, dish.
    k.turret(g, [0.44, side * 0.436, 0.128], 0.026, side * 0.5);
    k.turret(g, [-0.02, side * 0.452, 0.128], 0.026, side * 0.9);
    k.turret(g, [-0.5, side * 0.47, 0.128], 0.026, side * 1.4);
    hatch(k, g, [0.0, side * 0.365, deck + 0.03], 0.024, H);
    hatch(k, g, [-0.36, side * 0.375, deck + 0.03], 0.024, H);
    vent(k, g, [0.33, side * 0.36, deck + 0.034], 0.12, 0.045, 7);
    dish(k, g, [-0.6, side * 0.17, deck + 0.0], 0.05, side * 0.9);

    // Sensor boom: a braced lattice out to a hooded eye.
    const root = [0.3, 0.42],
      tip = [0.46, 0.76],
      turn = Math.atan2(tip[1] - root[1], tip[0] - root[0]);
    for (const d of [0.022, -0.022])
      pipe(
        k,
        g,
        [
          [root[0] + d, side * root[1], 0.02],
          [tip[0] + d, side * tip[1], 0.02],
        ],
        0.007,
      );
    pipe(
      k,
      g,
      [
        [root[0], side * root[1], -0.03],
        [tip[0], side * tip[1], 0.0],
      ],
      0.007,
    );
    for (let i = 1; i < 9; i++) {
      const t = i / 9;
      k.mesh(
        new THREE.BoxGeometry(0.052, 0.006, 0.006),
        metal,
        [root[0] + (tip[0] - root[0]) * t, side * (root[1] + (tip[1] - root[1]) * t), 0.02],
        g,
      ).rotation.z = side * (i % 2 ? 0.7 : -0.7);
    }
    k.mesh(k.rbox(0.12, 0.05, 0.05, 0.012), H, [tip[0], side * tip[1], 0.015], g);
    k.mesh(k.rbox(0.05, 0.06, 0.06, 0.012), A, [tip[0] - 0.02, side * tip[1], 0.015], g);
    k.mesh(new THREE.SphereGeometry(0.022, 16, 12), k.glow('#bfe8ff', 1.5), [tip[0] + 0.065, side * tip[1], 0.015], g);
    k.mesh(k.rbox(0.1, 0.06, 0.07, 0.012), worn, [root[0], side * (root[1] + 0.03), 0.01], g).rotation.z =
      side * (turn - PI / 2);
    k.navLight(g, [-0.9, side * 0.42, 0.07], NAV(side), side > 0 ? 0 : 0.5);
  }
  blocks(
    k,
    g,
    [
      [-0.78, 0.02],
      [-0.9, 0.02],
      [-0.9, 0.13],
      [-0.78, 0.13],
    ],
    deck,
    { cell: 0.036, height: 0.05, material: H },
  );
  row(k, g, [0.835, -0.14, 0], [0.835, 0.14, 0], 9, [0.05, 0.012, 0.09], metal);

  // Engines behind an armoured lintel.
  k.mesh(k.rbox(0.08, 0.78, 0.17, 0.02), black, [-0.94, 0, 0], g);
  k.mesh(k.rbox(0.07, 0.8, 0.03, 0.01), A, [-0.965, 0, 0.098], g);
  for (const y of [0.4, 0.2, 0, -0.2, -0.4]) k.mesh(k.rbox(0.09, 0.024, 0.19, 0.008), H, [-0.965, y, 0], g);
  for (const y of [0.3, 0.1, -0.1, -0.3]) engines.push(k.nozzle(g, -0.95, y, 0, 0.08, 0.1));
  return {
    group: g,
    engines,
    update(t) {
      charge.material.opacity = 0.5 + 0.4 * wave(t, 4);
    },
  };
};
