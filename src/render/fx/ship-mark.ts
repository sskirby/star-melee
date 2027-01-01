// A ship's mark in the arena (src/render/ship-marks.ts): under the ship, upright whichever way it points, in the player's colour with a
// dark edge, and the same size on screen however far the camera is.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FULL_TURN } from '../../maths/angles.ts';
import { type ShipMark } from '../ship-marks.ts';

/** Half the mark's width and height on screen, how thick its dark edge is, and its distance from the ship's ring or gauges, in CSS pixels. */
export const MARK_SIZE = 5.5;
const EDGE = 1.6;
const GAP = 3;
/** How far round its middle the mark reaches on screen, edge and all, in CSS pixels. */
export const MARK_REACH = MARK_SIZE * 1.1 + EDGE;

/** One shape for the mark: its edge, which is the mark in black drawn a little to every side, and the mark itself over that. */
function shapeOf({ parts }: ShipMark): THREE.BufferGeometry {
  const shapes = parts.map(
    (part) => new THREE.Shape(part.map(([x, y]) => new THREE.Vector2(x * MARK_SIZE, y * MARK_SIZE))),
  );
  const copy = (x: number, y: number, light: number) => {
    const g = new THREE.ShapeGeometry(shapes).translate(x, y, 0);
    g.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(light), 3),
    );
    return g;
  };
  const edges = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * FULL_TURN;
    return copy(EDGE * Math.cos(a), EDGE * Math.sin(a), 0);
  });
  return mergeGeometries([...edges, copy(0, 0, 1)]);
}

export class ShipMarkMesh {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly mark: ShipMark;

  constructor(mark: ShipMark, color: THREE.ColorRepresentation) {
    this.mark = mark;
    this.mesh = new THREE.Mesh(
      shapeOf(mark),
      new THREE.MeshBasicMaterial({
        color,
        vertexColors: true,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.renderOrder = 10; // (over the hulls and shots)
  }

  /** How far below the ship's centre it was last put, in arena units. */
  down = 0;

  /**
   * Put it under a ship turned `angle` radians, whose lines reach `reach` arena units from its centre, on a model scaled `size` times.
   * `pixel`: how many arena units a CSS pixel is.
   */
  update(angle: number, reach: number, size: number, pixel: number): void {
    this.down = reach + (GAP + MARK_SIZE) * pixel;
    const down = this.down / size;
    this.mesh.position.set(-down * Math.sin(angle), -down * Math.cos(angle), 0);
    this.mesh.rotation.z = -angle;
    this.mesh.scale.setScalar(pixel / size);
  }
}
