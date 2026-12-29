// The models of the places on the campaign's map (a mine, a station, a gate...), built of the same parts and lit like the ships.
// src/portraits.ts takes their pictures. +Z is up, and the map sees them from the front (-Y) and above. About 2 across.

import * as THREE from 'three';
import { FULL_TURN } from './angles.ts';
import { mergeHull } from './hull-merge.ts';
import { blocks, dish, hatch, mast, pipe, row, steel } from './hulls/parts.ts';
import { layPlating, toolkit, type Toolkit, type XYZ } from './models.ts';
import { buildRock } from './rocks.ts';
import { ROCKS } from './rockgen.ts';
import type { CampaignPlace, Color } from './types.ts';

const QUARTER = FULL_TURN / 4, SIDES = [1, -1];
const PALE = '#b4bdca', GREY = '#7d8798', AMBER = '#ffb84a', WARM = '#ffe0a0', TEAL = '#6ff5dc', RED = '#ff5a46';

type Builder = (k: Toolkit, g: THREE.Group, seed: number) => void;

/** A straight bar between two spots. */
function bar(k: Toolkit, g: THREE.Object3D, a: XYZ, b: XYZ, r: number, material: THREE.Material): void {
  const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), way = to.clone().sub(from);
  const m = k.mesh(new THREE.CylinderGeometry(r, r, way.length(), 8), material, from.lerp(to, 0.5).toArray(), g);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
}
const lamp = (k: Toolkit, g: THREE.Object3D, at: XYZ, r: number, color: Color, bright = 2) => {
  k.mesh(new THREE.SphereGeometry(r, 10, 8), k.glow(color, bright, 1), at, g);
  k.mesh(new THREE.SphereGeometry(r * 2.4, 12, 8), k.glow(color, 0.5, 0.35), at, g);
};
/** A tower of girders on a square foot, from `at` up. */
function tower(k: Toolkit, g: THREE.Object3D, [x, y, z]: XYZ, height: number, foot: number, top: number, material: THREE.Material, thick = 0.03, bays = 4): void {
  const corner = (i: number, t: number): XYZ => { const w = foot + (top - foot) * t; return [x + (i === 0 || i === 3 ? -w : w), y + (i < 2 ? -w : w), z + height * t]; };
  for (let i = 0; i < 4; i++) {
    bar(k, g, corner(i, 0), corner(i, 1), thick, material);
    for (let b = 0; b < bays; b++) {
      bar(k, g, corner(i, b / bays), corner((i + 1) % 4, (b + 1) / bays), thick * 0.6, material);
      bar(k, g, corner(i, (b + 1) / bays), corner((i + 1) % 4, (b + 1) / bays), thick * 0.6, material);
    }
  }
}
const rock = (g: THREE.Object3D, seed: number, size: XYZ, at: XYZ, color = '#a89a8c') => {
  const r = buildRock(seed % ROCKS.length, color, 100);
  r.scale.set(...size);
  r.position.set(...at);
  g.add(r);
  return r;
};

