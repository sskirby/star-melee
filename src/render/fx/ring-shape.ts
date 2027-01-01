// The shape of the lines round a ship: its player ring, the crew and energy gauges, the ring of a power-up that works for
// it and the ring that closes in at the start. They are circles, but diamonds for the orange team (src/sim/world/sides.ts), so that
// the teams differ by more than colour. A diamond stands on its corner whichever way the ship points, so whoever draws one undoes the ship's turn.

import * as THREE from 'three';

/** How far out a circle's lines are measured from, in ship radii: the hull stays inside. */
const CLEAR = 1.3;
/** How far out a diamond's corners are, next to a circle round the same ship: its sides then just cut into the circle, about as far in as its corners stand out. */
const DIAMOND_SIZE = 1.27;
/** The player ring, the first of the lines, is this far outside `CLEAR`, in arena units (the same at any ship size). A diamond's is DIAMOND_SIZE times as far out, and its other lines keep their distance to it. */
export const RING_INSET = 4;
const CIRCLE_SEGMENTS = 64;

export interface RingShape {
  diamond: boolean;
  /** How far out from the centre, in ship radii, the line `d` arena units outside the hull's room is: a diamond's corners. */
  out(d: number): number;
}

/** For a ship of this radius, in arena units. */
export function ringShape(radius: number, diamond: boolean): RingShape {
  if (!diamond) return { diamond, out: (d) => CLEAR + d / radius };
  // (Lines this far apart at the sides are further apart at the corners.)
  return {
    diamond,
    out: (d) => (CLEAR + RING_INSET / radius) * DIAMOND_SIZE + ((d - RING_INSET) / radius) * Math.SQRT2,
  };
}

/** A line in this shape, `width` arena units thick, from `from` on. */
export const shapedRing = ({ diamond, out }: RingShape, from: number, width: number): THREE.RingGeometry =>
  new THREE.RingGeometry(out(from), out(from + width), diamond ? 4 : CIRCLE_SEGMENTS, 1, Math.PI / 2);
