// Each fight's look: which kind of central body, how big (and so how heavy), how many
// asteroids and what they look like, and which nebulas fill the sky. Rolled from
// the fight seed with its own generator, so both players of an online fight get
// the same arena and the simulation's own random numbers are left alone.
//
// Pure data: no three.js, so the headless simulator can use it too.

import type {
  AsteroidLayout,
  CentralBodyKind,
  CentralBodyType,
  Color,
  GameConfig,
  StormConfig,
} from '../../config/types.ts';
import { FULL_TURN, degrees, radians } from '../../maths/angles.ts';
import type { Degrees, Radians } from '../../maths/angles.ts';
import { rollByWeight, makeRng } from '../../maths/util.ts';
import type { Rng } from '../../maths/util.ts';

/** How one fight's asteroids are laid out (see config asteroids.layouts). */
export type AsteroidField =
  /** turn: 1 = all orbit counter-clockwise, -1 = clockwise. radius: the ring's middle, from the central body's centre. */
  | { layout: 'belt'; turn: 1 | -1; radius: number }
  /** heading: the way the whole shower flies. */
  | { layout: 'shower'; heading: Radians };

/** One fight's central body, asteroids and sky. */
export interface Theme {
  /** Power-ups come this many times as often as the rules say (default 1). */
  powerUps?: number;
  centralBody: {
    name: string;
    type?: string;
    /** Planet, star or black hole: decides its hazard and how it is drawn. */
    kind: CentralBodyKind;
    look: string;
    radius: number;
    mass: number;
    size: number;
    /** The type's densityMultiplier (1 for a plain planet): how much harder it pulls than its size alone says. */
    densityMultiplier: number;
    colors: Color[];
    atmosphereColor: Color;
    cloudColor?: Color;
    clouds: number;
    land?: number;
    iceCaps?: number;
    glow?: number;
    /** Whether it has rings (gas giants, some of the time). */
    rings?: boolean;
    rotationSpeed: Degrees;
    seed: number;
  };
  asteroidCount: number;
  asteroidField: AsteroidField;
  /** The shower gets worse as the fight goes on. (`asteroids` counts from this fight's own number here.) */
  storm?: StormConfig;
  asteroidColor: Color;
  /** Indexes into render.nebulaPalettes (null = all of them). */
  background: { seed: number; palettes: number[] | null };
}

const pick = <T>(rng: Rng, list: T[]): T => list[Math.floor(rng() * list.length)];

/**
 * `base` to the power `exponent`, without leaning on `Math.pow`, whose last
 * bit differs from one engine version to the next (Node 22 and Node 26
 * disagree), so the same seed could give two online players planets a hair
 * apart. A multiplication is rounded the same way everywhere, so a whole
 * exponent is multiplied out. Any other exponent is rounded to single
 * precision, which hides a last-bit difference unless the two engines'
 * answers fall either side of a rounding boundary (about one chance in 500
 * million).
 */
export function samePower(base: number, exponent: number): number {
  if (Number.isInteger(exponent) && exponent >= 0 && exponent <= 64) {
    let power = 1;
    for (let i = 0; i < exponent; i++) power *= base;
    return power;
  }
  return Math.fround(Math.pow(base, exponent));
}

/** A belt's farthest reach keeps at least this far from the arena's nearest edges, so a bump doesn't send an asteroid over the seam. */
export const BELT_EDGE_MARGIN = 100;

/**
 * How much farther than where it is an orbit at `f` times circular speed
 * swings on its other side (less than 1 when f < 1; without limit from √2,
 * escape speed).
 */
const swing = (f: number): number => (f * f >= 2 ? Infinity : (f * f) / (2 - f * f));

/**
 * How near and how far from the central body's centre a belt whose middle is
 * `radius` out can reach: its edges and biggest asteroids, swung in or out by its
 * slowest and fastest orbits.
 */
export function beltReachAt(game: GameConfig, radius: number): { inner: number; outer: number } {
  const belt = game.asteroids.layouts.belt!;
  const half = belt.width / 2 + game.asteroids.maxRadius;
  const rIn = radius - half,
    rOut = radius + half,
    [f0, f1] = belt.orbitalFraction;
  return {
    inner: Math.min(rIn, rIn * swing(f0), rIn * swing(f1)),
    outer: Math.max(rOut, rOut * swing(f0), rOut * swing(f1)),
  };
}

/**
 * The biggest belt radius this arena allows: its reach stays BELT_EDGE_MARGIN
 * inside the arena's nearer edges (above and below, in a wide arena). Whatever
 * belt.radius asks for is held to this, so a bigger or smaller arena changes it.
 */
export function largestBeltRadius(game: GameConfig): number {
  const belt = game.asteroids.layouts.belt!;
  const limit = Math.min(game.arena.width, game.arena.height) / 2 - BELT_EDGE_MARGIN;
  const [f0, f1] = belt.orbitalFraction;
  return limit / Math.max(1, swing(f0), swing(f1)) - (belt.width / 2 + game.asteroids.maxRadius);
}

/**
 * The smallest belt radius allowed: the ring's inner edge stays outside the
 * slingshot ring of the biggest central body a fight can roll (or the central body itself,
 * with no slingshot), so a belt is never pulled in onto the central body.
 */
export function smallestBeltRadius(game: GameConfig): number {
  const biggest = game.variety.centralBodyRadiusMultiplier[1];
  return (
    game.centralBody.radius * biggest * (game.centralBody.slingshot?.radiusMultiplier ?? 1) +
    game.asteroids.layouts.belt!.width / 2
  );
}

