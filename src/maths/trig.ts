// Sine, cosine, arctangent, exponential and the length of an arrow that come out the same to the last
// bit on every computer. The language lets Math.sin and its like round as they
// please, and on an ARM processor (a newer Mac) the last digit differs from a
// PC's, which over a fight adds up to another fight: the saved fights
// (unit/golden/replays.json) failed there, and the two sides of an online match
// could drift apart. These use only sums and products, which are exact rules of
// the language, as is Math.sqrt. (Math.hypot isn't: each browser rounds it its own way.)
//
// So whatever the simulation or the computer pilot works out uses these
// (unit/src/maths/trig.test.ts checks). What is only seen or heard can use Math.
//
// Ported from fdlibm (e_atan2.c, e_exp.c, e_rem_pio2.c, k_cos.c, k_sin.c,
// s_atan.c), simplified, whose notice is:
//
//   Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//   Developed at SunPro, a Sun Microsystems, Inc. business.
//   Permission to use, copy, modify, and distribute this software is freely
//   granted, provided that this notice is preserved.

/** 2 / pi. */
const QUARTERS_PER_RADIAN = 6.36619772367581382433e-1;
// pi / 2 in three parts, the first two short enough that multiplying them by a whole number is exact.
const QUARTER_1 = 1.57079632673412561417;
const QUARTER_2 = 6.0771005063039659766e-11;
const QUARTER_3 = 2.02226624879595063154e-21;
/** Past this the reduction below loses digits (2^19 quarter turns); no angle in a fight comes near it. */
const LARGE_ANGLE = 823549;

/** The sine of `angle` turned on by `quarters` quarter turns. */
function sinFrom(angle: number, quarters: number): number {
  const x = Math.abs(angle) > LARGE_ANGLE ? angle % (2 * Math.PI) : angle;
  // Take off whole quarter turns, keeping what the subtraction rounds away in `tail`.
  const n = Math.round(x * QUARTERS_PER_RADIAN);
  const t = x - n * QUARTER_1;
  const w = n * QUARTER_2;
  const r = t - w;
  const lost = n * QUARTER_3 - (t - r - w);
  const rest = r - lost,
    tail = r - rest - lost;
  switch ((n + quarters) & 3) {
    case 0:
      return sinNearZero(rest, tail);
    case 1:
      return cosNearZero(rest, tail);
    case 2:
      return -sinNearZero(rest, tail);
    default:
      return -cosNearZero(rest, tail);
  }
}

/** The sine of `x + tail`, for `x` within an eighth of a turn of 0. */
function sinNearZero(x: number, tail: number): number {
  const z = x * x,
    v = z * x;
  const r =
    8.33333333332248946124e-3 +
    z *
      (-1.98412698298579493134e-4 +
        z * (2.75573137070700676789e-6 + z * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10)));
  return x - (z * (0.5 * tail - v * r) - tail - v * -1.66666666666666324348e-1);
}

/** The cosine of `x + tail`, for `x` within an eighth of a turn of 0. */
function cosNearZero(x: number, tail: number): number {
  const z = x * x;
  const r =
    z *
    (4.16666666666666019037e-2 +
      z *
        (-1.38888888888741095749e-3 +
          z *
            (2.48015872894767294178e-5 +
              z * (-2.75573143513906633035e-7 + z * (2.0875723212981748279e-9 + z * -1.13596475577881948265e-11)))));
  const half = 0.5 * z,
    w = 1 - half;
  return w + (1 - w - half + (z * r - x * tail));
}

/** `Math.sin`, the same on every computer. */
export function sin(angle: number): number {
  return sinFrom(angle, 0);
}

/** `Math.cos`, the same on every computer. */
export function cos(angle: number): number {
  return sinFrom(angle, 1);
}

