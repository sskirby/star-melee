// Aeldari corsair: a hull sung out of bone, with a long ridged swan's neck and
// crescent wings whose fluted ribs run out to the tips over inlays of teal.
// Soulstones glow in gilded settings, slim shuriken cannons lie along the
// neck, and a tall translucent solar sail, battened and rigged, sways on its mast.

import * as THREE from 'three';
import { V2, V3, PI, line } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { sculpt, limb, blade } from '../shapes.ts';
import { clamp01, lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const wraith: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  // Matte bone: a glossy white hull this bright blooms into a blob.
  const bone = k.plain(m.color, { roughness: 0.75, metalness: 0.05, vertexColors: true });
  const gilt = k.plain('#b89a5a', { roughness: 0.5, metalness: 0.7 });
  const pale = new THREE.Color(0.72, 0.7, 0.68),
    shade = new THREE.Color(0.36, 0.36, 0.45);
  const teal = new THREE.Color(m.accent).multiplyScalar(0.55);
  const soul = k.plain(m.accent, { roughness: 0.45, metalness: 0.1, emissive: m.accent, emissiveIntensity: 0.9 });

  // The body: a neck drawn out to a beak, swelling to the shoulders, ribbed like a throat.
  const girth = new THREE.SplineCurve(
    [
      [1.12, 0.004],
      [0.95, 0.03],
      [0.7, 0.05],
      [0.45, 0.085],
      [0.15, 0.12],
      [-0.15, 0.145],
      [-0.45, 0.12],
      [-0.68, 0.075],
      [-0.8, 0.05],
    ].map(([x, r]) => V2(x, r)),
  );
  const flank = (u: number, a: number, lift = 0): XYZ => {
    const { x, y } = girth.getPoint(u),
      ribs = clamp01((0.98 - x) * 8) * clamp01((x - 0.1) * 6);
    // A keel along the back, and rings down the neck.
    const r = y * (1 + 0.16 * Math.max(0, Math.sin(a)) ** 12 + 0.07 * ribs * Math.abs(Math.sin(x * 62))) + lift;
    return [x, Math.cos(a) * r, Math.sin(a) * r * 0.62];
  };
  const round = (v: number) => (v * 2 - 0.5) * PI;
  k.mesh(
    sculpt(
      160,
      32,
      (u, v) => flank(u, round(v)),
      (u, v) => {
        const { x } = girth.getPoint(u),
          a = round(v),
          ribs = clamp01((0.98 - x) * 8) * clamp01((x - 0.1) * 6);
        // Teal flashes down each side of the back, behind the canopy, and a dark beak.
        const flash =
          Math.abs(Math.abs(Math.cos(a)) - 0.55) < 0.12 * clamp01((x + 0.72) * 3) * clamp01((0.12 - x) * 5) &&
          Math.sin(a) > 0;
        return pale
          .clone()
          .lerp(shade, ribs * (1 - Math.abs(Math.sin(x * 62))) * 0.8 + clamp01(-Math.sin(a)) * 0.6)
          .lerp(teal, flash || x > 0.98 ? 1 : 0);
      },
    ),
    bone,
    [0, 0, 0],
    g,
  );

  /** A soulstone in a pointed gold setting. */
  const stone = ([x, y, z]: XYZ, r: number, turn = 0, parent: THREE.Object3D = g) => {
    const s = new THREE.Group();
    s.position.set(x, y, z);
    s.rotation.z = turn;
    parent.add(s);
    k.mesh(
      k
        .disc(
          [
            [0, -0.3],
            [1.35, -0.3],
            [1.4, 0.1],
            [1.15, 0.35],
            [0.95, 0.2],
            [0, 0.1],
          ],
          20,
        )
        .scale(r * 1.7, r, r),
      gilt,
      [0, 0, 0],
      s,
    );
    k.mesh(new THREE.SphereGeometry(r * 0.85, 16, 10).scale(1.6, 1, 0.7), soul, [0, 0, r * 0.15], s);
  };

  // Crescent wings: seven flutes run from the root out to the tip, the hollows inlaid with teal toward the trailing edge.
  const FLUTES = 7;
  const lead = new THREE.CubicBezierCurve(V2(0.3, 0.03), V2(0.1, 0.5), V2(-0.2, 0.85), V2(0.05, 1.0));
  const trail = new THREE.CubicBezierCurve(V2(-0.62, 0.03), V2(-0.55, 0.4), V2(-0.4, 0.85), V2(0.05, 1.0));
  const flute = (v: number) => Math.abs(Math.cos(v * FLUTES * PI)) ** 0.7;
  const wing = blade(
    lead,
    trail,
    (u, v) => (0.02 + 0.045 * (1 - u) ** 1.5) * (0.72 + 0.42 * flute(v)) + 0.012 * Math.max(0, 1 - v * 7) * (1 - u),
    (u, v) => {
      const inlay = v > 0.43 && u > 0.12 + v * 0.1 && u < 0.86 && flute(v) < 0.62;
      // Bands where one song of bone meets the next.
      const joint = Math.abs((((u + v * 0.12) * 6) % 1) - 0.5) < 0.035;
      return pale
        .clone()
        .lerp(shade, clamp01(1 - flute(v) + (joint ? 0.45 : 0) + 0.25 * u))
        .lerp(teal, inlay && !joint ? 0.95 : 0);
    },
    { nu: 72, nv: 70, belly: 0.5 },
  );
  for (const side of [1, -1]) {
    k.mesh(wing.top, bone, [0, 0, -0.005], g).scale.y = side;
    k.mesh(wing.under, bone, [0, 0, -0.005], g).scale.y = side;
    const on = (u: number, v: number, lift = 0) => {
      const [x, y, z] = wing.at(u, v, lift - 0.005);
      return V3(x, side * y, z);
    };
    // The leading spar, thick as a wrist at the shoulder, with a thread of light behind it.
    k.mesh(
      limb(
        Array.from({ length: 9 }, (_, i) => on((i / 8) * 0.97, 0)),
        (u) => lerp(0.026, 0.005, u),
        (u, v) =>
          pale
            .clone()
            .multiplyScalar(1 + 0.12 * Math.cos(v * FULL_TURN + PI))
            .lerp(teal, Math.abs(((u * 9) % 1) - 0.5) < 0.07 ? 0.9 : 0),
        60,
        8,
      ),
      bone,
      [0, 0, 0],
      g,
    );
    line(
      k,
      g,
      Array.from({ length: 9 }, (_, i) => on(lerp(0.12, 0.93, i / 8), 0.14, 0.004)),
      0.004,
      m.accent,
      1.1,
    );
    for (const [u, r] of [
      [0.3, 0.03],
      [0.5, 0.025],
      [0.67, 0.02],
    ]) {
      const at = on(u, 0.3, 0.006),
        ahead = on(u + 0.03, 0.3);
      stone(at.toArray(), r, Math.atan2(ahead.y - at.y, ahead.x - at.x));
    }
    // Shuriken cannon beside the neck: a bone cowl, a slim barrel, a vaned muzzle.
    k.mesh(
      limb(
        [
          V3(0.12, side * 0.13, 0.01),
          V3(0.28, side * 0.15, 0.01),
          V3(0.44, side * 0.15, 0.01),
          V3(0.54, side * 0.15, 0.01),
        ],
        (u) => 0.03 * Math.sin(PI * (0.12 + 0.76 * u)),
        (u) => (Math.abs(u - 0.6) < 0.06 ? teal : pale),
        30,
        12,
      ),
      bone,
      [0, 0, 0],
      g,
    );
    k.mesh(
      k.lathe(
        [
          [0.5, 0.011],
          [0.66, 0.009],
          [0.67, 0.014],
          [0.71, 0.014],
          [0.73, 0.007],
          [0.72, 0],
        ],
        12,
      ),
      gilt,
      [0, side * 0.15, 0.01],
      g,
    );
    // Curved vanes round the engine.
    k.mesh(
      limb(
        [
          V3(-0.45, side * 0.1, 0.02),
          V3(-0.66, side * 0.14, 0.02),
          V3(-0.86, side * 0.15, 0.01),
          V3(-1, side * 0.1, 0),
        ],
        (u) => 0.026 * (1 - u) ** 0.6 + 0.001,
        (u) => pale.clone().lerp(teal, u > 0.55 ? 1 : 0),
      ),
      bone,
      [0, 0, 0],
      g,
    );
    k.navLight(g, [0.05, side * 0.98, 0.02], m.accent, side > 0 ? 0 : 0.5);
  }
  k.mesh(
    limb(
      [V3(-0.4, 0, 0.08), V3(-0.62, 0, 0.1), V3(-0.82, 0, 0.1), V3(-0.95, 0, 0.08)],
      (u) => 0.024 * (1 - u) ** 0.6 + 0.001,
      (u) => pale.clone().lerp(teal, u > 0.55 ? 1 : 0),
    ),
    bone,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.lathe(
      [
        [-0.78, 0.03],
        [-0.83, 0.05],
        [-0.82, 0.062],
        [-0.76, 0.06],
      ],
      24,
    ),
    gilt,
    [0, 0, 0],
    g,
  );

  // The canopy: a long teardrop of glass held in gilt tracery.
  k.mesh(new THREE.SphereGeometry(1, 32, 16).scale(0.15, 0.048, 0.045), k.glass('#0c3a48'), [0.37, 0, 0.045], g);
  k.mesh(new THREE.TorusGeometry(1, 0.09, 6, 48).scale(0.152, 0.05, 0.05), gilt, [0.37, 0, 0.052], g);
  for (const [x, w] of [
    [0.3, 0.043],
    [0.38, 0.048],
    [0.45, 0.04],
  ])
    k.mesh(
      new THREE.TorusGeometry(1, 0.07, 6, 16, PI)
        .rotateX(PI / 2)
        .rotateZ(PI / 2)
        .scale(0.05, w, w * 0.94),
      gilt,
      [x, 0, 0.046],
      g,
    );
  // Soulstones down the spine.
  for (const [u, r] of [
    [0.52, 0.024],
    [0.6, 0.019],
  ])
    stone([girth.getPoint(u).x, 0, girth.getPoint(u).y * 0.71], r);

  // The solar sail on a slender mast. Mast and sail lean out together (so the
  // sail reads from above); the mast runs up the sail's leading edge.
  k.mesh(
    k.disc(
      [
        [0, 0],
        [0.05, 0],
        [0.045, 0.02],
        [0.025, 0.045],
        [0, 0.05],
      ],
      20,
    ),
    gilt,
    [-0.12, 0, 0.075],
    g,
  );
  const sail = k.moving(new THREE.Group());
  sail.position.set(-0.15, 0, 0.06);
  g.add(sail);
  const rig = new THREE.Group();
  rig.rotation.x = PI / 2 - 0.8;
  sail.add(rig);
  // In the rig, the sail is drawn in its XY plane with the mast up +y. Up it by s, back from the mast by t:
  const cloth = (s: number, t: number, lift = 0): XYZ => {
    const luff = 0.03 + 0.34 * Math.sin(s * PI) * (1 - s) ** 0.6 * 0.55,
      leech = lerp(-0.46, 0.02, s ** 1.35);
    return [
      lerp(luff, leech, t),
      0.05 + s * 0.53 + 0.04 * t * (1 - s),
      0.05 * Math.sin(t * PI) * Math.sin((0.15 + s * 0.8) * PI) + lift,
    ];
  };
  const film = k.plain(m.accent, {
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide,
    emissive: m.accent,
    emissiveIntensity: 0.22,
    depthWrite: false,
    roughness: 0.5,
    vertexColors: true,
  });
  k.mesh(
    sculpt(
      28,
      18,
      (u, v) => cloth(u, v),
      (u, v) => lerp(0.35, 1.3, v ** 1.5) * (Math.abs(((v * 5 + u) % 1) - 0.5) < 0.06 ? 0.6 : 1),
    ),
    film,
    [0, 0, 0],
    rig,
  );
  const rope = (points: XYZ[], r0: number, r1 = r0) =>
    k.mesh(
      k.taperTube(
        points.map((p) => V3(...p)),
        r0,
        r1,
        20,
        7,
      ),
      gilt,
      [0, 0, 0],
      rig,
    );
  const luff = [0, 0.25, 0.5, 0.75, 1].map((s) => cloth(s, 0));
  rope([[0.03, -0.02, 0], ...luff.slice(1), [0.02, 0.63, 0]], 0.013, 0.005);
  for (const s of [0.02, 0.2, 0.38, 0.56, 0.74])
    rope(
      [0, 0.33, 0.66, 1.03].map((t) => cloth(s, t, 0.004)),
      0.007,
      0.003,
    );
  rope([[0.02, 0.6, 0], cloth(0.5, 1.02), cloth(0.02, 1.03)], 0.003);
  stone([0.03, 0.3, 0.02], 0.02, PI / 2, rig);

  const gem = k.moving(k.mesh(new THREE.OctahedronGeometry(0.034, 0), k.glow('#c8a0ff', 1.8), [0.6, 0, 0.062], g));
  k.mesh(new THREE.TorusGeometry(0.036, 0.008, 6, 20), gilt, [0.6, 0, 0.042], g);
  const engines = [[-0.8, 0, 0, 0.06]];
  return {
    group: g,
    engines,
    update(t) {
      sail.rotation.x = 0.15 * wave(t, 1.4);
      gem.rotation.z = t * 2;
    },
  };
};
