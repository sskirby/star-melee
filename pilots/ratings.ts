// Ratings from fights, on the scale chess uses: 100 points more means winning 64% of the fights, 200 means 76%.
//
// The ratings are those that make the results we saw the likeliest (the Bradley-Terry model), found all at once, so the
// order of the fights doesn't matter. The range of each is the wider of two. One comes from drawing the arenas again,
// with some left out and some drawn twice, many times over, and seeing how far the ratings move. That finds nothing if a pilot won
// or lost every fight, or if there was one arena, so the other is worked out from how much the fights can tell at all.

import { makeRng } from '../src/maths/util.ts';
import type { Result } from './bouts.ts';

/** Each pair is counted as having drawn this many fights besides, or a pilot that never lost would have no highest rating. */
const DRAWS_BEFORE = 1;
const REDRAWS = 200;
/** Rounds of Newton's method: it is there after about ten. */
const ROUNDS = 100;
const POINTS = 400 / Math.LN10;
/** 95% of a normal distribution is within this many standard deviations of its middle. */
const SURE = 1.96;

export interface Rating {
  entrant: number;
  rating: number;
  /** The rating is between these with a chance of 95%, as far as the luck of the fights goes. */
  low: number;
  high: number;
  /** Its share of the points, and how many fights that is. */
  share: number;
  fights: number;
}

/** What each took from each: points[a][b] is what a got against b. */
type Points = number[][];

function add(points: Points, [a, b]: readonly number[], got: number): void {
  points[a][b] += got;
  points[b][a] += 1 - got;
}

/** Solve m x = v for a symmetric positive m (Gaussian elimination; both are used up). */
function solve(m: number[][], v: number[][]): number[][] {
  for (let i = 0; i < m.length; i++) {
    for (let j = 0; j < m.length; j++) {
      if (j === i) continue;
      const k = m[j][i] / m[i][i];
      for (let c = i; c < m.length; c++) m[j][c] -= k * m[i][c];
      for (let c = 0; c < v[j].length; c++) v[j][c] -= k * v[i][c];
    }
  }
  return v.map((row, i) => row.map((x) => x / m[i][i]));
}

/** The strengths (natural logarithms) that fit these points best, and the variance of each. That of `anchor` is 0, for sure. */
function fit(points: Points, anchor: number): { strength: number[]; variance: number[] } {
  const n = points.length,
    others = points.map((_, a) => a).filter((a) => a !== anchor);
  const strength = new Array<number>(n).fill(0),
    variance = new Array<number>(n).fill(0);
  /** How much more each got than its strength says, and how sharply that changes with the strengths. */
  const slopes = () => {
    const extra = others.map(() => [0]),
      sharp = others.map(() => others.map(() => 0));
    for (const [i, a] of others.entries())
      for (let b = 0; b < n; b++) {
        if (b === a) continue;
        const met = points[a][b] + points[b][a] + DRAWS_BEFORE,
          wins = 1 / (1 + Math.exp(strength[b] - strength[a]));
        extra[i][0] += points[a][b] + DRAWS_BEFORE / 2 - met * wins;
        const sharpness = met * wins * (1 - wins);
        sharp[i][i] += sharpness;
        if (b !== anchor) sharp[i][others.indexOf(b)] -= sharpness;
      }
    return { extra, sharp };
  };
  for (let round = 0, moved = 1; round < ROUNDS && moved > 1e-9; round++) {
    const { extra, sharp } = slopes(),
      steps = solve(sharp, extra).map(([x]) => x);
    // (A long step can overshoot, so all are made shorter together.)
    const shorter = Math.min(1, 1 / Math.max(...steps.map(Math.abs), 1e-12));
    others.forEach((a, i) => {
      strength[a] += steps[i] * shorter;
    });
    moved = Math.max(0, ...steps.map(Math.abs));
  }
  const inverse = solve(
    slopes().sharp,
    others.map((_, i) => others.map((__, j) => (i === j ? 1 : 0))),
  );
  others.forEach((a, i) => {
    variance[a] = inverse[i][i];
  });
  return { strength, variance };
}

/** The strengths that fit, each time the arenas are drawn again: as many as there were, some left out and some twice. */
function redraws(results: readonly Result[], strengthsIn: (some: readonly Result[]) => number[]): number[][] {
  // An arena is drawn again for everybody at once: all flew in the same ones, and an odd one is odd for them all.
  const arenas = [...Map.groupBy(results, (r) => r.arena).values()],
    rng = makeRng(1);
  return Array.from({ length: REDRAWS }, () =>
    strengthsIn(arenas.flatMap(() => arenas[Math.floor(rng() * arenas.length)])),
  );
}

/** The wider of the two ranges of a strength: by how much the fights can tell, and by what the redraws gave. */
function rangeOf(strength: number, variance: number, redrawn: readonly number[]): [number, number] {
  const sorted = redrawn.toSorted((a, b) => a - b),
    at = (share: number) => sorted[Math.round(share * (REDRAWS - 1))];
  const off = SURE * Math.sqrt(variance);
  return [Math.min(strength - off, at(0.025)), Math.max(strength + off, at(0.975))];
}

/** An entrant's share of the points in its fights, and how many those are. */
function recordOf(results: readonly Result[], entrant: number): { share: number; fights: number } {
  const mine = results.filter((r) => r.seats.includes(entrant)),
    got = mine.reduce((t, r) => t + (r.seats[0] === entrant ? r.points : 1 - r.points), 0);
  return { share: got / mine.length, fights: mine.length };
}

/** Rate those who are in these fights, the best first. `anchor`, who must be one of them, gets 1000. */
export function rate(results: readonly Result[], anchor: number): Rating[] {
  const entrants = [...new Set(results.flatMap((r) => r.seats))].sort((a, b) => a - b),
    zero = entrants.indexOf(anchor);
  if (zero < 0) return [];
  const fitted = (some: readonly Result[]) => {
    const points: Points = entrants.map(() => entrants.map(() => 0));
    for (const r of some)
      add(
        points,
        r.seats.map((e) => entrants.indexOf(e)),
        r.points,
      );
    return fit(points, zero);
  };
  const { strength, variance } = fitted(results);

  const redrawn = redraws(results, (some) => fitted(some).strength);
  const points = (s: number) => 1000 + POINTS * s;
  return entrants
    .map((entrant, n): Rating => {
      const [low, high] = rangeOf(
        strength[n],
        variance[n],
        redrawn.map((s) => s[n]),
      );
      return {
        entrant,
        rating: points(strength[n]),
        low: points(low),
        high: points(high),
        ...recordOf(results, entrant),
      };
    })
    .sort((a, b) => b.rating - a.rating);
}
