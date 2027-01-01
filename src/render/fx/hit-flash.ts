// The hull of a ship lighting up as it is hit, brighter the harder it was, so players
// can tell whose ship took the damage.

import { coverHull, hullMaterial, type FxMaterial } from './shaders.ts';
import { drain, lerp, rampUp } from '../../maths/curves.ts';
import type { ShipModel } from '../models/models.ts';
import type * as THREE from 'three';

/** How long one hit lights the hull, in seconds. */
const FLASH_SECONDS = 0.12;
/**
 * A held beam takes crew one at a time, some way apart. While one is held on it the hull glows steadily instead of
 * flickering, until the next hit is this many times later than it should be: then the beam has missed.
 */
const LATE = 1.25;
/** How bright a hit that costs one crew is, and the crew lost from which a hit is as bright as it gets (1). */
const LEAST = 0.4;
const FULL_DAMAGE = 6;
/** Warm white, so it reads as heat on any hull and as neither player's colour. */
const COLOR = '#ffe0b8';

/** How brightly a ship's hull is lit by the hits it has taken. */
export class HitGlow {
  /** 0 (not at all) to 1. */
  level = 0;
  /** How bright the last flash started, and how much of its time is left (1 to 0). */
  private bright = 0;
  private left = 0;
  /** The glow of a held beam: as bright as its one crew at a time. Harder hits still flash above it. */
  private steady = 0;
  /** Seconds since a beam last hit. */
  private since = Infinity;

  private get flash(): number {
    return this.bright * this.left;
  }

  /** `byBeam`: a beam did it, not a shot or a crash. */
  hit(damage: number, byBeam = false): void {
    const bright = lerp(LEAST, 1, rampUp(Math.max(0, damage - 1), FULL_DAMAGE - 1));
    if (bright >= this.flash) {
      this.bright = bright;
      this.left = 1;
    }
    if (byBeam) this.since = 0;
    this.level = Math.max(this.flash, this.steady);
  }

  /** `beam`: how many crew a second the enemy's held beam burns, 0 while there is none. The glow goes out as it stops. */
  update(dt: number, beam = 0): void {
    this.since += dt;
    this.left = drain(this.left, dt / FLASH_SECONDS);
    this.steady = beam > 0 && this.since < LATE / beam ? LEAST : drain(this.steady, dt / FLASH_SECONDS);
    this.level = Math.max(this.flash, this.steady);
  }
}

/** Glowing copies of a hull's meshes, over the hull, shown while its HitGlow is lit. */
export class HitFlash {
  glow = new HitGlow();
  private model: ShipModel;
  private cover?: { meshes: THREE.Mesh[]; mat: FxMaterial };

  constructor(model: ShipModel) {
    this.model = model;
  }

  hit(damage: number, byBeam: boolean): void {
    this.glow.hit(damage, byBeam);
    if (this.cover) return;
    const mat = hullMaterial('hit', COLOR);
    this.cover = { meshes: coverHull(this.model, mat), mat };
  }

  /** Call after drawing time has passed: a hit's first frame shows it at its brightest. `beam`: see HitGlow. */
  update(dt: number, beam: number): void {
    if (this.cover) {
      this.cover.mat.uniforms.uAlpha.value = this.glow.level;
      for (const m of this.cover.meshes) m.visible = this.glow.level > 0;
    }
    this.glow.update(dt, beam);
  }
}
