// Culture contact unit: a long smooth hull like a pebble drawn out, no guns to
// be seen. Hairline seams, flush lenses that are perfectly harmless, a soft
// line of light along each flank, a parkland under glass down its back, and
// a gently glowing field generator ring standing clear of the stern.

import * as THREE from 'three';
import { V3, PI } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { shell } from '../shapes.ts';
import { lerp, wave, rampUp } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const culture: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const ivory = new THREE.Color(m.color).multiplyScalar(0.78);
  const H = k.hull(ivory, { plating: 'sleek', roughness: 0.62, metalness: 0.12, detail: 0.3 });
  const blue = k.hull(m.accent, { plating: 'sleek', roughness: 0.55, metalness: 0.3, detail: 0.3 });
  const seam = k.plain('#8d877c', { roughness: 0.7, metalness: 0.2 });
  const pearl = k.plain('#b9b4aa', { roughness: 0.5, metalness: 0.5 });
  const light = k.glow(m.engine, 1.1),
    win = k.glow('#fff2d8', 0.95);
  const hull = shell(
    k,
    [
      [-1.0, 0.13],
      [-0.93, 0.2],
      [-0.7, 0.305],
      [-0.25, 0.365],
      [0.25, 0.345],
      [0.65, 0.25],
      [0.95, 0.12],
      [1.08, 0.045],
      [1.12, 0],
    ],
    0.55,
  );
  k.mesh(hull.body(), H, [0, 0, 0], g);

  // Hairline seams where the hull's sections meet, and a pale collar at bow and stern.
  for (const x of [-0.62, 0.72]) k.mesh(hull.band(x, x + 0.004, 0.0012), seam, [0, 0, 0], g);
  k.mesh(hull.band(0.86, 0.885, 0.003), blue, [0, 0, 0], g);
  k.mesh(hull.band(-0.9, -0.84, 0.004), blue, [0, 0, 0], g);

  /** A strip lying on the back from x0 to x1, `half(t)` wide each side at t along it, raised by `lift` and domed by `dome` in the middle. */
  const strip = (
    x0: number,
    x1: number,
    half: (t: number) => number,
    lift: number,
    dome: number,
    mat: THREE.Material,
  ) => {
    const nx = 56,
      ny = 12,
      pos: number[] = [],
      index: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const t = i / nx,
        x = lerp(x0, x1, t),
        w = half(t);
      for (let j = 0; j <= ny; j++) {
        const q = (j / ny) * 2 - 1,
          up = 1 - q ** 2;
        // lint-ok ramp: keeps what rounding adds from going past the 1 that asin takes
        const p = hull.at(x, Math.asin(Math.min(1, (w * q) / hull.radius(x))), 0);
        // The rim is tucked under the hull's skin, so there is no gap to see.
        pos.push(
          p.x,
          p.y,
          p.z + (Math.abs(q) === 1 || w < 1e-3 ? -0.004 : lift + dome * Math.sqrt(up) * rampUp(w, 0.05)),
        );
        if (i < nx && j < ny) {
          const a = i * (ny + 1) + j,
            b = a + ny + 1;
          index.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    k.mesh(geo, mat, [0, 0, 0], g);
  };
  const leaf = (w: number, lean: number) => (t: number) => w * Math.sin(PI * t ** lean) ** 0.7;
  // The blue saddle down the back, a pale sill inside it, then the parkland: lawns and woods, a lake, and lit paths.
  strip(-0.74, 0.76, leaf(0.165, 0.9), 0.004, 0.006, blue);
  strip(-0.56, 0.54, leaf(0.092, 0.9), 0.01, 0.007, pearl);
  strip(-0.53, 0.51, leaf(0.078, 0.9), 0.014, 0.008, k.plain('#3f6a3c', { roughness: 0.9, metalness: 0 }));
  strip(-0.12, 0.12, leaf(0.042, 1), 0.0165, 0.008, k.plain('#2c5f86', { roughness: 0.45, metalness: 0.3 }));
  const wood = k.plain('#2b4d2c', { roughness: 0.95, metalness: 0 });
  const land = (x: number, y: number) => hull.at(x, Math.asin(y / hull.radius(x))).z + 0.019;
  const inPark = leaf(0.066, 0.9);
  for (let i = 0; i < 90; i++) {
    const t = 0.05 + k.rng() * 0.9,
      x = lerp(-0.53, 0.51, t),
      y = (k.rng() * 2 - 1) * inPark(t),
      r = 0.005 + k.rng() * 0.007;
    if (Math.abs(x) < 0.13 && Math.abs(y) < 0.05) continue; // (the lake)
    k.mesh(new THREE.IcosahedronGeometry(r, 1), wood, [x, y, land(x, y)], g);
  }
  for (let i = 0; i < 26; i++) {
    const t = 0.06 + (i / 25) * 0.88,
      x = lerp(-0.53, 0.51, t),
      y = 0.045 * Math.sin(t * 21) * Math.sin(PI * t);
    if (Math.abs(x) > 0.13) k.mesh(new THREE.SphereGeometry(0.0035, 6, 4), win, [x, y, land(x, y) + 0.006], g);
  }
  // Slim pearl hoops that carry the park's field roof.
  for (let i = 0; i < 9; i++) {
    const t = 0.1 + i * 0.1,
      x = lerp(-0.56, 0.54, t),
      w = leaf(0.09, 0.9)(t);
    const pts = Array.from({ length: 13 }, (_, j) => {
      const a = (j / 12) * PI,
        y = Math.cos(a) * w;
      return V3(x, y, hull.at(x, Math.asin(y / hull.radius(x))).z + 0.012 + Math.sin(a) * 0.028);
    });
    k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0032, 6), pearl, [0, 0, 0], g);
  }

  for (const side of [1, -1]) {
    // The line of light along the flank, in a fine pearl channel.
    for (const [r, a, mat] of [
      [0.008, 1.5, light],
      [0.005, 1.38, pearl],
      [0.005, 1.62, pearl],
    ] as const)
      k.mesh(hull.stripe(-0.8, 0.9, side * a, side * a, r), mat, [0, 0, 0], g);
    // Decks: two rows of tiny windows, broken where nobody lives.
    for (const [a, n] of [
      [0.98, 44],
      [1.1, 52],
    ]) {
      for (let i = 0; i < n; i++) {
        const x = lerp(-0.55, 0.62, i / (n - 1));
        if (k.rng() < 0.7) hull.put(k.mesh(new THREE.BoxGeometry(0.011, 0.005, 0.004), win, [0, 0, 0], g), x, side * a);
      }
    }
    // Effector lenses: dark glass, a pearl rim, flush with the skin.
    for (const [x, a, r] of [
      [0.78, 0.7, 0.026],
      [0.4, 0.72, 0.02],
      [-0.72, 0.72, 0.034],
      [0.1, 2.3, 0.04],
      [-0.4, 2.3, 0.04],
    ]) {
      const lens = hull.put(new THREE.Group(), x, side * a, 0.001);
      g.add(lens);
      k.mesh(new THREE.TorusGeometry(r, r * 0.13, 6, 24), pearl, [0, 0, 0], lens);
      k.mesh(
        new THREE.SphereGeometry(r, 24, 8, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2).scale(1, 1, 0.22),
        k.glass('#182838'),
        [0, 0, 0],
        lens,
      );
    }
    // Slots the knife missiles leave by, and a hangar door outlined below them.
    for (let i = 0; i < 4; i++)
      hull.put(k.mesh(k.rbox(0.05, 0.009, 0.006, 0.0025), seam, [0, 0, 0], g), -0.36 - i * 0.075, side * 0.8);
    for (const a of [1.85, 2.05]) k.mesh(hull.stripe(-0.2, 0.2, side * a, side * a, 0.002), seam, [0, 0, 0], g);
  }

  // The field generator: a glowing ring in a pearl cradle, held off the stern by three slender vanes.
  k.mesh(new THREE.TorusGeometry(0.235, 0.012, 10, 64).rotateY(PI / 2), pearl, [-1.005, 0, 0], g);
  k.mesh(new THREE.TorusGeometry(0.235, 0.012, 10, 64).rotateY(PI / 2), pearl, [-1.055, 0, 0], g);
  const field = k.live(k.glow(m.engine, 1.2));
  k.mesh(new THREE.TorusGeometry(0.235, 0.017, 10, 64).rotateY(PI / 2), field, [-1.03, 0, 0], g);
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * FULL_TURN,
      y = Math.sin(a),
      z = Math.cos(a);
    k.mesh(
      k.taperTube(
        [V3(-0.86, y * 0.2, z * 0.115), V3(-0.95, y * 0.235, z * 0.2), V3(-1.01, y * 0.235, z * 0.235)],
        0.016,
        0.008,
        16,
        8,
      ),
      pearl,
      [0, 0, 0],
      g,
    );
  }
  k.mesh(
    k
      .lathe(
        [
          [-1.02, 0.1],
          [-1.03, 0.115],
          [-1.0, 0.13],
          [-0.97, 0.13],
        ],
        48,
      )
      .scale(1, 1, 0.6),
    blue,
    [0, 0, 0],
    g,
  );
  k.mesh(new THREE.CircleGeometry(0.1, 40).rotateY(-PI / 2).scale(1, 1, 0.6), field, [-1.018, 0, 0], g);
  const engines = [[-1.03, 0, 0, 0.12]];
  return {
    group: g,
    engines,
    update(t) {
      field.opacity = 0.6 + 0.3 * wave(t, 1.3);
    },
  };
};
