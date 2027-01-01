// Light jet: a gloss-black dart built up in tiers of circuit-etched panels and
// traced with neon: lit edges all round, seams of light between the wing
// panels, right-angled traces ending in glowing pads, a dark canopy ringed in
// light, a data disc docked behind it, and twin tail fins. The engine glow
// matches the light wall it lays.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { canopy, plate, row, steel } from '../parts.ts';
import { wave } from '../../../maths/curves.ts';

export const lightjet: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const body = new THREE.Color(m.color);
  const etched = (shade: number) =>
    k.organic('circuit', 1.3, { color: body.clone().multiplyScalar(shade), roughness: 0.45, metalness: 0.5 });
  const B = etched(1.2),
    panel = etched(2.4),
    high = etched(4.2);
  const metal = steel(k, '#3a4350'),
    black = k.dark({ color: '#07090c' });
  // All the neon is one light, flickering together.
  const neon = k.live(k.glow(m.accent, 1.15));

  // A lit strip from point to point at height z, and circuit traces with a pad at each end.
  const strip = (pts: [number, number][], z: number, width = 0.012, height = 0.01) => {
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1],
        [x1, y1] = pts[i];
      const s = k.mesh(
        new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0) + width * 0.8, width, height),
        neon,
        [(x0 + x1) / 2, (y0 + y1) / 2, z],
        g,
      );
      s.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    }
  };
  const circuit = (pts: [number, number][], z: number) => {
    strip(pts, z, 0.009, 0.008);
    for (const [x, y] of [pts[0], pts[pts.length - 1]]) {
      k.mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.01, 14).rotateX(PI / 2), neon, [x, y, z], g);
      k.mesh(new THREE.TorusGeometry(0.02, 0.004, 5, 18), metal, [x, y, z], g);
    }
  };

  // Lower hull, then a raised deck along the middle, then the spine.
  k.mesh(
    k.slab(
      k.mirrored([
        [1.1, 0],
        [0.4, 0.12],
        [-0.3, 0.6],
        [-0.6, 0.62],
        [-0.5, 0.2],
        [-0.75, 0.14],
        [-0.8, 0],
      ]),
      0.06,
      0.025,
    ),
    B,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.92, 0],
        [0.4, 0.085],
        [0.12, 0.13],
        [-0.42, 0.15],
        [-0.7, 0.1],
        [-0.74, 0],
      ]),
      0.05,
      0.018,
    ),
    panel,
    [0, 0, 0.07],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.12, 0],
        [0.08, 0.055],
        [-0.5, 0.065],
        [-0.64, 0.035],
        [-0.64, 0],
      ]),
      0.03,
      0.012,
    ),
    B,
    [0, 0, 0.12],
    g,
  );
  // Nose: armour plates stepping back from the tip, with a lit slit between them.
  plate(
    k,
    g,
    [
      [0.88, 0.006],
      [0.7, 0.028],
      [0.7, 0.006],
    ],
    0.118,
    0.012,
    high,
  );
  plate(
    k,
    g,
    [
      [0.66, 0.006],
      [0.66, 0.034],
      [0.56, 0.05],
      [0.56, 0.006],
    ],
    0.118,
    0.012,
    high,
  );
  strip(
    [
      [0.68, -0.026],
      [0.68, 0.026],
    ],
    0.115,
  );

  for (const side of [1, -1]) {
    const S = (pts: [number, number][]) => pts.map(([x, y]): [number, number] => [x, y * side]);
    // Three wing panels with light in the seams between them.
    plate(
      k,
      g,
      S([
        [0.34, 0.165],
        [0.13, 0.31],
        [-0.2, 0.31],
        [-0.2, 0.17],
      ]),
      0.058,
      0.02,
      panel,
      false,
    );
    plate(
      k,
      g,
      S([
        [-0.23, 0.18],
        [-0.23, 0.31],
        [-0.49, 0.31],
        [-0.455, 0.18],
      ]),
      0.058,
      0.02,
      high,
      false,
    );
    plate(
      k,
      g,
      S([
        [0.085, 0.34],
        [-0.27, 0.575],
        [-0.56, 0.59],
        [-0.495, 0.34],
      ]),
      0.058,
      0.02,
      panel,
      false,
    );
    strip(
      S([
        [0.1, 0.325],
        [-0.5, 0.325],
      ]),
      0.058,
      0.01,
    );
    // Circuits, and little chips with legs where they meet.
    circuit(
      S([
        [0.22, 0.2],
        [0.02, 0.2],
        [-0.05, 0.27],
        [-0.17, 0.27],
      ]),
      0.08,
    );
    circuit(
      S([
        [0.1, 0.25],
        [0.02, 0.29],
      ]),
      0.08,
    );
    circuit(
      S([
        [-0.05, 0.39],
        [-0.2, 0.39],
        [-0.3, 0.49],
        [-0.5, 0.49],
      ]),
      0.08,
    );
    circuit(
      S([
        [-0.28, 0.39],
        [-0.46, 0.39],
      ]),
      0.08,
    );
    k.mesh(k.rbox(0.1, 0.07, 0.022, 0.005), black, [-0.35, side * 0.245, 0.084], g);
    for (const y of [0.038, -0.038])
      row(k, g, [-0.31, side * 0.245 + y, 0.08], [-0.39, side * 0.245 + y, 0.08], 6, [0.006, 0.014, 0.01], metal);
    k.mesh(k.rbox(0.07, 0.07, 0.02, 0.005), black, [-0.2, side * 0.49, 0.084], g);
    // Lit edges: the wing's leading edge and tip, its trailing edge, and the tail.
    strip(
      S([
        [0.98, 0.036],
        [0.415, 0.145],
        [-0.29, 0.622],
        [-0.6, 0.643],
      ]),
      0.03,
      0.018,
      0.02,
    );
    strip(
      S([
        [-0.62, 0.62],
        [-0.53, 0.225],
        [-0.74, 0.165],
      ]),
      0.03,
      0.012,
      0.016,
    );
    // Air intakes at the wing roots: a dark scoop with a lit throat.
    k.mesh(k.rbox(0.24, 0.05, 0.06, 0.012), black, [0.04, side * 0.15, 0.085], g);
    k.mesh(new THREE.BoxGeometry(0.01, 0.034, 0.036), neon, [0.163, side * 0.15, 0.087], g);
    row(k, g, [0.0, side * 0.15, 0.118], [-0.06, side * 0.15, 0.118], 4, [0.01, 0.036, 0.008], high);
    // Tail fin, leaning out, with a lit crest.
    const fin = new THREE.Group();
    fin.position.set(-0.42, side * 0.15, 0.06);
    fin.rotation.x = PI / 2 - side * 0.5;
    g.add(fin);
    k.mesh(
      k.slab(
        k.outline([
          [0.1, 0],
          [-0.22, 0],
          [-0.34, 0.2],
          [-0.24, 0.2],
        ]),
        0.016,
        0.006,
      ),
      high,
      [0, 0, 0],
      fin,
    );
    k.mesh(new THREE.BoxGeometry(0.4, 0.012, 0.018), neon, [-0.075, 0.111, 0], fin).rotation.z = Math.atan2(0.2, -0.34);
  }

  // Dark glass canopy in a frame ringed in light.
  canopy(k, g, [0.32, 0, 0.1], [0.2, 0.07, 0.06], metal, 2, k.glass('#0a1a24'));
  k.mesh(new THREE.TorusGeometry(1, 0.05, 6, 48).scale(0.22, 0.083, 0.14), neon, [0.32, 0, 0.108], g);
  // The data disc in its dock: rings of light in a black plate.
  k.mesh(
    k.disc(
      [
        [0.086, 0],
        [0.082, 0.02],
        [0.06, 0.026],
        [0.034, 0.014],
        [0, 0.014],
      ],
      48,
    ),
    black,
    [-0.06, 0, 0.134],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.07, 0.0055, 6, 48), neon, [-0.06, 0, 0.159], g);
  k.mesh(new THREE.TorusGeometry(0.03, 0.004, 6, 32), neon, [-0.06, 0, 0.15], g);
  // Heat fins and a lit line down the spine.
  row(k, g, [-0.2, 0, 0.15], [-0.56, 0, 0.15], 10, [0.018, 0.08, 0.016], high);
  strip(
    [
      [-0.17, 0],
      [-0.6, 0],
    ],
    0.158,
    0.012,
  );

  // Engine: a dark block at the tail with a glowing exhaust ring between two jaws.
  k.mesh(k.rbox(0.14, 0.22, 0.13, 0.025), black, [-0.74, 0, 0.03], g);
  for (const side of [1, -1]) k.mesh(k.rbox(0.18, 0.035, 0.09, 0.01), high, [-0.75, side * 0.115, 0.03], g);
  k.mesh(new THREE.TorusGeometry(0.06, 0.01, 8, 32).rotateY(PI / 2), k.glow(m.engine, 1.8), [-0.815, 0, 0.03], g);
  row(k, g, [-0.7, 0, 0.098], [-0.78, 0, 0.098], 4, [0.01, 0.16, 0.01], metal);
  const engines = [[-0.82, 0, 0.03, 0.065]];
  return {
    group: g,
    engines,
    update(t) {
      neon.opacity = 0.8 + 0.15 * wave(t, 9);
    },
  };
};
