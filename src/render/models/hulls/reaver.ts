// Reaver hulk: a rusted freighter that still carries its old containers, with
// scrap and spikes welded on, streaked with blood-red paint. Barbed harpoons
// wait in the nose, their cables wound on drums behind, and aft the shielding
// has been torn off the reactor, which glows far too hot between the ribs.

import * as THREE from 'three';
import { V3, PI } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { collar, dish, hatch, mast, pipe, row, steel, vent } from '../parts.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const reaver: HullBuilder = (m, k) => {
  const g = new THREE.Group(),
    r = k.rng;
  const base = new THREE.Color(m.color);
  const scrap = (color: THREE.Color) => k.hull(color, { plating: 'scrap', roughness: 0.85, metalness: 0.35 });
  const rust = scrap(base.clone().multiplyScalar(2.4));
  const brown = scrap(base.clone().lerp(new THREE.Color('#8a4a24'), 0.55).multiplyScalar(1.8));
  const drab = scrap(new THREE.Color('#848a78'));
  const blood = k.plain(m.accent, { roughness: 0.75, metalness: 0.05 });
  const metal = steel(k, '#544f4a'),
    black = k.dark({ color: '#1c1a19' });
  const bolt = new THREE.SphereGeometry(0.0065, 6, 4);

  /** A swipe of paint from x0 to x1 on a flat top at height z: a few brush strokes side by side, each starting broad and running out where it likes. */
  const smear = (x0: number, x1: number, y: number, w: number, z: number) => {
    for (let j = 0; j < 4; j++) {
      const at = y + ((j - 1.5) / 2) * w,
        end = lerp(x0, x1, 0.55 + r() * 0.45),
        start = lerp(x0, x1, r() * 0.12),
        bend = (r() - 0.5) * w * 0.6,
        half = w * (0.2 + r() * 0.16);
      const edge = (side: number) =>
        Array.from({ length: 9 }, (_, i): [number, number] => {
          const t = i / 8;
          return [
            lerp(start, end, t),
            at + bend * t * t + side * half * (1 - t ** 3) * (0.85 + r() * 0.3) * Math.min(1, 0.5 + t * 4),
          ];
        });
      k.mesh(k.slab(k.outline([...edge(1), ...edge(-1).reverse()]), 0.004 + j * 0.0008, 0), blood, [0, 0, z], g);
    }
  };
  /** A jagged offcut welded on flat, with bolts. */
  const patch = ([x, y, z]: XYZ, l: number, w: number, mat: THREE.Material, turn: number, tilt = 0) => {
    const p = new THREE.Group(),
      n = 7;
    p.position.set(x, y, z);
    p.rotation.set(tilt, 0, turn);
    g.add(p);
    const cut = Array.from({ length: n }, (_, i): [number, number] => {
      const a = (i / n) * FULL_TURN,
        s = 0.75 + r() * 0.3;
      return [Math.cos(a) * l * 0.55 * s, Math.sin(a) * w * 0.55 * s];
    });
    k.mesh(k.slab(k.outline(cut), 0.016, 0.004, 1), mat, [0, 0, 0], p);
    for (const [cx, cy] of cut) k.mesh(bolt, metal, [cx * 0.8, cy * 0.8, 0.013], p);
  };

  // The freighter: a long spine, a keel, and stub decks it once loaded cargo from.
  k.mesh(k.rbox(1.12, 0.26, 0.24, 0.03), rust, [0.02, 0, 0], g);
  k.mesh(k.rbox(1.0, 0.44, 0.05, 0.015), metal, [0, 0, -0.1], g);
  k.mesh(k.rbox(0.9, 0.12, 0.05, 0.015), brown, [-0.02, 0, 0.13], g);
  row(k, g, [-0.42, 0, 0.158], [0.12, 0, 0.158], 12, [0.014, 0.15, 0.02], metal);
  // Containers clamped along both sides, ribbed, in the colours of whoever they were taken from. One is gone.
  const cargo: [number, number, THREE.Material][] = [
    [0.3, 1, brown],
    [0.02, 1, drab],
    [-0.27, 1, rust],
    [0.3, -1, rust],
    [-0.27, -1, brown],
  ];
  for (const [x, side, mat] of cargo) {
    const y = side * 0.215,
      high = 0.2,
      top = high / 2;
    k.mesh(k.rbox(0.26, 0.17, high, 0.008), mat, [x, y, 0.02], g);
    row(k, g, [x - 0.1, y, 0.02 + top], [x + 0.1, y, 0.02 + top], 9, [0.011, 0.15, 0.012], mat);
    row(
      k,
      g,
      [x - 0.1, y + side * 0.085, 0.02],
      [x + 0.1, y + side * 0.085, 0.02],
      9,
      [0.011, 0.012, high * 0.85],
      mat,
    );
    for (const dx of [-0.128, 0.128])
      k.mesh(new THREE.BoxGeometry(0.014, 0.182, high + 0.014), metal, [x + dx, y, 0.02], g);
  }
  // In the gap: the bare frame, a spare tank and loose plumbing.
  for (const x of [-0.12, 0.16]) k.mesh(new THREE.BoxGeometry(0.016, 0.17, 0.02), metal, [x, -0.215, 0.09], g);
  k.mesh(new THREE.BoxGeometry(0.28, 0.016, 0.02), metal, [0.02, -0.295, 0.09], g);
  for (const x of [-0.12, 0.16]) k.mesh(new THREE.BoxGeometry(0.016, 0.016, 0.2), metal, [x, -0.295, 0], g);
  k.mesh(new THREE.CapsuleGeometry(0.05, 0.13, 6, 18).rotateZ(PI / 2), drab, [0.02, -0.2, -0.015], g);
  for (const x of [-0.03, 0.07]) collar(k, g, [x, -0.2, -0.015], 0.051, 0.014, metal);
  pipe(
    k,
    g,
    [
      [-0.12, -0.15, 0.05],
      [-0.03, -0.16, 0.07],
      [0.06, -0.25, 0.05],
      [0.15, -0.26, 0.02],
    ],
    0.009,
    brown,
  );

  // Bow: the old wedge, a second skin over its cheeks, a bitten lip of ram plates.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.86, 0.07],
        [0.7, 0.23],
        [0.46, 0.27],
        [0.46, 0],
      ]),
      0.18,
      0.035,
    ),
    rust,
    [0, 0, 0],
    g,
  );
  for (const side of [1, -1]) {
    const cheek = k.slab(
      k.outline([
        [0.8, 0.15],
        [0.69, 0.27],
        [0.5, 0.31],
        [0.5, 0.2],
        [0.64, 0.17],
      ]),
      0.14,
      0.012,
      1,
    );
    k.mesh(cheek, side > 0 ? drab : brown, [0, 0, 0.0], g).scale.y = side;
    // Harpoon tube: a square breech, a banded barrel, and the barbed head showing at its mouth.
    const y = side * 0.105,
      z = 0.145;
    k.mesh(k.rbox(0.13, 0.095, 0.085, 0.012), brown, [0.6, y, z], g);
    k.mesh(
      k.lathe(
        [
          [0.62, 0.034],
          [0.94, 0.03],
          [0.945, 0.042],
          [1.0, 0.042],
          [1.0, 0.03],
          [0.9, 0.026],
        ],
        20,
      ),
      black,
      [0, y, z],
      g,
    );
    for (const x of [0.7, 0.78, 0.86]) collar(k, g, [x, y, z], 0.035, 0.016, metal);
    k.mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.2, 8).rotateZ(PI / 2), metal, [1.0, y, z], g);
    k.mesh(new THREE.ConeGeometry(0.024, 0.1, 4).rotateZ(-PI / 2), metal, [1.13, y, z], g);
    for (const b of [1, -1])
      k.mesh(
        k.taperTube([V3(1.12, y, z), V3(1.09, y + b * 0.022, z), V3(1.045, y + b * 0.038, z)], 0.008, 0.002, 8, 6),
        metal,
        [0, 0, 0],
        g,
      );
    // Its cable drum, wound full, and the cable running to the breech.
    const drum = [0.45, y * 1.0, 0.165] as const;
    for (const e of [1, -1])
      k.mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.01, 24), metal, [drum[0], y + e * 0.036, drum[2]], g);
    for (let i = 0; i < 6; i++)
      k.mesh(
        new THREE.TorusGeometry(0.036, 0.0068, 6, 20).rotateX(PI / 2),
        black,
        [drum[0], y - 0.028 + i * 0.0112, drum[2]],
        g,
      );
    pipe(
      k,
      g,
      [
        [0.45, y, 0.205],
        [0.5, y, 0.205],
        [0.55, y, 0.18],
      ],
      0.006,
      black,
    );
  }
  for (let i = 0; i < 5; i++) {
    const y = -0.08 + i * 0.04;
    k.mesh(new THREE.ConeGeometry(0.02, 0.12 + (i % 2) * 0.05, 4).rotateZ(-PI / 2), metal, [0.93, y, -0.03], g);
  }

  // Spikes down the flanks, raked forward, no two the same length; the longest are painted.
  for (let i = 0; i < 12; i++) {
    const side = i % 2 ? 1 : -1,
      x = 0.62 - i * 0.092,
      y = side * (i < 2 ? 0.27 : 0.285),
      l = 0.11 + r() * 0.13,
      up = (r() - 0.4) * 0.08;
    k.mesh(
      k.taperTube(
        [
          V3(x, y - side * 0.03, -0.05),
          V3(x + l * 0.2, y + side * l * 0.55, -0.05 + up * 0.4),
          V3(x + l * 0.65, y + side * l, -0.05 + up),
        ],
        0.019,
        0.002,
        10,
        7,
      ),
      l > 0.18 ? blood : metal,
      [0, 0, 0],
      g,
    );
    k.mesh(k.rbox(0.055, 0.03, 0.06, 0.006), black, [x, y + side * 0.004, -0.05], g);
  }

  // The wheelhouse, off to one side of the spine, armoured down to a slit, with the aerials that still work.
  k.mesh(k.rbox(0.2, 0.16, 0.1, 0.012), rust, [0.25, 0.02, 0.18], g).rotation.z = 0.04;
  k.mesh(
    k.slab(
      k.mirrored([
        [0.09, 0.05],
        [0.06, 0.075],
        [-0.08, 0.075],
        [-0.08, 0],
      ]),
      0.05,
      0.01,
      1,
    ),
    brown,
    [0.24, 0.02, 0.25],
    g,
  );
  for (const y of [-0.03, 0, 0.03])
    k.mesh(new THREE.BoxGeometry(0.006, 0.02, 0.009), k.glow('#ffb060', 1.1), [0.345, y + 0.02, 0.258], g);
  mast(k, g, [0.19, 0.07, 0.24], 0.13, 2);
  dish(k, g, [0.2, -0.03, 0.27], 0.04, 2.4);
  hatch(k, g, [0.07, 0, 0.158], 0.045, drab);
  vent(k, g, [-0.2, 0, 0.175], 0.16, 0.1, 6, 0, m.engine);

  // Offcuts welded on wherever something was shot away.
  patch([0.66, 0, 0.135], 0.16, 0.13, brown, 0.3);
  patch([-0.04, 0.09, 0.146], 0.17, 0.12, drab, 0.6, -0.3);
  patch([-0.33, 0.13, 0.14], 0.2, 0.16, rust, -0.4, -0.25);
  patch([-0.38, -0.15, 0.138], 0.17, 0.15, drab, 0.35, 0.25);
  patch([0.38, -0.17, 0.134], 0.15, 0.11, brown, -0.5, 0.15);
  // Paint, slapped on by hand: across the cheeks, and in long streaks over the containers.
  smear(0.79, 0.55, 0.2, 0.035, 0.126);
  smear(0.79, 0.52, -0.2, 0.04, 0.126);
  smear(0.41, 0.19, 0.22, 0.055, 0.128);
  smear(0.13, -0.09, 0.235, 0.04, 0.128);
  smear(-0.16, -0.38, -0.24, 0.05, 0.128);
  smear(0.4, 0.2, -0.24, 0.04, 0.128);

  // The engine bay: a reactor in the open, throbbing between bent ribs, with what is left of its shielding.
  const heat = k.live(k.glow(m.engine, 1.15));
  k.mesh(k.rbox(0.05, 0.44, 0.26, 0.015), metal, [-0.51, 0, 0], g);
  k.mesh(k.rbox(0.05, 0.46, 0.25, 0.015), black, [-0.825, 0, 0], g);
  k.mesh(
    k.lathe(
      [
        [-0.8, 0.07],
        [-0.78, 0.1],
        [-0.69, 0.12],
        [-0.64, 0.12],
        [-0.56, 0.1],
        [-0.53, 0.07],
      ],
      32,
    ),
    heat,
    [0, 0, 0.01],
    g,
  );
  for (const x of [-0.755, -0.7, -0.665, -0.63, -0.575])
    k.mesh(
      new THREE.TorusGeometry(0.119 - Math.abs(x + 0.665) * 0.16, 0.0095, 8, 36).rotateY(PI / 2),
      black,
      [x, 0, 0.01],
      g,
    );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * FULL_TURN + 0.2,
      y = Math.sin(a) * 0.128,
      z = 0.01 + Math.cos(a) * 0.128;
    k.mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.27, 6).rotateZ(PI / 2), black, [-0.665, y, z], g);
  }
  [-0.57, -0.655, -0.74].forEach((x, i) => {
    for (const side of [1, -1]) {
      if (i === 1 && side < 0) {
        // this one was cut through, and its stump bent outwards
        k.mesh(
          k.taperTube(
            [V3(x, -0.2, -0.1), V3(x, -0.235, 0), V3(x - 0.03, -0.27, 0.08), V3(x - 0.07, -0.31, 0.11)],
            0.018,
            0.008,
            14,
            8,
          ),
          rust,
          [0, 0, 0],
          g,
        );
        continue;
      }
      k.mesh(
        k.taperTube(
          [
            V3(x, side * 0.2, -0.11),
            V3(x, side * 0.225, 0),
            V3(x, side * 0.19, 0.11),
            V3(x, side * 0.1, 0.165),
            V3(x, 0, 0.172),
          ],
          0.02,
          0.018,
          24,
          8,
        ),
        rust,
        [0, 0, 0],
        g,
      );
    }
  });
  k.mesh(new THREE.BoxGeometry(0.3, 0.03, 0.025), metal, [-0.665, 0, 0.175], g);
  for (const side of [1, -1]) k.mesh(new THREE.BoxGeometry(0.3, 0.025, 0.04), metal, [-0.665, side * 0.215, -0.09], g);
  patch([-0.6, 0.15, 0.16], 0.13, 0.12, brown, 0.2, -0.55);
  patch([-0.77, -0.14, 0.162], 0.1, 0.11, rust, 0.9, 0.55);
  for (const side of [1, -1])
    pipe(
      k,
      g,
      [
        [-0.48, side * 0.08, 0.13],
        [-0.53, side * 0.17, 0.12],
        [-0.64, side * 0.2, 0.05],
        [-0.8, side * 0.19, 0.06],
      ],
      0.012,
      brown,
    );
  const engines = [];
  for (const y of [0.12, -0.12]) {
    collar(k, g, [-0.85, y, 0], 0.1, 0.04, rust);
    engines.push(k.nozzle(g, -0.83, y, 0, 0.115, 0.15));
  }
  return {
    group: g,
    engines,
    update(t) {
      heat.opacity = 0.6 + 0.35 * Math.abs(wave(t, 17) * wave(t, 5.3));
    },
  };
};
