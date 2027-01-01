// A gate that a player's next ship comes through (src/sim/gates/gates.ts), that their side leaves through (src/sim/gates/way-out.ts), or tows a wreck to (src/sim/missions/tug.ts). What it looks like: src/render/fx/gate.ts.

import type * as THREE from 'three';
import { freeTree } from '../dispose.ts';
import { GatePortal } from '../fx/gate.ts';
import type { Gate, World } from '../../sim/world/world.ts';
import { stands } from '../../sim/gates/gates.ts';
import type { EntityView, ViewHost } from './view.ts';

export class GateView implements EntityView<Gate> {
  obj: THREE.Object3D;
  portal: GatePortal;

  constructor(host: ViewHost, e: Gate) {
    const { game } = host;
    this.portal = new GatePortal(host.colors[e.player] ?? '#ffffff', e.r, e.open ?? game.match.gate.openSeconds);
    this.obj = this.portal.mesh;
    host.root.add(this.obj);
  }

  update(e: Gate, world: World): void {
    if (stands(e) && e.t === 0) this.portal.stand(1, world.time);
    else this.portal.update(e.t, world.time);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
