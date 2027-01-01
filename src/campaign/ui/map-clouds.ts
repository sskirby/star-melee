// The clouds on the campaign's map, by their colour at each spot: the ion storm that turns round an eye, nebulas, and the dust
// among the rocks of a belt. And the storm's lightning, as lines. Plain numbers, which src/campaign/ui/campaign-map.ts paints.

import { angleOf } from '../../maths/angles.ts';
import { clamp, type Rng } from '../../maths/util.ts';
import { clamp01, lerp, rampDown } from '../../maths/curves.ts';
import { makeNoise, smooth } from '../../render/textures/texgen.ts';

export type CloudLook = 'cyclone' | 'nebula' | 'dust';
/** A spot on the map before it is tilted, in hexes (as `hexCentre` has them). */
export interface MapSpot {
  x: number;
  y: number;
}
type Rgb = readonly [number, number, number];
/** Red, green and blue up to 255, and how much of what is behind it hides, 0 to 1. */
export type CloudColor = [number, number, number, number];

/** From the darkest cloud to the brightest, or for a nebula from one of its gases to the next. */
const COLORS: Record<CloudLook, readonly Rgb[]> = {
  cyclone: [
    [18, 14, 52],
    [66, 52, 150],
    [134, 122, 232],
    [214, 214, 255],
  ],
  nebula: [
    [150, 60, 190],
    [225, 70, 160],
    [235, 120, 190],
    [90, 190, 220],
    [160, 235, 240],
  ],
  dust: [
    [60, 48, 40],
    [110, 90, 72],
    [160, 136, 110],
    [200, 180, 150],
  ],
};
/** How far the cloud of one hex reaches from its middle, in hexes: over the edge, so that neighbours run together. */
export const CLOUD_REACH = 1.45;
/** The least size of a storm's spiral, from its eye to its rim, in hexes, and how far it goes beyond the middles of its hexes. */
const SPIRAL = { least: 1.3, beyond: 0.9 };
/** The arms of the spiral, and how tightly they are wound. */
const ARMS = 3,
  WINDING = 2.4;
/** The eye of the storm and the bright wall round it, as shares of the spiral. */
const EYE = { from: 0.05, to: 0.17, wall: 0.2, thick: 0.09 };

/** The colour `at` this share of the way through the list. */
function blend(colors: readonly Rgb[], at: number): Rgb {
  const x = clamp01(at) * (colors.length - 1),
    i = clamp(Math.floor(x), 0, colors.length - 2),
    [a, b] = [colors[i], colors[i + 1]];
  return [lerp(a[0], b[0], x - i), lerp(a[1], b[1], x - i), lerp(a[2], b[2], x - i)];
}

/**
 * The cloud at each spot of the map. `hexes`: the middles of all the hexes it lies in, which a storm turns round the middle of. It
 * shows only in those `inSight`. The same `seed` gives the same cloud.
 */
export function cloudOver(
  look: CloudLook,
  hexes: readonly MapSpot[],
  inSight: readonly MapSpot[],
  seed: number,
): (x: number, y: number) => CloudColor {
  const { fbm } = makeNoise(seed);
  const cover = (x: number, y: number) =>
    clamp01(inSight.reduce((sum, h) => sum + 2.2 * rampDown(Math.hypot(x - h.x, y - h.y), CLOUD_REACH) ** 2, 0));
  return look === 'cyclone' ? cyclone(hexes, cover, fbm) : billows(look, cover, fbm);
}

/** How much of the cloud is in sight at a spot, 0 to 1. */
type Cover = (x: number, y: number) => number;
type Fbm = ReturnType<typeof makeNoise>['fbm'];
const NOTHING: CloudColor = [0, 0, 0, 0];

