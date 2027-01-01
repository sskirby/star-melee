// Tiny line fighter, stamped out by the thousand: a round cockpit pod with a
// faceted window and a yellow-ringed top hatch, held on two braced pylons
// between claw-shaped wings of dark solar cells in a steel frame.

import * as THREE from 'three';
import { PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar, pipe, row, steel } from '../parts.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const swarm: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color);
  const H = k.hull(paint.clone().multiplyScalar(1.15), { metalness: 0.35 });
  const shade = k.hull(paint.clone().multiplyScalar(0.6));
  const frame = k.plain(paint.clone().multiplyScalar(1.05), { roughness: 0.6, metalness: 0.5 });
  const yellow = k.plain(m.accent, { roughness: 0.6, metalness: 0.2 });
  const cells = k.plain('#2a3a5e', { roughness: 0.6, metalness: 0.3 });
  const metal = steel(k),
    black = k.dark({ color: '#111418' });

  // Pod: two pressed halves joined by a bolted waist, with a belt of panels above it.
  k.mesh(new THREE.SphereGeometry(0.33, 48, 28), H, [0, 0, 0], g);
  k.mesh(
    k.disc(
      [
        [0.32, -0.03],
        [0.345, -0.025],
        [0.35, 0],
        [0.345, 0.025],
        [0.32, 0.03],
      ],
      48,
    ),
    shade,
    [0, 0, 0],
    g,
  );
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * FULL_TURN,
      rib = new THREE.Group();
    rib.rotation.z = a;
    g.add(rib);
    // A meridian strap, bent over the pod from the waist to the hatch.
    if (i % 2)
      k.mesh(new THREE.TorusGeometry(0.332, 0.009, 6, 14, 0.62).rotateZ(0.12).rotateX(PI / 2), metal, [0, 0, 0], rib);
    k.mesh(new THREE.SphereGeometry(0.01, 8, 6), metal, [0.349, 0, 0], rib);
  }
  // Top hatch: a yellow squadron ring, a recessed dark well, a lid with a hinge and a slit window.
  k.mesh(new THREE.TorusGeometry(0.215, 0.022, 10, 48), yellow, [0, 0, 0.255], g);
  k.mesh(
    k.disc(
      [
        [0.2, 0],
        [0.2, 0.022],
        [0, 0.03],
      ],
      48,
    ),
    black,
    [0, 0, 0.25],
    g,
  );
  k.mesh(
    k.disc(
      [
        [0.165, 0],
        [0.16, 0.03],
        [0.13, 0.045],
        [0, 0.052],
      ],
      40,
    ),
    H,
    [0, 0, 0.262],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.095, 0.006, 6, 36), metal, [0, 0, 0.309], g);
  k.mesh(k.rbox(0.05, 0.11, 0.03, 0.008), shade, [-0.15, 0, 0.29], g);
  k.mesh(k.rbox(0.035, 0.1, 0.016, 0.006), k.glass('#101820'), [0.055, 0, 0.312], g);
  row(k, g, [-0.03, -0.05, 0.313], [-0.03, 0.05, 0.313], 4, [0.05, 0.012, 0.014], metal);
  // Window: eight panes, dark glass sunk in a heavy frame, spokes to a small ring.
  k.mesh(
    k.lathe(
      [
        [0.27, 0.2],
        [0.325, 0.19],
        [0.345, 0.168],
        [0.33, 0.155],
        [0.3, 0.155],
      ],
      8,
    ),
    shade,
    [0, 0, 0.0],
    g,
  );
  k.mesh(new THREE.CircleGeometry(0.165, 8).rotateY(PI / 2), k.glass('#101820'), [0.332, 0, 0], g);
  k.mesh(new THREE.TorusGeometry(0.06, 0.009, 6, 8).rotateY(PI / 2), metal, [0.338, 0, 0], g);
  for (let i = 0; i < 8; i++)
    k.mesh(new THREE.BoxGeometry(0.014, 0.012, 0.1).translate(0, 0, 0.11), metal, [0.338, 0, 0], g).rotation.x =
      (i / 8) * FULL_TURN;
  // Tail: an engine housing with louvres above the two exhausts.
  k.mesh(k.rbox(0.12, 0.34, 0.16, 0.03), shade, [-0.28, 0, 0], g);
  row(k, g, [-0.29, -0.12, 0.084], [-0.29, 0.12, 0.084], 7, [0.07, 0.016, 0.014], metal);

  const engines = [];
  for (const side of [1, -1]) {
    // Pylon, laid out to port and mirrored: a tapered tube with collars, braces and power lines from the wing.
    const arm = new THREE.Group();
    arm.scale.y = side;
    g.add(arm);
    k.mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.28, 20), H, [0, 0.42, 0], arm);
    for (const [y, r] of [
      [0.33, 0.1],
      [0.42, 0.086],
      [0.5, 0.075],
    ])
      k.mesh(new THREE.CylinderGeometry(r, r, 0.022, 24), shade, [0, y, 0], arm);
    for (const x of [1, -1])
      pipe(
        k,
        arm,
        [
          [x * 0.13, 0.29, 0.04],
          [x * 0.115, 0.38, 0.045],
          [x * 0.085, 0.5, 0.03],
        ],
        0.014,
        metal,
      );
    k.mesh(k.rbox(0.07, 0.2, 0.025, 0.006), shade, [0, 0.42, 0.085], arm).rotation.x = -0.13;

    // Wing: solar cells between two faces of framing, so it reads the same from below.
    const wing = new THREE.Group();
    wing.position.set(0, side * 0.5, 0);
    wing.rotation.x = -side * 0.25;
    wing.scale.y = side;
    g.add(wing);
    const edge: [number, number][] = [
      [0.15, -0.02],
      [0.62, 0.5],
      [0.5, 0.58],
      [-0.05, 0.45],
      [-0.38, 0.1],
      [-0.32, -0.02],
    ];
    k.mesh(k.slab(k.outline(edge), 0.02, 0.004, 1), cells, [0, 0, 0], wing);
    const bar = (
      [x0, y0]: [number, number],
      [x1, y1]: [number, number],
      width: number,
      height: number,
      material: THREE.Material,
    ) => {
      const b = k.mesh(
        k.rbox(Math.hypot(x1 - x0, y1 - y0) + width * 0.6, width, height, 0.008),
        material,
        [(x0 + x1) / 2, (y0 + y1) / 2, 0],
        wing,
      );
      b.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    };
    edge.forEach((p, i) => {
      bar(p, edge[(i + 1) % edge.length], i ? 0.036 : 0.05, i ? 0.06 : 0.07, i ? frame : yellow);
      if (i < 5)
        k.mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.066, 12).rotateX(PI / 2), frame, [p[0], p[1], 0], wing);
    });
    // Struts fanning out from the hub to the frame, and the seams between cells.
    const hub: [number, number] = [0, 0.09];
    for (const [x, y] of [
      [0.55, 0.53],
      [0.2, 0.505],
      [-0.05, 0.44],
      [-0.36, 0.1],
    ] as [number, number][])
      bar(hub, [x, y], 0.024, 0.05, frame);
    for (let i = 1; i < 6; i++) {
      const t = i / 6;
      bar([0.15 * t, 0.09 + 0.07 * t - 0.06 * t], [0.0 + 0.52 * t, 0.09 + 0.42 * t], 0.007, 0.032, metal);
      bar([0.52 * t, 0.09 + 0.42 * t], [-0.05 * t, 0.09 + 0.35 * t], 0.007, 0.032, metal);
      bar([-0.05 * t, 0.09 + 0.35 * t], [-0.36 * t, 0.09 + 0.01 * t], 0.007, 0.032, metal);
    }
    k.mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 6).rotateX(PI / 2), frame, [0, 0.07, 0], wing);
    k.mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.1, 20).rotateX(PI / 2), shade, [0, 0.07, 0], wing);
    k.mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.11, 6).rotateX(PI / 2), metal, [0, 0.07, 0], wing);
    // Chin guns under the window.
    k.mesh(k.rbox(0.16, 0.07, 0.07, 0.015), shade, [0.24, side * 0.17, -0.15], g);
    k.mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.2, 12).rotateZ(-PI / 2), black, [0.4, side * 0.17, -0.15], g);
    collar(k, g, [0.48, side * 0.17, -0.15], 0.024, 0.03, metal);
    engines.push(k.nozzle(g, -0.33, side * 0.1, 0, 0.06, 0.08));
  }
  return { group: g, engines };
};
