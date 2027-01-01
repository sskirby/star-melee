// A power-up on its orbit, and arriving there (src/sim/hazards/power-up.ts). What it looks like: src/render/fx/power-up.ts.

import type * as THREE from 'three';
import { freeTree } from '../dispose.ts';
import { PowerUpMedallion } from '../fx/power-up.ts';
import type { PowerUp } from '../../sim/world/world.ts';
import type { EntityView, ViewHost } from './view.ts';

export class PowerUpView implements EntityView<PowerUp> {
  obj: THREE.Object3D;
  medallion: PowerUpMedallion;

  constructor(host: ViewHost, e: PowerUp) {
    this.medallion = new PowerUpMedallion(e.what, e.r);
    this.obj = this.medallion.mesh;
    host.root.add(this.obj);
  }

  update(e: PowerUp): void {
    this.medallion.update(e.presence, e.t, e.duration);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
