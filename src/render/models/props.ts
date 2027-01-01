// Procedural meshes for drones and the bigger projectiles. They share the ship
// models' materials and detail maps (see `kit` in models.ts) so the whole
// battlefield has the same look. (Asteroids are in rocks.ts.)
//
// Drones and projectiles are built once per look and color, then cloned, since
// some weapons fire many shots a second. Parts that move carry
// `userData.anim` and are driven by `animateParts` each frame.

import * as THREE from 'three';
import { kit } from './models.ts';
import { markShared } from '../dispose.ts';
import { markMoving, mergeHull } from './hull-merge.ts';
import { lookUp } from '../../maths/util.ts';
import { CLAW_EYE, CLAW_SCALE } from './claw-shape.ts';
import type { Color, DroneType, ModelConfig } from '../../config/types.ts';
import { wave } from '../../maths/curves.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { ring } from './parts.ts';
import { PI, V3 } from './hulls/kit.ts';

/** How a moving part of a drone or projectile animates (see animateParts). */
export type PartAnim =
  | { type: 'spin' | 'orbit' | 'blink'; speed: number }
  | { type: 'flicker'; base: number; amount: number }
  /** Opened and shut by the claw's own view. */
  | { type: 'jaw' }
  | { type: 'twitch'; amp: number; speed: number; phase: number; axis: 'x' | 'y' | 'z'; sign: number };

/** A built drone or projectile: its mesh and the parts that move. */
export interface Prop {
  obj: THREE.Object3D;
  anim: THREE.Object3D[];
}

/** The name of what a drone shows only while it flies. */
export const EXHAUST = 'exhaust';
/** The name of a limpet's model. */
export const LIMPET = 'limpet';

/** `owner` is the colour of the player it belongs to, for its lights and exhaust. A shot has one only if players need to tell whose it is. */
type DroneBuilder = (hullColor: Color, owner: Color) => THREE.Object3D;
type ProjectileBuilder = (color: Color, hullColor: Color, owner?: Color) => THREE.Object3D;

const { hull, organic, plain, dark, glass, glow, lathe, slab, mirrored, taperTube, mesh } = kit;

// ---------------------------------------------------------------- drones

