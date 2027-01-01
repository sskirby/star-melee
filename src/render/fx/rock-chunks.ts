// The pieces of an asteroid that has just broken up: small rocks tumbling away
// and crumbling to nothing. For the eye only (the fragments that can still hit
// a ship are asteroids themselves). All of them are one batch.

import * as THREE from 'three';
import { buildChunks } from '../models/rocks.ts';
import { ParticlePool, type Particle } from '../particle-pool.ts';
import { rampUp } from '../../maths/curves.ts';
import { freeMaterial } from '../dispose.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { makeRng } from '../../maths/util.ts';
import type { Ground } from './ground.ts';

const MAX_CHUNKS = 160;
/** How many pieces one rock breaks into. */
const PER_ROCK = 14;

interface Chunk extends Particle {
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  stretch: THREE.Vector3;
  turn: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  color: THREE.Color;
}

export class RockChunks {
  root: THREE.Object3D;
  ground: Ground;
  /** Made when the first rock breaks up. */
  batch?: THREE.InstancedMesh;
  pool = new ParticlePool<Chunk>(MAX_CHUNKS, () => ({
    life: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    size: 1,
    stretch: new THREE.Vector3(),
    turn: new THREE.Quaternion(),
    axis: new THREE.Vector3(),
    spin: 0,
    color: new THREE.Color(),
  }));
  rng = makeRng(3131);
  private at = new THREE.Vector3();
  private scale = new THREE.Vector3();
  private step = new THREE.Quaternion();
  private matrix = new THREE.Matrix4();

  constructor(root: THREE.Object3D, ground: Ground) {
    this.root = root;
    this.ground = ground;
  }

  /** Break up a rock `size` across that was moving at (vx, vy). */
  burst(x: number, y: number, size: number, color: THREE.Color, vx: number, vy: number): void {
    if (!this.batch) this.root.add((this.batch = buildChunks(MAX_CHUNKS)));
    const rng = this.rng;
    for (let i = 0; i < PER_ROCK; i++) {
      const c = this.pool.add();
      const a = ((i + rng()) / PER_ROCK) * FULL_TURN,
        out = size * (0.1 + rng() * 0.4),
        speed = 25 + rng() * 95;
      c.x = x + Math.cos(a) * out;
      c.y = y + Math.sin(a) * out;
      c.z = (rng() - 0.5) * size * 0.5;
      c.vx = vx + Math.cos(a) * speed;
      c.vy = vy + Math.sin(a) * speed;
      c.vz = (rng() - 0.5) * 60;
      c.life = 0.8 + rng() * 1.1;
      c.size = size * (0.06 + rng() ** 2 * 0.16);
      c.stretch.set(1, 0.6 + rng() * 0.4, 0.5 + rng() * 0.4);
      c.axis.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
      c.turn.setFromAxisAngle(c.axis, rng() * FULL_TURN);
      c.spin = 2 + rng() * 7;
      c.color.copy(color).multiplyScalar(0.8 + rng() * 0.5);
    }
  }

  update(dt: number): void {
    const { batch, pool } = this;
    if (!batch) return;
    let widest = 0;
    pool.step(dt, (c, i) => {
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      this.ground.keepOut(c, c, c.size);
      c.turn.multiply(this.step.setFromAxisAngle(c.axis, c.spin * dt));
      // Crumbling away through the last half second.
      this.scale.copy(c.stretch).multiplyScalar(c.size * rampUp(c.life, 0.5));
      batch.setMatrixAt(i, this.matrix.compose(this.at.set(c.x, c.y, c.z), c.turn, this.scale));
      batch.setColorAt(i, c.color);
      widest = Math.max(widest, c.size + Math.abs(c.z));
    });
    batch.visible = pool.live > 0;
    if (!batch.visible) return;
    batch.count = pool.live;
    for (const a of [batch.instanceMatrix, batch.instanceColor!]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, pool.live * a.itemSize);
      a.needsUpdate = true;
    }
    // (A rock reaches at most half as far again as its size.)
    pool.bound((batch.boundingSphere ??= new THREE.Sphere()), widest * 1.6);
  }

  clear(): void {
    this.pool.clear();
    if (this.batch) this.batch.visible = false;
  }

  /** Free the batch. The rock it shows, shape and pictures, is every asteroid's and stays. */
  dispose(): void {
    if (!this.batch) return;
    this.root.remove(this.batch);
    freeMaterial(this.batch.material as THREE.Material);
    this.batch.dispose();
    this.batch = undefined;
  }
}
