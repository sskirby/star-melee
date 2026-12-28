// The faint ring that spreads from a new central body: where it has been, the asteroids start to bend their way (src/sim/bend.ts).

import * as THREE from 'three';
import { clamp01 } from '../curves.ts';
import { waveReach } from '../sim/bend.ts';
import type { World } from '../sim.ts';

const COLOR = '#ffd9a0', OPACITY = 0.18;
/** How thick it is, as a share of its size, and how far out it has faded away. */
const THICK = 0.008, GONE = 1600;

export class BendRing {
  readonly obj = new THREE.Mesh(
    new THREE.RingGeometry(1 - THICK, 1, 160),
    new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, depthWrite: false }),
  );

  constructor() { this.obj.visible = false; }

  update(world: World | null): void {
    const { obj } = this, reach = world ? waveReach(world) : null;
    obj.visible = world !== null && reach !== null && reach > world.centralBody.r && reach < GONE;
    if (!obj.visible || !world || reach === null) return;
    obj.position.set(world.centralBody.x, world.centralBody.y, 0);
    obj.scale.setScalar(reach);
    obj.material.opacity = OPACITY * (1 - clamp01(reach / GONE));
  }
}
