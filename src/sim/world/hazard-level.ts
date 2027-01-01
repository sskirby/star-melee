// How busy the arena is: the hazard level picked on the menu (low, normal or
// high) scales the config for one fight. Each level is a multiplier from
// game.json `hazardMultipliers`; the multiplier makes stars and black holes come
// up more often (their weight), lets the central body grow bigger (the top of
// its size range, by the square root of the multiplier, since gravity grows
// with the cube of the size),
// makes flares and jets come more often (m times as many a minute: their calm
// spell shrinks to fit), gives more planets a defense platform or a minefield, and makes more
// asteroids (their count) come back sooner (their respawn delay). A player can
// also pick each hazard on its own: src/sim/world/custom-hazards.ts.
//
// Pure data: no three.js, so the headless simulator can use it too.

import type { GameConfig, HazardLevel, Range } from '../../config/types.ts';
import { withCustomHazards } from './custom-hazards.ts';
import type { CustomHazards } from './custom-hazards.ts';
import { reachIn } from './jets.ts';

/** A level, or each hazard picked on its own. */
export type Hazards = HazardLevel | CustomHazards;

/** The levels, as the menu lists them. */
export const HAZARD_LEVELS: readonly HazardLevel[] = ['low', 'normal', 'high'];

/** What a multiplier of 0 counts as, for next to no hazards: they are divided by it. */
const LEAST_MULTIPLIER = 0.01;

export const isHazardLevel = (v: unknown): v is HazardLevel => (HAZARD_LEVELS as readonly unknown[]).includes(v);

/** However big the multiplier, no more asteroids than the config itself may ask for (Count, src/config/types.ts): more is too many to move in time. */
export const MOST_ASTEROIDS = 500;
/** The same for a planet's defense platforms (`perPlanet`, src/config/types.ts). */
export const MOST_PLATFORMS = 20;

/** The multiplier a level stands for in this config. (Hazards picked one by one have none.) */
export function hazardMultiplier(game: GameConfig, level: Hazards): number {
  if (typeof level === 'object') return 1;
  return game.hazardMultipliers[level] || LEAST_MULTIPLIER;
}

/**
 * `game` with its hazards scaled for `level`, or as they were picked one by one. At a multiplier of 1 (normal)
 * it is `game` itself, untouched, so a normal fight is exactly what the config says.
 */
export function withHazardLevel(game: GameConfig, level: Hazards): GameConfig {
  if (typeof level === 'object') return withCustomHazards(game, level);
  const m = hazardMultiplier(game, level);
  if (m === 1) return game;
  const g = structuredClone(game);
  favourHazardBodies(g.variety, m);
  growCentralBody(g.variety, m);
  sooner(g, m);
  addDefenses(g.centralBody, m);
  scaleAsteroids(g.asteroids, m);
  return g;
}

/** Stars and black holes come up `m` times as often: only the kinds that have a hazard, so planets keep their weight. */
function favourHazardBodies({ centralBodyTypes }: GameConfig['variety'], m: number): void {
  for (const t of centralBodyTypes) if (t.kind === 'star' || t.kind === 'blackHole') t.weight = (t.weight ?? 1) * m;
}

function growCentralBody(v: GameConfig['variety'], m: number): void {
  // Only how far the range reaches past 1x, and by the square root: a 2x size
  // would be 8x the pull, and even 1.5x is more than the slowest ships can climb out of.
  const [lo, hi] = v.centralBodyRadiusMultiplier;
  if (hi > 1) v.centralBodyRadiusMultiplier = [lo, Math.max(lo, 1 + (hi - 1) * Math.sqrt(m))];
}

/** More planets get a defense platform or a minefield. */
function addDefenses({ defensePlatforms, minefield }: GameConfig['centralBody'], m: number): void {
  if (defensePlatforms) defensePlatforms.perPlanet = Math.min(MOST_PLATFORMS, defensePlatforms.perPlanet * m);
  if (minefield) minefield.share = Math.min(1, minefield.share * m);
}

/** `m` times as many asteroids, which come back as much sooner. */
export function scaleAsteroids(a: GameConfig['asteroids'], m: number): void {
  a.count = a.count.map((n) => Math.min(MOST_ASTEROIDS, Math.round(n * m))) as Range;
  a.respawnDelay /= m;
}

/** Make this config's flares and jets come `m` times as often. */
export function sooner(g: GameConfig, m: number): void {
  // A whole cycle (calm, warning, then the flare or the jets) takes 1/m as long, so they
  // come m times as often; only the calm spell can give, and it can't go below nothing.
  const { centralBody: cb } = g,
    quicker = (interval: Range, rest: number): Range => [
      Math.max(0, (interval[0] + rest) / m - rest),
      Math.max(0, (interval[1] + rest) / m - rest),
    ];
  // A flare lasts as long as its front takes to roll from the surface to its reach (a body of the configured size).
  if (cb.solarFlares) {
    const f = cb.solarFlares;
    f.interval = quicker(f.interval, f.warning + (reachIn(g.arena, f.reach) - cb.radius) / f.speed);
  }
  if (cb.ionJets) cb.ionJets.interval = quicker(cb.ionJets.interval, cb.ionJets.warning + cb.ionJets.duration);
}