const BUILDERS: Partial<Record<CampaignPlace['look'], Builder>> = {
  // One big asteroid in a steel harness: a glowing pit with a drill tower over it, a crane, and ore in bins.
  mine(k, g, seed) {
    const yellow = k.plain('#d9962a', { metalness: 0.4, roughness: 0.55 }), metal = steel(k, '#8b95a5');
    rock(g, seed, [0.98, 0.8, 0.62], [0, 0.05, -0.3]);
    // The pit, in front, lit from inside.
    k.mesh(k.disc([[0.36, -0.1], [0.42, 0.02], [0.36, 0.08], [0.29, 0.04], [0.27, -0.1]], 28), metal, [-0.3, -0.34, 0.24], g).rotation.x = 0.5;
    const pit = k.mesh(new THREE.CircleGeometry(0.29, 24), k.glow('#ff8a2a', 1.7, 1), [-0.3, -0.35, 0.26], g); pit.rotation.x = 0.5;
    k.mesh(new THREE.CircleGeometry(0.15, 20), k.glow('#ffe2a0', 1.6, 1), [-0.3, -0.355, 0.27], g).rotation.x = 0.5;
    tower(k, g, [-0.3, -0.3, 0.2], 1.05, 0.3, 0.09, yellow, 0.035);
    k.mesh(k.rbox(0.3, 0.3, 0.14, 0.03), metal, [-0.3, -0.3, 1.28], g);
    lamp(k, g, [-0.3, -0.3, 1.42], 0.05, RED);
    k.mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.95, 10).rotateX(QUARTER), metal, [-0.3, -0.3, 0.72], g);
    // The camp: a slab with huts, bins of ore, and an arm that reaches out for the freighter.
    k.mesh(k.rbox(0.72, 0.5, 0.12, 0.03), k.hull(GREY), [0.42, -0.1, 0.3], g);
    k.mesh(k.rbox(0.26, 0.24, 0.26, 0.03), k.hull(PALE), [0.28, 0, 0.48], g);
    k.windows(g, [0.18, -0.13, 0.5], [0.38, -0.13, 0.5], 3, 0.05, WARM);
    for (const [i, x] of [0.52, 0.7].entries()) { k.mesh(k.rbox(0.15, 0.3, 0.16, 0.02), yellow, [x, -0.14, 0.43], g); k.mesh(new THREE.DodecahedronGeometry(0.075), k.plain(i ? '#69d2ff' : '#ffc861', { emissive: i ? '#2a8fd0' : '#b06a10', emissiveIntensity: 0.9 }), [x, -0.16, 0.54], g); }
    bar(k, g, [0.52, 0.12, 0.36], [0.52, 0.12, 1], 0.045, yellow);
    bar(k, g, [0.3, 0.12, 0.98], [1.08, -0.08, 0.98], 0.035, yellow);
    bar(k, g, [0.52, 0.12, 1.14], [1.05, -0.08, 0.98], 0.014, metal);
    bar(k, g, [0.96, -0.05, 0.98], [0.96, -0.05, 0.62], 0.012, metal);
    k.mesh(k.rbox(0.2, 0.18, 0.15, 0.02), k.hull('#4f7f9c'), [0.96, -0.05, 0.55], g);
    // Straps right round the rock.
    k.mesh(new THREE.TorusGeometry(0.9, 0.035, 8, 48), metal, [0, 0.05, -0.12], g).scale.set(1.02, 0.86, 1.6);
    for (let i = 0; i < 9; i++) { const a = FULL_TURN * (0.52 + i * 0.058); lamp(k, g, [Math.cos(a) * 0.95, 0.05 + Math.sin(a) * 0.82, -0.1], 0.022, WARM); }
  },

  // A wheel that turns for its gravity, round a spindle with laboratories, and solar wings above.
  station(k, g) {
    const pale = k.hull(PALE), grey = k.hull(GREY), metal = steel(k), cells = k.plain('#1d4a94', { metalness: 0.7, roughness: 0.35 });
    k.mesh(new THREE.TorusGeometry(0.88, 0.13, 14, 64), pale, [0, 0, 0], g);
    k.mesh(new THREE.TorusGeometry(0.88, 0.145, 8, 64), grey, [0, 0, -0.02], g).scale.z = 0.4;
    for (let i = 0; i < 8; i++) {
      const a = (FULL_TURN * i) / 8, s = new THREE.Group();
      s.rotation.z = a;
      g.add(s);
      if (i % 2 === 0) k.mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 10).rotateZ(QUARTER), metal, [0.5, 0, 0], s);
      k.mesh(k.rbox(0.3, 0.3, 0.24, 0.05), grey, [0.88, 0, 0.02], s);
    }
    for (let i = 0; i < 40; i++) { const a = (FULL_TURN * i) / 40; k.mesh(new THREE.BoxGeometry(0.03, 0.07, 0.045), k.glow(WARM, 1.5, 1), [Math.cos(a) * 1.012, Math.sin(a) * 1.012, 0.03], g).rotation.z = a; }
    k.mesh(k.disc([[0, -0.62], [0.1, -0.6], [0.14, -0.3], [0.26, -0.2], [0.3, 0], [0.26, 0.22], [0.16, 0.3], [0.16, 0.6], [0.22, 0.66], [0.22, 0.84], [0.1, 0.92], [0, 0.94]], 32), pale, [0, 0, 0], g);
    for (const s of SIDES) {
      bar(k, g, [0, 0, 0.75], [s * 0.36, 0, 0.75], 0.03, metal);
      const wing = k.mesh(new THREE.BoxGeometry(0.62, 0.34, 0.02), cells, [s * 0.66, 0, 0.75], g); wing.rotation.x = 0.7;
      const frame = new THREE.Group(); frame.position.set(s * 0.66, 0, 0.75); frame.rotation.x = 0.7; g.add(frame);
      row(k, frame, [-0.31, 0, 0.012], [0.31, 0, 0.012], 5, [0.018, 0.36, 0.03], metal);
    }
    mast(k, g, [0, 0, 0.92], 0.35, 2);
    lamp(k, g, [0, 0, 1.3], 0.035, '#8fdcff');
    lamp(k, g, [0, 0, -0.66], 0.04, '#8fdcff');
  },

  // A hull on the slip, plated at the bow and bare ribs astern, inside three arches with lamps and welders at work.
  shipyard(k, g) {
    const orange = k.plain('#c97f3a', { metalness: 0.5, roughness: 0.5 }), metal = steel(k, '#8b95a5'), plated = k.hull('#a39a8c');
    k.mesh(k.rbox(2.1, 0.86, 0.1, 0.03), k.hull('#5a6475'), [0, 0, -0.42], g);
    for (const x of [-0.8, 0, 0.8]) for (const y of SIDES) {
      tower(k, g, [x, y * 0.46, -0.38], 1.05, 0.07, 0.07, metal, 0.018, 5);
      bar(k, g, [x, -0.5, 0.7], [x, 0.5, 0.7], 0.05, orange);
    }
    for (const y of SIDES) { bar(k, g, [-1, y * 0.46, 0.7], [1, y * 0.46, 0.7], 0.045, orange); row(k, g, [-0.95, y * 0.46, 0.76], [0.95, y * 0.46, 0.76], 7, [0.06, 0.06, 0.05], k.glow(WARM, 1.6, 1)); }
    const hull = k.lathe([[-0.05, 0.3], [0.3, 0.28], [0.65, 0.18], [0.92, 0.05], [0.96, 0]], 28); hull.scale(1, 1, 0.75);
    k.mesh(hull, plated, [0, 0, 0], g);
    k.mesh(k.rbox(0.26, 0.2, 0.14, 0.04), k.hull(PALE), [0.18, 0, 0.24], g);
    for (let i = 0; i < 5; i++) k.mesh(new THREE.TorusGeometry(0.29 - i * 0.012, 0.022, 6, 28).rotateY(QUARTER).scale(1, 1, 0.75), orange, [-0.16 - i * 0.16, 0, 0], g);
    for (const [y, z] of [[0, 0.2], [0, -0.2], [0.27, 0], [-0.27, 0]]) bar(k, g, [-0.86, y * 0.9, z * 0.9], [0, y, z], 0.022, orange);
    k.nozzle(g, -0.82, 0, 0, 0.17);
    for (const at of [[-0.3, -0.24, 0.14], [0.02, -0.2, 0.2]] as XYZ[]) lamp(k, g, at, 0.045, '#9fe4ff', 2.6);
  },

  // A ring of heavy segments that stands up, with claws that hold the light in it.
  gate(k, g) {
    const pale = k.hull(PALE), dark = k.hull('#4b5669'), ring = new THREE.Group();
    ring.rotation.set(QUARTER * 0.62, 0.5, 0);
    g.add(ring);
    k.mesh(new THREE.TorusGeometry(0.86, 0.12, 12, 72), dark, [0, 0, 0], ring);
    for (let i = 0; i < 12; i++) {
      const s = new THREE.Group(); s.rotation.z = (FULL_TURN * i) / 12; ring.add(s);
      k.mesh(k.rbox(0.24, 0.3, 0.32, 0.04), i % 2 ? pale : dark, [0.88, 0, 0], s);
      if (i % 2) { k.mesh(new THREE.ConeGeometry(0.06, 0.2, 6).rotateZ(QUARTER), pale, [0.7, 0, 0], s); k.mesh(new THREE.BoxGeometry(0.1, 0.12, 0.34), k.glow(RED, 1.4, 1), [0.9, 0, 0], s); }
    }
    for (const [r, color, o] of [[0.76, '#1c50c8', 0.75], [0.6, '#3f8cff', 0.5], [0.4, '#7cc8ff', 0.5], [0.2, '#e8f8ff', 0.7]] as const) k.mesh(new THREE.CircleGeometry(r, 48), k.glow(color, 1, o), [0, 0, 0.01 * (1 - r)], ring);
    for (let arm = 0; arm < 5; arm++) {
      const pts = Array.from({ length: 14 }, (_, i) => { const t = i / 13, a = (FULL_TURN * arm) / 5 + t * 2.6; return new THREE.Vector3(Math.cos(a) * (0.1 + t * 0.62), Math.sin(a) * (0.1 + t * 0.62), 0.03); });
      k.mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.02, 5), k.glow('#d6f2ff', 1, 0.75), [0, 0, 0], ring);
    }
  },

  // A signal tower of the Dominion on an armoured foot, with red lamps and dishes on every side.
  relay(k, g) {
    const metal = steel(k, '#97a0ae'), dark = k.hull('#59606e'), red = k.glow(RED, 1.7, 1);
    k.mesh(k.disc([[0, -0.62], [0.46, -0.6], [0.72, -0.44], [0.72, -0.34], [0.5, -0.24], [0, -0.22]], 6), dark, [0, 0, 0], g);
    for (let i = 0; i < 6; i++) { const a = (FULL_TURN * (i + 0.5)) / 6, s = new THREE.Group(); s.rotation.z = a; g.add(s); k.mesh(new THREE.BoxGeometry(0.04, 0.34, 0.05), red, [0.63, 0, -0.39], s); k.mesh(k.rbox(0.3, 0.12, 0.1, 0.02), metal, [0.78, 0, -0.46], s); }
    k.mesh(k.rbox(0.42, 0.42, 0.22, 0.04), k.hull(GREY), [0, 0, -0.14], g);
    tower(k, g, [0, 0, -0.05], 1.2, 0.26, 0.06, metal, 0.032, 5);
    for (const [turn, z, r] of [[-2.2, 0.35, 0.24], [-0.7, 0.62, 0.2], [2, 0.85, 0.17]]) { const d = new THREE.Group(); d.rotation.z = turn; d.position.z = z; g.add(d); dish(k, d, [0.24, 0, -r], r); }
    for (const z of [0.4, 0.8]) k.mesh(new THREE.TorusGeometry(0.26 - z * 0.12, 0.03, 6, 4), metal, [0, 0, z], g).rotation.z = QUARTER / 2;
    k.mesh(new THREE.CylinderGeometry(0.015, 0.03, 0.3, 6).rotateX(QUARTER), metal, [0, 0, 1.28], g);
    lamp(k, g, [0, 0, 1.44], 0.085, RED, 2.2);
    for (const [i, r] of [0.34, 0.54].entries()) for (const s of [0, 2]) k.mesh(new THREE.TorusGeometry(r, 0.024, 6, 20, 1.1), k.glow(RED, 1.5 - i * 0.5, 0.95 - i * 0.3), [0, 0, 1.44], g).rotation.set(QUARTER * 0.62, 0, 0), g.children.at(-1)!.rotateZ(s * QUARTER - 0.55);
  },

  // A great dish on a rock, that listens, with a hut under it.
  listeningPost(k, g, seed) {
    const metal = steel(k, '#97a0ae');
    rock(g, seed, [0.85, 0.7, 0.42], [0, 0, -0.55]);
    k.mesh(k.disc([[0, -0.25], [0.42, -0.25], [0.4, -0.12], [0.2, -0.06], [0.16, 0.18], [0, 0.18]], 24), k.hull(GREY), [-0.05, 0, 0], g);
    const bowl = new THREE.Group(); bowl.position.set(-0.05, 0, 0.42); bowl.rotation.set(0.75, 0.42, 0); g.add(bowl);
    k.mesh(k.disc([[0, -0.2], [0.35, -0.13], [0.65, 0.05], [0.88, 0.32], [0.92, 0.32], [0.9, 0.35], [0.86, 0.34], [0.63, 0.1], [0.34, -0.07], [0, -0.13]], 48), k.hull('#d5dbe4', { detail: 0.5, metalness: 0.25 }), [0, 0, 0], bowl);
    for (let i = 0; i < 12; i++) { const s = new THREE.Group(); s.rotation.z = (FULL_TURN * i) / 12; bowl.add(s); bar(k, s, [0.1, 0, -0.1], [0.34, 0, -0.05], 0.01, metal); bar(k, s, [0.34, 0, -0.05], [0.63, 0, 0.12], 0.01, metal); bar(k, s, [0.63, 0, 0.12], [0.87, 0, 0.345], 0.01, metal); }
    for (let i = 0; i < 3; i++) { const a = (FULL_TURN * i) / 3 + 0.4; bar(k, bowl, [Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0.18], [0, 0, 0.82], 0.02, metal); }
    k.mesh(k.disc([[0, 0], [0.1, 0], [0.07, 0.14], [0, 0.16]], 16), metal, [0, 0, 0.76], bowl);
    lamp(k, bowl, [0, 0, 0.74], 0.045, '#8fe9ff', 2.2);
    k.mesh(k.rbox(0.4, 0.26, 0.2, 0.04), k.hull(PALE), [0.42, -0.34, -0.16], g);
    k.windows(g, [0.28, -0.48, -0.13], [0.56, -0.48, -0.13], 4, 0.045, WARM);
    lamp(k, g, [0.62, -0.2, 0.06], 0.03, RED);
  },

  // Freighters of all makes round one trading hall, with a lit roof, coloured lamps and goods lying about.
  market(k, g) {
    const metal = steel(k), colors = ['#ff6a5a', '#ffd060', '#6fe89a', '#6fc0ff', '#ff86dc'];
    k.mesh(k.disc([[0, -0.2], [0.56, -0.2], [0.64, -0.1], [0.6, 0.02], [0, 0.04]], 8), k.hull('#6b5a4c', { plating: 'scrap' }), [0, 0, 0], g);
    k.mesh(k.disc([[0.36, 0], [0.38, 0.26], [0.3, 0.36], [0.12, 0.5], [0, 0.52]], 8), k.hull('#b5793e', { plating: 'scrap' }), [0, 0, 0], g);
    for (let i = 0; i < 8; i++) { const a = (FULL_TURN * (i + 0.5)) / 8; const s = new THREE.Group(); s.rotation.z = a; g.add(s); k.mesh(new THREE.BoxGeometry(0.02, 0.18, 0.13), k.glow('#ffb347', 1.6, 1), [0.36, 0, 0.13], s); }
    for (const [i, a] of [0.35, 1.5, 2.65, 3.75, 4.71, 5.67].entries()) {
      const s = new THREE.Group(); s.rotation.z = a; g.add(s);
      bar(k, s, [0.5, 0, -0.08], [0.72, 0, -0.08], 0.05, metal);
      const body = k.hull(['#7a8f9c', '#a0605a', '#8f86a8', '#7f9468', '#5f82a8', '#b08a4a'][i], { plating: 'scrap' });
      k.mesh(k.rbox(0.44, 0.26, 0.24, 0.05), body, [0.92, 0, -0.06], s);
      k.mesh(k.rbox(0.16, 0.18, 0.16, 0.04), metal, [1.18, 0, -0.06], s);
      k.mesh(new THREE.BoxGeometry(0.1, 0.27, 0.05), k.glow(colors[i % 5], 1.5, 1), [0.86, 0, 0.05], s);
    }
    bar(k, g, [0, 0, 0.5], [0, 0, 1.02], 0.03, metal);
    k.mesh(new THREE.TorusGeometry(0.17, 0.035, 8, 24).rotateX(QUARTER * 0.62), k.glow('#ff5ad0', 1.7, 1), [0, 0, 1.12], g);
    k.mesh(new THREE.OctahedronGeometry(0.08), k.glow('#ffe27a', 1.7, 1), [0, 0, 1.12], g);
    for (let line = 0; line < 6; line++) for (let i = 1; i < 6; i++) { const a = (FULL_TURN * line) / 6 + 0.35, t = i / 6; k.mesh(new THREE.SphereGeometry(0.034, 8, 6), k.glow(colors[(i + line) % 5], 1.7, 1), [Math.cos(a) * t * 0.95, Math.sin(a) * t * 0.95, 1 - t * 0.85 - Math.sin(t * Math.PI) * 0.16], g); }
  },

  // What the precursors left: a black needle that floats over a ring of stones, with writing that glows.
  vault(k, g) {
    const stone = k.plain('#2b3550', { metalness: 0.65, roughness: 0.38, flatShading: true }), gold = k.plain('#cfa24e', { metalness: 0.6, roughness: 0.55 }), light = k.glow(TEAL, 1.6, 1);
    const needle = k.mesh(new THREE.OctahedronGeometry(0.5), stone, [0, 0, 0.35], g); needle.scale.set(0.9, 0.9, 2); needle.rotation.z = 0.35;
    for (const z of [0.05, 0.35, 0.65]) k.mesh(new THREE.TorusGeometry((0.47 - Math.abs(z - 0.35) * 0.44), 0.024, 6, 4), light, [0, 0, z], g).rotation.z = 0.35;
    k.mesh(k.disc([[0.66, -0.35], [0.84, -0.4], [0.88, -0.3], [0.68, -0.24]], 48), gold, [0, 0, 0], g);
    for (let i = 0; i < 8; i++) {
      const s = new THREE.Group(); s.rotation.z = (FULL_TURN * i) / 8 + 0.2; g.add(s);
      const slab = k.mesh(new THREE.BoxGeometry(0.16, 0.24, 0.5), stone, [0.92, 0, -0.18], s); slab.rotation.y = -0.18;
      k.mesh(new THREE.BoxGeometry(0.03, 0.06, 0.3), light, [1.01, 0, -0.16], s); k.mesh(new THREE.BoxGeometry(0.03, 0.06, 0.3), light, [0.82, 0, -0.14], s);
    }
    k.mesh(new THREE.CircleGeometry(0.66, 40), k.glow('#1f8f88', 1, 0.55), [0, 0, -0.32], g);
    k.mesh(new THREE.CylinderGeometry(0.1, 0.3, 0.6, 20, 1, true).rotateX(QUARTER), k.glow(TEAL, 0.6, 0.4), [0, 0, -0.3], g);
  },

  // A lifeboat adrift, its beacon lit.
  call(k, g) {
    const orange = k.hull('#d9772e'), pale = k.hull('#d5dbe4'), boat = new THREE.Group(); boat.rotation.set(0.15, -0.3, 0.45); g.add(boat);
    k.mesh(k.lathe([[-0.72, 0], [-0.7, 0.26], [-0.5, 0.36], [0.3, 0.36], [0.6, 0.24], [0.76, 0.08], [0.78, 0]], 32), orange, [0, 0, 0], boat);
    for (const x of [-0.42, 0.22]) k.mesh(k.lathe([[-0.07, 0.36], [-0.05, 0.39], [0.05, 0.39], [0.07, 0.36]], 32), pale, [x, 0, 0], boat);
    k.windows(boat, [-0.28, -0.3, 0.2], [0.1, -0.3, 0.2], 4, 0.07, WARM);
    hatch(k, boat, [-0.1, 0, 0.34], 0.14);
    k.nozzle(boat, -0.68, 0, 0, 0.18);
    for (const s of SIDES) k.mesh(k.rbox(0.3, 0.26, 0.05, 0.02), pale, [-0.5, s * 0.42, 0], boat);
    bar(k, g, [0.05, 0, 0.3], [0.05, 0, 0.92], 0.025, steel(k));
    lamp(k, g, [0.05, 0, 0.98], 0.1, AMBER, 2);
    for (const [i, r] of [0.34, 0.56].entries()) for (const s of [0, 2]) { const m = k.mesh(new THREE.TorusGeometry(r, 0.026, 6, 20, 1.1), k.glow(AMBER, 1.5 - i * 0.4, 0.95 - i * 0.3), [0.05, 0, 0.98], g); m.rotation.x = QUARTER * 0.62; m.rotateZ(s * QUARTER - 0.55); }
  },

  // Three prison barges in a row, their containers barred, with an engine block and a lit bridge.
  convoy(k, g) {
    const metal = steel(k), cage = k.hull('#c8802f'), grey = k.hull('#7f8896');
    for (const [x, y, z] of [[-0.28, 0.72, 0.05], [0.3, 0, 0.1], [-0.3, -0.72, 0]] as XYZ[]) {
      const s = new THREE.Group(); s.position.set(x, y, z); s.scale.setScalar(0.72); s.rotation.z = 0.14; g.add(s);
      k.mesh(k.rbox(1.7, 0.26, 0.2, 0.05), metal, [0, 0, -0.05], s);
      for (const [i, at] of [-0.42, 0, 0.42].entries()) for (const side of SIDES) { k.mesh(k.rbox(0.37, 0.34, 0.36, 0.03), (i + (side > 0 ? 1 : 0)) % 2 ? cage : grey, [at, side * 0.2, 0.08], s); if (side < 0) row(k, s, [at - 0.12, -0.38, 0.08], [at + 0.12, -0.38, 0.08], 4, [0.025, 0.03, 0.26], metal); k.mesh(new THREE.BoxGeometry(0.12, 0.04, 0.03), k.glow(AMBER, 1.6, 1), [at, side * 0.2, 0.28], s); }
      k.mesh(k.rbox(0.3, 0.5, 0.4, 0.07), k.hull(PALE), [0.86, 0, 0.1], s); k.mesh(new THREE.BoxGeometry(0.03, 0.4, 0.08), k.glow('#bfe6ff', 1.4, 1), [1.01, 0, 0.18], s); k.windows(s, [0.76, -0.26, 0.16], [0.94, -0.26, 0.16], 2, 0.07, '#bfe6ff');
      for (const side of SIDES) { k.nozzle(s, -0.84, side * 0.18, 0, 0.14); k.mesh(k.lathe([[-0.6, 0], [-0.2, 0.09], [0, 0.11]], 12), k.glow('#ffb35a', 1.4, 0.75), [-0.98, side * 0.18, 0], s); }
    }
  },

  // Whatever would fly: a liner, a barge, a tug, an ore carrier and a yacht, close together.
  refugees(k, g) {
    const ship = (at: XYZ, size: number, color: Color, make: (s: THREE.Group, hull: THREE.Material) => void) => { const s = new THREE.Group(); s.position.set(...at); s.scale.setScalar(size); s.rotation.z = 0.12; g.add(s); make(s, k.hull(color)); };
    const engines = (s: THREE.Group, x: number, y: number, r: number) => { k.nozzle(s, x, y, 0, r); k.mesh(k.lathe([[-0.7, 0], [-0.25, r * 0.6], [0, r * 0.7]], 12), k.glow('#8fc8ff', 1.2, 0.6), [x - r, y, 0], s); };
    const liner = (s: THREE.Group, hull: THREE.Material) => { k.mesh(k.lathe([[-0.9, 0], [-0.88, 0.2], [-0.5, 0.27], [0.5, 0.25], [0.85, 0.12], [1, 0]], 28), hull, [0, 0, 0], s); k.mesh(k.rbox(0.8, 0.22, 0.2, 0.06), k.hull('#e0e4ea'), [-0.1, 0, 0.27], s); for (const z of [0.12, 0.22]) k.windows(s, [-0.7, -0.25, z], [0.6, -0.24, z], 12, 0.05, WARM); engines(s, -0.88, 0, 0.16); };
    const barge = (s: THREE.Group, hull: THREE.Material) => { k.mesh(k.rbox(1.5, 0.5, 0.2, 0.05), steel(k), [0, 0, 0], s); for (const [i, x] of [-0.45, -0.05, 0.35].entries()) k.mesh(k.rbox(0.36, 0.44, 0.3, 0.03), i % 2 ? hull : k.hull('#a86a45'), [x, 0, 0.2], s); k.mesh(k.rbox(0.24, 0.36, 0.36, 0.05), k.hull(PALE), [0.75, 0, 0.12], s); k.windows(s, [0.65, -0.2, 0.2], [0.85, -0.2, 0.2], 3, 0.05, WARM); for (const y of SIDES) engines(s, -0.76, y * 0.15, 0.11); };
    const yacht = (s: THREE.Group, hull: THREE.Material) => { k.mesh(k.lathe([[-0.6, 0], [-0.55, 0.16], [0.1, 0.2], [0.9, 0]], 20), hull, [0, 0, 0], s); k.mesh(k.slab(k.mirrored([[0.1, 0], [-0.6, 0.55], [-0.75, 0.5], [-0.5, 0]]), 0.05), hull, [0, 0, 0], s); k.windows(s, [-0.1, -0.17, 0.12], [0.4, -0.12, 0.1], 4, 0.05, WARM); engines(s, -0.55, 0, 0.13); };
    ship([0.05, 0.1, 0.1], 0.78, '#9fb0c6', liner);
    ship([-0.55, -0.55, 0.05], 0.5, '#6f8f5c', barge);
    ship([0.55, -0.6, 0], 0.44, '#c08d4a', yacht);
    ship([0.75, 0.75, 0.1], 0.42, '#6f8f5c', barge);
    ship([-0.5, 0.85, 0.05], 0.44, '#a8748c', yacht);
  },
};

export const hasPlaceModel = (look: CampaignPlace['look']): boolean => !!BUILDERS[look];

/** How far the map's places are tipped towards the player: (radians) 0 is seen from above. */
const TIPPED = 0.95;

export function placeModel(look: CampaignPlace['look'], seed: number): THREE.Group {
  const k = toolkit({ type: 'place', color: GREY, accent: AMBER, engine: '#8fc8ff', scale: 1 }, 7), g = new THREE.Group(), out = new THREE.Group();
  BUILDERS[look]!(k, g, seed);
  layPlating(g, 0.95);
  mergeHull(g);
  g.rotation.x = -TIPPED;
  out.add(g);
  return out;
}
void blocks; void pipe;
