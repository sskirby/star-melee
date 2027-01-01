// Bounty hunter racer: a red teardrop hull whose long nose is the breech and
// barrel of a plasma cannon, a framed bubble canopy set far back, forward-swept
// white wings with red tip pods and fins, and a finned ring engine that turns
// on struts round the exhaust.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { canopy, collar, hatch, pipe, plate, row, steel, vent } from '../parts.ts';
import { radiusAt, wrap } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const marlin: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const red = new THREE.Color(m.color);
  const R = k.hull(red, { roughness: 0.6, metalness: 0.35, plating: 'sleek' });
  const deep = k.hull(red.clone().multiplyScalar(0.4), { plating: 'sleek' });
  // Cream paint, matt and a little grey, or the wings flash as it banks.
  const W = k.hull(new THREE.Color(m.accent).multiplyScalar(0.72), {
    roughness: 0.7,
    metalness: 0.15,
    plating: 'sleek',
  });
  const metal = steel(k),
    pale = steel(k, '#8d95a1'),
    black = k.dark({ color: '#14171b' });

  // Hull: a teardrop, fattest behind the pilot.
  const body: [number, number][] = [
    [-0.66, 0],
    [-0.66, 0.11],
    [-0.6, 0.145],
    [-0.45, 0.185],
    [-0.25, 0.198],
    [-0.05, 0.182],
    [0.2, 0.135],
    [0.45, 0.095],
    [0.72, 0.066],
  ];
  const flat: [number, number] = [0, 0.82];
  k.mesh(k.lathe(body, 36), R, [0, 0, 0], g).scale.z = flat[1];
  const top = (x: number) => radiusAt(body, x) * flat[1];
  // Racing stripe down the nose, cheek panels, and the number plate's cream roundel aft of the canopy.
  wrap(k, g, body, flat, [0.14, 0.7], 0, 0.5, W, 0.005);
  wrap(k, g, body, flat, [0.2, 0.42], 1.15, 0.6, deep, 0.008);
  wrap(k, g, body, flat, [0.46, 0.68], 1.15, 0.6, R, 0.008);
  wrap(k, g, body, flat, [-0.42, 0.12], 1.35, 0.36, W, 0.006);
  wrap(k, g, body, flat, [-0.6, -0.36], 0.78, 0.5, R, 0.012);
  // Cannon: a clamped breech, a ribbed jacket, twin rails, and a muzzle that breathes plasma.
  k.mesh(
    k.lathe(
      [
        [0.7, 0.066],
        [0.74, 0.075],
        [0.84, 0.07],
        [0.88, 0.045],
        [0.88, 0],
      ],
      24,
    ),
    metal,
    [0, 0, 0],
    g,
  );
  collar(k, g, [0.79, 0, 0], 0.074, 0.03, W);
  k.mesh(new THREE.CylinderGeometry(0.026, 0.034, 0.36, 18).rotateZ(-PI / 2), black, [1.04, 0, 0], g);
  row(k, g, [0.92, 0, 0], [1.06, 0, 0], 5, [0.014, 0.084, 0.084], metal);
  for (const y of [0.034, -0.034]) k.mesh(k.rbox(0.3, 0.014, 0.03, 0.004), pale, [1.04, y, 0], g);
  k.mesh(
    k.lathe(
      [
        [1.18, 0.028],
        [1.2, 0.045],
        [1.23, 0.045],
        [1.235, 0.034],
        [1.2, 0.026],
      ],
      20,
    ),
    metal,
    [0, 0, 0],
    g,
  );
  const plasma = k.live(k.glow(m.engine, 1.8));
  k.mesh(new THREE.SphereGeometry(0.032, 14, 10), plasma, [1.232, 0, 0], g);
  // Power lines from the reactor to the breech, along the flanks.
  for (const side of [1, -1])
    pipe(
      k,
      g,
      [
        [0.1, side * 0.158, 0.04],
        [0.3, side * 0.124, 0.03],
        [0.55, side * 0.09, 0.02],
        [0.74, side * 0.074, 0.01],
      ],
      0.01,
      pale,
    );
  // Cockpit: a bubble with a headrest fairing, then a dorsal intake, louvres and a filler cap.
  canopy(k, g, [-0.1, 0, 0.115], [0.19, 0.115, 0.115], deep, 3);
  k.mesh(
    k.lathe(
      [
        [-0.58, 0],
        [-0.52, 0.04],
        [-0.38, 0.07],
        [-0.29, 0.075],
        [-0.27, 0.06],
        [-0.31, 0],
      ],
      24,
    ),
    R,
    [0, 0, 0.135],
    g,
  );
  vent(k, g, [-0.41, 0, 0.21], 0.1, 0.06, 5).rotation.y = -0.2;
  hatch(k, g, [0.18, 0, top(0.18) + 0.002], 0.028, metal);

  for (const side of [1, -1]) {
    // A wing, laid out to port and mirrored to starboard.
    const wing = new THREE.Group();
    wing.scale.y = side;
    g.add(wing);
    k.mesh(
      k.slab(
        k.outline([
          [-0.16, 0.12],
          [0.06, 0.54],
          [-0.13, 0.56],
          [-0.5, 0.12],
        ]),
        0.03,
        0.01,
      ),
      W,
      [0, 0, -0.02],
      wing,
    );
    // Dark root fairing with the fold joint, a red band, a flap, and two struts' worth of plumbing.
    plate(
      k,
      wing,
      [
        [-0.13, 0.15],
        [-0.075, 0.25],
        [-0.375, 0.25],
        [-0.47, 0.15],
      ],
      0.002,
      0.018,
      deep,
      { mirror: false },
    );
    for (const x of [-0.13, -0.22, -0.31])
      k.mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.05, 12), metal, [x, 0.26, 0.004], wing);
    plate(
      k,
      wing,
      [
        [0.0, 0.4],
        [0.026, 0.45],
        [-0.2, 0.45],
        [-0.24, 0.4],
      ],
      0.004,
      0.012,
      R,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.29, 0.29],
        [-0.225, 0.37],
        [-0.25, 0.37],
        [-0.33, 0.29],
      ],
      0.002,
      0.012,
      deep,
      { mirror: false },
    );
    vent(k, wing, [-0.13, 0.325, 0.002], 0.12, 0.05, 5);
    // Tip: a pod with a canted fin standing on it.
    k.mesh(
      k.lathe(
        [
          [-0.24, 0],
          [-0.2, 0.022],
          [-0.02, 0.032],
          [0.08, 0.026],
          [0.14, 0],
        ],
        18,
      ),
      R,
      [0, 0.565, -0.015],
      wing,
    );
    collar(k, wing, [-0.02, 0.565, -0.015], 0.033, 0.022, W);
    k.mesh(
      k.slab(
        k.outline([
          [0.05, 0],
          [-0.16, 0],
          [-0.25, 0.2],
          [-0.13, 0.2],
        ]),
        0.018,
        0.006,
      ),
      R,
      [0, 0.565, 0],
      wing,
    ).rotation.x = PI / 2 - 0.25;
    k.navLight(g, [-0.18, side * 0.62, 0.2], NAV(side), side > 0 ? 0 : 0.5);
    // Machine gun in the shoulder.
    k.mesh(k.rbox(0.16, 0.04, 0.045, 0.012), metal, [0.02, 0.175, -0.05], wing);
    k.mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.16, 10).rotateZ(-PI / 2), black, [0.17, 0.175, -0.05], wing);
  }

  // The exhaust the ring turns round: a banded throat and struts out to the ring's bearing.
  k.mesh(
    k.lathe(
      [
        [-0.76, 0.1],
        [-0.74, 0.115],
        [-0.64, 0.125],
        [-0.62, 0.11],
      ],
      28,
    ),
    metal,
    [0, 0, 0],
    g,
  );
  k.mesh(new THREE.CircleGeometry(0.1, 28).rotateY(-PI / 2), k.glow(m.engine, 1.4), [-0.74, 0, 0], g);
  for (let i = 0; i < 6; i++) {
    const strut = k.mesh(k.rbox(0.07, 0.016, 0.1, 0.005).translate(0, 0, 0.155), pale, [-0.67, 0, 0], g);
    strut.rotation.x = ((i + 0.5) / 6) * FULL_TURN;
  }
  const ring = k.moving(new THREE.Group());
  ring.position.set(-0.7, 0, 0);
  g.add(ring);
  k.mesh(
    k.lathe(
      [
        [-0.05, 0.195],
        [-0.055, 0.21],
        [-0.045, 0.235],
        [0.03, 0.242],
        [0.05, 0.225],
        [0.05, 0.2],
        [0.03, 0.192],
        [-0.05, 0.195],
      ],
      48,
    ),
    black,
    [0, 0, 0],
    ring,
  );
  for (let i = 0; i < 12; i++) {
    const lug = new THREE.Group();
    lug.rotation.x = (i / 12) * FULL_TURN;
    ring.add(lug);
    k.mesh(k.rbox(0.09, 0.045, 0.024, 0.006), i % 3 ? metal : W, [0, 0, 0.243], lug);
    k.mesh(new THREE.BoxGeometry(0.05, 0.008, 0.035), pale, [-0.01, 0.06, 0.24], lug);
  }
  const engines = [[-0.76, 0, 0, 0.13]];
  return {
    group: g,
    engines,
    update(t) {
      ring.rotation.x = t * 3;
      plasma.opacity = 0.6 + 0.3 * wave(t, 6);
    },
  };
};
