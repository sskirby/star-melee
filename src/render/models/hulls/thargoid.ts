// Thargoid-style flower: eight ribbed petals breathing open and shut round a
// glowing green heart, which beats inside a cage of claws. The hub is ringed
// with hexagonal cells, and a second row of spiked sepals shows between the petals.

import * as THREE from 'three';
import { V3, PI, line, makeNoise } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const thargoid: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shell = k.organic('chitin', 0.9, {
    color: new THREE.Color(m.color).multiplyScalar(2.5),
    roughness: 0.5,
    metalness: 0.3,
    vertexColors: true,
  });
  const noise = makeNoise(13);
  const deep = new THREE.Color(0.45, 0.55, 0.52),
    mid = new THREE.Color(1.35, 1.35, 1.2),
    pale = new THREE.Color(2.7, 2.7, 1.9);

  /** A leaf along +x, `long` and `wide`: a raised midrib, side ribs sweeping out to a pale rim, and a tip that curls down. */
  const leaf = (long: number, wide: number, thick: number, ribs: number, seed: number, steps: number) => {
    // Its half width: quick to spread, then long and pointed, with a shoulder halfway.
    const half = (u: number) =>
      wide * Math.min(1, u * 7 + 0.45) * (1 - u ** 2.6) ** 0.75 * (1 + 0.07 * Math.cos(u * 15));
    const parts = (u: number, y: number) => {
      const out = Math.abs(y),
        rib = u * ribs - out * 1.5,
        tile = rib - Math.floor(rib);
      return {
        out,
        tile,
        spine: Math.exp(-((out / 0.13) ** 2)) - 0.9 * Math.exp(-((out / 0.045) ** 2)),
        rim: clamp01((out - 0.84) / 0.08),
      };
    };
    const z = (u: number, y: number) => {
      const { out, tile, spine, rim } = parts(u, y);
      return (
        thick *
          Math.sqrt(1 - out * out) *
          (0.75 + 0.3 * tile * (1 - rim) + 0.5 * spine + 0.3 * rim) *
          (1 - 0.7 * u * u) -
        0.07 * u ** 3
      );
    };
    const top = sculpt(
      steps * 2,
      steps,
      (u, v) => {
        const y = v * 2 - 1;
        return [u * long, y * half(u), z(u, y)];
      },
      (u, v) => {
        const { tile, spine, rim } = parts(u, v * 2 - 1),
          n = noise.fbm(u * 6, v * 5, seed, 3);
        return deep
          .clone()
          .lerp(mid, clamp01(tile * 0.8 + n * 0.6 + spine * 0.6))
          .lerp(pale, clamp01(rim + (tile > 0.86 ? 0.5 : 0) + u ** 6))
          .multiplyScalar(lerp(0.65, 1, clamp01(u * 4)));
      },
    );
    const under = sculpt(
      steps,
      Math.round(steps / 3),
      (u, v) => {
        const y = 1 - v * 2;
        return [u * long, y * half(u), -0.6 * thick * Math.sqrt(1 - y * y) * (1 - 0.7 * u * u) - 0.07 * u ** 3];
      },
      () => deep,
    );
    const at = (u: number, y: number): XYZ => [u * long, y * half(u), z(u, y) + 0.005];
    return { top, under, at };
  };

  const petals: THREE.Group[] = [];
  const petal = leaf(0.68, 0.2, 0.05, 6, 1, 24),
    sepal = leaf(0.4, 0.085, 0.035, 5, 2, 14);
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Group();
    p.rotation.z = (i / 8) * FULL_TURN;
    g.add(p);
    const inner = k.moving(new THREE.Group());
    inner.position.set(0.32, 0, 0);
    p.add(inner);
    for (const half of [petal.top, petal.under]) k.mesh(half, shell, [0, 0, 0], inner);
    // Light runs up the split midrib and out along the side ribs.
    line(
      k,
      inner,
      [0.08, 0.3, 0.55, 0.82].map((u) => V3(...petal.at(u, 0))),
      0.0055,
      m.accent,
      0.9,
    );
    for (const side of [1, -1]) {
      for (const n of [1, 2, 3])
        line(
          k,
          inner,
          [0.12, 0.35, 0.6].map((y) => V3(...petal.at((n + y * 1.5 + 0.02) / 6, side * y))),
          0.003,
          m.accent,
          0.9,
        );
      // A barb on each shoulder.
      const [bx, by] = petal.at(0.42, side * 0.96);
      k.mesh(
        limb(
          [
            V3(bx - 0.04, by - side * 0.03, 0.005),
            V3(bx + 0.03, by + side * 0.012, 0.012),
            V3(bx + 0.1, by + side * 0.014, 0),
          ],
          (u) => 0.014 * (1 - u) + 0.001,
          () => pale,
          10,
          7,
        ),
        shell,
        [0, 0, 0],
        inner,
      );
    }
    petals.push(inner);

    // Between the petals: a sepal below, a glowing vent in the hub's edge, a claw over the heart.
    const between = new THREE.Group();
    between.rotation.z = PI / 8;
    p.add(between);
    for (const half of [sepal.top, sepal.under]) k.mesh(half, shell, [0.4, 0, -0.045], between);
    k.mesh(new THREE.SphereGeometry(0.012, 10, 8), k.glow(m.accent, 1.1), [0.79, 0, -0.1], between);
    k.mesh(new THREE.BoxGeometry(0.075, 0.016, 0.02), k.glow(m.accent, 1), [0.425, 0, 0.052], between);
    for (const side of [1, -1])
      k.mesh(
        limb(
          [V3(0.36, side * 0.02, 0.055), V3(0.43, side * 0.022, 0.062), V3(0.5, side * 0.012, 0.03)],
          () => 0.009,
          () => pale,
          10,
          7,
        ),
        shell,
        [0, 0, 0],
        between,
      );
    k.mesh(
      limb(
        [V3(0.29, 0, 0.06), V3(0.235, 0, 0.17), V3(0.15, 0, 0.225), V3(0.06, 0, 0.215)],
        (u) => 0.03 * (1 - u) ** 0.7 + 0.002,
        (u) => mid.clone().lerp(pale, 0.4 + 0.6 * u),
        24,
        10,
      ),
      shell,
      [0, 0, 0],
      between,
    );
  }

  // The hub: a scalloped dome, stepped down to its rim, and a plainer one beneath.
  const hub: [number, number][] = [
    [0.13, 0.04],
    [0.17, 0.09],
    [0.2, 0.105],
    [0.225, 0.085],
    [0.325, 0.08],
    [0.345, 0.095],
    [0.37, 0.085],
    [0.385, 0.06],
    [0.46, 0.035],
    [0.49, -0.02],
  ];
  k.mesh(
    sculpt(
      hub.length * 3 - 3,
      80,
      (u, v) => {
        const i = Math.min(hub.length - 2, Math.floor(u * (hub.length - 1))),
          f = u * (hub.length - 1) - i,
          a = v * FULL_TURN;
        const r = lerp(hub[i][0], hub[i + 1][0], f) * (1 + 0.025 * Math.cos(a * 8 + PI) * u);
        return [
          Math.cos(a) * r,
          Math.sin(a) * r,
          lerp(hub[i][1], hub[i + 1][1], f) + 0.004 * Math.cos(a * 32) * (u > 0.75 ? 1 : 0),
        ];
      },
      (u, v) =>
        deep
          .clone()
          .lerp(mid, clamp01(0.4 + noise.fbm(Math.cos(v * FULL_TURN) * 3, Math.sin(v * FULL_TURN) * 3, u * 4, 3)))
          .lerp(pale, Math.abs(u - 0.2) < 0.06 || Math.abs(u - 0.58) < 0.06 ? 0.9 : 0),
    ),
    shell,
    [0, 0, 0],
    g,
  );
  k.mesh(
    sculpt(
      16,
      64,
      (u, v) => {
        const r = 0.49 * (1 - u),
          a = v * FULL_TURN;
        return [
          Math.cos(a) * r,
          Math.sin(a) * r,
          -0.02 - 0.1 * Math.sqrt(1 - (1 - u) ** 2) - 0.012 * Math.cos(a * 8) * u * (1 - u) * 4,
        ];
      },
      (u, v) => deep.clone().lerp(mid, 0.5 + 0.4 * Math.cos(v * PI * 16)),
    ),
    shell,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.disc(
      [
        [0.15, 0.05],
        [0.12, 0.03],
        [0, 0.02],
      ],
      40,
    ),
    k.dark({ color: '#120d18' }),
    [0, 0, 0],
    g,
  ); // the well the heart sits in
  // Hexagonal cells round it, one in three dark.
  const wall = k
    .lathe(
      [
        [0, 1],
        [0.7, 1],
        [0.8, 0.86],
        [0.3, 0.74],
        [0.3, 0],
      ],
      6,
    )
    .rotateY(-PI / 2);
  for (let i = 0; i < 24; i++) {
    const a = ((i + 0.5) / 24) * FULL_TURN,
      at: XYZ = [Math.cos(a) * 0.275, Math.sin(a) * 0.275, 0.078];
    const cell = k.mesh(wall, shell, at, g);
    cell.scale.setScalar(0.034);
    cell.rotation.z = a;
    if (i % 3)
      k.mesh(new THREE.CircleGeometry(0.024, 6), k.glow(m.accent, 0.7), [at[0], at[1], at[2] + 0.014], g).rotation.z =
        a;
  }
  // The heart, bright in the middle of a dimmer glow.
  const core = k.moving(new THREE.Group());
  core.position.z = 0.08;
  g.add(core);
  k.mesh(new THREE.SphereGeometry(0.14, 28, 18), k.glow(m.accent, 0.5), [0, 0, 0], core);
  k.mesh(k.lumpy(0.09, 0.5, 4, 4), k.glow(m.accent, 0.5), [0, 0, 0.05], core);
  const engines = [k.nozzle(g, -0.4, 0, -0.06, 0.08, 0.1)];
  return {
    group: g,
    engines,
    update(t) {
      petals.forEach((p, i) => {
        p.rotation.y = -0.12 - 0.1 * wave(t, 1.8, i * 0.8);
      });
      core.scale.setScalar(1 + 0.08 * wave(t, 3.1));
    },
  };
};