const drones: Record<string, DroneBuilder> = {
  // Strike fighter: a small delta-wing craft in the carrier's colors, with
  // trim and engine in the player's.
  fighter(hullColor, owner) {
    const g = new THREE.Group();
    const H = hull(hullColor);
    mesh(
      lathe(
        [
          [-0.9, 0.12],
          [-0.6, 0.24],
          [0.3, 0.22],
          [0.9, 0.08],
          [1.15, 0],
        ],
        16,
      ),
      H,
      [0, 0, 0],
      g,
    ).scale.z = 0.7;
    mesh(
      slab(
        mirrored([
          [0.35, 0],
          [-0.55, 0.95],
          [-0.8, 0.95],
          [-0.7, 0],
        ]),
        0.05,
        0.02,
      ),
      H,
      [0, 0, -0.02],
      g,
    );
    for (const side of [1, -1]) {
      mesh(new THREE.BoxGeometry(0.22, 0.1, 0.07), plain(owner, { roughness: 0.5 }), [-0.62, side * 0.85, -0.01], g);
      const gun = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), dark(), [0.3, side * 0.3, -0.03], g);
      gun.rotation.z = PI / 2;
    }
    const canopy = mesh(new THREE.SphereGeometry(0.12, 12, 8), glass(), [0.35, 0, 0.12], g);
    canopy.scale.set(1.8, 0.8, 0.6);
    mesh(new THREE.SphereGeometry(0.12, 10, 8), ownerLight(owner), [-0.92, 0, 0], g).scale.set(0.6, 1, 1);
    addFlame(g, [-0.95, 0, 0], 0.16, 1.2, ownerLight(owner));
    return g;
  },

  // Leech drone: a crystal tick with a lit core, six legs and two glowing
  // mandibles that flex as it hunts.
  leech(hullColor, owner) {
    const g = new THREE.Group();
    const shell = plain(hullColor, {
      roughness: 0.3,
      metalness: 0.1,
      transparent: true,
      opacity: 0.75,
      emissive: hullColor,
      emissiveIntensity: 0.3,
      flatShading: true,
      depthWrite: false,
    });
    const body = mesh(
      lathe(
        [
          [-0.75, 0],
          [-0.3, 0.42],
          [0.35, 0.36],
          [0.8, 0],
        ],
        6,
      ),
      shell,
      [0, 0, 0],
      g,
    );
    body.scale.z = 0.7;
    mesh(
      lathe(
        [
          [-0.5, 0],
          [0, 0.16],
          [0.5, 0],
        ],
        6,
      ),
      ownerLight(owner),
      [0, 0, 0],
      g,
    );
    [0.25, -0.05, -0.35].forEach((x, i) => {
      for (const side of [1, -1]) {
        const leg = new THREE.Group();
        leg.position.set(x, side * 0.3, 0);
        mesh(
          taperTube(
            [V3(0, 0, 0), V3(0.05, side * 0.4, 0.15), V3(0.25 - i * 0.15, side * 0.75, -0.1)],
            0.07,
            0.015,
            12,
            5,
          ),
          shell,
          [0, 0, 0],
          leg,
        );
        leg.userData.anim = {
          type: 'twitch',
          amp: 0.25,
          speed: 9,
          phase: i * 1.3 + (side > 0 ? 0 : 0.6),
          axis: 'z',
          sign: side,
        };
        g.add(leg);
      }
    });
    for (const side of [1, -1]) {
      const jaw = new THREE.Group();
      jaw.position.set(0.7, side * 0.12, 0);
      mesh(
        taperTube([V3(0, 0, 0), V3(0.25, side * 0.12, 0), V3(0.45, -side * 0.02, 0)], 0.05, 0.01, 10, 5),
        ownerLight(owner),
        [0, 0, 0],
        jaw,
      );
      jaw.userData.anim = { type: 'twitch', amp: 0.35, speed: 6, phase: 0, axis: 'z', sign: -side };
      g.add(jaw);
    }
    addFlame(g, [-0.7, 0, 0], 0.2, 1.2, ownerLight(owner));
    return g;
  },

  // Spore swarmer: a fat little bio-dart with a glowing sac, a bone beak and
  // two beating fins.
  swarmer(hullColor, owner) {
    const g = new THREE.Group();
    const skin = organic('chitin', 1, { color: hullColor, roughness: 0.4 });
    mesh(
      lathe(
        [
          [-0.8, 0],
          [-0.5, 0.35],
          [0.2, 0.42],
          [0.6, 0.25],
          [0.9, 0],
        ],
        12,
      ),
      skin,
      [0, 0, 0],
      g,
    ).scale.z = 0.7;
    const beak = mesh(
      new THREE.ConeGeometry(0.16, 0.5, 6),
      plain('#e0d4b0', { roughness: 0.6, metalness: 0 }),
      [1.05, 0, 0],
      g,
    );
    beak.rotation.z = -PI / 2;
    const sac = mesh(new THREE.SphereGeometry(0.28, 12, 8), ownerLight(owner, 0.85), [-0.2, 0, 0.22], g);
    sac.userData.anim = { type: 'flicker', base: 1, amount: 0.25 };
    for (const side of [1, -1]) {
      const fin = new THREE.Group();
      fin.position.set(-0.2, side * 0.3, 0);
      mesh(
        slab(
          mirrored([
            [0.2, 0],
            [-0.3, 0.5],
            [-0.5, 0.45],
            [-0.3, 0],
          ]),
          0.04,
          0.015,
        ),
        skin,
        [0, 0, 0],
        fin,
      ).scale.y = side;
      fin.userData.anim = { type: 'twitch', amp: 0.45, speed: 18, phase: 0, axis: 'x', sign: side };
      g.add(fin);
    }
    addFlame(g, [-0.75, 0, 0], 0.22, 1.3, ownerLight(owner));
    return g;
  },
};

