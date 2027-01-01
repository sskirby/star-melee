// Asgard-style warship: a broad grey hammerhead of stepped, chamfered armour
// with lines of blue light in its seams and runes cut in its shoulders. Two
// long prongs reach forward and hold the beam emitter in a cradle of rings, and
// a dome of lit panels sits on its back.

import * as THREE from 'three';
import { V3, PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { blocks, pipe, plate, row, steel, vent } from '../parts.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const asgard: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color);
  const clean = { plating: 'sleek', roughness: 0.55, metalness: 0.5 } as const;
  const H = k.hull(paint, clean);
  const D = k.hull(paint.clone().multiplyScalar(0.45), clean);
  const metal = steel(k),
    black = k.dark({ color: '#1a1e24' });
  const seam = k.glow(m.accent, 0.95),
    panel = k.glow(m.accent, 0.75, 0.9);

  // Main hull: a thick slab with a dark waist round its edge, so it reads as two shells clamped over the works.
  const half: [number, number][] = [
    [0.45, 0],
    [0.45, 0.2],
    [0.2, 0.6],
    [-0.55, 0.68],
    [-0.88, 0.44],
    [-0.93, 0],
  ];
  const inset = (d: number) =>
    half.map(([x, y]): [number, number] => [x - Math.sign(x) * d, Math.max(0, y - (y ? d : 0))]);
  k.mesh(k.slab(k.mirrored(half), 0.05, 0.035), H, [0, 0, 0.055], g);
  k.mesh(k.slab(k.mirrored(half), 0.05, 0.035), H, [0, 0, -0.075], g);
  k.mesh(k.slab(k.mirrored(inset(0.02)), 0.06, 0), black, [0, 0, -0.01], g);
  // Second deck, dark, and a third in its middle for the dome to stand on.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.27, 0],
        [0.27, 0.15],
        [0.08, 0.41],
        [-0.6, 0.45],
        [-0.76, 0.25],
        [-0.76, 0],
      ]),
      0.04,
      0.02,
    ),
    D,
    [0, 0, 0.13],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.16, 0],
        [0.12, 0.17],
        [-0.05, 0.36],
        [-0.54, 0.38],
        [-0.68, 0.2],
        [-0.68, 0],
      ]),
      0.02,
      0.012,
    ),
    H,
    [0, 0, 0.17],
    g,
  );
  // Shoulder armour: big facets that leave channels between them, with light at the bottom.
  plate(
    k,
    g,
    [
      [0.36, 0.25],
      [0.18, 0.54],
      [-0.12, 0.57],
      [-0.12, 0.45],
      [0.11, 0.44],
    ],
    0.12,
    0.028,
    H,
  );
  plate(
    k,
    g,
    [
      [-0.155, 0.48],
      [-0.155, 0.572],
      [-0.5, 0.605],
      [-0.5, 0.485],
    ],
    0.12,
    0.028,
    H,
  );
  plate(
    k,
    g,
    [
      [-0.54, 0.49],
      [-0.54, 0.6],
      [-0.8, 0.42],
      [-0.78, 0.31],
      [-0.64, 0.46],
    ],
    0.12,
    0.028,
    H,
  );
  for (const side of [1, -1]) {
    for (const [x, y, l, turn] of [
      [-0.137, 0.53, 0.12, PI / 2],
      [-0.52, 0.545, 0.12, PI / 2],
    ])
      k.mesh(new THREE.BoxGeometry(l, 0.008, 0.008), seam, [x, side * y, 0.115], g).rotation.z = turn;
    // Light in the waist, seen from the side and past the edge.
    for (const [x0, y0, x1, y1] of [
      [0.43, 0.2, 0.2, 0.575],
      [0.18, 0.585, -0.53, 0.655],
      [-0.56, 0.65, -0.85, 0.435],
    ]) {
      const l = Math.hypot(x1 - x0, y1 - y0) * 0.86;
      k.mesh(
        new THREE.BoxGeometry(l, 0.01, 0.012),
        seam,
        [(x0 + x1) / 2, (side * (y0 + y1)) / 2, -0.01],
        g,
      ).rotation.z = side * Math.atan2(y1 - y0, x1 - x0);
    }
    // Runes cut in the shoulders: strokes of dark metal, [x, y, length, lean] each.
    const runes = [
      [
        [0, 0, 0.07, 0],
        [0.012, 0.016, 0.035, 0.7],
      ],
      [
        [-0.012, 0, 0.07, 0],
        [0.012, 0, 0.07, 0],
        [0, 0, 0.034, 0.8],
      ],
      [
        [0, 0, 0.07, 0],
        [0, 0.015, 0.045, 0.8],
        [0, 0.015, 0.045, -0.8],
      ],
      [
        [-0.01, 0, 0.05, 0.5],
        [0.01, 0, 0.05, 0.5],
      ],
    ];
    runes.forEach((rune, i) => {
      for (const [x, y, l, lean] of rune)
        k.mesh(
          new THREE.BoxGeometry(0.008, l, 0.006),
          black,
          [-0.22 - i * 0.075 + x, side * (0.537 + y), 0.146],
          g,
        ).rotation.z = side * lean + 0.03 * side;
    });

    // Prong: a chamfered blade in two layers, a rail of light down its inner face, ribs across, windows outside.
    k.mesh(
      k.slab(
        k.outline([
          [1.19, 0.21],
          [0.95, 0.3],
          [0.3, 0.42],
          [0.25, 0.22],
        ]),
        0.07,
        0.025,
      ),
      H,
      [0, 0, 0],
      g,
    ).scale.y = side;
    plate(
      k,
      g,
      [
        [1.0, 0.23],
        [0.9, 0.265],
        [0.44, 0.35],
        [0.42, 0.25],
      ].map(([x, y]): [number, number] => [x, side * y]),
      0.06,
      0.024,
      D,
      false,
    );
    plate(
      k,
      g,
      [
        [0.8, 0.245],
        [0.72, 0.272],
        [0.5, 0.315],
        [0.49, 0.265],
      ].map(([x, y]): [number, number] => [x, side * y]),
      0.084,
      0.016,
      H,
      false,
    );
    k.mesh(new THREE.BoxGeometry(0.62, 0.012, 0.012), seam, [0.76, side * 0.187, 0.015], g);
    for (let i = 0; i < 9; i++)
      k.mesh(new THREE.BoxGeometry(0.022, 0.022, 0.07), metal, [0.48 + i * 0.07, side * 0.188, 0], g);
    for (let i = 0; i < 16; i++)
      if (k.rng() < 0.8)
        k.mesh(
          new THREE.BoxGeometry(0.012, 0.007, 0.007),
          seam,
          [lerp(0.38, 0.92, i / 15), side * (lerp(0.407, 0.306, i / 15) + 0.022), 0.012],
          g,
        ).rotation.z = -side * 0.18;
    // The arm that holds the cradle, and the conduit that feeds it.
    k.mesh(k.rbox(0.06, 0.075, 0.035, 0.01), D, [0.75, side * 0.18, 0.02], g);
    pipe(
      k,
      g,
      [
        [0.44, side * 0.1, 0.05],
        [0.53, side * 0.15, 0.06],
        [0.64, side * 0.17, 0.055],
        [0.73, side * 0.17, 0.045],
      ],
      0.01,
    );
    // Broad side sponsons with cooling louvres.
    k.mesh(k.rbox(0.42, 0.06, 0.09, 0.016), D, [-0.19, side * 0.635, -0.01], g).rotation.z = -side * 0.093;
    row(
      k,
      g,
      [-0.35, side * 0.668, -0.01],
      [-0.03, side * 0.638, -0.01],
      12,
      [0.012, 0.03, 0.06],
      metal,
      -side * 0.093,
    );
    vent(k, g, [0.0, side * 0.29, 0.195], 0.12, 0.07, 6, -side * 0.6);
    k.navLight(g, [-0.72, side * 0.585, 0.08], NAV(side), side > 0 ? 0 : 0.5);
  }

  // The emitter: a ball of light in a ring, slung in a half hoop, with four lenses closing on it.
  const light = k.live(k.glow(m.accent, 1.5));
  k.mesh(new THREE.SphereGeometry(0.082, 32, 20), light, [0.75, 0, 0.02], g);
  k.mesh(
    k.disc(
      [
        [0.118, -0.018],
        [0.145, -0.018],
        [0.15, 0],
        [0.145, 0.018],
        [0.118, 0.018],
        [0.112, 0],
        [0.118, -0.018],
      ],
      64,
    ),
    metal,
    [0.75, 0, 0.02],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.125, 0.009, 10, 40, PI).rotateX(-PI / 2), metal, [0.75, 0, 0.02], g);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * FULL_TURN;
    if (i % 6)
      k.mesh(
        new THREE.BoxGeometry(0.02, 0.006, 0.012),
        black,
        [0.75 + Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0.036],
        g,
      ).rotation.z = a;
    else
      k.mesh(
        k.lathe(
          [
            [-0.045, 0.012],
            [-0.03, 0.022],
            [0.02, 0.026],
            [0.02, 0],
          ],
          16,
        ),
        D,
        [0.75 + Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0.02],
        g,
      ).rotation.z = a;
  }
  // The yard between the prongs' roots: capacitors and a channel out to the emitter.
  k.mesh(k.rbox(0.24, 0.13, 0.06, 0.015), D, [0.51, 0, 0.0], g);
  row(k, g, [0.46, 0, 0.034], [0.6, 0, 0.034], 5, [0.014, 0.12, 0.022], metal);
  k.mesh(new THREE.BoxGeometry(0.2, 0.012, 0.01), seam, [0.51, 0, 0.034], g);
  for (const x of [0.33, 0.39]) k.mesh(k.rbox(0.035, 0.3, 0.035, 0.012), D, [x, 0, 0.125], g);

  // The dome: ribs and hoops with panes between them, most of them lit.
  const [cx, a0, b0, h0] = [-0.29, 0.3, 0.245, 0.15],
    z0 = 0.19;
  const on = (u: number, a: number, s = 1) =>
    V3(cx + Math.cos(a) * Math.cos(u) * a0 * s, Math.sin(a) * Math.cos(u) * b0 * s, z0 + Math.sin(u) * h0 * s);
  k.mesh(
    k
      .disc(
        [
          [1.1, -0.01],
          [1.1, 0.012],
          [1.04, 0.02],
          [0.98, 0.02],
        ],
        72,
      )
      .scale(a0, b0, 1),
    metal,
    [cx, 0, z0],
    g,
  );
  k.mesh(
    new THREE.SphereGeometry(1, 64, 20, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2).scale(a0, b0, h0),
    D,
    [cx, 0, z0],
    g,
  );
  const sectors = 24,
    tiers = [0.16, 0.42, 0.68, 0.94, 1.2];
  for (let i = 0; i < sectors; i++) {
    const a = (i / sectors) * FULL_TURN,
      next = ((i + 1) / sectors) * FULL_TURN;
    k.mesh(
      k.taperTube(
        [0, 0.33, 0.66, 0.99, 1.25].map((u) => on(u, a, 1.01)),
        0.0055,
        0.0035,
        14,
        6,
      ),
      metal,
      [0, 0, 0],
      g,
    );
    for (let j = 0; j < tiers.length - 1; j++) {
      if (k.rng() > 0.62 - j * 0.07) continue;
      const lo = tiers[j] + 0.045,
        hi = tiers[j + 1] - 0.045,
        l = lerp(a, next, 0.16),
        r = lerp(a, next, 0.84);
      const pane = new THREE.BufferGeometry().setFromPoints([
        on(lo, l, 1.012),
        on(lo, r, 1.012),
        on(hi, r, 1.012),
        on(lo, l, 1.012),
        on(hi, r, 1.012),
        on(hi, l, 1.012),
      ]);
      pane.computeVertexNormals();
      pane.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(12), 2));
      k.mesh(pane, panel, [0, 0, 0], g);
    }
  }
  for (const u of tiers)
    k.mesh(
      new THREE.TorusGeometry(1, 0.012, 6, 72).scale(a0 * Math.cos(u) * 1.01, b0 * Math.cos(u) * 1.01, 0.3),
      metal,
      [cx, 0, z0 + Math.sin(u) * h0 * 1.01],
      g,
    );
  k.mesh(
    k.disc(
      [
        [0.075, 0],
        [0.07, 0.014],
        [0.03, 0.02],
        [0.02, 0.034],
        [0, 0.036],
      ],
      32,
    ),
    H,
    [cx, 0, z0 + h0 * 0.95],
    g,
  );

  // The stern: machinery packed round the back of the dome, and a vented housing for each engine.
  blocks(
    k,
    g,
    [
      [-0.38, 0.27],
      [-0.38, 0.35],
      [-0.53, 0.36],
      [-0.65, 0.21],
      [-0.65, 0.05],
      [-0.625, 0.05],
      [-0.55, 0.19],
    ],
    0.19,
    { cell: 0.034, height: 0.05, fill: 0.95, lit: 0.2, material: D },
  );
  const engines = [];
  for (const y of [0.3, 0, -0.3]) {
    k.mesh(
      k.slab(
        k.mirrored([
          [0.13, 0],
          [0.1, 0.07],
          [0.02, 0.105],
          [-0.1, 0.105],
          [-0.13, 0.085],
          [-0.13, 0],
        ]),
        0.17,
        0.02,
      ),
      D,
      [-0.86, y, -0.01],
      g,
    );
    vent(k, g, [-0.86, y, 0.1], 0.12, 0.11, 5);
    engines.push(k.nozzle(g, -0.98, y, 0, 0.1, 0.11));
  }
  return {
    group: g,
    engines,
    update(t) {
      light.opacity = 0.7 + 0.25 * wave(t, 3);
    },
  };
};