/** `Math.atan2`, the same on every computer: the angle of the arrow (x, y). */
export function atan2(y: number, x: number): number {
  // Along an axis (and at 0, 0) there is nothing to round, so Math's own answer is exact and has the right signs.
  if (x === 0 || y === 0) return Math.atan2(y, x);
  if (Math.abs(x) === Infinity && Math.abs(y) === Infinity) return atan2(Math.sign(y), Math.sign(x));
  const steepness = Math.abs(y / x);
  if (steepness > 1e18) return y < 0 ? -Math.PI / 2 : Math.PI / 2;
  const a = atanOfPositive(steepness);
  const angle = x > 0 ? a : Math.PI - (a - 1.2246467991473531772e-16);
  return y < 0 ? -angle : angle;
}

/** The arctangent of `x`, which is 0 or more. */
function atanOfPositive(x: number): number {
  // Bring x near 0 by taking off the closest of four known angles (in two parts, for the digits).
  let hi = 0,
    lo = 0,
    r = x;
  if (x >= 2.4375) {
    hi = 1.570796326794896558;
    lo = 6.12323399573676603587e-17;
    r = -1 / x;
  } else if (x >= 1.1875) {
    hi = 9.82793723247329054082e-1;
    lo = 1.39033110312309984516e-17;
    r = (x - 1.5) / (1 + 1.5 * x);
  } else if (x >= 0.6875) {
    hi = 7.85398163397448278999e-1;
    lo = 3.06161699786838301793e-17;
    r = (x - 1) / (x + 1);
  } else if (x >= 0.4375) {
    hi = 4.63647609000806093515e-1;
    lo = 2.26987774529616870924e-17;
    r = (2 * x - 1) / (2 + x);
  }
  const z = r * r,
    w = z * z;
  const odd =
    z *
    (3.33333333333329318027e-1 +
      w *
        (1.42857142725034663711e-1 +
          w *
            (9.09088713343650656196e-2 +
              w * (6.66107313738753120669e-2 + w * (4.97687799461593236017e-2 + w * 1.62858201153657823623e-2)))));
  const even =
    w *
    (-1.99999999998764832476e-1 +
      w *
        (-1.1111110405462355788e-1 +
          w * (-7.69187620504482999495e-2 + w * (-5.83357013379057348645e-2 + w * -3.6531572744216915527e-2))));
  return hi === 0 ? r - r * (odd + even) : hi - (r * (odd + even) - lo - r);
}

/** `Math.hypot` of two numbers, the same on every computer: how long the arrow (x, y) is (Infinity past about 1e154). */
export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

const LN2_HI = 6.9314718036912381649e-1,
  LN2_LO = 1.90821492927058770002e-10;
/** 2 to the power -1022 to 1023, by its place in the list, each made exactly by doubling or halving. */
const POWERS_OF_2 = (() => {
  const powers = new Float64Array(2046);
  powers[1022] = 1;
  for (let i = 1023; i < 2046; i++) powers[i] = powers[i - 1] * 2;
  for (let i = 1021; i >= 0; i--) powers[i] = powers[i + 1] / 2;
  return powers;
})();

/** `Math.exp`, the same on every computer (0 below about e^-708, where Math.exp has a few more tiny values). */
export function exp(x: number): number {
  if (x > 710) return Infinity;
  if (x < -708) return 0;
  // e^x = 2^k * e^r, with r small.
  const k = Math.round(x / Math.LN2);
  const hi = x - k * LN2_HI,
    lo = k * LN2_LO,
    r = hi - lo;
  const t = r * r;
  const c =
    r -
    t *
      (1.66666666666666019037e-1 +
        t *
          (-2.77777777770155933842e-3 +
            t * (6.61375632143793436117e-5 + t * (-1.6533902205465251539e-6 + t * 4.13813679705723846039e-8))));
  const scaled = 1 - (lo - (r * c) / (2 - c) - hi);
  // 2^1024 is too big for a number, though e^709.5, which needs it, is not.
  return k === 1024 ? scaled * 2 * POWERS_OF_2[1023 + 1022] : scaled * POWERS_OF_2[k + 1022];
}
