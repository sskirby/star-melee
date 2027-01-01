// Tyranid hive ship: overlapping chitin carapace plates over a veined, fleshy
// body, each plate edged and spined with bone, a crown of suckered tentacles
// and hooked mandibles round the maw, spore vents, glowing sacs, a row of
// eyes and a tail of writhing propulsion fronds.

import * as THREE from 'three';
import { V3, PI, line, makeNoise } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { spines, ring } from '../parts.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';
import type { Noise } from '../../textures/texgen.ts';

export const kraken: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const purple = new THREE.Color(m.color),
    pink = purple.clone().lerp(new THREE.Color('#c86b8a'), 0.5);
  const chitin = k.organic('chitin', 1.1, {
    color: purple.clone().multiplyScalar(1.5),
    roughness: 0.42,
    metalness: 0.15,
    vertexColors: true,
  });
  const flesh = k.organic('flesh', 1, { color: pink.clone().multiplyScalar(1.3), roughness: 0.42 });
  const bone = k.plain(m.accent, { roughness: 0.6, metalness: 0 });
  const sac = k.glow(m.engine, 1.8);
  // How the body tapers: its half width, and height, this far along.
  const girth = (x: number) => Math.sqrt(Math.max(0, 1 - (x / 0.675) ** 2));
  k.mesh(k.lumpy(0.5, 0.18, 21, 6), flesh, [0, 0, -0.02], g).scale.set(1.35, 0.85, 0.42);

  // Carapace plates, front to back, each hugging the back.
  const z0 = -0.03,
    noise = makeNoise(77);
  [
    [0.4, 0.25],
    [0.21, 0.29],
    [0.0, 0.31],
    [-0.21, 0.3],
    [-0.42, 0.26],
  ].forEach(([x, r], i) => {
    const f = girth(x),
      h = 0.03 + 0.21 * f - z0,
      w = 0.425 * f + 0.045,
      l = r * 0.62;
    k.mesh(carapace(noise, i, l, w, h), chitin, [x, 0, z0], g);
    // Bone spines down the back and out to each side.
    spines(k, g, [x + l * 0.3, 0, z0 + h * 0.95], [x - l * 0.45, 0, z0 + h * 0.95], 3, 0.026, 0.05, bone, 0.95);
    for (const side of [1, -1]) {
      spines(
        k,
        g,
        [x, side * w * 0.45, z0 + h * 0.86],
        [x - l * 0.3, side * w * 0.45, z0 + h * 0.84],
        2,
        0.018,
        0.028,
        bone,
        0.9,
      );
      // A hooked barb on each flank, and a spore vent under the plate's edge.
      k.mesh(
        k.taperTube(
          [
            V3(x, side * w * 0.9, 0),
            V3(x - 0.03, side * (w + 0.06), 0.02),
            V3(x - 0.11, side * (w + 0.09), 0.01),
            V3(x - 0.18, side * (w + 0.07), 0),
          ],
          0.024,
          0.002,
          14,
          8,
        ),
        bone,
        [0, 0, 0],
        g,
      );
      const pod = k.mesh(new THREE.TorusGeometry(0.026, 0.011, 8, 18), flesh, [x - 0.1, side * w * 0.95, -0.03], g);
      pod.rotation.x = (-side * PI) / 2.6;
      k.mesh(new THREE.SphereGeometry(0.024, 14, 10), sac, [x - 0.1, side * w * 0.95, -0.03], g);
    }
  });
  // Glowing veins showing between the plates.
  for (const side of [1, -1]) {
    for (const [x0, bend] of [
      [0.3, 0.05],
      [0.1, -0.04],
      [-0.12, 0.05],
      [-0.33, -0.03],
    ]) {
      const w = 0.42 * girth(x0);
      line(
        k,
        g,
        [
          V3(x0, side * 0.05, 0.17 * girth(x0) + 0.02),
          V3(x0 + bend * 0.4, side * w * 0.5, 0.15 * girth(x0) + 0.01),
          V3(x0 - bend * 0.5, side * w * 0.92, 0.03),
        ],
        0.005,
        m.engine,
        1.3,
      );
    }
    // Eyes on the brow, in a cluster of three sizes.
    for (const [x, y, r] of [
      [0.56, 0.1, 0.022],
      [0.53, 0.15, 0.016],
      [0.58, 0.055, 0.013],
      [0.49, 0.19, 0.011],
    ]) {
      k.mesh(new THREE.SphereGeometry(r * 1.35, 14, 10), flesh, [x - 0.008, side * y, 0.085 - y * 0.2], g);
      k.mesh(new THREE.SphereGeometry(r, 14, 10), k.glow('#ffd36b', 1.5), [x + 0.004, side * y, 0.097 - y * 0.2], g);
    }
    // Mandibles hooking in over the maw.
    k.mesh(
      k.taperTube(
        [
          V3(0.52, side * 0.2, -0.01),
          V3(0.68, side * 0.25, 0.02),
          V3(0.83, side * 0.18, 0.02),
          V3(0.9, side * 0.07, 0.01),
        ],
        0.036,
        0.003,
        24,
        10,
      ),
      bone,
      [0, 0, 0],
      g,
    );
    k.mesh(new THREE.TorusGeometry(0.036, 0.014, 8, 18), flesh, [0.55, side * 0.21, -0.005], g).rotation.y = PI / 2;
  }

  // The maw: a ring of lips and teeth round a glowing gullet, inside the crown of tentacles.
  k.mesh(new THREE.TorusGeometry(0.105, 0.03, 12, 36).rotateY(PI / 2).scale(1, 1, 0.8), flesh, [0.62, 0, 0], g);
  ring(16, 1, (c, s, a) => {
    const tooth = k.mesh(
      new THREE.ConeGeometry(0.011, 0.075, 6).translate(0, 0.03, 0).rotateZ(-PI / 2 + 0.5),
      bone,
      [0.63, c * 0.1, s * 0.08],
      g,
    );
    tooth.rotation.x = a + PI;
  });
  const limb = (pts: THREE.Vector3[], r: number, mat: THREE.Material, pivot: THREE.Group) => {
    k.mesh(k.taperTube(pts, r, r * 0.1, 32, 12), mat, [0, 0, 0], pivot);
    // Suckers and barbs along it.
    const curve = new THREE.CatmullRomCurve3(pts);
    for (let i = 1; i < 9; i++) {
      const p = curve.getPointAt(i / 10),
        s = r * lerp(0.55, 0.12, i / 9);
      k.mesh(new THREE.SphereGeometry(s, 8, 6), bone, [p.x, p.y, p.z + lerp(r, r * 0.1, i / 10) * 0.75], pivot);
    }
  };
  const tentacles: { pivot: THREE.Group; phase: number }[] = [];
  ring(
    8,
    1,
    (c, s, _, i) => {
      const pivot = k.moving(new THREE.Group());
      pivot.position.set(0.6, c * 0.15, s * 0.07);
      const dy = c * 0.2,
        dz = s * 0.05,
        reach = i % 2 ? 1 : 0.8;
      limb(
        [V3(0, 0, 0), V3(0.15 * reach, dy * 0.6, dz), V3(0.32 * reach, dy, dz * 0.5), V3(0.46 * reach, dy * 0.55, 0)],
        0.036,
        flesh,
        pivot,
      );
      g.add(pivot);
      tentacles.push({ pivot, phase: i * 1.1 });
    },
    0.5,
  );
  const maw = k.moving(k.mesh(new THREE.CircleGeometry(0.095, 28), k.glow('#ff6bd0', 1.6), [0.645, 0, 0], g));
  maw.rotation.y = PI / 2;
  // Propulsion fronds, rooted in a knot of flesh round the glowing siphon.
  k.mesh(new THREE.TorusGeometry(0.1, 0.035, 12, 28).rotateY(PI / 2).scale(1, 1.5, 0.7), flesh, [-0.6, 0, 0], g);
  const root = k.plain(purple.clone().multiplyScalar(1.1), { roughness: 0.45, metalness: 0.1 });
  const fronds: { pivot: THREE.Group; phase: number }[] = [];
  const roots: XYZ[] = [
    [-0.58, -0.22, -0.01],
    [-0.6, -0.13, 0.02],
    [-0.6, 0.13, 0.02],
    [-0.58, 0.22, -0.01],
    [-0.6, -0.05, -0.05],
    [-0.6, 0.05, -0.05],
  ];
  roots.forEach(([x, y, z], i) => {
    const pivot = k.moving(new THREE.Group());
    pivot.position.set(x, y, z);
    limb(
      [V3(0.03, 0, 0), V3(-0.18, y * 0.5, 0.02), V3(-0.36, y * 0.9, -0.02), V3(-0.5, y * 1.2, 0)],
      0.036,
      root,
      pivot,
    );
    g.add(pivot);
    fronds.push({ pivot, phase: i * 0.9 });
  });
  const engines = [[-0.62, 0, 0, 0.09]];
  return {
    group: g,
    engines,
    update(t) {
      for (const c of tentacles) c.pivot.rotation.z = 0.35 * wave(t, 2.2, c.phase);
      for (const f of fronds) f.pivot.rotation.z = 0.25 * wave(t, 3, f.phase);
      maw.scale.setScalar(0.85 + 0.2 * wave(t, 2));
    },
  };
};

