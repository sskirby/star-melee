// Sentient warship: a long silver hull through three overlapping rings of
// decks, each a terraced disc with a machinery trench round it bridged by
// ribs, ranks of windows and missile tubes along its rim. Aft, two blue
// swept fins full of point-defence turrets, a pair of shrouded engines and
// the caged, glowing slipstream drive.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, dish, hatch, mast, pipe, plate, row, steel, vent } from '../parts.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const andromeda: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const clean = { plating: 'sleek', roughness: 0.6, metalness: 0.4 } as const;
  const paint = new THREE.Color(m.color);
  const H = k.hull(paint.clone().multiplyScalar(0.85), clean),
    shade = k.hull(paint.clone().multiplyScalar(0.55), clean);
  const A = k.hull(m.accent, { roughness: 0.55 }),
    blue = k.plain(m.accent, { roughness: 0.6 });
  const metal = steel(k),
    black = k.dark({ color: '#15181c' });
  const win = k.glow('#fff0c8', 1, 0.9);

  // The rings, the middle one highest: [centre x, radius, z].
  for (const [cx, R, cz, n] of [
    [0.5, 0.36, -0.015, 30],
    [-0.2, 0.42, -0.015, 34],
    [0.16, 0.5, 0.015, 40],
  ]) {
    // Rim and inner deck, with the trench between them.
    k.mesh(
      k.disc(
        [
          [0, -0.055],
          [R * 0.5, -0.05],
          [R * 0.95, -0.03],
          [R, -0.012],
          [R, 0.012],
          [R * 0.95, 0.028],
          [R * 0.8, 0.04],
          [R * 0.78, 0.018],
          [R * 0.66, 0.018],
          [R * 0.645, 0.05],
          [R * 0.5, 0.062],
          [R * 0.49, 0.075],
          [0, 0.09],
        ],
        80,
      ),
      H,
      [cx, 0, cz],
      g,
    );
    k.mesh(
      k.disc(
        [
          [R * 0.775, 0.02],
          [R * 0.665, 0.02],
        ],
        80,
      ),
      black,
      [cx, 0, cz + 0.001],
      g,
    );
    k.mesh(new THREE.TorusGeometry(R * 1.0, 0.007, 6, 96), black, [cx, 0, cz], g);
    k.mesh(new THREE.TorusGeometry(R * 0.86, 0.006, 6, 80), blue, [cx, 0, cz + 0.035], g);
    k.mesh(new THREE.TorusGeometry(R * 0.72, 0.006, 6, 80), metal, [cx, 0, cz + 0.024], g); // a conduit in the trench
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * FULL_TURN,
        c = Math.cos(a),
        s = Math.sin(a);
      const at = (geo: THREE.BufferGeometry, mat: THREE.Material, r: number, z: number) => {
        k.mesh(geo, mat, [cx + c * r, s * r, cz + z], g).rotation.z = a;
      };
      at(new THREE.BoxGeometry(R * 0.16, i % 5 ? 0.008 : 0.03, 0.022), i % 5 ? metal : H, R * 0.722, 0.033); // rib over the trench
      if (i % 2) at(new THREE.BoxGeometry(0.03, 0.016, 0.012), shade, R * 0.95, 0.026); // tube hatches
      at(new THREE.BoxGeometry(0.008, 0.014, 0.007), win, R * 0.995, 0.013);
      if (k.rng() < 0.75) at(new THREE.BoxGeometry(0.008, 0.013, 0.006), win, R * 0.6, 0.055);
      if (k.rng() < 0.5) at(new THREE.BoxGeometry(0.008, 0.011, 0.006), win, R * 0.495, 0.071);
    }
    for (let i = 0; i < 6; i++) {
      // darker sectors on the rim
      const a = ((i + 0.5) / 6) * FULL_TURN,
        arc = new THREE.RingGeometry(R * 0.815, R * 0.935, 10, 1, a - 0.2, 0.4),
        p = arc.attributes.position;
      for (let j = 0; j < p.count; j++) p.setZ(j, Math.hypot(p.getX(j), p.getY(j)) > R * 0.87 ? 0.0305 : 0.041);
      arc.computeVertexNormals();
      k.mesh(arc, shade, [cx, 0, cz], g);
    }
  }

  // The central hull: a long spindle over the rings, collared, with a dark launch tube in the bow.
  k.mesh(
    k.lathe(
      [
        [-1.0, 0.1],
        [-0.98, 0.13],
        [-0.8, 0.16],
        [-0.3, 0.165],
        [0.6, 0.15],
        [0.85, 0.112],
        [1.02, 0.07],
        [1.08, 0.05],
        [1.08, 0.034],
        [1.0, 0.03],
      ],
      40,
    ),
    H,
    [0, 0, 0],
    g,
  ).scale.z = 0.86;
  k.mesh(new THREE.CircleGeometry(0.036, 20).rotateY(PI / 2), black, [1.03, 0, 0], g);
  for (const [x, r, w] of [
    [0.98, 0.081, 0.02],
    [0.86, 0.11, 0.014],
    [0.68, 0.14, 0.03],
    [-0.44, 0.165, 0.02],
    [-0.62, 0.164, 0.02],
  ])
    collar(k, g, [x, 0, 0], r, w, w > 0.025 || x > 0.95 ? blue : shade, 0.86);
  // Along its back: a raised spine, painted, stepping up to the bridge.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.8, 0],
        [0.76, 0.022],
        [0.4, 0.05],
        [-0.36, 0.06],
        [-0.44, 0.04],
        [-0.44, 0],
      ]),
      0.03,
      0.01,
    ),
    shade,
    [0, 0, 0.13],
    g,
  );
  plate(
    k,
    g,
    [
      [0.74, 0.004],
      [0.72, 0.014],
      [0.42, 0.034],
      [0.34, 0.034],
      [0.34, 0.004],
    ],
    0.156,
    0.008,
    A,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.27, 0],
        [0.25, 0.045],
        [0.18, 0.08],
        [0.05, 0.08],
        [0, 0.05],
        [0, 0],
      ]),
      0.03,
      0.012,
    ),
    H,
    [0, 0, 0.165],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.22, 0],
        [0.2, 0.035],
        [0.15, 0.052],
        [0.07, 0.052],
        [0.05, 0],
      ]),
      0.02,
      0.01,
    ),
    H,
    [0, 0, 0.198],
    g,
  );
  k.mesh(
    new THREE.SphereGeometry(0.03, 20, 8, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2),
    k.glass(),
    [0.14, 0, 0.216],
    g,
  );
  k.windows(g, [0.28, -0.03, 0.17], [0.28, 0.03, 0.17], 5, 0.009, '#fff0c8');
  row(k, g, [-0.04, 0, 0.158], [-0.34, 0, 0.158], 9, [0.014, 0.085, 0.012], metal);
  mast(k, g, [0.06, 0, 0.2], 0.09, 3);

  // Point defence round the middle ring.
  for (const a of [0.9, 1.5, 2.1])
    for (const side of [1, -1])
      k.turret(g, [0.16 + Math.cos(a) * 0.29, side * Math.sin(a) * 0.29, 0.07], 0.026, side * a);

  const engines = [];
  for (const side of [1, -1]) {
    k.windows(g, [0.6, side * 0.155, 0.02], [0.9, side * 0.108, 0.02], 8, 0.009, '#fff0c8');
    pipe(
      k,
      g,
      [
        [-0.05, side * 0.075, 0.137],
        [-0.2, side * 0.1, 0.13],
        [-0.4, side * 0.09, 0.13],
      ],
      0.008,
    );
    hatch(k, g, [-0.14, side * 0.16, 0.063], 0.022, H);
    dish(k, g, [-0.3, side * 0.17, 0.058], 0.03, side * 2.2);
    vent(k, g, [0.36, side * 0.16, 0.07], 0.07, 0.04, 5);

    // Swept fin: a thick root, blue skin in panels over ribs, a pale leading edge and turrets along it.
    const fin = new THREE.Group();
    fin.position.set(-0.3, side * 0.1, 0);
    fin.scale.y = side;
    g.add(fin);
    k.mesh(
      k.slab(
        k.outline([
          [-0.06, 0],
          [-0.56, 0],
          [-0.7, 0.55],
          [-0.47, 0.55],
        ]),
        0.024,
        0.01,
      ),
      shade,
      [0, 0, 0],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.12, 0.05],
          [-0.3, 0.05],
          [-0.34, 0.2],
          [-0.22, 0.2],
        ]),
        0.01,
        0.004,
        1,
      ),
      A,
      [0, 0, 0.026],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.33, 0.05],
          [-0.53, 0.05],
          [-0.57, 0.2],
          [-0.37, 0.2],
        ]),
        0.01,
        0.004,
        1,
      ),
      A,
      [0, 0, 0.026],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.24, 0.225],
          [-0.58, 0.225],
          [-0.63, 0.41],
          [-0.37, 0.41],
        ]),
        0.01,
        0.004,
        1,
      ),
      A,
      [0, 0, 0.026],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.39, 0.435],
          [-0.64, 0.435],
          [-0.665, 0.53],
          [-0.47, 0.53],
        ]),
        0.01,
        0.004,
        1,
      ),
      A,
      [0, 0, 0.026],
      fin,
    );
    k.mesh(
      k.slab(
        k.outline([
          [-0.03, 0],
          [-0.08, 0],
          [-0.49, 0.55],
          [-0.45, 0.55],
        ]),
        0.03,
        0.012,
      ),
      H,
      [0, 0, 0],
      fin,
    );
    k.mesh(k.rbox(0.34, 0.035, 0.06, 0.012), H, [-0.6, 0.56, 0], fin);
    k.windows(fin, [-0.46, 0.578, 0], [-0.74, 0.578, 0], 7, 0.009, '#fff0c8');
    row(k, fin, [-0.55, 0.06, 0.03], [-0.68, 0.52, 0.03], 9, [0.03, 0.012, 0.014], metal);
    for (let i = 0; i < 3; i++) k.turret(g, [-0.67 - i * 0.075, side * (0.21 + i * 0.13), 0.035], 0.026, side * 1.0);
    k.navLight(g, [-1.05, side * 0.67, 0.02], NAV(side), side > 0 ? 0 : 0.5);

    // Engine: a shroud with a painted band and cooling ribs.
    const y = side * 0.13;
    k.mesh(
      k.lathe(
        [
          [-1.04, 0.088],
          [-1.04, 0.102],
          [-1.0, 0.108],
          [-0.78, 0.1],
          [-0.66, 0.07],
          [-0.62, 0],
        ],
        32,
      ),
      H,
      [0, y, 0],
      g,
    );
    collar(k, g, [-0.97, y, 0], 0.108, 0.03, blue);
    for (let i = 0; i < 9; i++) {
      const a = side * (0.2 + i * 0.22);
      k.mesh(
        new THREE.BoxGeometry(0.12, 0.006, 0.016),
        metal,
        [-0.86, y + Math.sin(a) * 0.104, Math.cos(a) * 0.104],
        g,
      ).rotation.x = -a;
    }
    engines.push(k.nozzle(g, -1.0, y, 0, 0.09, 0.12));
  }

  // The slipstream drive between the engines: a glowing core in a cage of hoops.
  k.mesh(
    k.slab(
      k.mirrored([
        [-0.56, 0],
        [-0.58, 0.06],
        [-0.66, 0.085],
        [-1.0, 0.07],
        [-1.03, 0],
      ]),
      0.05,
      0.012,
    ),
    black,
    [0, 0, 0.09],
    g,
  );
  const pod = k.mesh(new THREE.SphereGeometry(0.16, 32, 14), k.live(k.glow(m.engine, 0.9, 0.7)), [-0.8, 0, 0.13], g);
  pod.scale.set(1.2, 0.36, 0.36);
  for (let i = 0; i < 7; i++) {
    const t = (i - 3) / 3.6,
      r = 0.066 * Math.sqrt(1 - t * t) + 0.006;
    k.mesh(new THREE.TorusGeometry(r, 0.007, 6, 24).rotateY(PI / 2), metal, [-0.8 + t * 0.2, 0, 0.13], g);
  }
  for (const s of [1, -1])
    pipe(
      k,
      g,
      [
        [-0.6, s * 0.03, 0.12],
        [-0.7, s * 0.068, 0.15],
        [-0.9, s * 0.068, 0.15],
        [-1.0, s * 0.03, 0.12],
      ],
      0.009,
      H,
    );
  return {
    group: g,
    engines,
    update(t) {
      pod.material.opacity = 0.5 + 0.3 * wave(t, 2.2);
    },
  };
};
