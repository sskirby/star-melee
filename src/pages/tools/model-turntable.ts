// The turntable that a model of the gallery (src/pages/tools/model-gallery.tsx) stands on: it gives every model the same size, and turns it.

import * as THREE from 'three';
import { QUARTER_TURN } from '../../maths/angles.ts';
import type { Built, Model } from './model-catalogue.ts';

/** How far what lies is tipped towards the viewer, in radians: at 0 it would be seen from above. */
const TIPPED = 0.57;

/** How a model is seen. */
export interface View {
  fromAbove: boolean;
  /** How far the turntable has turned by itself. */
  turn: number;
  /** How far it has been turned and tilted by hand. */
  yaw: number;
  tilt: number;
}

const sizeOf = (obj: THREE.Object3D): THREE.Box3 => new THREE.Box3().setFromObject(obj, true);

export class Turntable {
  /** It reaches 1 from its middle. */
  readonly obj = new THREE.Group();
  private readonly table = new THREE.Group();
  private readonly built: Built;
  private readonly stands: Model['stands'];

  constructor({ stands }: Pick<Model, 'stands'>, built: Built) {
    this.built = built;
    this.stands = stands;
    const { root, reach } = built;
    if (reach) root.scale.multiplyScalar(1 / reach);
    else {
      const box = sizeOf(root),
        middle = box.getCenter(new THREE.Vector3()),
        shrink = 1 / (reachOf(root, box, stands === 'lying') || 1);
      root.scale.multiplyScalar(shrink);
      root.position.set(-middle.x * shrink, -middle.y * shrink, 0);
    }
    this.obj.add(this.table.add(root));
  }

  /** What is flat has nothing to show from any other side. */
  pose({ fromAbove, turn, yaw, tilt }: View): void {
    if (this.stands === 'lying') {
      this.obj.rotation.x = tilt - (fromAbove ? 0 : TIPPED);
      this.table.rotation.z = (fromAbove ? QUARTER_TURN : turn) + yaw;
    } else if (this.stands === 'upright') this.obj.rotation.set(tilt, yaw, 0);
  }

  /** Move what moves by itself. */
  update(time: number, dt: number, { worn }: { worn: boolean }): void {
    this.built.update?.(time, dt, worn);
  }

  free(): void {
    this.built.free();
  }
}

/** How far a model reaches from `middle`, which is that of `box`: for what lies, however it is turned. */
function reachOf(root: THREE.Object3D, box: THREE.Box3, turns: boolean): number {
  const size = box.getSize(new THREE.Vector3()),
    reach = Math.max(size.x, size.y) / 2;
  if (!turns) return reach;
  const turned = new THREE.Group().add(root);
  turned.rotation.z = QUARTER_TURN / 2;
  const { min, max } = sizeOf(turned),
    middle = box.getCenter(new THREE.Vector3()).applyEuler(turned.rotation);
  turned.remove(root);
  return Math.max(reach, max.x - middle.x, middle.x - min.x, max.y - middle.y, middle.y - min.y);
}
