// The line along which a heavy gun is about to fire: dashes that show where its beam will go, filled up from the muzzle
// until it fires. For orbital defense platforms and the nose gun of the flagship.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hot } from './shaders.ts';
import { BEAM_HEIGHT } from './beams.ts';

/** The dashes, in arena units. */
const DASH = 16,
  GAP = 11,
  LINE_WIDTH = 2.6;
/** However far the beam reaches, there are no more dashes than this, which is over twice across the arena. */
const MOST_DASHES = 400;
/** The line is as high as the beam (any higher, and the camera would show it beside the beam), but shows over the ships that pass. */
const IN_FRONT = 10;

export class AimingLine {
  readonly obj = new THREE.Group();
  private readonly line: THREE.Mesh;
  /** The part of it that has filled up. */
  private readonly fill: THREE.Mesh;

  constructor(color: string, range: number) {
    const flat = (opacity: number, tint: number) =>
      new THREE.MeshBasicMaterial({
        color: hot(color, tint),
        transparent: true,
        opacity,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      });
    const planes = Array.from({ length: Math.min(MOST_DASHES, Math.ceil(range / (DASH + GAP))) }, (_, i) =>
        new THREE.PlaneGeometry(DASH, LINE_WIDTH).translate(i * (DASH + GAP) + DASH / 2, 0, BEAM_HEIGHT),
      ),
      dashes = mergeGeometries(planes);
    for (const p of planes) p.dispose();
    this.line = new THREE.Mesh(dashes, flat(0.6, 2));
    this.fill = new THREE.Mesh(new THREE.PlaneGeometry(1, LINE_WIDTH).translate(0.5, 0, BEAM_HEIGHT), flat(1, 3)); // (as long as its scale)
    [this.line, this.fill].forEach((m, i) => {
      m.renderOrder = IN_FRONT + i;
    });
    this.obj.add(this.line, this.fill);
  }

  /** From the muzzle of a round thing with this angle, `length` far, `filled` from 0 to 1. */
  update(aiming: boolean, { angle, r }: { angle: number; r: number }, length: number, filled: number): void {
    for (const m of [this.line, this.fill]) {
      m.visible = aiming;
      m.position.set(Math.cos(angle) * r, Math.sin(angle) * r, 0);
      m.rotation.z = angle;
    }
    this.line.geometry.setDrawRange(0, Math.ceil(length / (DASH + GAP)) * 6);
    this.fill.scale.x = Math.max(0.001, length * filled);
  }
}
