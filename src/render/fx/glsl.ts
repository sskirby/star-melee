// GLSL that more than one shader needs, to paste into their source.

/** Square with this, not pow: GLSL leaves pow of a negative number undefined, and a driver may answer NaN. */
export const SQ = 'float sq(float x) { return x * x; }';

/** `fbm`, which has to stand above it, round a circle: at angle th (from atan), going along the noise by k for each radian, from p. */
export const FBM_ROUND = /* glsl */ `
  // It doesn't come round to where it began, so the last stretch of the turn fades into what lies before the first, or there is a seam.
  float fbmRound(float th, float k, vec2 p) {
    float v = fbm(p + vec2(th * k, 0.0)), last = smoothstep(2.4, 3.14159265, th);
    return last > 0.0 ? mix(v, fbm(p + vec2((th - 6.2831853) * k, 0.0)), last) : v;
  }
`;