// Third wave.
const wave3Drones: Record<string, DroneBuilder> = {
  // Boarding pod: a squat armoured capsule with a ring of grappling spikes on
  // the nose and an exhaust in the player's color.
  boarder(hullColor, owner) {
    const g = new THREE.Group();
    const H = hull(hullColor, { roughness: 0.7 });
    mesh(
      lathe(
        [
          [-0.9, 0.3],
          [-0.7, 0.55],
          [0.4, 0.58],
          [0.8, 0.4],
          [0.95, 0],
        ],
        12,
      ),
      H,
      [0, 0, 0],
      g,
    ).scale.z = 0.8;
    mesh(
      lathe(
        [
          [0.1, 0.62],
          [0.3, 0.62],
        ],
        12,
      ),
      plain('#8a2a1a', { roughness: 0.6 }),
      [0, 0, 0],
      g,
    );
    const spikes = new THREE.Group();
    ring(6, 0.3, (y, z) => {
      mesh(new THREE.ConeGeometry(0.07, 0.5, 5), dark(), [0.95, y, z], spikes).rotation.z = -PI / 2;
    });
    spikes.userData.anim = { type: 'spin', speed: 4 };
    g.add(spikes);
    addFlame(g, [-0.95, 0, 0], 0.22, 0.9, ownerLight(owner));
    return g;
  },

  // Limpet: a ridged, fleshy cone of a shell on a ring of sucking feet, with a light at its top that says whose it is.
  limpet(hullColor, owner) {
    const g = new THREE.Group();
    const shell = organic('chitin', 1, {
      color: new THREE.Color(hullColor).lerp(new THREE.Color('#e0d4b0'), 0.35),
      roughness: 0.55,
    });
    const foot = organic('flesh', 1, { color: hullColor, roughness: 0.4 });
    mesh(
      lathe(
        [
          [-0.3, 0.95],
          [-0.15, 1],
          [0.15, 0.72],
          [0.5, 0.36],
          [0.7, 0.2],
          [0.7, 0],
        ],
        18,
      ).rotateY(-PI / 2),
      shell,
      [0, 0, 0],
      g,
    );
    const feet = markMoving(new THREE.Group());
    feet.userData.anim = { type: 'twitch', amp: 0.12, speed: 7, phase: 0, axis: 'z', sign: 1 };
    ring(9, 1, (x, y, a) => {
      mesh(
        taperTube(
          [V3(x * 0.98, y * 0.98, -0.12), V3(x * 0.72, y * 0.72, 0.22), V3(x * 0.24, y * 0.24, 0.68)],
          0.09,
          0.04,
          8,
          5,
        ),
        shell,
        [0, 0, 0],
        g,
      );
      mesh(
        taperTube([V3(0, 0, 0), V3(0.35, 0, 0.05), V3(0.55, 0, -0.2)], 0.12, 0.04, 8, 5),
        foot,
        [x * 0.85, y * 0.85, -0.2],
        feet,
      ).rotation.z = a;
    });
    g.add(feet);
    mergeHull(g); // (they stay on a hull all fight, so they have to be cheap to draw)
    mesh(new THREE.SphereGeometry(0.24, 12, 8), ownerLight(owner), [0, 0, 0.72], g);
    const flame = addFlame(g, [-0.95, 0, 0], 0.2, 1.1, ownerLight(owner));
    flame.name = EXHAUST;
    g.name = LIMPET;
    return g;
  },
};
Object.assign(drones, wave3Drones);

// ---------------------------------------------------------------- projectiles

