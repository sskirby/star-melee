// Short-lived particles (sparks, exhaust, smoke) drawn as one batch of points
// or lines. The live ones are kept packed at the front of the batch, so only
// those are stepped, sent to the GPU and drawn: most of the time that is a few
// dozen out of thousands of places.

import type { Color } from '../config/types.ts';
import type { Moving, Point } from '../sim/space/motion.ts';
import * as THREE from 'three';

/** What every particle has: seconds left to live, and where it is. */
export interface Particle {
  life: number;
  x: number;
  y: number;
}

/** Send the first `count` of these to the GPU, and nothing of the rest. */
export function sendFirst(a: THREE.BufferAttribute, count: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, count * a.itemSize);
  a.needsUpdate = true;
}

export class ParticlePool<P extends Particle> {
  /** Every place in the batch. The first `live` hold the particles alive now. */
  items: P[];
  live = 0;
  /** Which live particle a new one replaces once every place is taken. */
  private recycle = 0;
  /** The box around the live particles, from the last `step`. */
  private minX = 0;
  private maxX = 0;
  private minY = 0;
  private maxY = 0;

  constructor(max: number, make: () => P) {
    this.items = Array.from({ length: max }, make);
  }

  /** A particle to fill in (set its `life` above zero). When the pool is full it takes the place of one still alive. */
  add(): P {
    if (this.live < this.items.length) return this.items[this.live++];
    return this.items[this.recycle++ % this.items.length];
  }

  /**
   * Age the live particles by `dt` seconds and drop those whose time is up.
   * `write(p, i)` is called for each survivor, to move it and write it into
   * place `i` of the batch's arrays.
   */
  step(dt: number, write: (p: P, i: number) => void): void {
    const items = this.items;
    this.minX = this.minY = Infinity;
    this.maxX = this.maxY = -Infinity;
    let i = 0;
    while (i < this.live) {
      const p = items[i];
      p.life -= dt;
      if (p.life <= 0) {
        // The last live one takes this place (and is looked at next).
        const last = --this.live;
        items[i] = items[last];
        items[last] = p;
        continue;
      }
      write(p, i);
      if (p.x < this.minX) this.minX = p.x;
      if (p.x > this.maxX) this.maxX = p.x;
      if (p.y < this.minY) this.minY = p.y;
      if (p.y > this.maxY) this.maxY = p.y;
      i++;
    }
  }

  /** Forget every particle. */
  clear(): void {
    for (let i = 0; i < this.live; i++) this.items[i].life = 0;
    this.live = 0;
  }

  /**
   * Have `batch` draw the live particles and nothing else: `vertices` is how
   * many points each one takes in the batch's arrays, and `reach` how far
   * from its position it can be drawn (its size, a streak's tail). Only the
   * live part of each array is sent to the GPU, the batch is hidden when
   * nothing is alive, and it is skipped wherever the live ones are out of view.
   */
  show(batch: THREE.Points | THREE.LineSegments, vertices: number, reach: number): void {
    const geo = batch.geometry;
    batch.visible = this.live > 0;
    if (!this.live) return;
    geo.setDrawRange(0, this.live * vertices);
    for (const name in geo.attributes) sendFirst(geo.attributes[name] as THREE.BufferAttribute, this.live * vertices);
    this.bound((geo.boundingSphere ??= new THREE.Sphere()), reach);
  }

  /** Set `sphere` round the live particles as of the last `step`, each reaching up to `reach` from its position. */
  bound(sphere: THREE.Sphere, reach: number): void {
    sphere.center.set((this.minX + this.maxX) / 2, (this.minY + this.maxY) / 2, 0);
    sphere.radius = Math.hypot(this.maxX - this.minX, this.maxY - this.minY) / 2 + reach;
  }
}

/** The speed of what sparks or smoke come off, which they fly on with. */
export type Velocity = Pick<Moving, 'vx' | 'vy'>;
export const STILL: Velocity = { vx: 0, vy: 0 };

/** Sets `count` sparks flying from a place, every way, at up to this speed and for up to this many seconds. */
export type SpawnParticles = (
  at: Point,
  count: number,
  color: Color,
  speed: number,
  life: number,
  drift?: Velocity,
) => void;
