// An orbital defense platform (src/sim/platforms.ts): its model (src/platform-model.ts), which turns
// to aim. While it aims, a dashed line shows where its beam will go, and fills up from the muzzle until it fires. A
// small bar under it says how much it can still take. One that is nobody's has a ring as far out as it shoots.

import * as THREE from 'three';
import { clamp01, smooth, wave } from '../curves.ts';
import { freeTree } from '../dispose.ts';
import { AimingLine } from '../fx/aiming-line.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { chargePlatform, platformModel, type PlatformModel } from '../platform-model.ts';
import { isNeutral, reachOf } from '../sim/platforms.ts';
import { hot, type EntityView, type ViewHost } from './view.ts';
import type { Platform, World } from '../sim.ts';

/** The bar, in radii of the platform: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.7, height: 0.16, below: 1.75 };
/** The ring round a platform that is nobody's, as far out as it aims at ships. */
const RING_WIDTH = 4;
/** The bar shows over the ships that pass, and over the aiming line. */
const ON_TOP = { depthTest: false }, IN_FRONT = 12;

/** How much sooner it is full grown than up, as it rises from a new planet. */
const GROWN = 2;

export class PlatformView implements EntityView<Platform> {
  obj = new THREE.Group();
  private readonly model: PlatformModel;
  private readonly line: AimingLine;
  private readonly left: THREE.Mesh;

  constructor(host: ViewHost, e: Platform) {
    const { color, range } = e.spec;
    this.model = platformModel(color);
    this.model.group.scale.setScalar(e.r);

    this.line = new AimingLine(color, range);
    const { width, height, below } = BAR, bar = (w: number, material: THREE.Material, z: number) => new THREE.Mesh(new THREE.PlaneGeometry(w * e.r, height * e.r).translate((w * e.r) / 2, 0, z), material);
    const back = bar(width, new THREE.MeshBasicMaterial({ color: '#141c2d', transparent: true, opacity: 0.8, ...ON_TOP }), BEAM_HEIGHT);
    this.left = bar(width, new THREE.MeshBasicMaterial({ color, transparent: true, ...ON_TOP }), BEAM_HEIGHT);
    [back, this.left].forEach((m, i) => { m.renderOrder = IN_FRONT + i; });
    for (const m of [back, this.left]) m.position.set((-width / 2) * e.r, -below * e.r, 0);
    this.obj.add(this.model.group, this.line.obj, back, this.left);
    // One that fires at everyone shows how near is too near.
    if (isNeutral(e)) {
      const faint = new THREE.MeshBasicMaterial({ color: hot(color, 1.2), transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending });
      this.obj.add(new THREE.Mesh(new THREE.RingGeometry(range - RING_WIDTH, range, 128), faint));
    }
    host.root.add(this.obj);
  }

  update(e: Platform, world: World): void {
    const { aim, spec } = e, aiming = aim > 0, filled = aiming ? clamp01(1 - aim / spec.aimSeconds) : 0;
    const { group, lights } = this.model;
    this.obj.scale.setScalar(smooth((e.presence ?? 1) * GROWN));
    group.rotation.z = e.angle;
    chargePlatform(this.model, aiming, filled);
    this.left.scale.x = Math.max(0.001, e.hp / e.maxHp);
    lights.color.copy(hot(spec.color, aiming ? 2.6 : 1.2 + 0.4 * wave(world.time, 2, e.id)));
    // (It stops at the central body, as the beam will.)
    this.line.update(aiming, e, reachOf(world, e), filled);
  }

  dispose(): void { freeTree(this.obj); }
}
