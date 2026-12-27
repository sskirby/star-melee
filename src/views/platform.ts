// An orbital defense platform (src/sim/platforms.ts): an armoured drum with a ring of lights, four solar panels on arms
// and one heavy gun. While it aims, a dashed line shows where its beam will go, and fills up from the muzzle until it
// fires. A small bar under it says how much it can still take. One that is nobody's has a ring as far out as it shoots.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp01, wave } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import { AimingLine } from '../fx/aiming-line.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { kit } from '../models.ts';
import { isNeutral, reachOf } from '../sim/platforms.ts';
import { hot, type EntityView, type ViewHost } from './view.ts';
import type { Platform, World } from '../sim.ts';

/** The bar, in radii of the platform: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.7, height: 0.16, below: 1.75 };
/** The ring round a platform that is nobody's, as far out as it aims at ships. */
const RING_WIDTH = 4;
/** The bar shows over the ships that pass, and over the aiming line. */
const ON_TOP = { depthTest: false }, IN_FRONT = 12;

const box = (length: number, width: number, height: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(length, width, height).translate(x, y, z);
/** A flat-lying drum. */
const drum = (r: number, height: number, z = 0, sides = 8, top = r) => new THREE.CylinderGeometry(top, r, height, sides).rotateX(Math.PI / 2).translate(0, 0, z);
/** The same shape on each of the four arms. */
const onArms = (make: () => THREE.BufferGeometry) => [0, 1, 2, 3].map((i) => make().rotateZ(Math.PI / 4 + (i * Math.PI) / 2));

export class PlatformView implements EntityView<Platform> {
  obj = new THREE.Group();
  private readonly gun = new THREE.Group();
  private readonly lights: THREE.MeshBasicMaterial;
  private readonly charge: THREE.Mesh;
  private readonly line: AimingLine;
  private readonly left: THREE.Mesh;

  constructor(host: ViewHost, e: Platform) {
    const { color, range } = e.spec, body = new THREE.Group(), { hull, dark, plain } = kit;
    const add = (to: THREE.Object3D, material: THREE.Material, parts: THREE.BufferGeometry[]) => { const m = new THREE.Mesh(mergeGeometries(parts), material); for (const p of parts) p.dispose(); to.add(m); return m; };
    const flat = (opacity: number, tint = 2, more = {}) => new THREE.MeshBasicMaterial({ color: hot(color, tint), transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, ...more });
    const steel = hull('#8b95a8');
    add(body, steel, [drum(0.86, 0.42, 0), drum(0.8, 0.14, 0.27, 8, 0.6), ...onArms(() => box(0.7, 0.16, 0.12, 1.1)), ...onArms(() => box(0.1, 0.92, 0.1, 1.42))]);
    add(body, dark({ color: '#30384a' }), [drum(1, 0.16, -0.02, 24), drum(0.5, 0.2, 0.36, 20), ...onArms(() => box(0.2, 0.34, 0.26, 0.95))]);
    add(body, plain('#24477c', { metalness: 0.5, roughness: 0.35 }), onArms(() => box(0.56, 0.84, 0.03, 1.72)));
    this.lights = new THREE.MeshBasicMaterial({ color: hot(color, 1.6) });
    add(body, this.lights, Array.from({ length: 8 }, (_, i) => box(0.1, 0.16, 0.06, 0.93, 0, 0.08).rotateZ(((i + 0.5) * Math.PI) / 4)));
    add(this.gun, steel, [box(0.62, 0.62, 0.3, -0.08, 0, 0.56), box(0.5, 0.36, 0.24, 0.42, 0, 0.56)]);
    add(this.gun, dark({ color: '#4a5468' }), [box(0.95, 0.2, 0.2, 0.95, 0, 0.56), box(0.16, 0.32, 0.3, 1.36, 0, 0.56), box(0.26, 0.42, 0.12, -0.2, 0, 0.76)]);
    this.charge = add(this.gun, flat(0.9, 3), [new THREE.SphereGeometry(0.3, 12, 8).translate(1.5, 0, 0.56)]);
    body.add(this.gun);
    body.scale.setScalar(e.r);

    this.line = new AimingLine(color, range);
    const { width, height, below } = BAR, bar = (w: number, material: THREE.Material, z: number) => new THREE.Mesh(new THREE.PlaneGeometry(w * e.r, height * e.r).translate((w * e.r) / 2, 0, z), material);
    const back = bar(width, new THREE.MeshBasicMaterial({ color: '#141c2d', transparent: true, opacity: 0.8, ...ON_TOP }), BEAM_HEIGHT);
    this.left = bar(width, new THREE.MeshBasicMaterial({ color, transparent: true, ...ON_TOP }), BEAM_HEIGHT);
    [back, this.left].forEach((m, i) => { m.renderOrder = IN_FRONT + i; });
    for (const m of [back, this.left]) m.position.set((-width / 2) * e.r, -below * e.r, 0);
    this.obj.add(body, this.line.obj, back, this.left);
    // One that fires at everyone shows how near is too near.
    if (isNeutral(e)) this.obj.add(new THREE.Mesh(new THREE.RingGeometry(range - RING_WIDTH, range, 128), flat(0.22, 1.2)));
    host.root.add(this.obj);
  }

  update(e: Platform, world: World): void {
    const { aim, spec } = e, aiming = aim > 0, filled = aiming ? clamp01(1 - aim / spec.aimSeconds) : 0;
    this.gun.rotation.z = e.angle;
    this.left.scale.x = Math.max(0.001, e.hp / e.maxHp);
    this.lights.color.copy(hot(spec.color, aiming ? 2.6 : 1.2 + 0.4 * wave(world.time, 2, e.id)));
    this.charge.visible = aiming;
    // (It stops at the central body, as the beam will.)
    this.line.update(aiming, e, reachOf(world, e), filled);
  }

  dispose(): void { freeTree(this.obj); }
}
