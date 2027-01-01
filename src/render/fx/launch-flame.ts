// The exhaust of a mine or a platform on its way up from a new central body (src/sim/hazards/launch.ts): a bright flame, and sparks that
// hang where it was and draw its curve, until it is nearly in its orbit. And how the ring round one comes, which says how near is too near.

import * as THREE from 'three';
import { clamp01 } from '../../maths/curves.ts';
import { Emission } from '../emission.ts';
import { speedOf } from '../../sim/space/motion.ts';
import { isWhole } from '../../sim/world/bodies.ts';
import type { ViewHost } from '../views/view.ts';
import type { Mine, Platform } from '../../sim/world/entities.ts';
import { hot } from './shaders.ts';

const COLOR = '#ffb060';
/** Sparks a second, how fast they spread, and how long the longest last. */
const RATE = 130,
  SPREAD = 9,
  LASTS = 1.3;
/** How far up it lets go of its engine. */
const ENGINE_OFF = 0.88;
/** How big the flame is, as a share of the thing's own size. */
const FLAME = 0.45;
/** How far up its ring begins to show, and how much of it does until the thing is armed. */
const RING_FROM = 0.85,
  UNARMED = 0.35;

export const ringShows = ({ presence }: Mine | Platform): number =>
  isWhole({ presence }) ? 1 : UNARMED * clamp01((presence - RING_FROM) / (1 - RING_FROM));

export class LaunchFlame {
  /** Goes with what it pushes, and is as small as that. */
  readonly obj: THREE.Mesh;
  private readonly host: ViewHost;
  private readonly sparks = new Emission();

  constructor(host: ViewHost) {
    this.host = host;
    this.obj = new THREE.Mesh(host.geo.flash, new THREE.MeshBasicMaterial({ color: hot(COLOR, 3) }));
    this.obj.visible = false;
  }

  update(e: Mine | Platform, frameDt: number): void {
    const speed = speedOf(e),
      lit = !e.leaving && e.presence < ENGINE_OFF && speed > 0;
    this.obj.visible = lit;
    if (!lit) return;
    const x = (-e.vx / speed) * e.r,
      y = (-e.vy / speed) * e.r,
      count = this.sparks.due(RATE, frameDt),
      size = this.obj.parent!.scale.x;
    this.obj.position.set(x, y, 0);
    this.obj.scale.setScalar(e.r * FLAME);
    if (count) this.host.spawnParticles({ x: e.x + x * size, y: e.y + y * size }, count, COLOR, SPREAD, LASTS);
  }
}
