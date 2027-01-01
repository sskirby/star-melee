// An orbital defense platform (src/sim/hazards/platform.ts): its model (src/render/models/platform-model.ts), which turns
// to aim. While it aims, a dashed line shows where its beam will go, and fills up from the muzzle until it fires. A
// small bar under it says how much it can still take. One that is nobody's has a ring as far out as it shoots.

import * as THREE from 'three';
import { clamp01, wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { AimingLine } from '../fx/aiming-line.ts';
import { LaunchFlame, ringShows } from '../fx/launch-flame.ts';
import { chargePlatform, platformModel, type PlatformModel } from '../models/platform-model.ts';
import { grown } from '../../sim/hazards/launch.ts';
import { isNeutral, reachOf } from '../../sim/hazards/platform.ts';
import type { Platform, World } from '../../sim/world/world.ts';
import { healthBar } from './health-bar.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Color } from '../../config/types.ts';
import { hot } from '../fx/shaders.ts';

/** The bar, in radii of the platform: how wide and high it is, and how far below the middle. */
const BAR = { width: 1.7, height: 0.16, below: 1.75 };
/** The ring round a platform that is nobody's, as far out as it aims at ships. */
const RING_WIDTH = 4,
  FAINT = 0.22;
/** The bar shows over the ships that pass, and over the aiming line. */
const IN_FRONT = 12;

export class PlatformView implements EntityView<Platform> {
  obj = new THREE.Group();
  private readonly model: PlatformModel;
  private readonly line: AimingLine;
  private readonly left: THREE.Mesh;
  private readonly flame: LaunchFlame;
  private readonly ring?: THREE.MeshBasicMaterial;

  constructor(host: ViewHost, e: Platform) {
    const { color, range } = e.spec;
    this.flame = new LaunchFlame(host);
    this.model = platformModel(color);
    this.model.group.scale.setScalar(e.r);

    this.line = new AimingLine(color, range);
    const { back, left } = healthBar(BAR, e.r, color, IN_FRONT);
    this.left = left;
    this.obj.add(this.model.group, this.line.obj, back, left);
    if (isNeutral(e)) this.ring = this.addRing(color, range);
    this.obj.add(this.flame.obj);
    host.root.add(this.obj);
  }

  /** One that fires at everyone shows how near is too near. */
  private addRing(color: Color, range: number): THREE.MeshBasicMaterial {
    const ring = new THREE.MeshBasicMaterial({
      color: hot(color, 1.2),
      transparent: true,
      opacity: FAINT,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.obj.add(new THREE.Mesh(new THREE.RingGeometry(range - RING_WIDTH, range, 128), ring));
    return ring;
  }

  update(e: Platform, world: World, frameDt: number): void {
    const { aim, spec } = e,
      aiming = aim > 0,
      filled = aiming ? clamp01(1 - aim / spec.aimSeconds) : 0;
    const { group, lights } = this.model;
    this.obj.scale.setScalar(grown(e));
    this.flame.update(e, frameDt);
    if (this.ring) this.ring.opacity = FAINT * ringShows(e);
    group.rotation.z = e.angle;
    chargePlatform(this.model, aiming, filled);
    this.left.scale.x = Math.max(0.001, e.hp / e.maxHp);
    lights.color.copy(hot(spec.color, aiming ? 2.6 : 1.2 + 0.4 * wave(world.time, 2, e.id)));
    // (It stops at the central body, as the beam will.)
    this.line.update(aiming, e, reachOf(world, e), filled);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