const projectiles: Record<string, ProjectileBuilder> = {
  // Kinetic shell: a brass-colored body with a driving band and a glowing
  // tracer. Used for autocannon slugs and big flak shells alike.
  slug(color, _hullColor, owner) {
    const g = new THREE.Group();
    const roll = new THREE.Group();
    const metal = plain(new THREE.Color(color).lerp(new THREE.Color('#b08850'), 0.6), {
      roughness: 0.45,
      metalness: 0.8,
    });
    mesh(
      lathe(
        [
          [-1.15, 0.5],
          [-1.0, 0.62],
          [0.15, 0.62],
          [0.75, 0.42],
          [1.2, 0.05],
          [1.25, 0],
        ],
        16,
      ),
      metal,
      [0, 0, 0],
      roll,
    );
    mesh(
      lathe(
        [
          [-0.75, 0.66],
          [-0.45, 0.66],
        ],
        16,
      ),
      plain('#7a4a2a', { roughness: 0.5, metalness: 0.7 }),
      [0, 0, 0],
      roll,
    );
    mesh(
      lathe(
        [
          [-1.0, 0.64],
          [-0.95, 0.64],
        ],
        16,
      ),
      dark(),
      [0, 0, 0],
      roll,
    );
    roll.userData.anim = { type: 'spin', speed: 14 };
    g.add(roll);
    mesh(new THREE.SphereGeometry(0.45, 12, 8), glow(color, 2.2), [-1.2, 0, 0], g);
    const trail = mesh(
      new THREE.ConeGeometry(0.4, 2.2, 10).rotateZ(PI / 2).translate(-1.1, 0, 0),
      light(color, 1.4, owner, 0.6),
      [-1.1, 0, 0],
      g,
    );
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.3 };
    return g;
  },

  // Blast shell: a fat dark casing in the ship's metal with hot seams, a glowing
  // fuse at the nose and a short, dirty flame behind.
  shell(color, hullColor, owner) {
    const g = new THREE.Group();
    const roll = new THREE.Group();
    const casing = plain(new THREE.Color(hullColor).lerp(new THREE.Color('#2a2c32'), 0.55), {
      roughness: 0.4,
      metalness: 0.8,
    });
    mesh(
      lathe(
        [
          [-1.2, 0],
          [-1.2, 0.6],
          [-1.0, 0.85],
          [0.3, 0.85],
          [0.8, 0.6],
          [1.05, 0.3],
          [1.05, 0],
        ],
        18,
      ),
      casing,
      [0, 0, 0],
      roll,
    );
    for (const x of [-0.65, 0.1])
      mesh(
        lathe(
          [
            [x - 0.09, 0.88],
            [x + 0.09, 0.88],
          ],
          18,
        ),
        glow(color, 2.4),
        [0, 0, 0],
        roll,
      );
    for (let i = 0; i < 4; i++) {
      const rib = mesh(new THREE.BoxGeometry(0.5, 0.1, 0.12).translate(0, 0, 0.88), dark(), [-0.27, 0, 0], roll);
      rib.rotation.x = (i * PI) / 2;
    }
    roll.userData.anim = { type: 'spin', speed: 7 };
    g.add(roll);
    const fuse = mesh(new THREE.SphereGeometry(0.34, 12, 8), glow('#fff0d0', 2.6), [1.1, 0, 0], g);
    fuse.userData.anim = { type: 'blink', speed: 26 };
    addFlame(g, [-1.2, 0, 0], 0.5, 1.7, light(color, 2, owner));
    return g;
  },

  // Seeker torpedo: a finned body with a colored warhead band, a blinking
  // nose light and a flickering exhaust.
  missile(color, _hullColor, owner) {
    const g = new THREE.Group();
    const H = hull('#c8ccd4', { detail: 0.6 });
    mesh(
      lathe(
        [
          [-1.5, 0.28],
          [-1.25, 0.42],
          [0.6, 0.42],
          [1.15, 0.26],
          [1.5, 0],
        ],
        16,
      ),
      H,
      [0, 0, 0],
      g,
    );
    mesh(
      lathe(
        [
          [0.55, 0.44],
          [0.85, 0.37],
        ],
        16,
      ),
      plain(color, { roughness: 0.5, metalness: 0.4 }),
      [0, 0, 0],
      g,
    );
    for (let i = 0; i < 4; i++) {
      const fin = mesh(slab(finShape(), 0.06, 0.02), dark(), [0, 0, 0], g);
      fin.rotation.x = (i / 4) * FULL_TURN + PI / 4;
    }
    const tip = mesh(new THREE.SphereGeometry(0.12, 8, 6), glow('#ff4040', 2.5), [1.45, 0, 0], g);
    tip.userData.anim = { type: 'blink', speed: 6 };
    mesh(new THREE.SphereGeometry(0.4, 12, 8), light('#ffb060', 2.4, owner), [-1.55, 0, 0], g).scale.set(0.8, 1, 1);
    addFlame(g, [-1.6, 0, 0], 0.32, 1.8, light('#ffb060', 2, owner));
    return g;
  },

  // Burst crystal: a slowly turning hexagonal crystal with a lit heart and a
  // few loose shards orbiting it.
  crystal(color) {
    const g = new THREE.Group();
    const spin = new THREE.Group();
    const shell = plain(color, {
      roughness: 0.3,
      metalness: 0.1,
      transparent: true,
      opacity: 0.7,
      emissive: color,
      emissiveIntensity: 0.35,
      flatShading: true,
      depthWrite: false,
    });
    mesh(
      lathe(
        [
          [-1.4, 0],
          [-0.5, 0.6],
          [0.5, 0.6],
          [1.4, 0],
        ],
        6,
      ),
      shell,
      [0, 0, 0],
      spin,
    );
    mesh(
      lathe(
        [
          [-1, 0],
          [0, 0.22],
          [1, 0],
        ],
        6,
      ),
      glow(color, 2.2),
      [0, 0, 0],
      spin,
    );
    spin.userData.anim = { type: 'spin', speed: 2.5 };
    g.add(spin);
    const orbit = new THREE.Group();
    ring(4, 1.1, (x, y, a) => {
      const sh = mesh(new THREE.OctahedronGeometry(0.22, 0), shell, [x, y, 0.2], orbit);
      sh.scale.set(1.8, 0.7, 0.7);
      sh.rotation.z = a;
    });
    orbit.userData.anim = { type: 'orbit', speed: 3 };
    g.add(orbit);
    return g;
  },

  // Spore mine: a fleshy pod bristling with spines, with glowing spore sacs.
  mine(color, hullColor, owner) {
    const g = new THREE.Group();
    const skin = organic('flesh', 1.2, { color: hullColor, roughness: 0.4 });
    mesh(kit.lumpy(0.75, 0.25, 77, 3), skin, [0, 0, 0], g);
    const spine = plain(new THREE.Color(hullColor).multiplyScalar(0.7), { roughness: 0.6, metalness: 0 });
    for (const d of waysAllRound()) {
      const s = mesh(new THREE.ConeGeometry(0.1, 0.55, 6), spine, d.clone().multiplyScalar(0.85).toArray(), g);
      s.quaternion.setFromUnitVectors(V3(0, 1, 0), d);
      mesh(new THREE.SphereGeometry(0.07, 8, 6), glow(color, 1.4), d.clone().multiplyScalar(1.12).toArray(), g);
    }
    for (const [x, y, z] of [
      [0.35, 0.3, 0.55],
      [-0.4, 0.2, 0.55],
      [0.05, -0.45, 0.55],
    ])
      mesh(new THREE.SphereGeometry(0.13, 10, 8), glow(color, 1.2, 0.8), [x, y, z], g);
    // It has no exhaust, so a thin ring says whose it is.
    if (owner)
      mesh(
        new THREE.RingGeometry(1.75, 1.9, 40),
        new THREE.MeshBasicMaterial({ color: owner, transparent: true, opacity: 0.7, depthWrite: false }),
        [0, 0, 0],
        g,
      );
    return g;
  },

  // Grabba klaw: a riveted housing with two great hooked jaws, seen from above, and a third over the top. An eye at
  // the back (at CLAW_EYE) takes the chain. The view opens and shuts the jaws (src/render/views/claw.ts).
  claw(color) {
    const g = new THREE.Group();
    const steel = plain('#8d877a', { roughness: 0.45, metalness: 0.75 }),
      black = plain('#3b3733', { roughness: 0.6, metalness: 0.6 });
    const paint = plain(color, { roughness: 0.55, metalness: 0.3 });
    mesh(
      lathe(
        [
          [-0.5, 0],
          [-0.5, 0.26],
          [-0.34, 0.46],
          [0.1, 0.52],
          [0.3, 0.36],
          [0.36, 0],
        ],
        18,
      ),
      black,
      [0, 0, 0],
      g,
    );
    mesh(
      lathe(
        [
          [-0.22, 0.5],
          [-0.2, 0.56],
          [0, 0.58],
          [0.02, 0.52],
        ],
        18,
      ),
      paint,
      [0, 0, 0],
      g,
    );
    for (let i = 0; i < 8; i++)
      mesh(
        new THREE.SphereGeometry(0.06, 6, 5),
        steel,
        [-0.1, Math.cos((i / 4) * PI) * 0.58, Math.sin((i / 4) * PI) * 0.58],
        g,
      );
    mesh(new THREE.TorusGeometry(0.2, 0.08, 6, 14), steel, [CLAW_EYE, 0, 0], g);
    const jawAt = (roll: number) => {
      const root = new THREE.Group(),
        jaw = new THREE.Group();
      root.rotation.x = roll;
      jaw.position.set(0.15, 0.36, 0);
      jaw.userData.anim = { type: 'jaw' };
      root.add(jaw);
      g.add(root);
      mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.44, 12).rotateX(PI / 2), steel, [0, 0, 0], jaw);
      mesh(
        taperTube([V3(0, 0, 0), V3(0.35, 0.42, 0), V3(0.95, 0.5, 0), V3(1.35, 0.2, 0)], 0.21, 0.17, 18, 8),
        paint,
        [0, 0, 0],
        jaw,
      );
      mesh(
        taperTube([V3(1.3, 0.25, 0), V3(1.5, 0.02, 0), V3(1.5, -0.3, 0)], 0.17, 0.015, 12, 8),
        steel,
        [0, 0, 0],
        jaw,
      );
      mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.46, 10).rotateX(PI / 2), steel, [0.62, 0.52, 0], jaw);
      // Teeth along the inside of the bite.
      for (const x of [0.55, 0.85, 1.12])
        mesh(new THREE.ConeGeometry(0.09, 0.26, 6).rotateZ(PI), steel, [x, 0.24, 0], jaw);
    };
    jawAt(0);
    jawAt(PI);
    jawAt(PI / 2);
    return g;
  },

  // Bio-plasma: a wobbling glob of glowing acid with a darker skin.
  spit(color, _hullColor, owner) {
    const g = new THREE.Group();
    const blob = mesh(
      kit.lumpy(0.8, 0.3, 13, 3),
      plain(color, {
        transparent: true,
        opacity: 0.7,
        emissive: color,
        emissiveIntensity: 0.6,
        roughness: 0.2,
        metalness: 0,
        depthWrite: false,
      }),
      [0, 0, 0],
      g,
    );
    blob.userData.anim = { type: 'spin', speed: 5 };
    mesh(new THREE.SphereGeometry(0.45, 12, 8), glow(color, 2.2), [0, 0, 0], g);
    const trail = mesh(
      new THREE.ConeGeometry(0.5, 1.8, 10).rotateZ(PI / 2).translate(-1.0, 0, 0),
      light(color, 1.2, owner, 0.5),
      [-0.6, 0, 0],
      g,
    );
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.4 };
    return g;
  },

  // Plasma torpedo: a bright core in a crackling shell with a short tail.
  plasma(color, _hullColor, owner) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.5, 16, 12), glow('#ffffff', 2.4), [0, 0, 0], g);
    const shell = mesh(new THREE.IcosahedronGeometry(1, 1), glow(color, 1.6, 0.55), [0, 0, 0], g);
    shell.userData.anim = { type: 'spin', speed: 9 };
    const trail = mesh(
      new THREE.ConeGeometry(0.7, 2.4, 12).rotateZ(PI / 2).translate(-1.2, 0, 0),
      light(color, 1.3, owner, 0.45),
      [-0.5, 0, 0],
      g,
    );
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.35 };
    return g;
  },

  // Singularity charge: a black pearl inside a spinning accretion ring.
  singularity(color) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.55, 16, 12), new THREE.MeshBasicMaterial({ color: '#000000' }), [0, 0, 0.3], g);
    const ring = new THREE.Group();
    mesh(new THREE.TorusGeometry(0.9, 0.18, 8, 32), glow(color, 2), [0, 0, 0], ring);
    mesh(new THREE.TorusGeometry(1.25, 0.05, 6, 32), glow('#ffffff', 1.4, 0.6), [0, 0, 0], ring);
    ring.rotation.x = 0.5;
    ring.userData.anim = { type: 'orbit', speed: 8 };
    g.add(ring);
    return g;
  },

  // Shard: a sliver of glowing crystal.
  shard(color) {
    const g = new THREE.Group();
    mesh(
      lathe(
        [
          [-1, 0],
          [-0.3, 0.32],
          [0.4, 0.32],
          [1, 0],
        ],
        6,
      ),
      glow(color, 2.2),
      [0, 0, 0],
      g,
    ).scale.z = 0.7;
    return g;
  },
};

