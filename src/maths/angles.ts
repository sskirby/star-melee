// Angles, and which unit each one is in. The simulation works in radians; the
// config files give angles and turn rates in degrees, which is what people
// read. `Radians` and `Degrees` are both plain numbers when the game runs, but
// the type checker keeps them apart: passing one where the other is expected
// is an error, and so is passing a bare number. Convert with `toRadians`.
//
// Arithmetic gives back a bare number (TypeScript can't know that the sum of
// two angles is an angle), so do it with the helpers here, which say what the
// result is. `radians(n)` and `degrees(n)` label a number whose unit you know.

import { atan2 } from './trig.ts';

declare const unit: unique symbol;

/** An angle in radians, counterclockwise from the +x axis. */
export type Radians = number & { readonly [unit]: 'radians' };

/** An angle in degrees (or a turn rate in degrees per second), as the config files give it. */
export type Degrees = number & { readonly [unit]: 'degrees' };

const RADIANS_PER_DEGREE = Math.PI / 180;

/** A whole turn: all the way round. `rng() * FULL_TURN` is a random direction. */
export const FULL_TURN = (Math.PI * 2) as Radians;

/** Half a turn: facing the opposite way. */
export const HALF_TURN = Math.PI as Radians;

/** A quarter turn counterclockwise: facing left of where you were. */
export const QUARTER_TURN = (Math.PI / 2) as Radians;

/** Label a number that is already in radians. */
export function radians(n: number): Radians {
  return n as Radians;
}

/** Label a number that is already in degrees. */
export function degrees(n: number): Degrees {
  return n as Degrees;
}

/** Degrees, as the config files give them, to radians. */
export function toRadians(d: Degrees): Radians {
  return (d * RADIANS_PER_DEGREE) as Radians;
}

/** An angle in radians, as degrees (for three.js cameras, which take their field of view in degrees). */
export function toDegrees(r: Radians): Degrees {
  return (r / RADIANS_PER_DEGREE) as Degrees;
}

/** An angle written in degrees in the code (`fromDegrees(90)` is a quarter turn), in radians. */
export function fromDegrees(n: number): Radians {
  return (n * RADIANS_PER_DEGREE) as Radians;
}

/** How far something turning at `rate` (degrees per second) turns in `seconds`. */
export function turnIn(rate: Degrees, seconds: number): Radians {
  return (rate * RADIANS_PER_DEGREE * seconds) as Radians;
}

/** An angle made `factor` times as big, in the unit it came in. */
export function times<A extends Radians | Degrees>(angle: A, factor: number): A {
  return (angle * factor) as A;
}

/** `angle` turned by `by` (counterclockwise when positive). Not brought back into range: see `normAngle`. */
export function turned(angle: Radians, by: Radians): Radians {
  return (angle + by) as Radians;
}

/** The direction of the vector (x, y). */
export function angleOf(x: number, y: number): Radians {
  return atan2(y, x) as Radians;
}

/**
 * How much of your view something takes up: the angle between the line to the
 * centre of a thing of `radius` and the line to its edge, seen from `distance`
 * away. Aim closer than this and you are pointing at it.
 */
export function angularRadius(radius: number, distance: number): Radians {
  return atan2(radius, distance) as Radians;
}

/** Whether `angle` is less than `limit` away from zero, either way round. */
export function within(angle: Radians, limit: number): boolean {
  return Math.abs(angle) < limit;
}

/** Bring an angle into (-PI, PI], so that differences between angles compare the short way round. */
export function normAngle(a: number): Radians {
  const past = (a + Math.PI) % FULL_TURN;
  return ((past < 0 ? past + FULL_TURN : past) - Math.PI) as Radians;
}