/**
 * How many asteroids a fight has and how they are laid out, rolled from its
 * seed (with its own generator, so the central body and sky rolls stay put).
 */
export function rollAsteroids(game: GameConfig, seed: number): Pick<Theme, 'asteroidCount' | 'asteroidField'> {
  const rng = makeRng((seed ^ 0x2545f491) >>> 0);
  const a = game.asteroids;
  const [lo, hi] = a.count;
  const asteroidCount = lo + Math.floor(rng() * (hi - lo + 1));
  const layout = (a.layout !== 'random' && a.layout) || rollLayout(rng, a.layouts);
  return { asteroidCount, asteroidField: fieldOf(game, layout, rng) };
}

/** One of the layouts that have a weight, rolled by it: none if there is no such layout. */
function rollLayout(rng: Rng, layouts: GameConfig['asteroids']['layouts']): AsteroidLayout | undefined {
  const choices = (Object.entries(layouts) as [AsteroidLayout, { weight: number } | null][]).filter(
    (choice): choice is [AsteroidLayout, { weight: number }] => !!choice[1] && choice[1].weight > 0,
  );
  return rollByWeight(rng, choices, ([, l]) => l.weight)?.[0];
}

function fieldOf(game: GameConfig, layout: AsteroidLayout | undefined, roll: () => number): AsteroidField {
  const belt = game.asteroids.layouts.belt;
  const smallest = belt ? smallestBeltRadius(game) : 0,
    largest = belt ? largestBeltRadius(game) : 0;
  // With no belt set up, or no room for one between the central body and this arena's edges, there's only the shower.
  if (layout === 'shower' || !belt || smallest > largest)
    return { layout: 'shower', heading: radians(roll() * FULL_TURN) };
  const within = (r: number) => Math.min(Math.max(r, smallest), largest);
  const lo = within(belt.radius[0]),
    hi = within(belt.radius[1]);
  return { layout: 'belt', turn: roll() < 0.5 ? 1 : -1, radius: lo + (hi - lo) * roll() };
}

/** What a type that leaves a look out gets. */
const DEFAULT_TYPE: CentralBodyType = { type: 'terran' };
const DEFAULT_COLORS: Color[] = ['#555555', '#888888', '#aaaaaa', '#dddddd'];

/**
 * Roll a fight's look from its seed: a central body type from
 * `variety.centralBodyTypes` (by weight), its size, the asteroids and the sky.
 * For the same central body every fight, leave one type there and set
 * `variety.centralBodyRadiusMultiplier` to [1, 1].
 */
export function rollTheme(game: GameConfig, seed: number): Theme {
  const v = game.variety;
  const asteroids = rollAsteroids(game, seed);

  // A separate stream from the simulation's, so a change to the looks
  // doesn't reshuffle everything else a seed produces.
  const rng = makeRng((seed ^ 0x5bd1e995) >>> 0);
  const types = v.centralBodyTypes.length ? v.centralBodyTypes : [DEFAULT_TYPE];
  const type = rollByWeight(rng, types, (t) => t.weight ?? 1)!;

  const [lo, hi] = v.centralBodyRadiusMultiplier;
  const size = lo + (hi - lo) * rng();

  const palettes = game.render.nebulaPalettes;
  const nPal = Math.min(palettes.length, v.nebulaPalettes);
  const order = rollOrder(rng, palettes.length);

  return {
    centralBody: rollCentralBody(game, rng, type, size),
    ...asteroids,
    asteroidColor: type.asteroidColors?.length ? pick(rng, type.asteroidColors) : '#888888',
    background: { seed: Math.floor(rng() * 1e6), palettes: nPal ? order.slice(0, nPal) : null },
  };
}

/** The numbers from 0 up to `length`, in an order that `rng` rolls. */
function rollOrder(rng: Rng, length: number): number[] {
  const order = Array.from({ length }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** The central body of this type and size: its colours, its name and its own seed are rolled, in that order. */
function rollCentralBody(game: GameConfig, rng: Rng, type: CentralBodyType, size: number): Theme['centralBody'] {
  // The atmosphere goes with the palette: same position in its list, wrapping.
  const pal = type.palettes?.length ? Math.floor(rng() * type.palettes.length) : -1;
  const atmos = type.atmosphereColors ?? [];

  const name = type.names?.length ? pick(rng, type.names) : type.type;
  const seed = Math.floor(rng() * 1e6);
  return {
    name,
    type: type.type,
    kind: type.kind ?? 'planet',
    look: type.look ?? type.type,
    radius: game.centralBody.radius * size,
    // Same density at every size: mass grows with volume, so a bigger body pulls harder.
    // A denser kind (a star, a black hole) pulls harder again at the same size.
    mass: game.centralBody.mass * samePower(size, game.variety.massExponent) * (type.densityMultiplier ?? 1),
    size,
    densityMultiplier: type.densityMultiplier ?? 1,
    colors: pal >= 0 ? type.palettes![pal] : DEFAULT_COLORS,
    atmosphereColor: atmos.length ? atmos[Math.max(0, pal) % atmos.length] : '#ffffff',
    cloudColor: type.cloudColor ?? '#ffffff',
    clouds: type.clouds ?? 0.75,
    land: type.land,
    iceCaps: type.iceCaps,
    glow: type.glow ?? 0,
    // (From the body's own seed, which leaves the rest of the fight's rolls as they were.)
    rings: makeRng(seed)() < (type.rings ?? 0),
    rotationSpeed: type.rotationSpeed ?? degrees(6),
    seed,
  };
}
