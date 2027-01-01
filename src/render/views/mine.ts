// A mine of a minefield (src/sim/hazards/mine.ts): a dark ball with horns and a light, and a thin ring as wide as it senses
// ships. Once it is set off, both flash.

import * as THREE from 'three';
import { wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { joined } from '../joined.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { LaunchFlame, ringShows } from '../fx/launch-flame.ts';
import { kit } from '../models/models.ts';
import { grown } from '../../sim/hazards/launch.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Mine, World } from '../../sim/world/world.ts';
import { hot } from '../fx/shaders.ts';
import type { Color } from '../../config/types.ts';

/** How strongly the ring shows while the mine sleeps, and at most once it is set off. */
const FAINT = 0.24,
  BRIGHT = 0.9;
/** Flashes a second (as an angle) once it is set off. */
const FLASHES = 40;

/** Which ways its horns point. */
const WAYS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0.6, 0.6, 0.55],
  [-0.6, 0.6, 0.55],
  [0.6, -0.6, 0.55],
  [-0.6, -0.6, 0.55],
].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
const horn = () => new THREE.CylinderGeometry(0.09, 0.16, 0.36, 8),
  lamp = () => new THREE.SphereGeometry(0.11, 8, 6);

/** One of these on every horn, this far from the middle and turned outward. */
const eachWay = (make: () => THREE.BufferGeometry, far: number) =>
  WAYS.map((way) =>
    make()
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way))
      .translate(way.x * far, way.y * far, way.z * far),
  );

/** The mine itself, a unit in size, and what its lights are made of. */
export function mineModel(color: Color): { body: THREE.Group; light: THREE.MeshBasicMaterial } {
  const body = new THREE.Group(),
    light = new THREE.MeshBasicMaterial({ color: hot(color, 1.8) });
  body.add(
    new THREE.Mesh(joined([new THREE.SphereGeometry(0.72, 18, 12), ...eachWay(horn, 0.82)]), kit.hull('#59606e')),
    new THREE.Mesh(joined([new THREE.TorusGeometry(0.72, 0.06, 6, 24), ...eachWay(lamp, 1.04)]), light),
  );
  return { body, light };
}

export class MineView implements EntityView<Mine> {
  obj = new THREE.Group();
  private readonly body: THREE.Group;
  private readonly light: THREE.MeshBasicMaterial;
  private readonly ring: THREE.MeshBasicMaterial;
  private readonly flame: LaunchFlame;

  constructor(host: ViewHost, e: Mine) {
    this.flame = new LaunchFlame(host);
    const { color, trigger } = e.spec;
    ({ body: this.body, light: this.light } = mineModel(color));
    this.body.scale.setScalar(e.r);
    this.ring = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: FAINT, depthWrite: false });
    this.obj.add(
      this.body,
      new THREE.Mesh(new THREE.RingGeometry(trigger - 1.5, trigger, 48).translate(0, 0, BEAM_HEIGHT), this.ring),
      this.flame.obj,
    );
    host.root.add(this.obj);
  }

  update(e: Mine, world: World, frameDt: number): void {
    const lit = e.fuse > 0 ? wave(world.time, FLASHES, 0) * 0.5 + 0.5 : 0;
    this.obj.scale.setScalar(grown(e));
    this.flame.update(e, frameDt);
    this.body.rotation.z += frameDt * 0.6;
    this.light.color.copy(hot(e.fuse > 0 ? '#ff3b2f' : e.spec.color, 1.4 + lit * 2));
    this.ring.opacity = e.fuse > 0 ? FAINT + (BRIGHT - FAINT) * lit : FAINT * ringShows(e);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
