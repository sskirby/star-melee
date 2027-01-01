// Golden battlecruiser: a jewelled hull ringed with bronze, ribbed domes on
// tall drums down its spine, and a sweeping crescent of layered horns to either
// side. Missile casemates line the flanks, and at the bow a claw of
// prongs holds the emitter that spins the stasis web.

import * as THREE from 'three';
import { V3, PI, NAV } from './kit.ts';
import type { HullBuilder } from './kit.ts';
import { collar } from '../parts.ts';
import { shell } from '../shapes.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const warden: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const paint = new THREE.Color(m.color).lerp(new THREE.Color('#a8782a'), 0.45);
  const gold = k.hull(paint.clone().multiplyScalar(0.95), {
    plating: 'sleek',
    metalness: 0.7,
    roughness: 0.6,
    detail: 0.7,
  });
  const deep = k.hull(paint.clone().multiplyScalar(0.5), {
    plating: 'sleek',
    metalness: 0.7,
    roughness: 0.6,
    detail: 0.7,
  });
  const satin = k.plain(paint.clone().multiplyScalar(0.9), { metalness: 0.75, roughness: 0.5 });
  const bronze = k.plain(new THREE.Color(m.accent).multiplyScalar(1.25), { metalness: 0.7, roughness: 0.5 });
  const bright = k.plain('#d6a648', { metalness: 0.85, roughness: 0.45 });
  const black = k.dark({ color: '#1d1914' });
  const win = k.glow('#ffe0a0', 1),
    amber = k.glow('#ffb060', 1.2);
  const hull = shell(
    k,
    [
      [-0.84, 0.13],
      [-0.7, 0.215],
      [-0.4, 0.285],
      [0.0, 0.3],
      [0.35, 0.25],
      [0.65, 0.15],
      [0.86, 0.075],
      [0.9, 0.06],
    ],
    0.5,
  );
  k.mesh(hull.body(), gold, [0, 0, 0], g);
  k.mesh(new THREE.CircleGeometry(0.13, 40).rotateY(-PI / 2).scale(1, 1, 0.5), black, [-0.84, 0, 0], g);
  k.mesh(new THREE.CircleGeometry(0.06, 40).rotateY(PI / 2).scale(1, 1, 0.5), black, [0.9, 0, 0], g);
  // Bronze hoops round the hull, with bright beading.
  for (const x of [-0.72, -0.56, -0.215, 0.185, 0.52, 0.7]) {
    k.mesh(hull.band(x - 0.013, x + 0.013, 0.008), bronze, [0, 0, 0], g);
    for (const e of [-0.018, 0.015]) k.mesh(hull.band(x + e, x + e + 0.003, 0.006), bright, [0, 0, 0], g);
    for (let i = 0; i < 24; i++)
      hull.put(k.mesh(new THREE.SphereGeometry(0.006, 6, 4), bright, [0, 0, 0], g), x, (i / 24) * FULL_TURN, 0.008);
  }

  // Domes on drums: a stepped base with windows round it, a cupola with ribs and hoops, a lantern at the top.
  for (const [x, r] of [
    [0.35, 0.1],
    [0.0, 0.16],
    [-0.4, 0.125],
  ]) {
    const dome = new THREE.Group();
    dome.position.set(x, 0, 0.5 * hull.radius(x) - 0.022);
    dome.scale.x = 1.15;
    g.add(dome);
    k.mesh(
      k.disc(
        [
          [r * 1.12, -0.03],
          [r * 1.12, 0.012],
          [r * 1.05, 0.02],
          [r * 1.05, 0.045],
          [r * 1.1, 0.052],
          [r * 1.1, 0.06],
          [r, 0.066],
          [0, 0.066],
        ],
        64,
      ),
      bronze,
      [0, 0, 0],
      dome,
    );
    k.mesh(
      new THREE.SphereGeometry(1, 48, 16, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2).scale(r, r, r * 0.72),
      satin,
      [0, 0, 0.064],
      dome,
    );
    for (const u of [0.35, 0.75, 1.1])
      k.mesh(
        new THREE.TorusGeometry(Math.cos(u) * r * 1.003, 0.0035, 5, 44),
        bronze,
        [0, 0, 0.064 + Math.sin(u) * r * 0.723],
        dome,
      );
    const ribs = r > 0.13 ? 16 : 12;
    for (let i = 0; i < ribs; i++) {
      const a = (i / ribs) * FULL_TURN;
      const arc = Array.from({ length: 9 }, (_, j) => {
        const u = (j / 8) * 1.3;
        return V3(
          Math.cos(a) * Math.cos(u) * r * 1.005,
          Math.sin(a) * Math.cos(u) * r * 1.005,
          0.064 + Math.sin(u) * r * 0.725,
        );
      });
      k.mesh(k.taperTube(arc, 0.0055, 0.003, 10, 5), bright, [0, 0, 0], dome);
      k.mesh(
        new THREE.BoxGeometry(0.006, 0.013, 0.013),
        win,
        [Math.cos(a + 0.1) * r * 1.052, Math.sin(a + 0.1) * r * 1.052, 0.033],
        dome,
      ).rotation.z = a + 0.1;
      k.mesh(
        new THREE.SphereGeometry(0.008, 6, 4),
        bright,
        [Math.cos(a) * r * 1.03, Math.sin(a) * r * 1.03, 0.066],
        dome,
      );
    }
    k.mesh(
      k.disc(
        [
          [r * 0.27, 0],
          [r * 0.27, 0.012],
          [r * 0.18, 0.02],
          [r * 0.18, 0.034],
          [r * 0.24, 0.038],
          [r * 0.12, 0.052],
          [0.004, 0.09],
          [0, 0.092],
        ],
        28,
      ),
      bright,
      [0, 0, 0.06 + r * 0.71],
      dome,
    );
  }
  // Between the domes, low vaulted galleries.
  for (const [x, l] of [
    [0.19, 0.08],
    [-0.21, 0.09],
  ])
    k.mesh(new THREE.CapsuleGeometry(0.035, l, 8, 24).rotateZ(PI / 2), satin, [x, 0, hull.radius(x) * 0.5 + 0.01], g);
  // The prow's ridge, stepping down to the emitter.
  for (let i = 0; i < 6; i++) {
    const x = 0.53 + i * 0.05;
    hull.put(
      k.mesh(new THREE.ConeGeometry(0.018 - i * 0.0015, 0.055, 4).rotateZ(-PI / 2), bright, [0, 0, 0], g),
      x,
      0,
      0.006,
    );
  }

  /** A curved blade from its outer and inner edges, given as Bezier handles after a root at each end, on the `side` it belongs to. */
  const blade = (p: number[], thick: number, bevel: number, mat: THREE.Material, z: number, side: number) => {
    const s = new THREE.Shape();
    s.moveTo(p[0], p[1]);
    s.bezierCurveTo(p[2], p[3], p[4], p[5], p[6], p[7]);
    s.bezierCurveTo(p[8], p[9], p[10], p[11], p[12], p[13]);
    s.closePath();
    k.mesh(k.slab(s, thick, bevel, 3), mat, [0, 0, z], g).scale.y = side;
  };
  for (const side of [1, -1]) {
    // The horns: a dark gold blade, a bright one laid on it, and a dark groove with lamps between.
    blade(
      [-0.32, 0.2, 0.0, 0.56, 0.45, 0.62, 0.88, 0.42, 0.42, 0.46, 0.05, 0.38, -0.56, 0.16],
      0.05,
      0.02,
      deep,
      -0.01,
      side,
    );
    blade(
      [-0.25, 0.26, 0.05, 0.525, 0.45, 0.58, 0.8, 0.44, 0.42, 0.5, 0.08, 0.44, -0.34, 0.23],
      0.018,
      0.008,
      satin,
      0.032,
      side,
    );
    // The rear pair, short, swept out and back.
    blade(
      [-0.42, 0.2, -0.55, 0.38, -0.72, 0.43, -0.98, 0.4, -0.8, 0.34, -0.72, 0.28, -0.68, 0.16],
      0.036,
      0.014,
      deep,
      -0.02,
      side,
    );
    blade(
      [-0.5, 0.25, -0.6, 0.36, -0.74, 0.4, -0.9, 0.39, -0.78, 0.34, -0.7, 0.3, -0.64, 0.24],
      0.012,
      0.005,
      satin,
      0.008,
      side,
    );
    // Bronze clasps gripping the horn, and lamps on its spine, following its curve.
    const spine = new THREE.CubicBezierCurve3(
      V3(-0.36, side * 0.215, 0),
      V3(0.05, side * 0.47, 0),
      V3(0.44, side * 0.535, 0),
      V3(0.84, side * 0.428, 0),
    );
    for (let i = 0; i < 15; i++) {
      const t = 0.12 + i * 0.056,
        p = spine.getPoint(t),
        along = spine.getTangent(t),
        turn = Math.atan2(along.y, along.x);
      if (i % 3 === 0) {
        const wide = 0.155 * Math.sin(PI * Math.min(0.94, t * 0.9 + 0.1)) ** 0.8;
        k.mesh(k.rbox(0.026, wide, 0.116, 0.01), bronze, [p.x, p.y, 0], g).rotation.z = turn;
        k.mesh(new THREE.SphereGeometry(0.012, 12, 8), bright, [p.x, p.y, 0.058], g);
      } else k.mesh(new THREE.BoxGeometry(0.02, 0.008, 0.006), win, [p.x, p.y, 0.049], g).rotation.z = turn;
    }
    // The tip: a socket and a glowing pearl.
    const socket = k.mesh(
      k.lathe(
        [
          [-0.05, 0.012],
          [-0.02, 0.03],
          [0.012, 0.03],
          [0.02, 0.022],
        ],
        20,
      ),
      bronze,
      [0.86, side * 0.42, -0.008],
      g,
    );
    socket.rotation.z = -side * 0.45;
    k.mesh(new THREE.SphereGeometry(0.023, 16, 12), k.glow('#ffcf70', 1.6), [0.888, side * 0.407, -0.008], g);

    // Missile casemates: three to a side, each a bronze shoulder with an armoured hood and two lit tubes.
    for (let i = 0; i < 3; i++) {
      const x = 0.1 - i * 0.165,
        y = side * (0.278 - i * 0.004);
      k.mesh(k.rbox(0.13, 0.075, 0.075, 0.018), bronze, [x, y, 0.035], g);
      k.mesh(
        k.slab(
          k.mirrored([
            [0.055, 0],
            [0.03, 0.026],
            [-0.045, 0.026],
            [-0.055, 0],
          ]),
          0.014,
          0.006,
          1,
        ),
        gold,
        [x, y, 0.074],
        g,
      );
      k.mesh(new THREE.SphereGeometry(0.01, 12, 8), bright, [x - 0.02, y, 0.086], g);
      for (const e of [0.018, -0.018]) {
        k.mesh(
          k.lathe(
            [
              [0.05, 0.016],
              [0.082, 0.016],
              [0.082, 0.012],
              [0.066, 0.011],
            ],
            14,
          ),
          black,
          [x, y + e, 0.04],
          g,
        );
        k.mesh(new THREE.CircleGeometry(0.0115, 14).rotateY(PI / 2), amber, [x + 0.07, y + e, 0.04], g);
      }
    }
    // Rows of windows on the flanks, in fine bright sills.
    for (const [a, x0, x1, n] of [
      [0.95, -0.52, -0.25, 12],
      [0.95, 0.215, 0.49, 12],
      [1.85, -0.5, 0.48, 34],
    ]) {
      k.mesh(hull.stripe(x0 - 0.01, x1 + 0.01, side * (a + 0.045), side * (a + 0.045), 0.003), bright, [0, 0, 0], g);
      for (let i = 0; i < n; i++)
        if (k.rng() < 0.85)
          hull.put(
            k.mesh(new THREE.BoxGeometry(0.012, 0.009, 0.005), win, [0, 0, 0], g),
            x0 + ((x1 - x0) * i) / (n - 1),
            side * a,
          );
    }
    k.navLight(g, [-0.985, side * 0.4, -0.02], NAV(side), side > 0 ? 0 : 0.5);
  }

  // The web emitter: a bowl at the bow in a claw of four prongs, and in it the web itself, turning.
  k.mesh(
    k.lathe(
      [
        [-0.05, 0.035],
        [-0.03, 0.055],
        [0.01, 0.085],
        [0.035, 0.098],
        [0.042, 0.092],
        [0.015, 0.07],
        [0.0, 0.03],
        [0, 0],
      ],
      40,
    ),
    bronze,
    [0.92, 0, 0.01],
    g,
  );
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * FULL_TURN + PI / 4,
      y = Math.cos(a),
      z = Math.sin(a);
    k.mesh(
      k.taperTube(
        [
          V3(0.86, y * 0.05, 0.01 + z * 0.05),
          V3(0.93, y * 0.125, 0.01 + z * 0.12),
          V3(1.03, y * 0.13, 0.01 + z * 0.125),
          V3(1.1, y * 0.06, 0.01 + z * 0.06),
        ],
        0.016,
        0.004,
        20,
        10,
      ),
      bright,
      [0, 0, 0],
      g,
    );
  }
  const light = k.live(k.glow('#6ad8ff', 1.3));
  const emitter = k.moving(new THREE.Group());
  emitter.position.set(0.965, 0, 0.01);
  g.add(emitter);
  for (const r of [0.03, 0.055, 0.08])
    k.mesh(new THREE.TorusGeometry(r, 0.0035, 6, 6).rotateY(PI / 2), light, [0, 0, 0], emitter);
  for (let i = 0; i < 6; i++)
    k.mesh(
      new THREE.BoxGeometry(0.004, 0.005, 0.086),
      light,
      [0, Math.sin((i * PI) / 3) * 0.043, Math.cos((i * PI) / 3) * 0.043],
      emitter,
    ).rotation.x = (-i * PI) / 3;
  k.mesh(new THREE.SphereGeometry(0.02, 16, 12), light, [0, 0, 0], emitter);
  k.mesh(new THREE.ConeGeometry(0.012, 0.09, 12).rotateZ(-PI / 2), light, [0.05, 0, 0], emitter);

  // Engines in fluted drums.
  const engines = [];
  for (const [y, r] of [
    [0, 0.1],
    [0.17, 0.07],
    [-0.17, 0.07],
  ]) {
    k.mesh(
      k.lathe(
        [
          [-0.82, r * 0.8],
          [-0.82, r * 0.98],
          [-0.74, r * 1.05],
          [-0.62, r * 0.95],
          [-0.52, r * 0.5],
        ],
        32,
      ),
      gold,
      [0, y, 0],
      g,
    );
    for (const x of [-0.8, -0.73]) collar(k, g, [x, y, 0], r * 1.03, 0.02, bronze);
    engines.push(k.nozzle(g, -0.8, y, 0, r, r * 1.1));
  }
  return {
    group: g,
    engines,
    update(t) {
      emitter.rotation.x = t * 2;
      light.opacity = 0.7 + 0.25 * wave(t, 5);
    },
  };
};
