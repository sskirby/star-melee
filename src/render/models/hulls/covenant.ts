// Covenant cruiser: a smooth, swollen, iridescent purple hull, pinched at the
// waist, under long overlapping shells with pale lips, with ribbed blade fins
// curving back, banded side pods, plasma turrets and rows of blue lights, and
// a glowing plasma lantern held at the bow by three hooked prongs.

import * as THREE from 'three';
import { V2, V3, PI, line } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb, blade, paint } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const covenant: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const skin = k.organic(
    'nacre',
    0.65,
    { color: m.color, roughness: 0.46, metalness: 0.5, iridescence: 0.7, iridescenceIOR: 1.4, vertexColors: true },
    THREE.MeshPhysicalMaterial,
  );
  const pale = k.plain(m.accent, { roughness: 0.5, metalness: 0.6 });
  const deep = new THREE.Color(0.42, 0.4, 0.55),
    light = new THREE.Color(1.35, 1.3, 1.45),
    rose = new THREE.Color(1.5, 0.95, 1.3);
  const lamp = k.glow(m.engine, 1.4);

  // The hull. Broad behind, pinched at the waist, swelling again to the head.
  const girth = new THREE.SplineCurve(
    [
      [1.0, 0.09],
      [0.93, 0.17],
      [0.72, 0.245],
      [0.45, 0.2],
      [0.2, 0.165],
      [0, 0.205],
      [-0.28, 0.3],
      [-0.55, 0.265],
      [-0.75, 0.16],
      [-0.86, 0.1],
    ].map(([x, r]) => V2(x, r)),
  );
  /** Half the hull's width where it is x along. */
  const width = (x: number) => {
    let a = 0,
      b = 1;
    for (let i = 0; i < 18; i++) {
      const c = (a + b) / 2;
      if (girth.getPoint(c).x > x) a = c;
      else b = c;
    }
    return girth.getPoint(a).y;
  };
  const round = (v: number) => (v * 2 - 0.5) * PI;
  k.mesh(
    sculpt(
      100,
      40,
      (u, v) => {
        const { x, y } = girth.getPoint(u),
          a = round(v);
        // A sharp fold runs down each flank, with a groove above it.
        const fold =
          0.05 * Math.exp(-((Math.sin(a) / 0.13) ** 2)) - 0.04 * Math.exp(-(((Math.sin(a) - 0.32) / 0.1) ** 2));
        return [x, Math.cos(a) * y * (1 + fold), Math.sin(a) * y * 0.5];
      },
      (_, v) => {
        const s = Math.sin(round(v));
        return deep.clone().lerp(light, clamp01(0.5 + 0.5 * s - 0.8 * Math.exp(-(((s - 0.32) / 0.09) ** 2))));
      },
    ),
    skin,
    [0, 0, 0],
    g,
  );

  /** A long shell hugging the back from x = front to x = back, `wide` to each side and `thick` at its lip, which is edged in pale metal. */
  const shell = (front: number, back: number, wide: number, thick: number) => {
    const at = (u: number, v: number): XYZ => {
      const y = 1 - v * 2,
        r = Math.sin((Math.min(1, u * 1.25) * PI) / 2) ** 0.8;
      // The lip is a point in the middle, swept forward to each side.
      const x = lerp(front, back, u) + u * 0.12 * y * y * Math.sign(front - back),
        across = y * wide * r;
      const skinZ = 0.5 * Math.sqrt(Math.max(0, width(x) ** 2 - across ** 2));
      return [
        x,
        across,
        skinZ -
          0.012 +
          (thick + 0.012) * r * (0.5 + 0.5 * u) * (1 - y ** 4) +
          0.004 * Math.cos(y * PI * 3) * u * (1 - y * y),
      ];
    };
    // Its last step turns down from the lip into the hull.
    const steps = 33;
    k.mesh(
      sculpt(
        steps,
        36,
        (u, v) => {
          if (u < 1) return at((u * steps) / (steps - 1), v);
          const [x, y, z] = at(1, v);
          return [x + 0.02, y, z - thick - 0.04];
        },
        (u, v) =>
          deep
            .clone()
            .lerp(light, clamp01(0.6 + 0.2 * Math.cos((v * 2 - 1) * PI * 3) + u * 0.4))
            .lerp(rose, clamp01(u * 1.4 - 0.5)),
      ),
      skin,
      [0, 0, 0],
      g,
    );
    k.mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(Array.from({ length: 13 }, (_, i) => V3(...at(1, i / 12)))),
        40,
        0.011,
        7,
      ),
      pale,
      [0, 0, 0],
      g,
    );
    line(
      k,
      g,
      Array.from({ length: 11 }, (_, i) => {
        const [x, y, z] = at(1, lerp(0.1, 0.9, i / 10));
        return V3(x - 0.012, y, z - 0.012);
      }),
      0.006,
      m.engine,
      1.2,
    );
  };
  shell(-0.12, -0.74, 0.19, 0.045);
  shell(0.18, -0.42, 0.165, 0.055);
  shell(0.93, 0.28, 0.165, 0.045);

  // The command dome, on a ring where the shells meet.
  k.mesh(
    k.disc(
      [
        [0.06, -0.06],
        [0.115, -0.06],
        [0.12, 0],
        [0.105, 0.02],
        [0.09, 0.016],
        [0.085, 0],
      ],
      40,
    ),
    pale,
    [0.12, 0, 0.115],
    g,
  );
  k.mesh(
    new THREE.SphereGeometry(0.086, 28, 10, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2).scale(1, 1, 0.7),
    k.glass('#2a1a50'),
    [0.12, 0, 0.12],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.097, 0.005, 6, 40), lamp, [0.12, 0, 0.136], g);

  // Swept blade fins, with ribs fanning back from the root over darker web between.
  const lead = new THREE.CubicBezierCurve(V2(-0.02, 0.14), V2(-0.14, 0.52), V2(-0.5, 0.74), V2(-0.9, 0.79));
  const trail = new THREE.CubicBezierCurve(V2(-0.66, 0.14), V2(-0.6, 0.3), V2(-0.66, 0.56), V2(-0.9, 0.79));
  const rib = (v: number) => Math.abs(Math.cos(v * 5 * PI)) ** 1.5;
  const fin = blade(
    lead,
    trail,
    (u, v) => (0.03 + 0.05 * (1 - u)) * (0.75 + 0.35 * rib(v)),
    (_, v) =>
      deep
        .clone()
        .lerp(light, rib(v))
        .lerp(rose, clamp01(v * 1.4 - 0.7) * 0.8),
    { nu: 48, nv: 40 },
  );
  for (const side of [1, -1]) {
    k.mesh(fin.top, skin, [0, 0, -0.01], g).scale.y = side;
    k.mesh(fin.under, skin, [0, 0, -0.01], g).scale.y = side;
    const on = (u: number, v: number, lift = 0) => {
      const [x, y, z] = fin.at(u, v, lift - 0.01);
      return V3(x, side * y, z);
    };
    // Pale trim along the leading edge, ending in a hook, and a glowing vein behind it with offshoots.
    k.mesh(
      k.taperTube(
        [...Array.from({ length: 9 }, (_, i) => on(0.1 + i * 0.1125, 0)), V3(-1.0, side * 0.76, 0)],
        0.021,
        0.003,
        60,
        8,
      ),
      pale,
      [0, 0, 0],
      g,
    );
    line(
      k,
      g,
      Array.from({ length: 9 }, (_, i) => on(0.18 + i * 0.09, 0.2, 0.004)),
      0.0065,
      m.engine,
      1.5,
    );
    for (const u of [0.35, 0.5, 0.65, 0.78])
      line(
        k,
        g,
        [0.2, 0.45, 0.75].map((v) => on(u + (v - 0.2) * 0.1, v, 0.004)),
        0.0035,
        m.engine,
        0.9,
      );
    // Side pods: plasma torpedo launchers slung along the head, banded, with a lit muzzle, on two curved arms.
    const y = side * 0.285,
      z = -0.03;
    k.mesh(
      paint(
        k.lathe(
          [
            [-0.36, 0.005],
            [-0.3, 0.035],
            [-0.12, 0.068],
            [0.2, 0.072],
            [0.32, 0.055],
            [0.33, 0.035],
            [0.29, 0.03],
            [0.29, 0],
          ],
          28,
        ),
        light,
      ),
      skin,
      [0.6, y, z],
      g,
    ).scale.z = 0.8;
    for (const [x, r] of [
      [0.46, 0.07],
      [0.6, 0.077],
      [0.74, 0.077],
      [0.9, 0.064],
    ])
      k.mesh(new THREE.TorusGeometry(r, 0.008, 8, 28).rotateY(PI / 2).scale(1.4, 1, 0.8), pale, [x, y, z], g);
    k.mesh(new THREE.SphereGeometry(0.032, 14, 10), lamp, [0.905, y, z], g);
    for (const x of [0.53, 0.8])
      k.mesh(
        k.taperTube(
          [V3(x - 0.06, side * 0.17, 0.05), V3(x - 0.02, side * 0.24, 0.07), V3(x, side * 0.29, 0.045)],
          0.022,
          0.012,
          14,
          8,
        ),
        pale,
        [0, 0, 0],
        g,
      );
    // A lit seam in the groove along the flank, and portholes over and under it.
    line(
      k,
      g,
      Array.from({ length: 15 }, (_, i) => {
        const x = lerp(0.36, -0.62, i / 14),
          w = width(x);
        return V3(x, side * w * 0.945, w * 0.165);
      }),
      0.005,
      m.engine,
      1.3,
    );
    for (let i = 0; i < 16; i++) {
      const x = lerp(0.88, -0.7, i / 15),
        w = width(x);
      if (Math.abs(x - 0.15) > 0.06)
        k.mesh(new THREE.SphereGeometry(0.0085, 8, 6), lamp, [x, side * w * 0.8, w * 0.31], g);
    }
    // Plasma turrets: a pale shell cupping a lit eye.
    for (const x of [0.02, -0.5]) {
      const w = width(x),
        at: XYZ = [x, side * w * 0.82, w * 0.29];
      k.mesh(
        k.disc(
          [
            [0, 0],
            [0.042, 0],
            [0.042, 0.012],
            [0.03, 0.026],
            [0, 0.034],
          ],
          20,
        ),
        pale,
        at,
        g,
      );
      k.mesh(k.taperTube([V3(0, 0, 0.02), V3(0.04, 0, 0.035), V3(0.085, 0, 0.03)], 0.014, 0.005, 10, 8), pale, at, g);
      k.mesh(new THREE.SphereGeometry(0.012, 10, 8), lamp, [x - 0.005, at[1], at[2] + 0.034], g);
    }
    // Engine housings either side of the main one.
    k.mesh(
      paint(
        k.lathe(
          [
            [-0.68, 0.04],
            [-0.7, 0.052],
            [-0.66, 0.064],
            [-0.5, 0.07],
            [-0.32, 0.03],
            [-0.28, 0],
          ],
          24,
        ),
        deep,
      ),
      skin,
      [0, side * 0.22, -0.03],
      g,
    );
    k.mesh(new THREE.TorusGeometry(0.056, 0.01, 8, 24).rotateY(PI / 2), pale, [-0.69, side * 0.22, -0.03], g);
    k.mesh(new THREE.CircleGeometry(0.048, 20).rotateY(-PI / 2), lamp, [-0.685, side * 0.22, -0.03], g);
    k.navLight(g, [-0.97, side * 0.77, 0], m.engine, side > 0 ? 0 : 0.5);
  }
  k.mesh(new THREE.TorusGeometry(0.095, 0.017, 8, 32).rotateY(PI / 2).scale(1, 1, 0.55), pale, [-0.86, 0, 0], g);
  k.mesh(new THREE.CircleGeometry(0.09, 24).rotateY(-PI / 2).scale(1, 1, 0.55), lamp, [-0.862, 0, 0], g);

  // The plasma lantern, between prongs that hook over it from a ring at the bow.
  k.mesh(new THREE.TorusGeometry(0.1, 0.02, 10, 32).rotateY(PI / 2).scale(1, 1, 0.75), pale, [0.98, 0, 0], g);
  for (const [a, r] of [
    [0, 0.1],
    [PI, 0.1],
    [PI / 2, 0.08],
  ]) {
    const c = Math.cos(a),
      s = Math.sin(a);
    k.mesh(
      limb(
        [
          V3(0.9, c * r * 1.25, s * r),
          V3(1.02, c * r * 1.35, s * r * 1.2),
          V3(1.13, c * r * 1.05, s * r),
          V3(1.19, c * r * 0.4, s * r * 0.4),
        ],
        (u) => 0.022 * (1 - u) ** 0.6 + 0.001,
      ),
      pale,
      [0, 0, 0],
      g,
    );
  }
  const lantern = k.moving(k.mesh(new THREE.SphereGeometry(0.062, 20, 14), k.glow('#ff7af0', 1.8), [1.06, 0, 0.01], g));
  const engines = [
    [-0.86, 0, 0, 0.08],
    [-0.69, 0.22, -0.03, 0.05],
    [-0.69, -0.22, -0.03, 0.05],
  ];
  return {
    group: g,
    engines,
    update(t) {
      lantern.scale.setScalar(1 + 0.15 * wave(t, 4));
    },
  };
};