/**
 * The `i`th carapace plate, from the front: a half shell of `l` along, `w` to each side and `h` high, ridged from its
 * spine down to a scalloped rim, darker at the root and paler at the lip.
 */
function carapace(noise: Noise, i: number, l: number, w: number, h: number): THREE.BufferGeometry {
  const shell = new THREE.SphereGeometry(1, 72, 28, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2);
  const p = shell.attributes.position,
    col = new Float32Array(p.count * 3);
  for (let j = 0; j < p.count; j++) {
    const px = p.getX(j),
      py = p.getY(j),
      pz = p.getZ(j),
      out = Math.abs(py);
    const ridge = 0.03 * Math.cos(out * 22) * (1 - pz) + 0.05 * noise.fbm(px * 3 + i * 5, py * 3, pz * 3, 3);
    const lip = clamp01((-px - 0.35) / 0.5) * pz; // the trailing edge flares up over the next plate
    const scale = 1 + ridge;
    p.setXYZ(j, px * scale * l - 0.02 * out, py * scale * w, pz * h * (1 + ridge) + lip * 0.035);
    const tone = lerp(0.62, 1.25, clamp01(0.45 - px * 0.6 + noise.fbm(px * 5, py * 5 + i, pz * 5, 2)));
    col.set([tone, tone * 0.92, tone], j * 3);
  }
  shell.computeVertexNormals();
  shell.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return shell;
}