// Third wave.
const wave3Projectiles: Record<string, ProjectileBuilder> = {
  // Knife missile: a slim leaf-shaped blade with a lit edge. Its flat side catches the sun all at once, so it is
  // of satin steel: any brighter or glossier and it glows as it turns, which hides its shape.
  knife(color, _hullColor, owner) {
    const g = new THREE.Group();
    mesh(
      slab(
        mirrored([
          [1.4, 0],
          [0.6, 0.28],
          [-0.8, 0.2],
          [-1.2, 0],
        ]),
        0.12,
        0.04,
      ),
      plain('#808a96', { roughness: 0.5, metalness: 0.8 }),
      [0, 0, 0],
      g,
    );
    mesh(
      slab(
        mirrored([
          [1.45, 0],
          [0.6, 0.32],
          [0.5, 0.3],
          [1.3, 0],
        ]),
        0.06,
        0.02,
      ),
      glow(color, 2.4),
      [0, 0, 0],
      g,
    );
    mesh(new THREE.SphereGeometry(0.16, 8, 6), glow(color, 2.6), [-1.2, 0, 0], g);
    if (owner) addFlame(g, [-1.2, 0, 0], 0.16, 1.2, ownerLight(owner));
    return g;
  },

  // Strong-interaction needle: a sliver of perfect mirror with a white-hot tip.
  needle(color, _hullColor, owner) {
    const g = new THREE.Group();
    mesh(
      lathe(
        [
          [-2.2, 0],
          [-1.2, 0.3],
          [0.4, 0.35],
          [1.6, 0],
        ],
        16,
      ),
      plain('#f4f8fc', { roughness: 0.02, metalness: 1 }),
      [0, 0, 0],
      g,
    );
    mesh(new THREE.SphereGeometry(0.3, 8, 6), glow(color, 3), [1.5, 0, 0], g);
    const trail = mesh(
      new THREE.ConeGeometry(0.25, 3, 8).rotateZ(PI / 2).translate(-1.5, 0, 0),
      light(color, 1.4, owner, 0.5),
      [-2, 0, 0],
      g,
    );
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.2 };
    return g;
  },

  // Identity disc: a dark ring with a glowing rim, spinning flat.
  disc(color) {
    const g = new THREE.Group();
    const spin = new THREE.Group();
    mesh(
      new THREE.CylinderGeometry(1, 1, 0.18, 32).rotateX(PI / 2),
      plain('#14181e', { roughness: 0.3, metalness: 0.8 }),
      [0, 0, 0],
      spin,
    );
    mesh(new THREE.TorusGeometry(0.95, 0.09, 6, 40), glow(color, 2.6), [0, 0, 0], spin);
    mesh(new THREE.TorusGeometry(0.45, 0.05, 6, 24), glow(color, 1.8), [0, 0, 0.1], spin);
    ring(4, 0.7, (x, y, a) => {
      mesh(new THREE.BoxGeometry(0.5, 0.08, 0.04), glow(color, 1.6), [x, y, 0.1], spin).rotation.z = a;
    });
    spin.userData.anim = { type: 'orbit', speed: 18 };
    g.add(spin);
    return g;
  },

  // Caustic missile: a dark seed pod weeping glowing acid.
  caustic(color, _hullColor, owner) {
    const g = new THREE.Group();
    mesh(
      kit.lumpy(0.7, 0.2, 31, 2),
      organic('chitin', 1, { color: '#2a3a2c', roughness: 0.5 }),
      [0, 0, 0],
      g,
    ).scale.set(1.5, 0.8, 0.8);
    for (const [x, y] of [
      [0.5, 0.35],
      [-0.2, -0.45],
      [-0.6, 0.3],
      [0.3, -0.3],
    ])
      mesh(new THREE.SphereGeometry(0.17, 8, 6), glow(color, 2), [x, y, 0.35], g);
    const trail = mesh(
      new THREE.ConeGeometry(0.5, 2, 8).rotateZ(PI / 2).translate(-1, 0, 0),
      light(color, 1.3, owner, 0.5),
      [-0.8, 0, 0],
      g,
    );
    trail.userData.anim = { type: 'flicker', base: 1, amount: 0.35 };
    return g;
  },

  // Transporter charge: a squat canister wrapped in a shimmer of transport light.
  bomb(color) {
    const g = new THREE.Group();
    mesh(
      new THREE.CylinderGeometry(0.7, 0.7, 1.4, 12).rotateX(PI / 2),
      plain('#8a9098', { roughness: 0.4, metalness: 0.8 }),
      [0, 0, 0],
      g,
    );
    const band = mesh(new THREE.TorusGeometry(0.75, 0.1, 6, 20), glow('#ff5030', 2.4), [0, 0, 0.3], g);
    band.userData.anim = { type: 'blink', speed: 14 };
    const shimmer = mesh(new THREE.SphereGeometry(1.4, 16, 10), glow(color, 1.2, 0.3), [0, 0, 0], g);
    shimmer.userData.anim = { type: 'flicker', base: 1, amount: 0.25 };
    return g;
  },

  // Nova bomb: a heavy sphere of armour around a sun-bright core, its seams glowing.
  nova(color) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.55, 16, 12), glow('#ffffff', 3), [0, 0, 0], g);
    const shell = new THREE.Group();
    for (let i = 0; i < 6; i++) {
      const p = mesh(
        new THREE.SphereGeometry(1, 12, 8, (i / 6) * FULL_TURN + 0.08, PI / 3 - 0.16),
        plain('#5a5e66', { roughness: 0.5, metalness: 0.8 }),
        [0, 0, 0],
        shell,
      );
      p.scale.setScalar(0.95);
    }
    shell.userData.anim = { type: 'spin', speed: 2 };
    g.add(shell);
    mesh(new THREE.SphereGeometry(1.15, 16, 12), glow(color, 1.4, 0.35), [0, 0, 0], g).userData.anim = {
      type: 'flicker',
      base: 1,
      amount: 0.2,
    };
    return g;
  },

  // Psionic storm seed: a knot of blue lightning.
  storm(color) {
    const g = new THREE.Group();
    mesh(new THREE.SphereGeometry(0.5, 12, 8), glow('#ffffff', 2.6), [0, 0, 0], g);
    for (let i = 0; i < 3; i++) {
      const r = mesh(new THREE.TorusGeometry(1, 0.06, 4, 24), glow(color, 2.2), [0, 0, 0], g);
      r.rotation.set(i * 1.1, i * 0.7, 0);
      r.userData.anim = { type: 'spin', speed: 10 + i * 4 };
    }
    return g;
  },

  // Molecular disruptor: a black lens ringed with a field that eats matter.
  disruptor(color) {
    const g = new THREE.Group();
    mesh(
      new THREE.SphereGeometry(0.6, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#000000' }),
      [0, 0, 0.2],
      g,
    ).scale.z = 0.5;
    const ring = mesh(new THREE.TorusGeometry(0.9, 0.12, 6, 28), glow(color, 2.4), [0, 0, 0], g);
    ring.userData.anim = { type: 'orbit', speed: 12 };
    const halo = mesh(new THREE.TorusGeometry(1.3, 0.04, 4, 28), glow('#ffffff', 1.4, 0.6), [0, 0, 0], g);
    halo.userData.anim = { type: 'blink', speed: 20 };
    return g;
  },

  // Reactor spew: a ragged tongue of fire.
  flame(color, _hullColor, owner) {
    const g = new THREE.Group();
    mesh(kit.lumpy(0.8, 0.35, 5, 2), glow('#ffe0a0', 2.2, 0.85), [0.2, 0, 0], g);
    const f = mesh(
      new THREE.ConeGeometry(0.9, 2.4, 8).rotateZ(PI / 2).translate(-1, 0, 0),
      light(color, 1.8, owner, 0.6),
      [0, 0, 0],
      g,
    );
    f.userData.anim = { type: 'flicker', base: 1, amount: 0.45 };
    return g;
  },
};
Object.assign(projectiles, wave3Projectiles);

