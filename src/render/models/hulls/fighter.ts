// Heavy-frame fighter: a cockpit body with a framed canopy and exposed
// machinery behind it, and four trussed arms in an X, each ending in an
// engine pod with steering jets, so it can flip and thrust any way.

import * as THREE from 'three';
import { PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { canopy, collar, hatch, jets, pipe, plate, row, steel, vent } from '../parts.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const fighter: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const H = k.hull(m.color);
  const grey = k.hull(new THREE.Color(m.color).multiplyScalar(0.55));
  const A = k.hull(m.accent, { metalness: 0.35 });
  const metal = steel(k),
    black = k.dark({ color: '#15181c' });
  // Body: a chined fuselage tapering to the nose, armour over its shoulders, a dark sensor tip.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.5, 0],
        [0.48, 0.1],
        [0.2, 0.15],
        [-0.42, 0.15],
        [-0.52, 0.1],
        [-0.52, 0],
      ]),
      0.15,
      0.03,
    ),
    H,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.lathe(
      [
        [0.36, 0.14],
        [0.55, 0.12],
        [0.72, 0.078],
        [0.84, 0.04],
      ],
      28,
    ),
    H,
    [0, 0, 0],
    g,
  ).scale.z = 0.75;
  k.mesh(
    k.lathe(
      [
        [0.84, 0.041],
        [0.9, 0.022],
        [0.93, 0],
      ],
      20,
    ),
    black,
    [0, 0, 0],
    g,
  ).scale.z = 0.75;
  k.mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.12, 6).rotateZ(PI / 2), metal, [0.98, 0, 0], g);
  collar(k, g, [0.7, 0, 0], 0.085, 0.022, A, 0.75);
  canopy(k, g, [0.4, 0, 0.075], [0.19, 0.082, 0.075], grey, 3);
  plate(
    k,
    g,
    [
      [0.2, 0.05],
      [0.18, 0.15],
      [-0.05, 0.155],
      [-0.05, 0.05],
    ],
    0.108,
    0.02,
    H,
  );
  plate(
    k,
    g,
    [
      [0.16, 0.085],
      [0.15, 0.13],
      [-0.02, 0.13],
      [-0.02, 0.085],
    ],
    0.122,
    0.012,
    A,
  );
  // The back: an open bay of machinery with pipes over it, a vent, an access hatch, a red spine.
  k.mesh(new THREE.BoxGeometry(0.34, 0.2, 0.02), black, [-0.24, 0, 0.1], g);
  k.greebles(g, 16, [-0.38, -0.1], [0.03, 0.085], 0.108, 0.035, true, grey);
  k.mesh(k.rbox(0.4, 0.035, 0.05, 0.01), A, [-0.22, 0, 0.12], g);
  for (const y of [0.06, -0.06])
    pipe(
      k,
      g,
      [
        [-0.06, y, 0.13],
        [-0.18, y * 1.25, 0.14],
        [-0.34, y * 1.2, 0.135],
        [-0.44, y, 0.1],
      ],
      0.008,
    );
  vent(k, g, [-0.47, 0, 0.11], 0.07, 0.14, 4);
  hatch(k, g, [0.13, 0, 0.11], 0.028, grey);
  const engines = [];
  for (const sy of [1, -1]) {
    for (const sz of [1, -1]) {
      // Arm from the hub out to the pod: a plated beam with a truss of ribs, a stripe and a fuel line along it.
      const arm = new THREE.Group();
      arm.position.set(-0.25, sy * 0.4, sz * 0.12);
      arm.rotation.x = sy * sz * 0.38;
      g.add(arm);
      k.mesh(k.rbox(0.18, 0.7, 0.05, 0.018), H, [0, 0, 0], arm);
      if (sz > 0) {
        k.mesh(k.rbox(0.06, 0.5, 0.02, 0.006), grey, [0.02, 0, 0.026], arm);
        row(k, arm, [0.02, -0.22, 0.036], [0.02, 0.22, 0.036], 10, [0.075, 0.014, 0.012], metal);
        k.mesh(new THREE.BoxGeometry(0.03, 0.56, 0.012), A, [-0.055, 0, 0.026], arm);
        pipe(
          k,
          arm,
          [
            [0.075, -0.26, 0.026],
            [0.075, 0, 0.032],
            [0.075, 0.26, 0.026],
          ],
          0.007,
        );
        jets(k, arm, [0.1, sy * 0.2, 0], 0.045, sy);
      }
      // Engine pod: a banded casing with an intake lip, a painted band, cooling fins and a bell.
      const py = sy * 0.72,
        pz = sz * 0.25;
      k.mesh(
        k.lathe(
          [
            [-0.72, 0],
            [-0.72, 0.075],
            [-0.68, 0.09],
            [-0.5, 0.1],
            [-0.3, 0.1],
            [-0.12, 0.082],
            [-0.06, 0.066],
            [-0.09, 0.055],
            [-0.16, 0.05],
          ],
          28,
        ),
        H,
        [0, py, pz],
        g,
      );
      k.mesh(
        k.lathe(
          [
            [-0.15, 0.05],
            [-0.1, 0.035],
            [-0.02, 0],
          ],
          20,
        ),
        black,
        [0, py, pz],
        g,
      );
      collar(k, g, [-0.2, py, pz], 0.095, 0.05, A);
      collar(k, g, [-0.46, py, pz], 0.101, 0.018, grey);
      collar(k, g, [-0.62, py, pz], 0.096, 0.014, metal);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * FULL_TURN;
        k.mesh(
          new THREE.BoxGeometry(0.12, 0.008, 0.022),
          metal,
          [-0.54, py + Math.sin(a) * 0.1, pz + Math.cos(a) * 0.1],
          g,
        ).rotation.x = -a;
      }
      jets(k, g, [-0.33, py + sy * 0.1, pz], 0.05, sy);
      engines.push(k.nozzle(g, -0.72, py, pz, 0.075, 0.1));
    }
    // Between the two pods of a side, a strut.
    k.mesh(k.rbox(0.1, 0.02, 0.4, 0.008), grey, [-0.42, sy * 0.72, 0], g);
    // Gun mount on the body's lower flank: a breech, a cooling jacket and a flash hider.
    k.mesh(k.rbox(0.3, 0.08, 0.08, 0.02), A, [0.25, sy * 0.18, -0.05], g);
    k.mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.2, 12).rotateZ(PI / 2), metal, [0.48, sy * 0.18, -0.05], g);
    row(k, g, [0.41, sy * 0.18, -0.05], [0.56, sy * 0.18, -0.05], 6, [0.01, 0.06, 0.06], black);
    k.mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.28, 10).rotateZ(PI / 2), black, [0.68, sy * 0.18, -0.05], g);
    k.mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.06, 10).rotateZ(PI / 2), metal, [0.8, sy * 0.18, -0.05], g);
    k.navLight(g, [-0.1, sy * 0.83, 0.25], NAV(sy), sy > 0 ? 0 : 0.5);
  }
  return { group: g, engines };
};
