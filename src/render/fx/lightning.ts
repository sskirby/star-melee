// Lightning bolts: jagged, branching strips of light between two points.
//
// A bolt is one mesh of flat quads (one per segment, so it has real width at any
// zoom, unlike GL lines) drawn additively in an over-bright color for the bloom
// pass. Bolts are rebuilt from scratch each time they strike, so they never look
// the same twice. Shared by the storm, EMP pulses and any arcing beam.

import * as THREE from 'three';
import type { Rng } from '../../maths/util.ts';
import { lerp } from '../../maths/curves.ts';

export interface BoltOptions {
  /** How far the path may wander sideways, as a share of its length. */
  jag?: number;
  /** Times the path is split in half (2^n segments). */
  detail?: number;
  /** Chance that each joint sprouts a short side branch. */
  branch?: number;
  /** Width at the root of the bolt, in world units; it tapers to the tip. */
  width?: number;
}

type Pt = [number, number];

/** A jagged path from a to b by midpoint displacement. */
export function jaggedPath(rng: Rng, a: Pt, b: Pt, jag = 0.22, detail = 5): Pt[] {
  let pts: Pt[] = [a, b];
  let spread = Math.hypot(b[0] - a[0], b[1] - a[1]) * jag;
  for (let d = 0; d < detail; d++) {
    const next: Pt[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1],
        q = pts[i];
      const dx = q[0] - p[0],
        dy = q[1] - p[1],
        len = Math.hypot(dx, dy) || 1;
      const off = (rng() - 0.5) * spread;
      next.push([(p[0] + q[0]) / 2 - (dy / len) * off, (p[1] + q[1]) / 2 + (dx / len) * off], q);
    }
    pts = next;
    spread *= 0.55;
  }
  return pts;
}

/** Geometry for a branching bolt from a to b. */
export function boltGeometry(rng: Rng, a: Pt, b: Pt, opts: BoltOptions = {}): THREE.BufferGeometry {
  const { jag = 0.22, detail = 5, branch = 0.12, width = 3 } = opts;
  const pos: number[] = [];
  const main = jaggedPath(rng, a, b, jag, detail);
  strip(pos, main, width, width * 0.35);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let i = 2; i < main.length - 2; i++) {
    if (rng() >= branch) continue;
    // A side branch heads off at an angle from the main direction.
    const [x, y] = main[i];
    const dir = Math.atan2(main[i + 1][1] - y, main[i + 1][0] - x) + (rng() < 0.5 ? -1 : 1) * (0.4 + rng() * 0.6);
    const bl = len * (0.12 + rng() * 0.2);
    const sub = jaggedPath(
      rng,
      [x, y],
      [x + Math.cos(dir) * bl, y + Math.sin(dir) * bl],
      jag * 1.2,
      Math.max(2, detail - 2),
    );
    strip(pos, sub, width * 0.5, width * 0.15);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Push the quads for a tapering strip along pts into pos (x, y, z per vertex). */
function strip(pos: number[], pts: Pt[], w0: number, w1: number): void {
  const n = pts.length;
  for (let i = 1; i < n; i++) {
    const [x0, y0] = pts[i - 1],
      [x1, y1] = pts[i];
    const dx = x1 - x0,
      dy = y1 - y0,
      len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len,
      ny = dx / len;
    const wa = lerp(w0, w1, (i - 1) / (n - 1)) / 2,
      wb = lerp(w0, w1, i / (n - 1)) / 2;
    // Overlap each quad a little past its joint so bends don't show gaps.
    const ex = (dx / len) * wa * 0.5,
      ey = (dy / len) * wa * 0.5;
    const a = [x0 - ex + nx * wa, y0 - ey + ny * wa],
      b = [x0 - ex - nx * wa, y0 - ey - ny * wa];
    const c = [x1 + ex + nx * wb, y1 + ey + ny * wb],
      d = [x1 + ex - nx * wb, y1 + ey - ny * wb];
    pos.push(a[0], a[1], 0, b[0], b[1], 0, c[0], c[1], 0, b[0], b[1], 0, d[0], d[1], 0, c[0], c[1], 0);
  }
}

/** An additive, over-bright material for bolts. */
export function boltMaterial(color: THREE.ColorRepresentation, brightness = 3): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(brightness),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
