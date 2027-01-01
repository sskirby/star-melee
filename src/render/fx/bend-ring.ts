// The faint ring that spreads from a new central body: where it has been, the asteroids start to bend their way (src/sim/asteroid/bend.ts).

import * as THREE from 'three';
import { clamp01 } from '../../maths/curves.ts';
import { waveReach } from '../../sim/asteroid/bend.ts';
import type { World } from '../../sim/world/world.ts';

const COLOR = '#ffd9a0',
  OPACITY = 0.18;
/** How thick it is, as a share of its size. */
const THICK = 0.008;

export class BendRing {
  readonly obj = new THREE.Mesh(
    new THREE.RingGeometry(1 - THICK, 1, 160),
    new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, depthWrite: false }),
  );

  constructor() {
    this.obj.visible = false;
  }

  update(world: World | null | undefined): void {
    const { obj } = this,
      reach = world && waveReach(world);
    obj.visible = false;
    if (!world || !reach || reach < world.centralBody.r || reach > world.arena.farthest) return;
    obj.visible = true;
    obj.position.set(world.centralBody.x, world.centralBody.y, 0);
    obj.scale.setScalar(reach);
    obj.material.opacity = OPACITY * (1 - clamp01(reach / world.arena.farthest));
  }
}
