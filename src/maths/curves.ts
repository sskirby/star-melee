// How things change over time and distance: the shapes behind fades, pulses,
// flickers and smooth following, for what you see and hear. Pure numbers in,
// numbers out; nothing here allocates.

import { FULL_TURN } from './angles.ts';
import { clamp } from './util.ts';
import { exp, sin } from './trig.ts';

/** `x` kept between 0 and 1. */
export function clamp01(x: number): number {
  return clamp(x, 0, 1);
}

/** From 0 to 1 as `x` goes from 0 to 1, starting and ending gently. */
export function smooth(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/** The value `t` of the way from `a` to `b`: `a` at 0, `b` at 1, halfway at 0.5. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 0 at the start, rising in a straight line to 1 once `t` reaches `over`, and 1 from then on. */
export function rampUp(t: number, over: number): number {
  return Math.min(1, t / over);
}

/** 1 at the start, falling in a straight line to 0 once `t` reaches `over`, and 0 from then on. */
export function rampDown(t: number, over: number): number {
  return Math.max(0, 1 - t / over);
}

/**
 * A smooth wave that swings between -1 and 1 as `time` (seconds) passes.
 * `rate` is how fast, in radians a second (about 6.3 for one swing a second);
 * `phase` shifts where in its swing it starts, so that things given different
 * phases don't pulse in step. `1 + 0.1 * wave(time, 8)` is a 10% throb.
 */
export function wave(time: number, rate: number, phase = 0): number {
  return sin(time * rate + phase);
}

/**
 * A flame's or a spark's restless jumping: a value from 0 up to 1 that changes
 * 60 times a second of `time`, whatever the frame rate, and stands still when
 * `time` does (a paused picture). Things given different phases don't jump together.
 */
export function flicker(time: number, phase = 0): number {
  const v = sin(Math.floor(time * 60) * 12.9898 + phase * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * How far into its beat (radians, for `Math.cos` or a shader) a pulse is that
 * quickens from `from` to `to` beats a second over `over` seconds, `elapsed`
 * seconds after it began at the start of a beat. Use this for any pulse whose
 * rate changes: `wave(time, rate)` with a changing rate jumps along the wave by
 * the whole of `time` at every change, so it flashes faster the older `time` is.
 */
export function quickening(elapsed: number, over: number, from: number, to: number): number {
  return FULL_TURN * (from * elapsed + ((to - from) * elapsed * elapsed) / (2 * over));
}

/**
 * `from` moved toward `to`, closing a fixed share of the gap each second, so it
 * starts fast and settles gently, and looks the same at any frame rate. A
 * higher `rate` gets there sooner (after 1 / rate seconds about two thirds of
 * the gap is gone).
 */
export function approach(from: number, to: number, rate: number, dt: number): number {
  return to + (from - to) * exp(-rate * dt);
}

/**
 * The share of a gap that `approach` closes in `dt` seconds: for when the gap
 * has to be measured some special way (the short way round the arena, say)
 * before moving along it.
 */
export function shareClosed(rate: number, dt: number): number {
  return 1 - exp(-rate * dt);
}

/** `value` less `amount`, stopping at 0: for a flash or a timer running out. */
export function drain(value: number, amount: number): number {
  return Math.max(0, value - amount);
}
