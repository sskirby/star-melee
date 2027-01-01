// Slim interceptor: a needle fuselage with a dark sensor nose, a framed
// canopy and a repair robot's dome behind it, and an open bay of machinery
// aft; swept wings with blue squadron bands, each carrying an engine nacelle
// with a turbine in its intake and a long stepped cannon at the tip.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { canopy, collar, pipe, plate, row, steel, vent } from '../parts.ts';
import { wrap } from '../shapes.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const dart: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color);
  const H = k.hull(paint.clone().multiplyScalar(0.9), { metalness: 0.35 });
  const grey = k.hull(paint.clone().multiplyScalar(0.45));
  const A = k.hull(m.accent, { metalness: 0.3, plating: 'sleek' });
  const metal = steel(k),
    pale = steel(k, '#8d95a1'),
    black = k.dark({ color: '#14171b' });
  // Fuselage, its sensor nose and probe.
  const body: [number, number][] = [
    [-0.86, 0],
    [-0.86, 0.09],
    [-0.84, 0.115],
    [-0.65, 0.145],
    [-0.45, 0.16],
    [-0.15, 0.152],
    [0.15, 0.13],
    [0.5, 0.085],
    [0.8, 0.05],
  ];
  const flat: [number, number] = [0, 0.75];
  k.mesh(k.lathe(body, 32), H, [0, 0, 0], g).scale.z = flat[1];
  k.mesh(
    k.lathe(
      [
        [0.8, 0.05],
        [0.9, 0.036],
        [1.0, 0.016],
        [1.03, 0],
      ],
      24,
    ),
    grey,
    [0, 0, 0],
    g,
  ).scale.z = flat[1];
  k.mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.1, 6).rotateZ(PI / 2), pale, [1.06, 0, 0], g);
  collar(k, g, [0.79, 0, 0], 0.053, 0.03, A, flat[1]);
  wrap(k, g, body, flat, [0.45, 0.76], 0, 0.75, A, 0.005);
  for (const x of [0.66, 0.56]) wrap(k, g, body, flat, [x - 0.025, x + 0.025], 1.15, 0.7, A, 0.005);
  canopy(k, g, [0.22, 0, 0.065], [0.19, 0.078, 0.075], grey, 3);
  // The robot in its socket: a collar, a blue-banded dome and one eye.
  k.mesh(
    k.disc(
      [
        [0.058, 0],
        [0.058, 0.02],
        [0.046, 0.024],
        [0.046, 0],
      ],
      28,
    ),
    metal,
    [-0.05, 0, 0.1],
    g,
  );
  k.mesh(new THREE.SphereGeometry(0.044, 24, 10, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2), pale, [-0.05, 0, 0.117], g);
  k.mesh(new THREE.TorusGeometry(0.037, 0.006, 6, 28), A, [-0.05, 0, 0.142], g);
  k.mesh(new THREE.SphereGeometry(0.009, 10, 8), black, [-0.012, 0, 0.142], g);
  // Machinery bay down the back: tanks and boxes in a dark well, pipes over it, a vent at the end.
  wrap(k, g, body, flat, [-0.62, -0.14], 0, 1.0, black, 0.003);
  k.greebles(g, 12, [-0.54, -0.2], [0.012, 0.045], 0.108, 0.036, { material: grey });
  for (const y of [0.066, -0.066])
    pipe(
      k,
      g,
      [
        [-0.14, y, 0.108],
        [-0.25, y, 0.12],
        [-0.5, y, 0.122],
        [-0.63, y, 0.104],
      ],
      0.008,
      pale,
    );
  vent(k, g, [-0.68, 0, 0.108], 0.09, 0.12, 5).rotation.y = -0.1;
  wrap(k, g, body, flat, [-0.6, -0.2], 1.2, 0.55, H);
  wrap(k, g, body, flat, [-0.1, 0.05], 1.15, 0.5, A, 0.006);
  // The tail plate: a dark bulkhead with a ring of louvres.
  k.mesh(
    k.lathe(
      [
        [-0.885, 0],
        [-0.885, 0.06],
        [-0.86, 0.075],
      ],
      24,
    ),
    black,
    [0, 0, 0],
    g,
  ).scale.z = flat[1];
  row(k, g, [-0.885, -0.04, 0], [-0.885, 0.04, 0], 5, [0.014, 0.008, 0.07], metal);

  const engines = [];
  for (const side of [1, -1]) {
    // Everything on a wing is laid out to port and mirrored to starboard.
    const wing = new THREE.Group();
    wing.rotation.x = side * 0.12;
    wing.scale.y = side;
    g.add(wing);
    k.mesh(
      k.slab(
        k.outline([
          [0.0, 0.08],
          [-0.5, 0.85],
          [-0.68, 0.85],
          [-0.6, 0.08],
        ]),
        0.035,
        0.012,
      ),
      H,
      [0, 0, 0],
      wing,
    );
    // The strake that blends the wing into the fuselage.
    plate(
      k,
      wing,
      [
        [0.2, 0.09],
        [-0.02, 0.24],
        [-0.14, 0.24],
        [-0.14, 0.09],
      ],
      0.012,
      0.03,
      H,
      { mirror: false },
    );
    // Squadron bands, an armour panel between nacelle and bands, and a control surface along the trailing edge.
    plate(
      k,
      wing,
      [
        [-0.355, 0.6],
        [-0.407, 0.68],
        [-0.655, 0.68],
        [-0.647, 0.6],
      ],
      0.031,
      0.012,
      A,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.427, 0.71],
        [-0.44, 0.73],
        [-0.66, 0.73],
        [-0.657, 0.71],
      ],
      0.031,
      0.012,
      A,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.27, 0.455],
        [-0.335, 0.56],
        [-0.52, 0.56],
        [-0.52, 0.455],
      ],
      0.03,
      0.012,
      grey,
      { mirror: false },
    );
    plate(
      k,
      wing,
      [
        [-0.545, 0.455],
        [-0.545, 0.56],
        [-0.635, 0.56],
        [-0.625, 0.455],
      ],
      0.03,
      0.012,
      H,
      { mirror: false },
    );
    row(k, wing, [-0.35, 0.507, 0.044], [-0.49, 0.507, 0.044], 6, [0.012, 0.075, 0.008], metal);
    // Fuel lines and a louvred heat sink between fuselage and nacelle.
    vent(k, wing, [-0.44, 0.205, 0.032], 0.2, 0.07, 8);
    pipe(
      k,
      wing,
      [
        [-0.17, 0.14, 0.05],
        [-0.22, 0.2, 0.042],
        [-0.26, 0.27, 0.05],
      ],
      0.009,
      pale,
    );
    pipe(
      k,
      wing,
      [
        [-0.21, 0.13, 0.05],
        [-0.26, 0.19, 0.042],
        [-0.3, 0.27, 0.05],
      ],
      0.009,
      pale,
    );

    // Nacelle: an open intake with a turbine inside, a blue lip, cooling fins aft and a bell.
    const y = 0.34;
    k.mesh(
      k.lathe(
        [
          [-0.82, 0],
          [-0.82, 0.07],
          [-0.77, 0.088],
          [-0.45, 0.099],
          [-0.2, 0.1],
          [-0.1, 0.09],
          [-0.08, 0.08],
          [-0.1, 0.072],
          [-0.18, 0.068],
        ],
        28,
      ),
      H,
      [0, y, 0.012],
      wing,
    );
    collar(k, wing, [-0.125, y, 0.012], 0.096, 0.045, A);
    collar(k, wing, [-0.42, y, 0.012], 0.101, 0.03, grey);
    collar(k, wing, [-0.77, y, 0.012], 0.09, 0.02, metal);
    k.mesh(new THREE.CircleGeometry(0.07, 24).rotateY(PI / 2), black, [-0.17, y, 0.012], wing);
    k.mesh(
      k.lathe(
        [
          [-0.17, 0.028],
          [-0.12, 0.018],
          [-0.1, 0],
        ],
        16,
      ),
      pale,
      [0, y, 0.012],
      wing,
    );
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * FULL_TURN,
        blade = k.mesh(new THREE.BoxGeometry(0.006, 0.02, 0.05).translate(0, 0, 0.042), pale, [-0.145, y, 0.012], wing);
      blade.rotation.x = a;
      const fin = k.mesh(
        new THREE.BoxGeometry(0.22, 0.008, 0.02).translate(0, 0, 0.096),
        metal,
        [-0.6, y, 0.012],
        wing,
      );
      fin.rotation.x = a;
    }
    // A red-tipped ejector stripe down the top of the casing, and a service panel.
    k.mesh(k.rbox(0.16, 0.045, 0.02, 0.006), grey, [-0.28, y, 0.11], wing);
    row(k, wing, [-0.23, y, 0.121], [-0.33, y, 0.121], 5, [0.01, 0.035, 0.008], pale);
    engines.push(k.nozzle(wing, -0.82, y, 0.012, 0.065, 0.08));

    // Cannon: a breech fairing on the wingtip, a jacket with cooling rings, a thin barrel, a flash cup.
    const cy = 0.86;
    k.mesh(
      k.lathe(
        [
          [-0.74, 0],
          [-0.72, 0.03],
          [-0.66, 0.046],
          [-0.42, 0.046],
          [-0.34, 0.03],
          [-0.34, 0],
        ],
        20,
      ),
      H,
      [0, cy, 0],
      wing,
    );
    collar(k, wing, [-0.45, cy, 0], 0.047, 0.03, A);
    collar(k, wing, [-0.64, cy, 0], 0.047, 0.018, grey);
    k.mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.36, 14).rotateZ(-PI / 2), metal, [-0.17, cy, 0], wing);
    row(k, wing, [-0.28, cy, 0], [-0.04, cy, 0], 7, [0.012, 0.058, 0.058], black);
    k.mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.4, 10).rotateZ(-PI / 2), pale, [0.2, cy, 0], wing);
    collar(k, wing, [0.1, cy, 0], 0.02, 0.03, metal);
    k.mesh(
      k.lathe(
        [
          [0.36, 0.014],
          [0.38, 0.032],
          [0.4, 0.036],
          [0.4, 0.028],
          [0.385, 0.012],
        ],
        18,
      ),
      metal,
      [0, cy, 0],
      wing,
    );
    k.mesh(new THREE.SphereGeometry(0.014, 10, 8), k.glow('#ff5040', 1.6), [0.41, cy, 0], wing);
    k.navLight(wing, [-0.74, cy, 0.02], NAV(side), side > 0 ? 0 : 0.5);
  }
  // Nacelles tilt with their wings; the flames follow closely enough.
  return {
    group: g,
    engines: engines.map(([x, y, , r], i) => [x, (i ? -1 : 1) * y * Math.cos(0.12), y * Math.sin(0.12) + 0.012, r]),
  };
};