/** Twelve ways out from the middle, evenly all round: to the corners of an icosahedron, each of which its shape has five times. */
function waysAllRound(): THREE.Vector3[] {
  const corners = new THREE.IcosahedronGeometry(1, 0).attributes.position,
    ways = new Map<string, THREE.Vector3>();
  for (let i = 0; i < corners.count; i++) {
    const way = V3(corners.getX(i), corners.getY(i), corners.getZ(i)).normalize(),
      key = way
        .toArray()
        .map((v) => v.toFixed(2))
        .join();
    if (!ways.has(key)) ways.set(key, way);
  }
  return [...ways.values()];
}

function finShape() {
  const s = new THREE.Shape();
  s.moveTo(-0.75, 0.35);
  s.lineTo(-1.2, 0.75);
  s.lineTo(-1.5, 0.75);
  s.lineTo(-1.45, 0.35);
  s.closePath();
  return s;
}

/** How bright a light in a player's colour is: dimmer than the others, which are bright enough to look white. */
const OWNER_GLOW = 1.3;

/** A light in the owner's colour. It covers what is behind it instead of adding to it, so that a nebula doesn't change its colour. */
function ownerLight(owner: Color, opacity = 0.9): THREE.MeshBasicMaterial {
  const mat = glow(owner, OWNER_GLOW, opacity);
  mat.blending = THREE.NormalBlending;
  return mat;
}