/** A storm that turns round the middle of these hexes. */
function cyclone(hexes: readonly MapSpot[], cover: Cover, fbm: Fbm): (x: number, y: number) => CloudColor {
  const eye = {
    x: hexes.reduce((sum, h) => sum + h.x, 0) / hexes.length,
    y: hexes.reduce((sum, h) => sum + h.y, 0) / hexes.length,
  };
  const size = Math.max(SPIRAL.least, ...hexes.map((h) => Math.hypot(h.x - eye.x, h.y - eye.y) + SPIRAL.beyond));
  return (x, y) => {
    const there = cover(x, y),
      r = Math.hypot(x - eye.x, y - eye.y) / size;
    if (!there) return NOTHING;
    const turn = angleOf(x - eye.x, y - eye.y) + fbm(x * 1.2, y * 1.2, 2, 3) * 0.5 + Math.log(r + 0.09) * WINDING,
      arm = 0.5 + 0.5 * Math.cos(turn * ARMS);
    const body =
      (0.32 + 0.68 * arm) * (0.75 + 0.9 * fbm(Math.cos(turn) * 1.6 + r * 1.4, Math.sin(turn) * 1.6, r * 5, 4));
    const wall = Math.exp(-(((r - EYE.wall) / EYE.thick) ** 2)),
      outside = smooth(EYE.from, EYE.to, r),
      rim = 1 - smooth(0.72 + 0.2 * arm, 1.06, r);
    return [
      ...blend(COLORS.cyclone, (body * 0.85 + wall * 0.55) * outside),
      rim * smooth(0.02, 0.3, there) * clamp01(0.3 + body * 0.95 + wall) * lerp(0.75, 1, outside),
    ];
  };
}

/** Cloud or dust that only hangs there. */
function billows(look: 'nebula' | 'dust', cover: Cover, fbm: Fbm): (x: number, y: number) => CloudColor {
  const nebula = look === 'nebula',
    scale = nebula ? 0.8 : 0.95,
    curl = nebula ? 0.6 : 1.6;
  /** How thick it is, 0.5 on average: noise that is bent by other noise, so that it billows. */
  const thickness = (x: number, y: number) =>
    0.5 +
    0.9 *
      fbm(
        x * scale + fbm(x * scale * 0.9, y * scale * 0.9, 3, 3) * curl,
        y * scale + fbm(x * scale * 0.9 + 9, y * scale * 0.9, 5, 3) * curl,
        1,
        4,
      );
  return (x, y) => {
    const there = cover(x, y);
    if (!there) return NOTHING;
    const thick = thickness(x, y),
      light = (thick - thickness(x - 0.07, y - 0.1)) * 2; // (from the upper left)
    const shade = nebula
      ? 0.42 + 1.3 * fbm(x * 0.8, y * 0.8, 12, 3) + light * 0.12
      : 0.32 + (thick - 0.5) * 0.4 + light;
    return [
      ...blend(COLORS[look], shade),
      smooth(nebula ? 0.05 : 0.25, nebula ? 0.75 : 0.95, there * (0.5 + 0.95 * thick)) * (nebula ? 0.8 : 0.4),
    ];
  };
}

/** A line of lightning, and how bright and wide it is: 1 for the bolt itself, less for its branches. */
export interface BoltLine {
  points: MapSpot[];
  strength: number;
}

/** Branches grow from a bolt at these of its points, and from a branch no more once it is weaker than this. */
const FORKS = [8, 15, 22],
  WEAKEST = 0.4;

/** A way from one spot to another with the middle of each stretch bent to one side, five times over. */
function jaggedWay(rng: Rng, from: MapSpot, to: MapSpot): MapSpot[] {
  let points = [from, to];
  for (let round = 0; round < 5; round++)
    points = points.flatMap((p, i) => {
      if (!i) return [p];
      const q = points[i - 1],
        aside = rng.range(-0.25, 0.25);
      return [{ x: (p.x + q.x) / 2 - (p.y - q.y) * aside, y: (p.y + q.y) / 2 + (p.x - q.x) * aside }, p];
    });
  return points;
}

/** A forked bolt of lightning from one spot to another. */
export function lightning(rng: Rng, from: MapSpot, to: MapSpot, strength = 1): BoltLine[] {
  const points = jaggedWay(rng, from, to),
    lines: BoltLine[] = [{ points, strength }];
  if (strength < WEAKEST) return lines;
  const way = angleOf(to.x - from.x, to.y - from.y),
    length = Math.hypot(to.x - from.x, to.y - from.y);
  for (const fork of FORKS) {
    if (rng() < 0.2) continue;
    const at = points[fork],
      a = way + (rng() < 0.5 ? -1 : 1) * rng.range(0.4, 0.9),
      l = length * rng.range(0.25, 0.5);
    lines.push(...lightning(rng, at, { x: at.x + Math.cos(a) * l, y: at.y + Math.sin(a) * l }, strength * 0.38));
  }
  return lines;
}
