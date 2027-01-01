// Chrome raider: a machine with no pilot. A smooth domed hull like a helmet,
// armoured in overlapping bands either side of a dark channel where its works
// glow, a brow over the slot where a red eye sweeps from side to side, and
// swept blade wings with honed edges and slung guns.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, pipe, plate, row, steel } from '../parts.ts';
import { radiusAt, wrap } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';

export const raider: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  // Brushed chrome. Smoother than this and the sun's highlight on the hull
  // blows past the bloom threshold, so it flashes as the ship turns and banks.
  const chrome = (shade: number) =>
    k.hull(new THREE.Color(m.color).multiplyScalar(shade), {
      metalness: 0.75,
      roughness: 0.58,
      detail: 0.7,
      plating: 'sleek',
    });
  const C = chrome(0.72),
    smoke = chrome(0.2);
  const metal = steel(k),
    black = k.dark({ color: '#0d0f12' });
  const red = k.glow(m.accent, 1.1, 0.8);

  // The helmet: a flattened body of revolution, blunt at the visor, drawn in to the tail.
  const body: [number, number][] = [
    [-0.7, 0],
    [-0.7, 0.14],
    [-0.66, 0.175],
    [-0.5, 0.215],
    [-0.3, 0.275],
    [-0.1, 0.335],
    [0.1, 0.385],
    [0.3, 0.41],
    [0.48, 0.4],
    [0.62, 0.365],
    [0.73, 0.305],
    [0.8, 0.24],
    [0.82, 0.2],
    [0.82, 0],
  ];
  const flat: [number, number] = [0, 0.46];
  k.mesh(k.lathe(body, 48), C, [0, 0, 0], g).scale.z = flat[1];
  // A smoked crown over the brain, ridged along the middle.
  wrap(k, g, body, flat, [0.14, 0.68], 0, 0.95, smoke, 0.016);
  wrap(k, g, body, flat, [0.1, 0.78], 0, 0.12, C, 0.034);
  // Armour bands from crown to flank, each a little shorter than the last.
  [
    [0.44, 0.7],
    [0.2, 0.41],
    [-0.04, 0.17],
    [-0.28, -0.07],
  ].forEach(([x0, x1]) => wrap(k, g, body, flat, [x0, x1], 0.92, 0.72, C, 0.014));
  wrap(k, g, body, flat, [-0.52, -0.31], 0.92, 0.72, smoke, 0.012);
  // The channel down the back: ribs over red light, a conduit either side.
  wrap(k, g, body, flat, [-0.6, 0.1], 0, 0.62, black, 0.004);
  const back = (x: number) => radiusAt(body, x) * flat[1];
  for (let i = 0; i < 9; i++) {
    const x = 0.05 - i * 0.075,
      z = back(x);
    k.mesh(k.rbox(0.032, 0.17 - i * 0.008, 0.03, 0.01), C, [x, 0, z + 0.008], g);
    if (i < 8) k.mesh(new THREE.BoxGeometry(0.014, 0.07, 0.008), red, [x - 0.037, 0, back(x - 0.037) + 0.006], g);
  }
  for (const side of [1, -1])
    pipe(
      k,
      g,
      [
        [0.12, side * 0.1, back(0.12) + 0.004],
        [-0.1, side * 0.09, back(-0.1) + 0.004],
        [-0.35, side * 0.075, back(-0.35) + 0.004],
        [-0.58, side * 0.06, back(-0.58)],
      ],
      0.011,
      metal,
    );

  // Face: the dark visor slot under a brow, a jaw below, and the sweeping eye.
  k.mesh(k.rbox(0.1, 0.46, 0.085, 0.02), black, [0.825, 0, 0.012], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [0.875, 0],
        [0.86, 0.17],
        [0.77, 0.3],
        [0.64, 0.33],
        [0.72, 0.2],
        [0.75, 0],
      ]),
      0.018,
      0.009,
    ),
    C,
    [0, 0, 0.064],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.9, 0],
        [0.88, 0.14],
        [0.77, 0.27],
        [0.62, 0.3],
        [0.62, 0],
      ]),
      0.026,
      0.012,
    ),
    C,
    [0, 0, -0.048],
    g,
  );
  row(k, g, [0.895, -0.11, -0.048], [0.895, 0.11, -0.048], 9, [0.024, 0.01, 0.03], black);
  const eye = k.moving(k.mesh(new THREE.BoxGeometry(0.03, 0.09, 0.04), k.glow(m.accent, 2.4), [0.888, 0, 0.012], g));
  k.mesh(new THREE.BoxGeometry(0.016, 0.42, 0.016), k.glow(m.accent, 1, 0.4), [0.88, 0, 0.012], g);

  const engines = [];
  for (const side of [1, -1]) {
    // A blade wing, laid out to port and mirrored: smoked inner panel, bright honed leading edge, a lit groove between.
    const wing = new THREE.Group();
    wing.rotation.x = side * 0.18;
    wing.scale.y = side;
    g.add(wing);
    const front = (y: number) => 0.4 - (y - 0.3) * 1.139,
      back = (y: number) => -0.3 - (y - 0.28) * 0.417;
    k.mesh(
      k.slab(
        k.outline([
          [0.42, 0.25],
          [-0.42, 1.02],
          [-0.6, 1.0],
          [-0.3, 0.2],
        ]),
        0.034,
        0.016,
        3,
      ),
      smoke,
      [0, 0, 0],
      wing,
    );
    plate(
      k,
      wing,
      [
        [front(0.3) + 0.03, 0.3],
        [front(1.0) + 0.02, 1.0],
        [front(1.0) - 0.05, 1.0],
        [front(0.36) - 0.11, 0.36],
      ],
      0.034,
      0.022,
      C,
      { mirror: false },
    );
    // Three armour scales behind the edge, stepping out along the wing.
    for (const [y0, y1] of [
      [0.4, 0.54],
      [0.59, 0.73],
      [0.78, 0.92],
    ]) {
      plate(
        k,
        wing,
        [
          [front(y0) - 0.2, y0],
          [front(y1) - 0.17, y1],
          [back(y1) + 0.03, y1],
          [back(y0) + 0.03, y0],
        ],
        0.036,
        0.016,
        C,
        { mirror: false },
      );
    }
    const groove = k.mesh(new THREE.BoxGeometry(0.76, 0.014, 0.012), red, [front(0.68) - 0.135, 0.68, 0.034], wing);
    groove.rotation.z = -Math.atan2(1, 1.139) - 0.035;
    // Wing root: a fairing over the hinge.
    k.mesh(
      k.lathe(
        [
          [-0.34, 0],
          [-0.3, 0.035],
          [-0.1, 0.058],
          [0.14, 0.05],
          [0.26, 0],
        ],
        20,
      ),
      C,
      [0, 0.36, 0.01],
      wing,
    );
    collar(k, wing, [-0.1, 0.36, 0.01], 0.059, 0.025, smoke);
    // Gun: a pod slung under the blade, its barrel reaching past the leading
    // edge (which crosses y = 0.6 at x = 0.06).
    k.mesh(k.rbox(0.28, 0.08, 0.07, 0.02), C, [-0.02, 0.6, -0.045], wing);
    k.mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.34, 14).rotateZ(-PI / 2), black, [0.27, 0.6, -0.045], wing);
    row(k, wing, [0.15, 0.6, -0.045], [0.27, 0.6, -0.045], 4, [0.014, 0.056, 0.056], metal);
    collar(k, wing, [0.43, 0.6, -0.045], 0.025, 0.035, metal);
    // The wingtip: a spike running aft.
    k.mesh(
      k.lathe(
        [
          [-0.72, 0],
          [-0.6, 0.018],
          [-0.46, 0.026],
          [-0.36, 0],
        ],
        14,
      ),
      C,
      [0, 1.01, 0],
      wing,
    );
    engines.push(k.nozzle(g, -0.69, side * 0.11, 0, 0.07, 0.08));
  }
  // A keel fin between the exhausts.
  k.mesh(k.rbox(0.16, 0.03, 0.07, 0.01), smoke, [-0.69, 0, 0.03], g);
  return {
    group: g,
    engines,
    update(t) {
      eye.position.y = 0.17 * wave(t, 2.2);
    },
  };
};
