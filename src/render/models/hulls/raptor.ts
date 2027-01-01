// Bird of prey: a hooded head with a torpedo tube in its beak, on a long
// ribbed neck; wide down-swept wings laid with three rows of overlapping
// feather plates, a blood-red bar across each, ending in a heavy cannon; an
// armoured back with a crest, and a louvred band of green engine light.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, hatch, pipe, plate, row, steel, vent } from '../parts.ts';
import { radiusAt, wrap } from '../shapes.ts';
import { lerp } from '../../../maths/curves.ts';

export const raptor: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const green = new THREE.Color(m.color);
  const H = k.hull(green.clone().multiplyScalar(1.15), { metalness: 0.35 });
  const deep = k.hull(green.clone().multiplyScalar(0.55), { plating: 'sleek' });
  const feather = k.hull(green.clone().multiplyScalar(0.95), { plating: 'sleek', metalness: 0.35 });
  const A = k.hull(new THREE.Color(m.accent).multiplyScalar(1.2), { plating: 'sleek', metalness: 0.3 });
  const metal = steel(k, '#6a6d60'),
    black = k.dark({ color: '#14171a' });

  // Head: a bulb under a hood, cheek guards, a bridge dome, and the torpedo tube in the beak.
  const head: [number, number][] = [
    [0.44, 0.05],
    [0.5, 0.11],
    [0.58, 0.165],
    [0.7, 0.19],
    [0.82, 0.185],
    [0.92, 0.15],
    [1.0, 0.09],
    [1.03, 0.055],
  ];
  const headFlat: [number, number] = [0.02, 0.55];
  k.mesh(k.lathe(head, 32), H, [0, 0, headFlat[0]], g).scale.z = headFlat[1];
  wrap(k, g, head, headFlat, [0.5, 0.9], 0, 1.1, deep, 0.012);
  wrap(k, g, head, headFlat, [0.56, 0.93], 1.05, 0.7, H, 0.01);
  wrap(k, g, head, headFlat, [0.94, 1.02], 0.75, 0.6, A, 0.008);
  k.mesh(
    k.lathe(
      [
        [0.98, 0.07],
        [1.07, 0.06],
        [1.08, 0.05],
        [1.03, 0.04],
        [1.0, 0],
      ],
      24,
    ),
    black,
    [0, 0, 0.02],
    g,
  ).scale.z = 0.8;
  k.mesh(new THREE.SphereGeometry(0.032, 14, 10), k.glow('#ff5030', 1.4), [1.03, 0, 0.02], g);
  k.mesh(
    k.disc(
      [
        [0.07, 0],
        [0.066, 0.022],
        [0.045, 0.034],
        [0, 0.038],
      ],
      28,
    ),
    A,
    [0.7, 0, 0.128],
    g,
  );
  k.mesh(k.rbox(0.09, 0.025, 0.02, 0.006), metal, [0.6, 0, 0.128], g);
  for (const y of [0.045, -0.045]) k.windows(g, [0.88, y * 1.6, 0.098], [0.88, y * 0.5, 0.114], 3, 0.013, m.engine);
  for (const side of [1, -1]) {
    k.windows(g, [0.64, side * 0.188, 0.025], [0.83, side * 0.19, 0.025], 5, 0.012, m.engine);
    // Swept fins behind the jaw.
    plate(
      k,
      g,
      [
        [0.62, 0.15],
        [0.5, 0.235],
        [0.43, 0.235],
        [0.5, 0.1],
      ].map(([x, y]) => [x, y * side]),
      0.01,
      0.02,
      deep,
      { mirror: false },
    );
  }

  // Neck: a spine of vertebrae with cables either side and a web where it meets the shoulders.
  const neck: [number, number][] = [
    [-0.2, 0.12],
    [0.1, 0.085],
    [0.25, 0.068],
    [0.55, 0.068],
  ];
  k.mesh(k.lathe(neck, 20), deep, [0, 0, 0.03], g).scale.z = 0.75;
  for (let i = 0; i < 8; i++) {
    const x = 0.1 + i * 0.05;
    collar(k, g, [x, 0, 0.03], radiusAt(neck, x) + 0.008, 0.026, i % 3 === 1 ? A : H, 0.75);
  }
  for (const side of [1, -1])
    pipe(
      k,
      g,
      [
        [-0.02, side * 0.16, 0.06],
        [0.1, side * 0.108, 0.045],
        [0.3, side * 0.09, 0.035],
        [0.5, side * 0.1, 0.035],
      ],
      0.012,
      metal,
    );

  // Body: a humped back with armour along it, a red crest, and machinery showing at the shoulders.
  const body: [number, number][] = [
    [-0.76, 0.1],
    [-0.7, 0.18],
    [-0.55, 0.255],
    [-0.35, 0.29],
    [-0.15, 0.255],
    [0, 0.18],
    [0.13, 0.07],
  ];
  const bodyFlat: [number, number] = [0, 0.55];
  k.mesh(k.lathe(body, 36), H, [0, 0, 0], g).scale.z = bodyFlat[1];
  wrap(k, g, body, bodyFlat, [-0.62, -0.02], 0, 0.42, deep, 0.018);
  for (const x of [-0.12, -0.26, -0.4]) wrap(k, g, body, bodyFlat, [x - 0.05, x + 0.05], 0, 0.24, A, 0.03);
  wrap(k, g, body, bodyFlat, [-0.36, -0.12], 0.62, 0.5, H, 0.014);
  wrap(k, g, body, bodyFlat, [-0.62, -0.4], 0.62, 0.5, H, 0.014);
  for (const side of [1, -1]) {
    vent(k, g, [-0.5, side * 0.15, 0.142], 0.13, 0.08, 6).rotation.x = -side * 0.35;
    hatch(k, g, [-0.22, side * 0.15, 0.135], 0.026, H).rotation.x = -side * 0.35;
  }
  // Engine band: a dark housing with green light behind louvres, and two thrusters.
  k.mesh(k.rbox(0.12, 0.46, 0.13, 0.03), deep, [-0.68, 0, 0], g);
  k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.07), k.glow(m.engine, 1.4), [-0.735, 0, 0], g);
  row(k, g, [-0.74, -0.19, 0], [-0.74, 0.19, 0], 11, [0.045, 0.011, 0.1], black);
  k.mesh(new THREE.BoxGeometry(0.018, 0.34, 0.01), k.glow(m.engine, 1), [-0.68, 0, 0.066], g);
  row(k, g, [-0.68, -0.15, 0.068], [-0.68, 0.15, 0.068], 9, [0.03, 0.01, 0.012], black);

  for (const side of [1, -1]) {
    // A wing, laid out to port and mirrored to starboard.
    const wing = new THREE.Group();
    wing.position.set(0, side * 0.12, 0);
    wing.rotation.x = -side * 0.28;
    wing.scale.y = side;
    g.add(wing);
    const front = (y: number) => 0.08 - y * 0.22,
      back = (y: number) => (y < 0.42 ? -0.6 + y * 0.29 : -0.478 + (y - 0.42) * 0.64);
    k.mesh(
      k.slab(
        k.outline([
          [0.08, 0],
          [-0.1, 0.82],
          [0.0, 0.94],
          [-0.16, 0.9],
          [-0.42, 0.42],
          [-0.54, 0],
        ]),
        0.03,
        0.012,
      ),
      deep,
      [0, 0, 0],
      wing,
    );
    // Feathers: each a long pointed plate with a quill, tipped a little onto its neighbour, in three rows that overlap like slates.
    const lay = (y: number, x: number, length: number, width: number, z: number, material: THREE.Material) => {
      const f = new THREE.Group();
      f.position.set(x, y, z);
      f.rotation.set(-0.1, 0.03, -0.3 * y);
      wing.add(f);
      k.mesh(
        k.slab(
          k.outline([
            [0, -width / 2],
            [0, width / 2],
            [-length * 0.72, width / 2],
            [-length, 0],
            [-length * 0.72, -width / 2],
          ]),
          0.008,
          0.004,
          1,
        ),
        material,
        [0, 0, 0],
        f,
      );
      k.mesh(new THREE.BoxGeometry(length * 0.8, 0.007, 0.01), metal, [-length * 0.42, 0, 0.007], f);
    };
    for (let i = 0; i < 10; i++) {
      const y = 0.12 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - chord * 0.5, chord * 0.56, 0.082, 0.025, feather);
    }
    for (let i = 0; i < 9; i++) {
      const y = 0.16 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - chord * 0.24, chord * 0.42, 0.08, 0.036, i > 3 ? A : H);
    }
    for (let i = 0; i < 9; i++) {
      const y = 0.13 + i * 0.078,
        chord = front(y) - back(y);
      lay(y, front(y) - 0.03, chord * 0.3, 0.074, 0.046, feather);
    }
    // Leading edge: a heavy rounded spar with clamps, running out to the cannon.
    const spar = k.mesh(
      new THREE.CapsuleGeometry(0.032, 0.78, 6, 16),
      H,
      [lerp(front(0), front(0.84), 0.5), 0.42, 0.018],
      wing,
    );
    spar.rotation.z = Math.atan(0.22);
    for (const y of [0.24, 0.42, 0.6])
      k.mesh(new THREE.BoxGeometry(0.076, 0.026, 0.076), metal, [front(y), y, 0.018], wing).rotation.z = 0.22;
    // Cannon: a housing with a breech and red band, a ringed barrel, a fork at the muzzle.
    k.mesh(
      k.lathe(
        [
          [-0.27, 0],
          [-0.25, 0.03],
          [-0.18, 0.052],
          [0.0, 0.052],
          [0.05, 0.034],
          [0.05, 0],
        ],
        20,
      ),
      H,
      [0, 0.9, 0],
      wing,
    );
    collar(k, wing, [-0.12, 0.9, 0], 0.053, 0.035, A);
    collar(k, wing, [-0.03, 0.9, 0], 0.053, 0.02, metal);
    k.mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.22, 14).rotateZ(-PI / 2), black, [0.14, 0.9, 0], wing);
    row(k, wing, [0.08, 0.9, 0], [0.18, 0.9, 0], 4, [0.014, 0.058, 0.058], metal);
    for (const y of [0.024, -0.024]) k.mesh(k.rbox(0.1, 0.012, 0.03, 0.004), metal, [0.26, 0.9 + y, 0], wing);
    k.mesh(new THREE.SphereGeometry(0.018, 12, 8), k.glow(m.engine, 1.8), [0.26, 0.9, 0], wing);
    k.navLight(wing, [-0.27, 0.9, 0.02], NAV(side), side > 0 ? 0 : 0.5);
  }
  const engines = [1, -1].map((side) => k.nozzle(g, -0.7, side * 0.12, 0, 0.062, 0.1));
  return { group: g, engines };
};
