// How far a beam reaches sideways from its line. The renderer draws a beam this
// wide and the simulation hurts what its bright part touches, so what you see is what hits.
// No three.js here: the simulation imports it too.

import { clamp01 } from '../../maths/curves.ts';
import { sin } from '../../maths/trig.ts';

/** The whipping tendril (look "tendril"): a tapering ribbon that writhes in a wave pinned at both ends. */
export const TENDRIL = {
  /** Ribbon half-width at the ship, in beam widths; it tapers to 40% of that at the tip. */
  glow: 2.6,
  /** Sideways wave: amplitude is waveShare of the beam's length, at most waveMax. */
  waveShare: 0.08,
  waveMax: 16,
} as const;

/** Half-width of a tendril's ribbon `s` units along a beam `len` long (before the wave). */
export function tendrilRibbon(width: number, s: number, len: number): number {
  return width * TENDRIL.glow * (1.25 - 0.75 * clamp01(s / len));
}

/** How far a tendril of this length swings sideways at its middle. */
export function tendrilWave(len: number): number {
  return Math.min(TENDRIL.waveMax, len * TENDRIL.waveShare);
}

/**
 * Half-width of each instant beam look's glow, in beam widths: the renderer
 * lays its ribbon this wide (src/render/fx/beams.ts), and the beam hurts the middle of it.
 * A held burning beam (look "projector") is drawn the same way.
 */
export const BEAM_GLOW: Record<string, number> = {
  laser: 3.2,
  phaser: 3.6,
  pulsar: 3.2,
  ion: 4,
  frost: 3.4,
  helix: 3.4,
  gauss: 3.6,
  tracer: 2.6,
  lightning: 3.4,
  tendril: TENDRIL.glow,
  slice: 6,
  projector: 2.6,
};

/**
 * Share of a beam's glow, out from its line, that hurts. The glow fades from
 * the centre (exp(-5 d²) in the ribbon shader); halfway out it is under a third
 * as bright, about where it stops standing out against space.
 */
export const BEAM_EDGE = 0.5;

/** A lightning bolt tapers to 60% of its half-width at the far end. */
export const BOLT_TAPER = 0.4;

/**
 * How far to each side of its line a beam reaches `s` units along, for a beam
 * `len` long: the bright middle of its glow, and for a tendril the whole swept band.
 */
export function beamHalfWidth(look: string | undefined, width: number, s: number, len: number): number {
  const k = clamp01(s / len);
  if (look === 'tendril') return tendrilRibbon(width, s, len) + tendrilWave(len) * sin(Math.PI * k);
  const glow = width * (BEAM_GLOW[look ?? 'laser'] ?? BEAM_GLOW.laser);
  return glow * BEAM_EDGE * (look === 'lightning' ? 1 - BOLT_TAPER * k : 1);
}