/** A light in the owner's colour, if there is one to show, or else as bright as `k` in `color`. */
const light = (color: Color, k: number, owner?: Color, opacity = 0.9): THREE.MeshBasicMaterial =>
  owner ? ownerLight(owner, opacity) : glow(color, k, opacity);

/** A cone of engine glow pointing backwards (-X) from `at`. */
function addFlame(g: THREE.Object3D, at: [number, number, number], r: number, len: number, mat: THREE.Material) {
  const f = mesh(new THREE.ConeGeometry(r, len, 10).translate(0, len / 2, 0).rotateZ(PI / 2), mat, at, g);
  f.userData.anim = { type: 'flicker', base: 1, amount: 0.35 };
  return f;
}

/** Model size relative to the projectile's collision radius. */
export const PROJECTILE_SCALE: Record<string, number> = {
  missile: 0.9,
  shard: 2,
  claw: CLAW_SCALE,
  spit: 1,
  plasma: 1,
  singularity: 1,
  knife: 1.6,
  needle: 2.2,
  disc: 1,
  caustic: 1.1,
  bomb: 1,
  nova: 1,
  storm: 1,
  disruptor: 1,
  flame: 0.8,
};
/** Every look of a projectile that has a model: the rest are glowing bolts. */
export const PROJECTILE_LOOKS: readonly string[] = Object.keys(projectiles);
export const DRONE_TYPES = Object.keys(drones) as DroneType[];

