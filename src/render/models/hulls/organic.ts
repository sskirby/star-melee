// Giant space leech: one wet body in three swollen segments, ringed all along
// like a worm and mottled down the back, with a rippling mantle at each side,
// a round sucker mouth lined with teeth, rows of eyes, glowing pustules
// bursting through craters of skin, and a fan of tendrils writhing behind.

import * as THREE from 'three';
import { V3, PI, line, makeNoise } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb, paint } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const organic: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const skin = k.organic('flesh', 0.9, {
    color: new THREE.Color(m.color).multiplyScalar(2.1),
    roughness: 0.45,
    vertexColors: true,
  });
  const lips = k.organic('flesh', 0.8, { color: '#c98a6a', roughness: 0.45, vertexColors: true });
  const tooth = k.plain('#e8e2c8', { roughness: 0.5, metalness: 0 });
  const noise = makeNoise(5);
  const dark = new THREE.Color('#2f3d34'),
    pale = new THREE.Color(1.9, 1.5, 0.75),
    pink = new THREE.Color('#ffb48c');

  // The body. Three swellings run together, and rings all along it.
  const LENGTH = 0.74,
    RINGS = 25;
  const girth = (x: number) =>
    [
      [0.47, 0.29],
      [0.03, 0.42],
      [-0.45, 0.32],
    ].reduce((sum, [at, r]) => sum + (r * Math.sqrt(Math.max(0, 1 - ((x - at) / (r * 0.94)) ** 2))) ** 5, 0) ** 0.2;
  const ring = (x: number) => Math.abs(Math.sin(((x / LENGTH + 1) / 2) * RINGS * PI)) ** 0.6;
  /** A point on the skin, x along and `a` round (a quarter turn is the middle of the back). */
  const flank = (x: number, a: number, out = 0): XYZ => {
    const lumps = 1 + 0.13 * noise.fbm(x * 4, Math.cos(a) * 1.6, Math.sin(a) * 1.6 + 3, 3);
    const r = girth(x) * lumps + 0.014 * (ring(x) - 0.7) + out;
    return [x, Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.5];
  };
  const round = (v: number) => (v * 2 - 0.5) * PI;
  k.mesh(
    sculpt(
      175,
      48,
      (u, v) => flank(LENGTH * Math.cos(u * PI), round(v)),
      (u, v) => {
        const x = LENGTH * Math.cos(u * PI),
          a = round(v),
          across = Math.cos(a),
          back = Math.sin(a);
        // Pale bands either side of a dark back, broken up by blotches; a pink belly.
        const band = Math.exp(-(((Math.abs(across) - 0.52) / 0.1) ** 2)) * clamp01(back + 0.3);
        const blotch = clamp01(noise.fbm(x * 6, across * 4, back * 4, 3) * 3);
        return new THREE.Color('#ffffff')
          .lerp(dark, clamp01(1.5 * back - 0.55 - band))
          .lerp(pale, clamp01(band * 0.75 + blotch * 0.35))
          .lerp(pink, clamp01(-back * 1.2))
          .multiplyScalar(lerp(0.45, 1.05, ring(x)));
      },
    ),
    skin,
    [0, 0, 0],
    g,
  );

  // The sucker: a flared, puckered lip round rings of teeth and a glowing gullet.
  const mouth = new THREE.Group();
  mouth.position.x = 0.7;
  mouth.scale.z = 0.72;
  g.add(mouth);
  const lip = [
    [0.05, 0.03],
    [0.02, 0.09],
    [0.06, 0.125],
    [0.1, 0.165],
    [0.11, 0.2],
    [0.085, 0.225],
    [0.03, 0.205],
    [-0.03, 0.165],
    [-0.1, 0.15],
  ];
  const lipAt = (u: number) => {
    const i = Math.min(lip.length - 2, Math.floor(u * (lip.length - 1))),
      f = u * (lip.length - 1) - i;
    return [lerp(lip[i][0], lip[i + 1][0], f), lerp(lip[i][1], lip[i + 1][1], f)];
  };
  k.mesh(
    sculpt(
      28,
      96,
      (u, v) => {
        const [x, r] = lipAt(u),
          a = v * FULL_TURN,
          pucker = 1 + 0.05 * Math.cos(a * 18) * u;
        return [x, Math.cos(a) * r * pucker, Math.sin(a) * r * pucker];
      },
      (u, v) =>
        new THREE.Color(0.35, 0.12, 0.12)
          .lerp(new THREE.Color(1.2, 1.1, 1), clamp01(u * 1.5))
          .multiplyScalar(0.8 + 0.28 * Math.cos(v * PI * 36)),
    ),
    lips,
    [0, 0, 0],
    mouth,
  );
  k.mesh(new THREE.CircleGeometry(0.085, 24).rotateY(PI / 2), k.glow(m.accent, 1.1), [0.035, 0, 0], mouth);
  for (const [n, r, x, size] of [
    [20, 0.15, 0.105, 0.075],
    [14, 0.115, 0.06, 0.06],
    [9, 0.075, 0.03, 0.045],
  ]) {
    for (let i = 0; i < n; i++) {
      const t = k.mesh(
        new THREE.ConeGeometry(size * 0.2, size, 7).translate(0, size * 0.4, 0).rotateZ(-PI / 2 - 0.35),
        tooth,
        [x, 0, 0],
        mouth,
      );
      t.rotation.x = (i / n) * FULL_TURN;
      t.translateY(r);
    }
  }

  const sac = k.glow(m.accent, 1.1);
  const pustules: THREE.Mesh[] = [];
  const crater = k
    .lathe(
      [
        [-0.02, 1.7],
        [0.3, 1.45],
        [0.62, 1.15],
        [0.66, 0.95],
        [0.4, 0.8],
        [0, 0.7],
      ],
      20,
    )
    .rotateY(-PI / 2);
  paint(crater, new THREE.Color(0.8, 0.85, 0.55));
  /** A pustule of radius r in a crater of skin, standing off the back. */
  const pustule = (x: number, a: number, r: number, beats: boolean) => {
    const at = flank(x, a, -r * 0.25),
      out = V3(0, Math.cos(a) * 0.5, Math.sin(a) * 0.86).normalize();
    const c = k.mesh(crater, lips, at, g);
    c.scale.setScalar(r);
    c.quaternion.setFromUnitVectors(V3(0, 0, 1), out);
    const p = k.mesh(new THREE.SphereGeometry(r * 0.85, 16, 12), sac, at, g);
    p.position.addScaledVector(out, r * 0.3);
    if (beats) pustules.push(k.moving(p));
  };
  for (const side of [1, -1]) {
    const lean = (a: number) => PI / 2 - side * a;
    for (const [x, a, r] of [
      [0.36, 0.55, 0.036],
      [0.06, 0.72, 0.05],
      [-0.13, 0.38, 0.036],
      [-0.42, 0.62, 0.042],
    ])
      pustule(x, lean(a), r, true);
    for (const [x, a, r] of [
      [0.47, 0.75, 0.018],
      [0.24, 0.85, 0.016],
      [0.15, 0.3, 0.02],
      [-0.04, 1.02, 0.018],
      [-0.22, 0.85, 0.022],
      [-0.33, 0.3, 0.018],
      [-0.55, 0.35, 0.02],
    ])
      pustule(x, lean(a), r, false);
    // Two arcs of eyes over the mouth, and glowing veins under the skin of the back.
    for (let i = 0; i < 4; i++) {
      const at = flank(0.63 - i * 0.045, lean(0.35 + i * 0.22), 0.002);
      k.mesh(
        new THREE.SphereGeometry(0.017 - i * 0.002, 12, 8),
        k.plain('#0c0f08', { roughness: 0.3, metalness: 0 }),
        at,
        g,
      );
      k.mesh(new THREE.SphereGeometry(0.006, 8, 6), sac, [at[0] + 0.006, at[1], at[2] + 0.013 - i * 0.002], g);
    }
    for (const [x, reach] of [
      [0.12, 0.22],
      [-0.42, 0.16],
    ]) {
      line(
        k,
        g,
        [0, 0.35, 0.65, 1].map((t) =>
          V3(...flank(x - reach * t + 0.03 * Math.sin(t * 9), lean(0.08 + t * 0.5), 0.004)),
        ),
        0.0035,
        m.accent,
        0.8,
      );
    }
    // The mantle: a thin rippling skirt down the flank, thickest where it joins the body.
    const skirt = sculpt(
      90,
      8,
      (u, v) => {
        const x = lerp(-0.66, 0.6, u),
          out = 1 - Math.abs(2 * v - 1),
          [, y] = flank(x, 0);
        const wide = 0.075 * Math.sin(u * PI) ** 0.5 * (1 + 0.12 * Math.sin(u * 63));
        return [
          x - out * 0.03,
          y - 0.03 + out * (wide + 0.03),
          0.022 * out * Math.sin(u * 63) + (v < 0.5 ? 1 : -1) * 0.018 * (1 - out) - 0.012,
        ];
      },
      (u, v) => {
        const out = 1 - Math.abs(2 * v - 1);
        return dark
          .clone()
          .lerp(pale, out ** 3)
          .multiplyScalar(0.8 + 0.25 * Math.sin(u * 63));
      },
    );
    k.mesh(skirt, skin, [0, 0, 0], g).scale.y = side;
  }

  // Tendrils, rooted round a puckered siphon, each ringed and ending in a bulb.
  k.mesh(
    paint(
      new THREE.TorusGeometry(0.095, 0.036, 12, 32).rotateY(PI / 2).scale(1, 1.25, 0.8),
      new THREE.Color(0.9, 0.8, 0.75),
    ),
    lips,
    [-0.66, 0, 0],
    g,
  );
  const tendrils: { pivot: THREE.Group; phase: number }[] = [];
  for (let i = 0; i < 7; i++) {
    const y = (i - 3) * 0.1,
      len = 0.42 + (1 - Math.abs(i - 3) / 3) * 0.14;
    const pivot = k.moving(new THREE.Group());
    pivot.position.set(-0.64 + Math.abs(y) * 0.25, y * 0.8, i % 2 ? 0.02 : -0.02);
    const pts = [V3(0.05, 0, 0), V3(-len * 0.4, y * 0.6, 0.03), V3(-len * 0.8, y * 1.1, -0.02), V3(-len, y * 1.4, 0)];
    k.mesh(
      limb(
        pts,
        (u) =>
          (lerp(0.04, 0.007, u ** 0.8) + 0.011 * Math.exp(-(((u - 0.93) / 0.06) ** 2))) *
          (1 + 0.1 * Math.sin(u * 95)) *
          Math.sqrt(clamp01((1.001 - u) * 30)),
        (u, v) =>
          dark
            .clone()
            .lerp(pale, clamp01(u * 0.9 + 0.25 * Math.cos(v * PI * 4) - 0.1))
            .multiplyScalar(1 + 0.2 * Math.sin(u * 95)),
        84,
        10,
      ),
      skin,
      [0, 0, 0],
      pivot,
    );
    g.add(pivot);
    tendrils.push({ pivot, phase: i * 0.8 });
  }
  const engines = [[-0.68, 0, 0, 0.08]];
  return {
    group: g,
    engines,
    update(t) {
      for (const td of tendrils) td.pivot.rotation.z = 0.22 * wave(t, 3, td.phase);
      pustules.forEach((p, i) => p.scale.setScalar(0.85 + 0.25 * wave(t, 2.5, i)));
    },
  };
};
