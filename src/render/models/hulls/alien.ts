// Spider-like ancient ship: an iridescent black teardrop, plated behind like a
// spider's abdomen and furrowed in front, with horned brows and fangs round
// one glowing eye, hooked spines down its back, and long jointed legs, barbed
// and clawed, that flex slowly.

import * as THREE from 'three';
import { V3, PI, line, makeNoise } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';

export const alien: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const violet = new THREE.Color(m.color);
  const skin = k.organic(
    'chitin',
    0.7,
    {
      color: violet.clone().multiplyScalar(1.9),
      roughness: 0.46,
      metalness: 0.45,
      iridescence: 1,
      iridescenceIOR: 1.5,
      iridescenceThicknessMinimum: 200,
      iridescenceThicknessMaximum: 600,
      vertexColors: true,
    },
    THREE.MeshPhysicalMaterial,
  );
  const noise = makeNoise(31);
  // Nearly black in the furrows, bruise-purple on the ridges, paler along the lips of the plates.
  const deep = new THREE.Color(0.3, 0.26, 0.4),
    ridge = new THREE.Color(1.25, 1.1, 1.4),
    lip = new THREE.Color(2.7, 2.1, 2.8);

  // The body: half its width this far along, and the relief of its back.
  const girth = new THREE.SplineCurve(
    [
      [0.7, 0],
      [0.64, 0.09],
      [0.5, 0.17],
      [0.3, 0.25],
      [0.12, 0.235],
      [-0.08, 0.32],
      [-0.3, 0.335],
      [-0.52, 0.22],
      [-0.68, 0.08],
      [-0.74, 0.03],
    ].map(([x, r]) => new THREE.Vector2(x, r)),
  );
  const relief = (u: number, a: number) => {
    const { x } = girth.getPoint(u),
      out = Math.abs(Math.cos(a)),
      back = Math.max(0, Math.sin(a));
    // Behind the waist, plates overlap like roof tiles, each swept back into a chevron.
    const phase = (0.12 - x - out * 0.16) * 8.5,
      plated = clamp01((0.1 - x) * 12) * clamp01((x + 0.72) * 9);
    const tile = phase - Math.floor(phase);
    // In front of it, furrows run back from the brow.
    const furrow = Math.cos(a * 14 + 2.5 * noise.fbm(x * 3, out * 2, 1, 2)) * (1 - plated);
    return { x, back, plated, tile, furrow, out: 0.03 * tile * plated + 0.011 * furrow };
  };
  const flank = (u: number, a: number, lift = 0): XYZ => {
    const { x, y: r } = girth.getPoint(u),
      { out } = relief(u, a),
      w = Math.max(0, r) + (r > 0.05 ? out : 0) + lift;
    return [x, Math.cos(a) * w, Math.sin(a) * w * 0.55];
  };
  const round = (v: number) => (v * 2 - 0.5) * PI;
  k.mesh(
    sculpt(
      136,
      60,
      (u, v) => flank(u, round(v)),
      (u, v) => {
        const { x, plated, tile, furrow } = relief(u, round(v)),
          n = noise.fbm(x * 5, Math.cos(round(v)) * 3, 4, 3);
        const plate = deep
          .clone()
          .lerp(ridge, clamp01(tile * 0.85 + n * 0.5))
          .lerp(lip, tile > 0.85 ? 0.8 : 0);
        return deep
          .clone()
          .lerp(ridge, clamp01(0.5 + furrow * 0.5 + n * 0.5))
          .lerp(plate, plated);
      },
    ),
    skin,
    [0, 0, 0],
    g,
  );

  // Hooked spines down the back, biggest over the waist, with a smaller row each side.
  const spine = (x: number, y: number, z: number, h: number) =>
    k.mesh(
      limb(
        [
          V3(x + h * 0.25, y, z - 0.03),
          V3(x + h * 0.05, y * 1.05, z + h * 0.5),
          V3(x - h * 0.45, y * 1.1, z + h * 0.85),
          V3(x - h, y * 1.12, z + h * 0.9),
        ],
        (u) => h * 0.19 * (1 - u) ** 0.8 + 0.001,
        (u) => deep.clone().lerp(lip, u),
        14,
        8,
      ),
      skin,
      [0, 0, 0],
      g,
    );
  [
    [0.36, 0.12],
    [0.22, 0.16],
    [0.06, 0.21],
    [-0.12, 0.23],
    [-0.3, 0.2],
    [-0.46, 0.15],
    [-0.58, 0.1],
  ].forEach(([x, h], i) => {
    const z = [0.125, 0.13, 0.13, 0.18, 0.18, 0.14, 0.09][i];
    spine(x, 0, z, h);
    if (i > 1 && i < 6)
      for (const side of [1, -1]) spine(x - 0.04, side * 0.16 * (1 - Math.abs(x + 0.2)), z * 0.8, h * 0.6);
  });

  // The eye, sunk in a socket between horned brows, with a pair of lesser eyes each side.
  const pupil = k.live(k.glow(m.accent, 1.7));
  k.mesh(new THREE.SphereGeometry(0.062, 24, 16).scale(0.6, 1.25, 0.75), pupil, [0.655, 0, 0.035], g);
  k.mesh(
    new THREE.TorusGeometry(0.066, 0.02, 10, 32).rotateY(PI / 2 - 0.35).scale(1, 1.3, 0.85),
    skin,
    [0.645, 0, 0.03],
    g,
  );
  const veins = k.glow(m.accent, 1.1);
  const legs: { pivot: THREE.Group; phase: number; side: number }[] = [];
  for (const side of [1, -1]) {
    k.mesh(
      limb(
        [
          V3(0.42, side * 0.12, 0.09),
          V3(0.58, side * 0.13, 0.12),
          V3(0.75, side * 0.12, 0.1),
          V3(0.9, side * 0.065, 0.05),
        ],
        (u) => 0.034 * (1 - u) ** 0.7 + 0.001,
        (u) => deep.clone().lerp(lip, u),
      ),
      skin,
      [0, 0, 0],
      g,
    );
    k.mesh(
      limb(
        [
          V3(0.52, side * 0.1, -0.03),
          V3(0.66, side * 0.18, -0.02),
          V3(0.8, side * 0.15, -0.03),
          V3(0.86, side * 0.05, -0.05),
        ],
        (u) => 0.03 * (1 - u) ** 0.7 + 0.001,
        (u) => deep.clone().lerp(lip, u),
      ),
      skin,
      [0, 0, 0],
      g,
    );
    for (const [u, a, r] of [
      [0.13, 0.72, 0.017],
      [0.17, 0.5, 0.013],
      [0.2, 0.95, 0.01],
    ])
      k.mesh(new THREE.SphereGeometry(r, 12, 8), veins, flank(u, side > 0 ? a : PI - a, 0.003), g);
    // A glowing vein from the eye to the tail, with branches that follow the plates out to the legs.
    const angle = (a: number) => (side > 0 ? a : PI - a);
    line(
      k,
      g,
      Array.from({ length: 16 }, (_, i) =>
        V3(...flank(lerp(0.12, 0.94, i / 15), angle(0.95 + 0.12 * Math.sin(i * 1.1)), 0.004)),
      ),
      0.0055,
      m.accent,
      1.25,
    );
    for (const u of [0.32, 0.44, 0.56, 0.68, 0.79])
      line(
        k,
        g,
        [0, 0.33, 0.66, 1].map((t) => V3(...flank(u + t * 0.05, angle(0.92 - t * 0.75), 0.004))),
        0.0032,
        m.accent,
        0.9,
      );

    // Legs: a thick hip, a knee thrown up high, a shin and a long claw, with barbs along the back edge.
    [0.17, -0.03, -0.23, -0.43].forEach((x0, i) => {
      const pivot = k.moving(new THREE.Group());
      pivot.position.set(x0, side * 0.2, 0);
      const reach = 0.42 - i * 0.05,
        fwd = 0.46 - i * 0.24;
      const pts = [
        V3(0, -side * 0.04, 0),
        V3(0.05 + fwd * 0.05, side * 0.16, 0.09),
        V3(fwd * 0.35, side * 0.38, 0.17),
        V3(fwd * 0.72, side * (0.4 + reach * 0.65), 0.07),
        V3(fwd, side * (0.42 + reach), -0.06),
      ];
      const thick = (u: number) =>
        lerp(0.05, 0.02, clamp01(u * 1.6)) *
          (1 - u ** 5) *
          (1 +
            0.55 * Math.exp(-(((u - 0.47) / 0.035) ** 2)) +
            0.4 * Math.exp(-(((u - 0.2) / 0.03) ** 2)) +
            0.35 * Math.exp(-(((u - 0.74) / 0.025) ** 2))) +
        0.001;
      k.mesh(
        limb(
          pts,
          thick,
          (u, v) =>
            deep
              .clone()
              .lerp(ridge, clamp01(1 - Math.abs(v - 0.5) * 3))
              .lerp(lip, clamp01((u - 0.7) * 2) * 0.7),
          60,
          10,
        ),
        skin,
        [0, 0, 0],
        pivot,
      );
      const curve = new THREE.CatmullRomCurve3(pts);
      for (let j = 0; j < 9; j++) {
        const u = 0.25 + j * 0.07,
          p = curve.getPointAt(u),
          s = thick(u);
        k.mesh(
          limb(
            [p.clone(), p.clone().add(V3(-s * 1.6, side * s, s)), p.clone().add(V3(-s * 2.2, side * s * 3, s * 0.8))],
            (w) => s * 0.4 * (1 - w) + 0.0008,
            () => lip,
            6,
            6,
          ),
          skin,
          [0, 0, 0],
          pivot,
        );
      }
      g.add(pivot);
      legs.push({ pivot, phase: i * 0.9 + (side > 0 ? 0 : 1.7), side });
      // The socket it turns in.
      k.mesh(
        new THREE.TorusGeometry(0.052, 0.018, 8, 20).rotateX(PI / 2 - side * 0.3),
        skin,
        [x0, side * 0.225, 0.01],
        g,
      );
    });
  }
  const engines = [[-0.72, 0, 0, 0.08]];
  return {
    group: g,
    engines,
    update(t) {
      for (const l of legs) l.pivot.rotation.z = l.side * 0.08 * wave(t, 1.6, l.phase);
      pupil.opacity = 0.75 + 0.2 * wave(t, 2.3);
    },
  };
};
