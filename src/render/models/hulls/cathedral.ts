// Gothic cathedral battleship: a stone-coloured hull with an arcade of lit
// arches down each flank and broadside casemates over it. On the deck stands
// a whole cathedral: a long gabled nave held up by flying buttresses, a
// transept, corner towers and a gilded great spire, with a rose window that
// looks out over a winged emblem and a riveted golden ram prow.

import * as THREE from 'three';
import { PI, NAV, V3 } from './kit.ts';
import type { HullBuilder, XYZ } from './kit.ts';
import { blocks, pipe, plate, row, steel, vent } from '../parts.ts';
import { wave } from '../../../maths/curves.ts';
import { FULL_TURN } from '../../../maths/angles.ts';

export const cathedral: HullBuilder = (m, k) => {
  const g = new THREE.Group();
  const shade = (f: number) => k.hull(new THREE.Color(m.color).multiplyScalar(f));
  const H = k.hull(m.color),
    pale = shade(1.2),
    D = shade(0.5);
  const A = k.hull(m.accent, { metalness: 0.7, roughness: 0.5 });
  const slate = k.plain('#5f6873', { roughness: 0.8, metalness: 0.2 }),
    gilt = k.plain(m.accent, { metalness: 0.75, roughness: 0.5 });
  const metal = steel(k),
    black = k.dark({ color: '#14130f' });
  const candle = '#ffcf8a';

  /** A square pinnacle: a shaft, a steep pyramid roof and a gilt ball on its tip. */
  const spire = ([x, y, z]: XYZ, w: number, shaft: number, roof: number, top: THREE.Material = slate) => {
    k.mesh(k.rbox(w, w, shaft, w * 0.08), H, [x, y, z + shaft / 2], g);
    k.mesh(k.rbox(w * 1.2, w * 1.2, w * 0.16, w * 0.05), pale, [x, y, z + shaft], g);
    k.mesh(
      new THREE.ConeGeometry(w * 0.68, roof, 4).rotateY(PI / 4).rotateX(PI / 2),
      top,
      [x, y, z + shaft + roof / 2],
      g,
    );
    k.mesh(new THREE.SphereGeometry(w * 0.09, 8, 6), gilt, [x, y, z + shaft + roof], g);
  };

  // Hull: keel, a recessed band for the arcade, and the main deck with a parapet.
  const lines: [number, number][] = [
    [0.95, 0],
    [0.93, 0.09],
    [0.78, 0.2],
    [0.55, 0.265],
    [-0.8, 0.295],
    [-0.93, 0.24],
    [-0.95, 0],
  ];
  k.mesh(k.slab(k.mirrored(lines), 0.06, 0.035), D, [0, 0, -0.09], g);
  k.mesh(k.slab(k.mirrored(lines), 0.12, 0.005), black, [0, 0, 0], g);
  k.mesh(k.slab(k.mirrored(lines), 0.03, 0.025), H, [0, 0, 0.075], g);
  k.mesh(
    k.slab(
      k.mirrored([
        [0.74, 0],
        [0.7, 0.1],
        [0.5, 0.185],
        [-0.76, 0.215],
        [-0.86, 0.15],
        [-0.86, 0],
      ]),
      0.03,
      0.012,
    ),
    D,
    [0, 0, 0.12],
    g,
  );

  // Ram prow: overlapping gilded plates over a wedge, riveted, with a steel beak.
  k.mesh(
    k.slab(
      k.mirrored([
        [1.2, 0],
        [1.16, 0.035],
        [0.9, 0.21],
        [0.72, 0.25],
        [0.68, 0.2],
        [0.68, 0],
      ]),
      0.12,
      0.035,
    ),
    A,
    [0, 0, -0.01],
    g,
  );
  for (const [x, w] of [
    [1.06, 0.1],
    [0.96, 0.17],
    [0.86, 0.225],
  ]) {
    k.mesh(
      k.slab(
        k.mirrored([
          [x + 0.06, 0],
          [x - 0.02, w],
          [x - 0.055, w],
          [x + 0.015, 0],
        ]),
        0.17,
        0.02,
      ),
      H,
      [0, 0, -0.01],
      g,
    );
    for (const side of [1, -1])
      for (let i = 1; i < 6; i++)
        k.mesh(
          new THREE.SphereGeometry(0.007, 8, 6),
          gilt,
          [x + 0.037 - (i / 6) * 0.075, side * (i / 6) * w, 0.096],
          g,
        );
  }
  k.mesh(new THREE.ConeGeometry(0.055, 0.2, 4).rotateZ(-PI / 2), metal, [1.17, 0, -0.01], g);

  // The winged emblem spread over the foredeck: feathers fanning back from a gilt disc.
  for (const side of [1, -1]) {
    for (let i = 0; i < 6; i++) {
      const feather = k.mesh(
        k.slab(
          k.outline([
            [0, -0.009],
            [0.13 + i * 0.012, -0.013],
            [0.15 + i * 0.012, 0],
            [0.13 + i * 0.012, 0.013],
            [0, 0.009],
          ]),
          0.008,
          0.003,
          1,
        ),
        gilt,
        [0.62 - i * 0.012, side * 0.025, 0.152 - i * 0.001],
        g,
      );
      feather.rotation.z = side * (1.25 + i * 0.19);
    }
  }
  k.mesh(
    k.disc(
      [
        [0.045, 0],
        [0.045, 0.01],
        [0.035, 0.018],
        [0.02, 0.012],
        [0, 0.02],
      ],
      28,
    ),
    gilt,
    [0.63, 0, 0.147],
    g,
  );

  // Nave: high walls with lancet windows, lower aisles either side, a slate roof with ribs and a gilt crest.
  const deck = 0.145;
  k.mesh(k.rbox(0.84, 0.15, 0.14, 0.008), H, [0.05, 0, deck + 0.07], g);
  k.mesh(gable(0.86, 0.175, 0.095), slate, [0.05, 0, deck + 0.14], g);
  k.mesh(new THREE.BoxGeometry(0.86, 0.01, 0.014), gilt, [0.05, 0, deck + 0.237], g);
  k.mesh(gable(0.03, 0.2, 0.115), pale, [0.475, 0, deck + 0.135], g); // the west front
  spire([0.475, 0.09, deck], 0.045, 0.17, 0.12);
  spire([0.475, -0.09, deck], 0.045, 0.17, 0.12);
  for (let i = 0; i < 13; i++) {
    k.mesh(gable(0.012, 0.19, 0.103), i % 3 ? metal : pale, [0.41 - i * 0.056, 0, deck + 0.138], g);
  }

  const engines = [];
  for (const side of [1, -1]) {
    // Battens along the roof's slope, and the aisle below it.
    for (const [y, z] of [
      [0.029, 0.066],
      [0.058, 0.034],
    ])
      k.mesh(new THREE.BoxGeometry(0.84, 0.006, 0.006), metal, [0.05, side * y, deck + 0.14 + z], g);
    k.mesh(k.rbox(0.78, 0.05, 0.065, 0.006), D, [0.03, side * 0.095, deck + 0.03], g);
    k.windows(g, [0.41, side * 0.121, deck + 0.04], [-0.32, side * 0.121, deck + 0.04], 14, 0.011, candle);
    k.windows(g, [0.385, side * 0.077, deck + 0.105], [-0.28, side * 0.077, deck + 0.105], 13, 0.013, candle);
    // Flying buttresses: an arch from each outer pier up to the nave wall.
    for (let i = 0; i < 8; i++) {
      const x = 0.355 - i * 0.092,
        y = 0.185;
      k.mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([
            V3(x, side * y, deck + 0.05),
            V3(x, side * 0.15, deck + 0.105),
            V3(x, side * 0.075, deck + 0.13),
          ]),
          10,
          0.009,
          6,
        ),
        pale,
        [0, 0, 0],
        g,
      );
      k.mesh(k.rbox(0.026, 0.03, 0.09, 0.004), H, [x, side * y, deck + 0.03], g);
      k.mesh(
        new THREE.ConeGeometry(0.017, 0.055, 4).rotateY(PI / 4).rotateX(PI / 2),
        slate,
        [x, side * y, deck + 0.1],
        g,
      );
    }

    // The arcade down the flank: pillars, a rail, and light behind them, in two storeys.
    const flank = (x: number) => side * (x > 0.55 ? 0.265 - (x - 0.55) * 0.28 : 0.265 + (0.55 - x) * 0.0222);
    for (let i = 0; i < 27; i++) {
      const x = 0.6 - i * 0.052,
        y = flank(x);
      k.mesh(new THREE.BoxGeometry(0.017, 0.03, 0.12), i % 3 ? H : pale, [x, y + side * 0.008, 0], g);
      if (i % 3 !== 1)
        k.windows(g, [x - 0.026, y + side * 0.004, 0.018], [x - 0.026, y + side * 0.004, 0.018], 1, 0.018, m.engine);
      k.windows(g, [x - 0.026, y + side * 0.004, -0.03], [x - 0.026, y + side * 0.004, -0.03], 1, 0.012, '#ff9a4a');
    }
    // Broadside casemates: gilded gun houses on the deck's edge, three barrels each, a shell hoist behind.
    for (let i = 0; i < 4; i++) {
      const x = 0.36 - i * 0.31,
        y = Math.abs(flank(x));
      k.mesh(
        k.slab(
          k.outline([
            [-0.085, -0.045],
            [0.085, -0.045],
            [0.07, 0.04],
            [-0.07, 0.04],
          ]),
          0.06,
          0.012,
        ),
        H,
        [x, side * y, 0.125],
        g,
      ).scale.y = side;
      k.mesh(
        k.slab(
          k.outline([
            [-0.06, -0.03],
            [0.06, -0.03],
            [0.05, 0.028],
            [-0.05, 0.028],
          ]),
          0.012,
          0.006,
        ),
        A,
        [x, side * y, 0.172],
        g,
      ).scale.y = side;
      row(
        k,
        g,
        [x - 0.04, side * (y - 0.012), 0.183],
        [x + 0.04, side * (y - 0.012), 0.183],
        4,
        [0.008, 0.03, 0.008],
        black,
      );
      for (const dx of [-0.045, 0, 0.045]) {
        k.mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.05, 14), gilt, [x + dx, side * (y + 0.06), 0.13], g);
        k.mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 12), metal, [x + dx, side * (y + 0.12), 0.13], g);
        k.mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.022, 12), black, [x + dx, side * (y + 0.18), 0.13], g);
      }
      // Between them, a statue's niche: a plinth and a small pinnacle.
      if (i < 3) spire([x - 0.155, side * (y - 0.005), 0.115], 0.034, 0.05, 0.07, gilt);
    }
    // Anti-boarding guns, and a parapet along the deck's edge forward.
    k.turret(g, [0.62, side * 0.2, 0.115], 0.028, side * 0.6);
    k.turret(g, [-0.78, side * 0.22, 0.148], 0.028, side * 2.2);
    row(k, g, [0.74, side * 0.195, 0.122], [0.57, side * 0.25, 0.122], 8, [0.012, 0.012, 0.03], pale);
    plate(
      k,
      g,
      [
        [-0.62, 0.225],
        [-0.7, 0.225],
        [-0.7, 0.275],
        [-0.62, 0.275],
      ],
      0.118,
      0.016,
      A,
      { mirror: false },
    );
    pipe(
      k,
      g,
      [
        [-0.72, side * 0.13, deck + 0.02],
        [-0.8, side * 0.17, deck + 0.02],
        [-0.9, side * 0.17, 0.09],
      ],
      0.009,
    );
    vent(k, g, [-0.82, side * 0.1, 0.152], 0.06, 0.06, 4);

    // Transept arm and the towers at the corners of the crossing.
    k.mesh(k.rbox(0.15, 0.15, 0.17, 0.01), H, [-0.44, side * 0.1, deck + 0.085], g);
    k.mesh(gable(0.17, 0.17, 0.09).rotateZ(PI / 2), slate, [-0.44, side * 0.1, deck + 0.17], g);
    k.mesh(gable(0.02, 0.19, 0.105).rotateZ(PI / 2), pale, [-0.44, side * 0.185, deck + 0.168], g);
    k.mesh(
      new THREE.CylinderGeometry(0.032, 0.032, 0.006, 20),
      k.glow('#ffb060', 0.9, 0.8),
      [-0.44, side * 0.178, deck + 0.12],
      g,
    );
    spire([-0.35, side * 0.15, deck], 0.05, 0.22, 0.15);
    spire([-0.53, side * 0.15, deck], 0.05, 0.22, 0.15);
    k.windows(g, [-0.324, side * 0.15, deck + 0.1], [-0.324, side * 0.15, deck + 0.19], 3, 0.012, candle);
    k.navLight(g, [-0.9, side * 0.27, 0.05], NAV(side), side > 0 ? 0 : 0.5);
  }

  // The crossing: a great tower with a rose window looking forward, corner pinnacles, and the gilded spire.
  k.mesh(k.rbox(0.17, 0.17, 0.33, 0.012), H, [-0.44, 0, deck + 0.165], g);
  k.mesh(k.rbox(0.195, 0.195, 0.025, 0.008), pale, [-0.44, 0, deck + 0.33], g);
  for (const dx of [0.08, -0.08])
    for (const dy of [0.08, -0.08]) spire([-0.44 + dx, dy, deck + 0.33], 0.024, 0.03, 0.07, gilt);
  k.mesh(
    k
      .lathe(
        [
          [0, 0.075],
          [0.05, 0.068],
          [0.06, 0.056],
          [0.2, 0.026],
          [0.21, 0.03],
          [0.225, 0.02],
          [0.33, 0],
        ],
        8,
      )
      .rotateY(-PI / 2),
    A,
    [-0.44, 0, deck + 0.34],
    g,
  );
  const rose = k.mesh(
    new THREE.CircleGeometry(0.042, 24).rotateY(PI / 2),
    k.live(k.glow('#ffb060', 1.2)),
    [-0.353, 0, deck + 0.28],
    g,
  );
  k.mesh(new THREE.TorusGeometry(0.044, 0.007, 8, 28).rotateY(PI / 2), gilt, [-0.353, 0, deck + 0.28], g);
  for (let i = 0; i < 4; i++)
    k.mesh(new THREE.BoxGeometry(0.006, 0.005, 0.084), gilt, [-0.351, 0, deck + 0.28], g).rotation.x = (i / 4) * PI;

  // Choir and apse behind it, a ribbed half dome.
  k.mesh(k.rbox(0.17, 0.15, 0.14, 0.008), H, [-0.6, 0, deck + 0.07], g);
  k.mesh(gable(0.17, 0.175, 0.095), slate, [-0.6, 0, deck + 0.14], g);
  k.mesh(new THREE.BoxGeometry(0.17, 0.01, 0.014), gilt, [-0.6, 0, deck + 0.237], g);
  k.mesh(new THREE.CylinderGeometry(0.08, 0.085, 0.13, 28).rotateX(PI / 2), H, [-0.69, 0, deck + 0.065], g);
  k.mesh(
    new THREE.SphereGeometry(0.086, 28, 10, 0, FULL_TURN, 0, PI / 2).rotateX(PI / 2),
    slate,
    [-0.69, 0, deck + 0.13],
    g,
  );
  for (let i = 0; i < 6; i++)
    k.mesh(
      new THREE.TorusGeometry(0.088, 0.004, 5, 20, PI).rotateX(PI / 2),
      gilt,
      [-0.69, 0, deck + 0.13],
      g,
    ).rotation.z = (i / 6) * PI;
  blocks(
    k,
    g,
    [
      [0.5, 0.115],
      [0.42, 0.125],
      [0.42, 0.165],
      [0.5, 0.165],
    ],
    deck,
    { cell: 0.03, height: 0.03, material: H },
  );

  // Engines in a buttressed block.
  k.mesh(k.rbox(0.1, 0.52, 0.22, 0.03), black, [-0.96, 0, 0], g);
  row(k, g, [-0.965, -0.25, 0], [-0.965, 0.25, 0], 7, [0.1, 0.022, 0.25], D);
  for (const [y, z, r] of [
    [0.13, 0.05, 0.09],
    [-0.13, 0.05, 0.09],
    [0.13, -0.07, 0.07],
    [-0.13, -0.07, 0.07],
    [0, 0, 0.06],
  ])
    engines.push(k.nozzle(g, -1.0, y, z, r, r * 1.1));
  k.navLight(g, [1.262, 0, -0.01], '#ffffff', 0.3);
  return {
    group: g,
    engines,
    update(t) {
      rose.material.opacity = 0.75 + 0.2 * wave(t, 1.5);
    },
  };
};

/** A pitched roof with its ridge along X, `length` by `width` and `height` tall, standing on z = 0. */
function gable(length: number, width: number, height: number): THREE.BufferGeometry {
  const end = new THREE.Shape([
    new THREE.Vector2(-width / 2, 0),
    new THREE.Vector2(width / 2, 0),
    new THREE.Vector2(0, height),
  ]);
  // Drawn in XY and extruded along Z, then stood up: x -> y, y -> z, z -> x.
  return new THREE.ExtrudeGeometry(end, { depth: length, bevelEnabled: false })
    .translate(0, 0, -length / 2)
    .applyMatrix4(new THREE.Matrix4().makeBasis(V3(0, 1, 0), V3(0, 0, 1), V3(1, 0, 0)));
}