const protos = new Map<string, THREE.Object3D>();
function instance(key: string, build: () => THREE.Object3D): Prop {
  if (!protos.has(key)) {
    // Every copy uses the original's shapes and materials, so they stay.
    const proto = build();
    proto.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      markShared(o.geometry);
      for (const m of [o.material].flat()) markShared(m);
    });
    protos.set(key, proto);
  }
  const obj = protos.get(key)!.clone();
  const anim: THREE.Object3D[] = [];
  obj.traverse((o) => {
    if (o.userData.anim) anim.push(o);
  });
  return { obj, anim };
}

/** A drone mesh at unit size: hull in the owner ship's colors, exhaust and lights in `owner`, its player's. */
export function buildDrone(type: string, owner: Color, ownerModel?: Pick<ModelConfig, 'color'>): Prop {
  const make = lookUp(drones, type) ?? drones.fighter;
  const hullColor = ownerModel?.color ?? '#9aa0a8';
  return instance(`drone:${type}:${owner}:${hullColor}`, () => make(hullColor, owner));
}

/** A projectile mesh at unit size, or null when the look has no model (bolts). `owner`: its player's colour, for the exhaust, if it is to be shown. */
export function buildProjectile(
  look: string,
  color: Color,
  ownerModel?: Pick<ModelConfig, 'color'>,
  owner?: Color,
): Prop | null {
  const make = lookUp(projectiles, look);
  if (!make) return null;
  const hullColor = ownerModel?.color ?? '#5a6a3a';
  return instance(`shot:${look}:${color}:${hullColor}:${owner}`, () => make(color, hullColor, owner));
}

/** Drive the moving parts of a drone or projectile. */
export function animateParts(parts: THREE.Object3D[], time: number, dt: number, seed: number): void {
  for (const o of parts) {
    const a = o.userData.anim as PartAnim;
    switch (a.type) {
      case 'spin':
        o.rotation.x += a.speed * dt;
        break;
      case 'orbit':
        o.rotation.z += a.speed * dt;
        break;
      case 'flicker':
        o.scale.x = a.base + a.amount * wave(time, 47, seed * 3.1) * wave(time, 31, seed);
        break;
      case 'blink':
        o.visible = wave(time, a.speed, seed) > 0.3;
        break;
      case 'twitch':
        o.rotation[a.axis] = a.sign * a.amp * wave(time, a.speed, a.phase + seed);
        break;
    }
  }
}
