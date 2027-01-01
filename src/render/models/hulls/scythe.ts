// Necron scythe: two hooked blades of layered living metal sweeping back from
// a stepped obelisk of a body, their edges ground bright. Ribs arch over the
// spine and the green light that runs down it, glyphs are cut in the plates,
// and a caged core turns above, between four pylons.

import * as THREE from 'three';
import { V2, V3, PI, line } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { limb, blade, paint } from '../shapes.ts';
import { clamp01, lerp, wave, rampUp } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const scythe: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const green = m.accent;
  const metal = k.hull(new THREE.Color(m.color).multiplyScalar(2), {
    plating: 'sleek',
    detail: 0.5,
    metalness: 0.65,
    roughness: 0.55,
    vertexColors: true,
  });
  const black = new THREE.Color(0.22, 0.24, 0.26),
    plain = new THREE.Color(0.8, 0.84, 0.84),
    ground = new THREE.Color(3, 3.2, 3),
    brass = new THREE.Color(1.5, 1.15, 0.6);
  const lit = k.glow(green, 0.95);
  /** A part of the body in one of the metal's colours. */
  const cut = (geo: THREE.BufferGeometry, color: THREE.Color, at: XYZ = [0, 0, 0], parent: THREE.Object3D = g) =>
    k.mesh(paint(geo, color), metal, at, parent);

  // The blades: a ground edge, a black channel that carries the light, then plates that step down behind it.
  const PLATES = 8;
  const lead = new THREE.CubicBezierCurve(V2(0.42, 0.04), V2(0.75, 0.45), V2(0.42, 0.97), V2(-0.6, 1.0));
  const trail = new THREE.CubicBezierCurve(V2(-0.28, 0.04), V2(0.22, 0.45), V2(0.05, 0.8), V2(-0.6, 1.0));
  const layer = (u: number, v: number) => {
    const phase = u * PLATES - Math.abs(v - 0.62) * 0.7,
      tile = phase - Math.floor(phase);
    return {
      tile,
      n: Math.floor(phase),
      edge: v < 0.17,
      channel: v >= 0.17 && v < 0.24,
      seam: tile < 0.05,
      lip: tile > 0.9,
      step: v > 0.62,
    };
  };
  const wing = blade(
    lead,
    trail,
    (u, v) => {
      const { tile, edge, channel, step } = layer(u, v),
        thick = 0.03 + 0.045 * (1 - u);
      return edge ? thick * 0.8 : channel ? thick * 0.7 : thick * (1.02 + 0.3 * tile + (step ? 0 : 0.22));
    },
    (u, v) => {
      const { n, edge, channel, seam, lip, step } = layer(u, v);
      if (edge) return ground.clone().lerp(plain, v / 0.2);
      if (channel || seam) return black;
      return plain
        .clone()
        .multiplyScalar((step ? 0.6 : 0.95) + (n % 2) * 0.14)
        .lerp(ground, lip ? 0.6 : 0);
    },
    { nu: 128, nv: 50 },
  );
  for (const side of [1, -1]) {
    k.mesh(wing.top, metal, [0, 0, 0], g).scale.y = side;
    k.mesh(wing.under, metal, [0, 0, 0], g).scale.y = side;
    const on = (u: number, v: number, lift = 0) => {
      const [x, y, z] = wing.at(u, v, lift);
      return V3(x, side * y, z);
    };
    line(
      k,
      g,
      Array.from({ length: 12 }, (_, i) => on(lerp(0.1, 0.95, i / 11), 0.205, 0.003)),
      0.0055,
      green,
      1.15,
    );
    // Glyphs in the plates: a ring, a stem and a bar or two, as a cartouche would have them.
    for (let i = 1; i < 6; i++) {
      const u = (i + 0.55) / PLATES,
        at = on(u, 0.44, 0.004),
        ahead = on(u + 0.02, 0.44),
        size = lerp(0.034, 0.02, i / 6);
      const glyph = new THREE.Group();
      glyph.position.copy(at);
      glyph.rotation.z = Math.atan2(ahead.y - at.y, ahead.x - at.x);
      g.add(glyph);
      k.mesh(new THREE.TorusGeometry(size * 0.55, size * 0.1, 5, 20), lit, [-size * 0.6, 0, 0], glyph);
      k.mesh(new THREE.BoxGeometry(size * 1.5, size * 0.18, size * 0.18), lit, [size * 0.65, 0, 0], glyph);
      for (const x of i % 2 ? [0.5, 1] : [0.8])
        k.mesh(new THREE.BoxGeometry(size * 0.18, size * 0.9, size * 0.18), lit, [size * x, 0, 0], glyph);
    }
    // Spurs on the trailing edge, and a buttress where the blade meets the body.
    for (const u of [0.42, 0.6, 0.76]) {
      const a = on(u, 0.95),
        b = on(u + 0.05, 1);
      k.mesh(
        limb(
          [
            a,
            a
              .clone()
              .lerp(b, 0.6)
              .add(V3(-0.025, -side * 0.02, 0)),
            b.clone().add(V3(-0.075, -side * 0.012, 0)),
          ],
          (w) => 0.03 * (1 - w) + 0.001,
          (w) => plain.clone().lerp(ground, w),
          10,
          6,
        ),
        metal,
        [0, 0, 0],
        g,
      );
    }
    for (const [x0, x1, w] of [
      [0.4, 0.05, 0.2],
      [0.3, -0.05, 0.27],
    ]) {
      const root = k.slab(
        k.outline([
          [x0, 0.06],
          [x0 - 0.02, w],
          [x1 + 0.06, w + 0.03],
          [x1 - 0.1, 0.06],
        ]),
        0.03,
        0.012,
        1,
      );
      cut(root, w > 0.22 ? black : plain, [0, 0, w > 0.22 ? 0.065 : 0.09]).scale.y = side;
    }
    // Gauss cannon under each shoulder: a caged green rod between two rails.
    k.mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.36, 10).rotateZ(PI / 2), lit, [0.56, side * 0.17, 0.0], g);
    cut(k.rbox(0.2, 0.085, 0.07, 0.012), plain, [0.33, side * 0.17, 0]);
    for (const y of [-0.026, 0.026]) cut(new THREE.BoxGeometry(0.36, 0.012, 0.03), black, [0.6, side * 0.17 + y, 0]);
    for (let i = 0; i < 5; i++)
      cut(new THREE.TorusGeometry(0.03, 0.007, 6, 12).rotateY(PI / 2), i === 4 ? brass : plain, [
        0.48 + i * 0.07,
        side * 0.17,
        0,
      ]);
  }

  // The body: a four-sided keel below, and steps of black stone and metal above, drawn in toward the prow.
  cut(
    k
      .lathe(
        [
          [-0.56, 0.05],
          [-0.48, 0.17],
          [0.2, 0.2],
          [0.62, 0.11],
          [0.9, 0],
        ],
        4,
      )
      .scale(1, 1, 0.7),
    black,
  );
  const tier = (scale: number, x0: number, x1: number, z: number, color: THREE.Color) =>
    cut(
      k.slab(
        k.mirrored([
          [x1, 0.03 * scale],
          [x1 - 0.22, 0.1 * scale],
          [0.12, 0.155 * scale],
          [-0.3, 0.155 * scale],
          [x0, 0.1 * scale],
        ]),
        0.035,
        0.012,
        1,
      ),
      color,
      [0, 0, z],
    );
  tier(1.05, -0.56, 0.84, 0.07, plain);
  tier(0.86, -0.5, 0.74, 0.11, black);
  tier(0.68, -0.45, 0.66, 0.145, plain);
  // The lit trench down the spine, and ribs arching over it from the flanks.
  k.mesh(new THREE.BoxGeometry(0.98, 0.034, 0.012), k.glow(green, 0.8), [0.08, 0, 0.17], g);
  for (let i = 0; i < 9; i++) {
    const x = 0.44 - i * 0.105,
      w = lerp(0.1, 0.185, Math.sin((rampUp(i + 1, 5) * PI) / 2)) * (i > 6 ? 0.88 : 1);
    if (i === 5 || i === 6) continue; // (where the core's pylons stand)
    for (const side of [1, -1]) {
      k.mesh(
        limb(
          [
            V3(x + 0.03, side * w, 0.07),
            V3(x + 0.015, side * w * 0.92, 0.15),
            V3(x - 0.01, side * w * 0.5, 0.205),
            V3(x - 0.03, side * 0.012, 0.215),
          ],
          (u) => lerp(0.017, 0.011, u),
          (u) => plain.clone().lerp(ground, u * 0.7),
          18,
          6,
        ),
        metal,
        [0, 0, 0],
        g,
      );
    }
    cut(new THREE.OctahedronGeometry(0.022, 0).scale(1.7, 1, 0.8), brass, [x - 0.03, 0, 0.217]);
  }
  // A cowled head at the prow, over the eye.
  cut(
    k.slab(
      k.mirrored([
        [0.9, 0.025],
        [0.82, 0.075],
        [0.66, 0.11],
        [0.5, 0.05],
      ]),
      0.03,
      0.012,
      1,
    ),
    plain,
    [0, 0, 0.115],
  );
  cut(
    k.slab(
      k.mirrored([
        [0.86, 0.012],
        [0.8, 0.035],
        [0.62, 0.05],
        [0.52, 0.02],
      ]),
      0.02,
      0.008,
      1,
    ),
    brass,
    [0, 0, 0.145],
  );
  cut(new THREE.TorusGeometry(0.044, 0.014, 8, 6).rotateY(PI / 2).scale(1, 1.5, 0.8), plain, [0.87, 0, 0.045]);
  const eye = k.mesh(
    new THREE.SphereGeometry(0.036, 16, 12).scale(0.8, 1.5, 0.8),
    k.live(k.glow(green, 1.8)),
    [0.885, 0, 0.045],
    g,
  );

  // The core: a cube in a cube of bars, turning between four pylons that lean in to it.
  const hub: XYZ = [-0.15, 0, 0.33];
  cut(
    k.disc(
      [
        [0.03, 0.15],
        [0.12, 0.15],
        [0.12, 0.185],
        [0.095, 0.2],
        [0.07, 0.19],
        [0.03, 0.19],
      ],
      8,
    ),
    black,
    [hub[0], 0, 0],
  );
  k.mesh(new THREE.TorusGeometry(0.083, 0.005, 5, 8), lit, [hub[0], 0, 0.2], g).rotation.z = PI / 8;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * FULL_TURN + PI / 4,
      c = Math.cos(a),
      s = Math.sin(a);
    k.mesh(
      limb(
        [
          V3(hub[0] + c * 0.12, s * 0.12, 0.13),
          V3(hub[0] + c * 0.17, s * 0.17, 0.24),
          V3(hub[0] + c * 0.16, s * 0.16, 0.36),
          V3(hub[0] + c * 0.115, s * 0.115, 0.44),
        ],
        (u) => lerp(0.026, 0.004, u),
        (u) => plain.clone().lerp(ground, u),
        16,
        6,
      ),
      metal,
      [0, 0, 0],
      g,
    );
  }
  const core = k.moving(new THREE.Group());
  core.position.set(...hub);
  g.add(core);
  k.mesh(new THREE.BoxGeometry(0.055, 0.055, 0.055), k.glow(green, 1.5), [0, 0, 0], core);
  const bar = new THREE.BoxGeometry(0.126, 0.012, 0.012);
  for (const p of [-0.057, 0.057])
    for (const q of [-0.057, 0.057]) {
      cut(bar.clone(), ground, [0, p, q], core);
      cut(bar.clone().rotateZ(PI / 2), ground, [p, 0, q], core);
      cut(bar.clone().rotateY(PI / 2), ground, [p, q, 0], core);
    }

  // Twin drives at the stern, in stepped housings, with a tail spike between.
  const engines = [];
  for (const side of [1, -1]) {
    cut(
      k.lathe(
        [
          [-0.57, 0.04],
          [-0.57, 0.06],
          [-0.52, 0.068],
          [-0.52, 0.076],
          [-0.42, 0.082],
          [-0.3, 0.05],
        ],
        8,
      ),
      plain,
      [0, side * 0.085, 0.0],
    );
    k.mesh(new THREE.CircleGeometry(0.045, 8).rotateY(-PI / 2), lit, [-0.562, side * 0.085, 0], g);
    engines.push([-0.57, side * 0.085, 0, 0.05]);
  }
  k.mesh(
    limb(
      [V3(-0.4, 0, 0.1), V3(-0.55, 0, 0.14), V3(-0.72, 0, 0.1)],
      (u) => 0.035 * (1 - u) + 0.002,
      (u) => plain.clone().lerp(ground, clamp01(u)),
      12,
      6,
    ),
    metal,
    [0, 0, 0],
    g,
  );
  return {
    group: g,
    engines,
    update(t) {
      core.rotation.set(t * 0.7, t * 1.1, t * 0.5);
      core.position.z = hub[2] + 0.02 * wave(t, 2);
      eye.material.opacity = 0.7 + 0.25 * wave(t, 3.1);
    },
  };
};
