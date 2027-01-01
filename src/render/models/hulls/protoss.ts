// Protoss-style arbiter: a golden crescent of layered armour, each wing a run
// of overlapping plates split by a dark channel that carries a psionic inlay,
// over a dark underhull, with blue crystals set in gold along it and clasped
// at its tips. Down the middle a ribbed body bears a tall crest, and over it a
// crystal floats in a cradle of gold claws.

import * as THREE from 'three';
import { V2, V3, NAV, PI, line } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb, blade, paint } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { ring } from '../parts.ts';

export const protoss: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const Au = k.organic('filigree', 0.55, { color: m.color, roughness: 0.58, metalness: 0.55, vertexColors: true });
  const crys = k.plain(m.accent, {
    roughness: 0.45,
    metalness: 0.2,
    transparent: true,
    opacity: 0.88,
    emissive: m.accent,
    emissiveIntensity: 0.35,
    flatShading: true,
  });
  // Everything but the crystals is one engraved metal: antique gold, polished edges, and blue-black beneath.
  const old = new THREE.Color(0.58, 0.44, 0.32),
    polished = new THREE.Color(1.75, 1.75, 1.7),
    dark = new THREE.Color(0.1, 0.17, 0.5);

  // The dark underhull shows as a rim round the gold one and closes the notch behind the body.
  const outline: [number, number][] = [
    [0.95, 0.03],
    [0.75, 0.21],
    [0.55, 0.37],
    [0.3, 0.53],
    [0.04, 0.65],
    [-0.24, 0.72],
    [-0.5, 0.73],
    [-0.78, 0.6],
    [-0.55, 0.49],
    [-0.36, 0.36],
    [-0.48, 0.12],
    [-0.6, 0],
  ];
  k.mesh(paint(k.slab(k.mirrored(outline), 0.05, 0.03), dark), Au, [0, 0, -0.045], g);

  /** Gold trim through `points`, r thick, tapering to a point if `sharp`. */
  const trim = (
    points: THREE.Vector3[],
    r: number,
    { sharp = false, color = polished }: { sharp?: boolean; color?: THREE.Color } = {},
  ) =>
    k.mesh(
      limb(
        points,
        (u) => (sharp ? r * (1 - u) ** 0.7 + 0.001 : r),
        () => color,
        18,
        7,
      ),
      Au,
      [0, 0, 0],
      g,
    );
  /** A cut crystal in a gold setting, `long` and `wide`, turned by `turn`. */
  const jewel = ([x, y, z]: XYZ, long: number, wide: number, turn: number) => {
    const j = new THREE.Group();
    j.position.set(x, y, z);
    j.rotation.z = turn;
    j.scale.set(long, wide, wide);
    g.add(j);
    k.mesh(
      paint(
        k.disc(
          [
            [0, -0.3],
            [1.25, -0.3],
            [1.3, 0.1],
            [1.12, 0.35],
            [0.9, 0.2],
            [0, 0.2],
          ],
          8,
        ),
        polished,
      ),
      Au,
      [0, 0, 0],
      j,
    );
    k.mesh(
      k.disc(
        [
          [0, 0],
          [0.92, 0.1],
          [0.92, 0.3],
          [0.55, 0.75],
          [0, 0.85],
        ],
        8,
      ),
      crys,
      [0, 0, 0],
      j,
    );
  };

  // The wing: from the prow (u = 0) round to its tip, from the outer edge (v = 0) in to the body.
  const PLATES = 6;
  const lead = new THREE.SplineCurve(
    [
      [0.9, 0.04],
      [0.55, 0.34],
      [0.05, 0.61],
      [-0.3, 0.68],
      [-0.52, 0.69],
      [-0.75, 0.56],
    ].map(([x, y]) => V2(x, y)),
  );
  const trail = new THREE.SplineCurve(
    [
      [0.8, 0],
      [0.42, 0.06],
      [0.05, 0.14],
      [-0.22, 0.27],
      [-0.42, 0.42],
      [-0.75, 0.55],
    ].map(([x, y]) => V2(x, y)),
  );
  const layer = (u: number, v: number) => {
    // Three courses across: an outer rail, the channel, and the broad inner plates, overlapping aft.
    const phase = u * PLATES,
      tile = phase - Math.floor(phase);
    const channel = clamp01(1.6 - Math.abs(v - 0.3) / 0.0625),
      rail = clamp01((0.24 - v) / 0.03);
    return {
      tile,
      channel,
      rail,
      inlaid: clamp01(1 - Math.abs(v - 0.68) / 0.03) * (tile > 0.12 && tile < 0.8 ? 1 : 0),
    };
  };
  const wing = blade(
    lead,
    trail,
    (u, v) => {
      const { tile, channel, rail, inlaid } = layer(u, v);
      return (
        (0.075 +
          0.05 * Math.sin(u * PI) ** 0.6 +
          0.02 * (1 - rail) * (1 - tile) -
          0.045 * channel +
          0.012 * rail -
          0.012 * inlaid) *
        (1 - u ** 8 * 0.8)
      );
    },
    (u, v) => {
      const { tile, channel, rail, inlaid } = layer(u, v);
      const plate = old.clone().lerp(polished, clamp01(1 - tile * 1.15) * 0.75);
      return plate
        .lerp(polished, tile < 0.07 ? 1 : rail * 0.7)
        .lerp(dark, Math.max(channel, inlaid * 0.85, tile > 0.95 && v > 0.36 ? 0.9 : 0));
    },
    { nu: 120, nv: 36, belly: 0.5 },
  );
  const engines = [];
  for (const side of [1, -1]) {
    k.mesh(wing.top, Au, [0, 0, 0], g).scale.y = side;
    k.mesh(wing.under, Au, [0, 0, 0], g).scale.y = side;
    const on = (u: number, v: number, lift = 0) => {
      const [x, y, z] = wing.at(u, v, lift);
      return V3(x, side * y, z);
    };
    line(
      k,
      g,
      Array.from({ length: 12 }, (_, i) => on(lerp(0.06, 0.93, i / 11), 0.3, 0.003)),
      0.0055,
      m.accent,
      1.5,
    );
    // Jewels set down the inner plates, growing to the shoulder.
    [0.25, 0.42, 0.58, 0.75].forEach((u, i) => {
      const at = on(u, 0.5, 0.004),
        ahead = on(u + 0.03, 0.5);
      jewel(
        at.toArray(),
        [0.034, 0.044, 0.05, 0.036][i],
        [0.018, 0.022, 0.024, 0.018][i],
        Math.atan2(ahead.y - at.y, ahead.x - at.x),
      );
    });
    // A curved shoulder guard standing over the widest plates, edged and ribbed.
    const guard = (u: number, v: number, lift = 0): XYZ => {
      const p = on(lerp(0.36, 0.7, u), lerp(-0.03, 0.2, v), 0);
      return [p.x, p.y, 0.1 + 0.035 * Math.sin(u * PI) + 0.03 * Math.sin(v * PI) + lift];
    };
    const faces = (lift: number, { flip }: { flip: boolean }) =>
      sculpt(
        24,
        8,
        (u, v) => guard(u, side > 0 === flip ? 1 - v : v, lift),
        (u) => old.clone().lerp(polished, Math.abs(((u * 6) % 1) - 0.5) > 0.38 ? 1 : 0.25),
      );
    k.mesh(faces(0, { flip: false }), Au, [0, 0, 0], g);
    k.mesh(faces(-0.01, { flip: true }), Au, [0, 0, 0], g);
    for (const v of [0, 1])
      trim(
        Array.from({ length: 7 }, (_, i) => V3(...guard(i / 6, v))),
        0.011,
      );
    for (const u of [0, 1])
      trim(
        [0, 0.33, 0.66, 1].map((v) => V3(...guard(u, v))),
        0.011,
      );
    // Long crystal fins, held at the tips by three gold clasps.
    const fin = new THREE.Group();
    fin.position.set(-0.5, side * 0.67, 0.055);
    fin.rotation.z = side * 0.42;
    g.add(fin);
    k.mesh(
      k.lathe(
        [
          [-0.36, 0],
          [-0.1, 0.055],
          [0.12, 0.05],
          [0.3, 0],
        ],
        6,
      ),
      crys,
      [0, 0, 0],
      fin,
    ).scale.y = 0.75;
    for (const [x, r] of [
      [-0.12, 0.055],
      [0.0, 0.056],
      [0.13, 0.049],
    ])
      k.mesh(
        paint(new THREE.TorusGeometry(r, 0.011, 8, 20).rotateY(PI / 2).scale(1.6, 0.8, 1), polished),
        Au,
        [x, 0, 0],
        fin,
      );
    k.navLight(g, [-0.74, side * 0.58, 0.05], NAV(side), side > 0 ? 0 : 0.5);

    // Engines: bells under flared gold petals, on dark pods faired into the body.
    engines.push(k.nozzle(g, -0.55, side * 0.18, 0.02, 0.07, 0.1));
    k.mesh(
      paint(
        k.lathe(
          [
            [-0.57, 0.06],
            [-0.57, 0.082],
            [-0.45, 0.088],
            [-0.2, 0.05],
            [-0.1, 0],
          ],
          24,
        ),
        dark,
      ),
      Au,
      [0, side * 0.18, 0.02],
      g,
    );
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * PI,
        c = Math.cos(a),
        s = Math.sin(a),
        y = side * 0.18;
      trim(
        [
          V3(-0.26, y + c * 0.066, 0.02 + s * 0.066),
          V3(-0.44, y + c * 0.092, 0.02 + s * 0.092),
          V3(-0.56, y + c * 0.09, 0.02 + s * 0.09),
          V3(-0.66, y + c * 0.074, 0.02 + s * 0.074),
        ],
        0.015,
        { sharp: true, color: i % 2 ? old : polished },
      );
    }
  }

  // The central body: a long hull banded with ribs, dark between them, with a crest of gold down its back.
  const girth = new THREE.SplineCurve(
    [
      [0.84, 0.01],
      [0.7, 0.07],
      [0.45, 0.12],
      [0.1, 0.165],
      [-0.25, 0.17],
      [-0.48, 0.1],
      [-0.6, 0.02],
    ].map(([x, r]) => V2(x, r)),
  );
  const ribbed = (x: number) => clamp01(Math.cos(x * 48) * 3) * clamp01((0.68 - x) * 20);
  k.mesh(
    sculpt(
      140,
      28,
      (u, v) => {
        const { x, y: r } = girth.getPoint(u),
          a = (v * 2 - 0.5) * PI,
          w = Math.max(0.001, r + 0.013 * ribbed(x));
        return [x, Math.cos(a) * w, 0.05 + Math.sin(a) * w * 0.75];
      },
      (u, v) => {
        const { x } = girth.getPoint(u);
        return dark.clone().lerp(polished.clone().lerp(old, Math.abs(v - 0.5) * 2.4), x > 0.68 ? 1 : ribbed(x));
      },
    ),
    Au,
    [0, 0, 0],
    g,
  );
  for (const [x, h] of [
    [0.5, 0.05],
    [0.38, 0.06],
    [0.26, 0.07],
    [-0.3, 0.09],
    [-0.42, 0.08],
  ]) {
    const z = 0.05 + 0.75 * [0.115, 0.13, 0.145, 0.16, 0.13][[0.5, 0.38, 0.26, -0.3, -0.42].indexOf(x)];
    trim(
      [V3(x + 0.08, 0, z - 0.015), V3(x, 0, z + h * 0.5), V3(x - 0.08, 0, z + h * 0.8), V3(x - 0.17, 0, z + h)],
      0.026,
      { sharp: true },
    );
  }
  line(k, g, [V3(0.8, 0, 0.09), V3(0.7, 0, 0.118), V3(0.6, 0, 0.14)], 0.007, m.accent, 1.5);
  // Horns at the prow, either side of the beam's crystal eye.
  jewel([0.84, 0, 0.06], 0.05, 0.026, 0);
  for (const side of [1, -1])
    trim(
      [
        V3(0.66, side * 0.13, 0.08),
        V3(0.8, side * 0.12, 0.09),
        V3(0.93, side * 0.085, 0.07),
        V3(1.02, side * 0.035, 0.04),
      ],
      0.026,
      { sharp: true },
    );

  // The cradle: a stepped ring, engraved studs round it, and four claws closing over the crystal.
  k.mesh(
    paint(
      k.disc(
        [
          [0.09, 0.14],
          [0.19, 0.14],
          [0.2, 0.17],
          [0.175, 0.19],
          [0.165, 0.215],
          [0.13, 0.22],
          [0.115, 0.195],
          [0.09, 0.19],
        ],
        48,
      ),
      polished,
    ),
    Au,
    [-0.05, 0, 0],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.1, 0.007, 6, 40), k.glow(m.accent, 1.1), [-0.05, 0, 0.196], g);
  const stud = (x: number, y: number) => {
    k.mesh(paint(new THREE.SphereGeometry(0.011, 8, 6), old), Au, [-0.05 + x, y, 0.184], g);
  };
  ring(12, 0.182, stud, 0.5);
  const claw = (c: number, s: number) =>
    trim(
      [
        V3(-0.05 + c * 0.15, s * 0.15, 0.18),
        V3(-0.05 + c * 0.2, s * 0.2, 0.28),
        V3(-0.05 + c * 0.17, s * 0.17, 0.4),
        V3(-0.05 + c * 0.1, s * 0.1, 0.48),
      ],
      0.022,
      { sharp: true },
    );
  ring(4, 1, claw, 0, PI / 4);
  const crystal = k.moving(new THREE.Group());
  crystal.position.set(-0.05, 0, 0.36);
  g.add(crystal);
  k.mesh(
    k.disc(
      [
        [0, -0.24],
        [0.085, -0.09],
        [0.115, 0.02],
        [0.085, 0.12],
        [0.045, 0.2],
        [0, 0.25],
      ],
      8,
    ),
    crys,
    [0, 0, 0],
    crystal,
  );
  k.mesh(new THREE.SphereGeometry(0.05, 12, 8).scale(1, 1, 2), k.glow(m.engine, 0.9), [0, 0, 0], crystal);
  return {
    group: g,
    engines,
    update(t) {
      crystal.rotation.z = t * 0.8;
      crystal.position.z = 0.36 + 0.03 * wave(t, 2);
    },
  };
};
