// A mine of a minefield (src/sim/hazards/mine.ts): a dark ball with horns and a light, and a thin ring as wide as it senses
// ships. Once it is set off, both flash.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { LaunchFlame, ringShows } from '../fx/launch-flame.ts';
import { kit } from '../models/models.ts';
import { grown } from '../../sim/hazards/launch.ts';
import { hot, type EntityView, type ViewHost } from './view.ts';
import type { Mine, World } from '../../sim/world/world.ts';

/** How strongly the ring shows while the mine sleeps, and at most once it is set off. */
const FAINT = 0.24,
  BRIGHT = 0.9;
/** Flashes a second (as an angle) once it is set off. */
const FLASHES = 40;

export class MineView implements EntityView<Mine> {
  obj = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly light: THREE.MeshBasicMaterial;
  private readonly ring: THREE.MeshBasicMaterial;
  private readonly flame: LaunchFlame;

  constructor(host: ViewHost, e: Mine) {
    this.flame = new LaunchFlame(host);
    const { color, trigger } = e.spec,
      ways = [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, -1, 0],
        [0.6, 0.6, 0.55],
        [-0.6, 0.6, 0.55],
        [0.6, -0.6, 0.55],
        [-0.6, -0.6, 0.55],
      ].map(([x, y, z]) => new THREE.Vector3(x, y, z).normalize());
    const add = (material: THREE.Material, parts: THREE.BufferGeometry[]) => {
      this.body.add(new THREE.Mesh(mergeGeometries(parts), material));
      for (const p of parts) p.dispose();
    };
    const out = (make: () => THREE.BufferGeometry, far: number) =>
      ways.map((way) =>
        make()
          .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way))
          .translate(way.x * far, way.y * far, way.z * far),
      );
    add(kit.hull('#59606e'), [
      new THREE.SphereGeometry(0.72, 18, 12),
      ...out(() => new THREE.CylinderGeometry(0.09, 0.16, 0.36, 8), 0.82),
    ]);
    this.light = new THREE.MeshBasicMaterial({ color: hot(color, 1.8) });
    add(this.light, [
      new THREE.TorusGeometry(0.72, 0.06, 6, 24),
      ...out(() => new THREE.SphereGeometry(0.11, 8, 6), 1.04),
    ]);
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
