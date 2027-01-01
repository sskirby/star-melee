// The small bar under something that says how much it can still take.

import * as THREE from 'three';
import { BEAM_HEIGHT } from '../fx/beams.ts';

/** How wide and high a bar is, how far below the middle of its thing, all in radii of that, and how high over the plane of the arena. */
export interface BarShape {
  width: number;
  height: number;
  below?: number;
  lift?: number;
}

export interface HealthBar {
  /** The whole bar, dark. */
  back: THREE.Mesh;
  /** The part of it that is left: scale its x. */
  left: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

/** A bar for something with radius `r`, which shows over all that is drawn before `order`. */
export function healthBar(
  { width, height, below = 0, lift = BEAM_HEIGHT }: BarShape,
  r: number,
  color: THREE.ColorRepresentation,
  order: number,
  darkness = 0.8,
): HealthBar {
  const plane = (look: THREE.MeshBasicMaterialParameters, renderOrder: number) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(width * r, height * r).translate((width * r) / 2, 0, lift),
      new THREE.MeshBasicMaterial({ ...look, transparent: true, depthTest: false }),
    );
    m.renderOrder = renderOrder;
    m.position.set((-width / 2) * r, -below * r, 0);
    return m;
  };
  return { back: plane({ color: '#141c2d', opacity: darkness }, order), left: plane({ color }, order + 1) };
}
