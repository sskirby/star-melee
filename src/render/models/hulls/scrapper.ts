// Ork kroozer: a lopsided heap of mismatched plates, bolted and welded round
// a toothy red prow with tusks. A lattice crane swings a great claw over the
// deck, one oversized gun shares it with a crooked fort, smaller guns jut every
// which way, and a boiler feeds smoking stacks and engines of different sizes.

import * as THREE from 'three';
import { V3, PI } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { collar, mast, pipe, row, steel, vent } from '../parts.ts';
import { lerp, wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const scrapper: HullBuilder = (m, k) => {
  const g = new THREE.Group(),
    r = k.rng;
  const base = new THREE.Color(m.color);
  const scrap = (color: THREE.Color) => k.hull(color, { plating: 'scrap', roughness: 0.8, metalness: 0.4 });
  const grey = scrap(base.clone().multiplyScalar(1.7));
  const rust = scrap(base.clone().lerp(new THREE.Color('#a85c28'), 0.6).multiplyScalar(1.5));
  const red = scrap(new THREE.Color(m.accent).multiplyScalar(1.35));
  const metal = steel(k, '#6b665e'),
    black = k.dark({ color: '#1b1c1e' });
  const bone = k.plain('#cfc6a4', { roughness: 0.65, metalness: 0.05 });
  const ochre = k.plain('#a5802c', { roughness: 0.75, metalness: 0.3 }); // the crane was somebody's dockyard's
  const bolt = new THREE.SphereGeometry(0.0075, 6, 4);

  /** A sheet of scrap bolted down at its edges, lying at `at`, l by w, turned by `turn` and tilted a little. */
  const sheet = (parent: THREE.Object3D, at: XYZ, l: number, w: number, mat: THREE.Material, turn = 0, tilt = 0) => {
    const s = new THREE.Group();
    s.position.set(...at);
    s.rotation.set(tilt, tilt * 0.6, turn);
    // Cut roughly: each corner somewhere near where it should be.
    const cut = (x: number, y: number): [number, number] => [
      ((x * l) / 2) * (0.84 + r() * 0.16),
      ((y * w) / 2) * (0.84 + r() * 0.16),
    ];
    k.mesh(k.slab(k.outline([cut(1, 1), cut(-1, 1), cut(-1, -1), cut(1, -1)]), 0.022, 0.004, 1), mat, [0, 0, 0], s);
    for (const x of [-0.36, 0, 0.36]) for (const y of [-0.36, 0.36]) k.mesh(bolt, metal, [x * l, y * w, 0.016], s);
    parent.add(s);
  };

  // The hull: a dented box, a keel under it, and a bulge down one side that the other lacks.
  k.mesh(k.rbox(1.15, 0.58, 0.24, 0.04), grey, [-0.15, 0, 0], g);
  k.mesh(k.rbox(0.95, 0.34, 0.14, 0.04), black, [-0.12, 0, -0.15], g);
  k.mesh(k.rbox(0.62, 0.16, 0.2, 0.05), rust, [-0.28, 0.33, -0.015], g).rotation.z = -0.05;
  row(k, g, [-0.52, 0.335, 0.088], [-0.04, 0.31, 0.088], 9, [0.018, 0.13, 0.022], metal, -0.05);
  // Deck: patched all over in overlapping sheets, no two alike.
  for (let i = 0; i < 7; i++) {
    for (let j = 0; j < 4; j++) {
      if (r() < 0.3) continue; // (bare hull shows here)
      const mat = [grey, rust, grey, rust, red][Math.floor(r() * 4.5)];
      sheet(
        g,
        [
          -0.63 + i * 0.155 + (r() - 0.5) * 0.05,
          -0.215 + j * 0.142 + (r() - 0.5) * 0.03,
          0.122 + ((i * 3 + j * 5) % 7) * 0.003,
        ],
        0.16 + r() * 0.07,
        0.13 + r() * 0.06,
        mat,
        (r() - 0.5) * 0.4,
        (r() - 0.5) * 0.06,
      );
    }
  }
  // Flanks: armour hung over the side like shingles, some of it lower than the rest.
  for (const side of [1, -1]) {
    for (let i = 0; i < 6; i++) {
      const hung = new THREE.Group();
      hung.position.set(-0.6 + i * 0.165, side * (side > 0 && i < 4 ? 0.415 - i * 0.008 : 0.298), -0.02 - r() * 0.03);
      hung.rotation.x = -side * (PI / 2 - 0.12);
      g.add(hung);
      sheet(
        hung,
        [0, 0, (i % 2) * 0.012],
        0.2,
        0.2 + r() * 0.08,
        [rust, grey, red][(i + (side > 0 ? 0 : 2)) % 3],
        (r() - 0.5) * 0.2,
      );
    }
  }

  // Prow: a red beak of three thick layers, brows over glowing eyes, and a dag-tooth border painted across it.
  k.mesh(
    k.slab(
      k.mirrored([
        [0.72, 0.12],
        [0.6, 0.33],
        [0.34, 0.35],
        [0.36, 0],
      ]),
      0.2,
      0.04,
    ),
    red,
    [0, 0, 0],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.69, 0.08],
        [0.58, 0.25],
        [0.44, 0.27],
        [0.4, 0],
      ]),
      0.04,
      0.012,
      1,
    ),
    red,
    [0, 0, 0.155],
    g,
  );
  k.mesh(
    k.slab(
      k.mirrored([
        [0.66, 0.03],
        [0.5, 0.06],
        [0.33, 0.05],
        [0.33, 0],
      ]),
      0.05,
      0.015,
      1,
    ),
    metal,
    [0, 0, 0.19],
    g,
  );
  for (let i = 0; i < 4; i++) k.mesh(new THREE.SphereGeometry(0.012, 8, 6), black, [0.37 + i * 0.08, 0, 0.23], g);
  for (let i = 0; i < 9; i++) {
    const y = lerp(-0.29, 0.29, i / 8);
    k.mesh(
      k.slab(
        k.outline([
          [0.036, 0],
          [-0.03, 0.03],
          [-0.03, -0.03],
        ]),
        0.006,
        0,
      ),
      bone,
      [0.385, y, 0.142],
      g,
    );
  }
  for (const side of [1, -1]) {
    k.mesh(new THREE.SphereGeometry(0.05, 16, 10), black, [0.58, side * 0.135, 0.17], g).scale.set(1.2, 1, 0.6);
    k.mesh(new THREE.SphereGeometry(0.027, 14, 10), k.glow('#ff4020', 1.9), [0.592, side * 0.135, 0.19], g);
    const brow = k.mesh(k.rbox(0.05, 0.15, 0.04, 0.01), metal, [0.545, side * 0.14, 0.205], g);
    brow.rotation.z = side * 0.45;
    // Tusks, hooked round from the cheeks (one of them lost its tip to somebody).
    const long = side > 0 ? 1 : 0.72;
    k.mesh(
      k.taperTube(
        [
          V3(0.52, side * 0.34, -0.02),
          V3(0.64, side * 0.44, 0),
          V3(0.64 + 0.2 * long, side * 0.46, 0.03),
          V3(0.64 + 0.38 * long, side * 0.37, 0.05),
        ],
        0.042,
        side > 0 ? 0.004 : 0.02,
        24,
        12,
      ),
      bone,
      [0, 0, 0],
      g,
    );
    if (side < 0) k.mesh(new THREE.IcosahedronGeometry(0.021, 0), bone, [0.64 + 0.38 * long, side * 0.37, 0.05], g); // the stump
    collar(k, g, [0.655, side * 0.442, 0.003], 0.04, 0.03, metal);
    k.mesh(k.rbox(0.13, 0.08, 0.14, 0.02), rust, [0.51, side * 0.345, -0.01], g);
  }
  // The jaw: an iron gum set with teeth of all sizes, chattering.
  const jaw = k.moving(new THREE.Group());
  jaw.position.set(0.74, 0, 0);
  g.add(jaw);
  k.mesh(k.rbox(0.07, 0.48, 0.19, 0.02), black, [0, 0, 0], jaw);
  for (let i = 0; i < 8; i++)
    for (const z of [0.065, -0.065]) {
      const y = -0.21 + i * 0.06 + (z > 0 ? 0 : 0.02),
        l = 0.09 + r() * 0.07,
        w = 0.018 + r() * 0.008;
      k.mesh(
        k.taperTube([V3(0.01, 0, 0), V3(l * 0.6, 0, z * 0.12), V3(l, 0, -z * 0.35)], w, 0.002, 8, 8),
        bone,
        [0.02, y, z],
        jaw,
      );
      k.mesh(new THREE.TorusGeometry(w, 0.005, 6, 12).rotateY(PI / 2), metal, [0.038, y, z], jaw);
    }

  // The fort: crooked storeys with battlements, slit windows and a ragged banner pole.
  const fort = new THREE.Group();
  fort.position.set(-0.36, -0.13, 0.12);
  fort.rotation.z = -0.08;
  g.add(fort);
  k.mesh(k.rbox(0.36, 0.27, 0.16, 0.015), rust, [0, 0, 0.07], fort);
  k.mesh(k.rbox(0.22, 0.2, 0.12, 0.012), grey, [-0.05, 0.015, 0.2], fort).rotation.z = 0.14;
  k.mesh(k.rbox(0.13, 0.13, 0.08, 0.01), red, [-0.07, 0.02, 0.29], fort).rotation.z = -0.1;
  sheet(fort, [0.12, -0.03, 0.155], 0.13, 0.2, red, 0.12);
  sheet(fort, [-0.07, 0.02, 0.334], 0.1, 0.1, grey, 0.3);
  for (const y of [-0.125, 0.125]) row(k, fort, [-0.16, y, 0.165], [0.16, y, 0.165], 7, [0.028, 0.022, 0.045], metal);
  row(k, fort, [0.172, -0.1, 0.16], [0.172, 0.1, 0.16], 5, [0.02, 0.026, 0.045], metal);
  for (const y of [-0.05, 0, 0.05])
    k.mesh(
      new THREE.BoxGeometry(0.008, 0.028, 0.012),
      k.glow('#ffb050', 1.3),
      [0.062, y + 0.02, 0.215],
      fort,
    ).rotation.z = 0.14;
  mast(k, fort, [-0.12, -0.06, 0.24], 0.2, 2);

  // The big gun: a riveted drum of a turret, slightly off true, with a banded barrel far too large for it.
  const gun = new THREE.Group();
  gun.position.set(0.15, 0.17, 0.13);
  gun.rotation.z = 0.1;
  g.add(gun);
  k.mesh(
    k.disc(
      [
        [0.12, 0],
        [0.12, 0.03],
        [0.1, 0.035],
        [0.1, 0.09],
        [0.085, 0.115],
        [0, 0.12],
      ],
      14,
    ),
    rust,
    [0, 0, 0],
    gun,
  );
  for (let i = 0; i < 14; i++)
    k.mesh(bolt, metal, [Math.cos(i * 0.449) * 0.11, Math.sin(i * 0.449) * 0.11, 0.035], gun);
  k.mesh(
    k.lathe(
      [
        [0, 0.05],
        [0.12, 0.05],
        [0.14, 0.04],
        [0.33, 0.036],
        [0.34, 0.055],
        [0.41, 0.058],
        [0.42, 0.045],
        [0.38, 0.034],
        [0.3, 0.03],
      ],
      20,
    ),
    black,
    [0.05, 0, 0.08],
    gun,
  );
  for (const x of [0.12, 0.23, 0.31]) collar(k, gun, [x, 0, 0.08], x < 0.2 ? 0.052 : 0.041, 0.022, metal);
  k.mesh(k.rbox(0.07, 0.07, 0.04, 0.01), red, [-0.05, 0, 0.125], gun);

  // The crane: a turntable, a lattice boom, a counterweight of whatever was heavy, and cable to the claw.
  const crane = new THREE.Group();
  crane.position.set(-0.1, 0.03, 0.12);
  g.add(crane);
  k.mesh(
    k.disc(
      [
        [0.1, 0],
        [0.1, 0.05],
        [0.075, 0.06],
        [0.07, 0.17],
        [0, 0.17],
      ],
      24,
    ),
    metal,
    [0, 0, 0],
    crane,
  );
  row(k, crane, [-0.06, -0.075, 0.1], [0.06, -0.075, 0.1], 4, [0.012, 0.02, 0.12], black);
  const boom = new THREE.Group();
  boom.position.set(0, 0, 0.19);
  boom.rotation.y = -0.12;
  crane.add(boom);
  const bar = (a: XYZ, b: XYZ, radius: number, mat: THREE.Material) => {
    const from = V3(...a),
      to = V3(...b),
      rod = k.mesh(
        new THREE.CylinderGeometry(radius, radius, from.distanceTo(to), 6),
        mat,
        from.clone().lerp(to, 0.5).toArray(),
        boom,
      );
    rod.quaternion.setFromUnitVectors(V3(0, 1, 0), to.sub(from).normalize());
  };
  const half = (x: number) => lerp(0.045, 0.026, x / 0.62);
  for (const y of [1, -1])
    for (const z of [1, -1]) bar([-0.1, y * 0.045, z * 0.03], [0.62, y * 0.026, z * 0.02], 0.01, ochre);
  for (let i = 0; i < 9; i++) {
    const x0 = i * 0.069,
      x1 = x0 + 0.069,
      flip = i % 2 ? 1 : -1;
    bar([x0, flip * half(x0), 0.026], [x1, -flip * half(x1), 0.024], 0.0055, metal);
    bar([x0, 0.04, flip * 0.026], [x1, 0.036, -flip * 0.024], 0.0055, metal);
    bar([x0, -0.04, -flip * 0.026], [x1, -0.036, flip * 0.024], 0.0055, metal);
  }
  k.mesh(k.rbox(0.12, 0.15, 0.1, 0.02), red, [-0.13, 0, 0], boom);
  k.mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.09, 16), black, [0.02, 0, 0.06], boom);
  pipe(
    k,
    boom,
    [
      [0.02, 0, 0.095],
      [0.3, 0, 0.07],
      [0.6, 0, 0.045],
    ],
    0.006,
    black,
  );
  k.mesh(k.rbox(0.07, 0.075, 0.07, 0.015), metal, [0.635, 0, 0], boom);
  const claw = k.moving(new THREE.Group()); // gone from the crane while it is out on its chain
  claw.position.set(0.66, 0, 0.27);
  crane.add(claw);
  k.mesh(
    k.lathe(
      [
        [-0.03, 0.03],
        [-0.02, 0.062],
        [0.03, 0.068],
        [0.05, 0.04],
        [0.055, 0],
      ],
      20,
    ),
    black,
    [0, 0, 0],
    claw,
  );
  collar(k, claw, [0.005, 0, 0], 0.066, 0.02, red);
  const prongs = [0, 1, 2].map((i) => {
    // `finger` goes round the wrist; the `talon` in it opens and shuts.
    const finger = k.moving(new THREE.Group()),
      talon = k.moving(new THREE.Group());
    claw.add(finger);
    finger.add(talon);
    k.mesh(
      k.taperTube([V3(0.01, 0, 0.03), V3(0.09, 0, 0.11), V3(0.2, 0, 0.09), V3(0.28, 0, 0)], 0.03, 0.005, 20, 8),
      red,
      [0, 0, 0],
      talon,
    );
    k.mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.07, 10), metal, [0.09, 0, 0.105], talon);
    k.mesh(
      new THREE.CylinderGeometry(0.009, 0.009, 0.1, 8).rotateZ(PI / 2).rotateY(-0.5),
      metal,
      [0.07, 0, 0.055],
      talon,
    );
    return { finger, talon, turn: (i / 3) * FULL_TURN };
  });

  // Dakka: guns wherever they fit, each with a breech, a jacket of rings and a flared muzzle.
  for (const [x, y, z, a, s] of [
    [0.33, 0.33, 0.05, 0.16, 1],
    [0.33, -0.33, 0.05, -0.18, 1.2],
    [0.06, 0.4, -0.05, 0.3, 0.9],
    [0.1, -0.33, -0.04, -0.26, 1],
    [-0.12, -0.33, 0.05, -0.5, 0.8],
    [0.18, -0.24, 0.17, -0.07, 1.25],
    [0.18, -0.16, 0.17, -0.02, 1.05],
  ]) {
    const dakka = new THREE.Group();
    dakka.position.set(x, y, z);
    dakka.rotation.z = a;
    dakka.scale.setScalar(s);
    g.add(dakka);
    k.mesh(k.rbox(0.09, 0.055, 0.055, 0.01), rust, [0, 0, 0], dakka);
    k.mesh(
      k.lathe(
        [
          [0.03, 0.015],
          [0.21, 0.013],
          [0.225, 0.024],
          [0.265, 0.028],
          [0.265, 0.018],
          [0.24, 0.012],
        ],
        12,
      ),
      black,
      [0, 0, 0],
      dakka,
    );
    row(k, dakka, [0.07, 0, 0], [0.16, 0, 0], 4, [0.012, 0.042, 0.042], metal);
  }

  // Boiler, lying across the stern, strapped down, with pipes to the stacks and the engines.
  const boiler = new THREE.Group();
  boiler.position.set(-0.61, 0.13, 0.17);
  boiler.rotation.z = PI / 2 - 0.08;
  g.add(boiler);
  k.mesh(
    k.lathe(
      [
        [-0.16, 0],
        [-0.15, 0.05],
        [-0.12, 0.075],
        [0.12, 0.075],
        [0.15, 0.05],
        [0.16, 0],
      ],
      28,
    ),
    rust,
    [0, 0, 0],
    boiler,
  );
  for (const x of [-0.09, 0, 0.09]) collar(k, boiler, [x, 0, 0], 0.076, 0.022, metal);
  for (const [x, y, h, w] of [
    [-0.45, 0.2, 0.2, 0.036],
    [-0.47, 0.09, 0.28, 0.042],
    [-0.63, -0.2, 0.16, 0.03],
  ]) {
    const stack = k.mesh(
      k.disc(
        [
          [w * 1.25, 0],
          [w, 0.03],
          [w, h * 0.7],
          [w * 1.3, h * 0.74],
          [w * 1.3, h * 0.92],
          [w * 1.05, h],
          [w * 0.8, h],
          [w * 0.75, h * 0.6],
        ],
        18,
      ),
      black,
      [x, y, 0.12],
      g,
    );
    stack.rotation.y = -0.12;
    k.mesh(new THREE.TorusGeometry(w * 1.06, 0.006, 6, 18), metal, [x - h * 0.05, y, 0.12 + h * 0.42], g);
    k.mesh(new THREE.CircleGeometry(w * 0.8, 16), k.glow(m.engine, 1.1), [x - h * 0.09, y, 0.12 + h * 0.8], g);
  }
  pipe(
    k,
    g,
    [
      [-0.6, 0.27, 0.2],
      [-0.56, 0.3, 0.2],
      [-0.47, 0.27, 0.17],
      [-0.45, 0.22, 0.17],
    ],
    0.014,
  );
  pipe(
    k,
    g,
    [
      [-0.6, -0.01, 0.18],
      [-0.58, -0.06, 0.2],
      [-0.62, -0.14, 0.18],
      [-0.63, -0.19, 0.17],
    ],
    0.012,
    rust,
  );
  pipe(
    k,
    g,
    [
      [-0.26, 0.12, 0.13],
      [-0.27, 0.2, 0.17],
      [-0.2, 0.25, 0.16],
      [0.02, 0.25, 0.15],
    ],
    0.011,
  );
  vent(k, g, [-0.3, 0.12, 0.155], 0.13, 0.12, 5, 0.1, m.engine);

  // Engines: three that never matched, on a bulkhead of their own, each with its own idea of a housing.
  k.mesh(k.rbox(0.06, 0.52, 0.24, 0.015), metal, [-0.73, 0, 0], g);
  const engines = [
    [0.16, 0, 0.12, 0.14],
    [-0.17, 0.02, 0.085, 0.12],
    [-0.02, -0.1, 0.06, 0.1],
  ].map(([y, z, w, l], i) => {
    collar(k, g, [-0.765, y, z], w * 0.86, 0.05, [red, rust, grey][i]);
    for (let j = 0; j < 8; j++)
      k.mesh(bolt, metal, [-0.765, y + Math.cos((j * PI) / 4) * w * 0.9, z + Math.sin((j * PI) / 4) * w * 0.9], g);
    return k.nozzle(g, -0.76, y, z, w, l);
  });
  return {
    group: g,
    engines,
    update(t, _ship, clawOut) {
      claw.visible = !clawOut;
      const open = 0.25 + 0.2 * wave(t, 1.3);
      for (const p of prongs) {
        p.talon.rotation.y = -open;
        p.finger.rotation.x = p.turn + t * 0.3;
      }
      jaw.position.x = 0.74 + 0.01 * wave(t, 7);
    },
  };
};
