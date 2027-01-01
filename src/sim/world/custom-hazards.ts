// The hazards a player picks one by one in the panel behind Custom (src/melee/ui/arena-panel.tsx), in place of a level: what is in the middle and
// how big it is, the asteroids, the minefield, the platforms, the flares and jets, and the power-ups. What is left to
// chance (`any`, `maybe`) or `normal` is as the config has it, so that all of it left alone is a normal fight.
//
// Pure data: no three.js, so the headless simulator can use it too.

import type { GameConfig, Range } from '../../config/types.ts';
import { scaleAsteroids, sooner } from './hazard-level.ts';

/** What there is to pick, and from what. */
export const CUSTOM_CHOICES = {
  centre: ['any', 'planet', 'star', 'blackHole'],
  size: ['any', 'small', 'medium', 'large'],
  layout: ['any', 'belt', 'shower'],
  asteroids: ['none', 'few', 'normal', 'many', 'packed'],
  minefield: ['maybe', 'off', 'on'],
  platforms: ['maybe', 'none', 'one', 'two'],
  flares: ['off', 'rare', 'normal', 'often'],
  powerUps: ['off', 'normal', 'many'],
} as const;

export type CustomKey = keyof typeof CUSTOM_CHOICES;
export type CustomHazards = { [K in CustomKey]: (typeof CUSTOM_CHOICES)[K][number] };

export const CUSTOM_KEYS = Object.keys(CUSTOM_CHOICES) as CustomKey[];

/** Everything as in a normal fight, to start from. */
export const NORMAL_CUSTOM: Readonly<CustomHazards> = {
  centre: 'any',
  size: 'any',
  layout: 'any',
  asteroids: 'normal',
  minefield: 'maybe',
  platforms: 'maybe',
  flares: 'normal',
  powerUps: 'normal',
};

/** These, checked, in an order of their own (so that the same ones read the same), or null if one makes no sense. */
export function checkCustom(v: unknown): CustomHazards | null {
  if (typeof v !== 'object' || !v) return null;
  const said = v as Record<string, unknown>;
  if (!CUSTOM_KEYS.every((key) => (CUSTOM_CHOICES[key] as readonly unknown[]).includes(said[key]))) return null;
  return Object.fromEntries(CUSTOM_KEYS.map((key) => [key, said[key]])) as CustomHazards;
}

/** Whether this can make a difference with what else is picked: only planets have mines and platforms, only stars and black holes flares and jets, and no asteroids fly no way at all. */
export function counts(key: CustomKey, { centre, asteroids }: CustomHazards): boolean {
  if (key === 'minefield' || key === 'platforms') return centre === 'any' || centre === 'planet';
  if (key === 'flares') return centre !== 'planet';
  return key !== 'layout' || asteroids !== 'none';
}

/** `own`, with whatever is changed between `was` and `now`. */
export const changedIn = (own: CustomHazards, was: CustomHazards, now: CustomHazards): CustomHazards => ({
  ...own,
  ...Object.fromEntries(CUSTOM_KEYS.filter((key) => now[key] !== was[key]).map((key) => [key, now[key]])),
});

/** Which third of the sizes a fight can roll. */
const THIRDS = { small: 0, medium: 1, large: 2 } as const;
const PLATFORMS = { none: 0, one: 1, two: 2 } as const;

/** `game` with these hazards. */
export function withCustomHazards(game: GameConfig, pick: CustomHazards): GameConfig {
  const g = structuredClone(game),
    { variety: v, centralBody: cb } = g;
  const kinds = v.centralBodyTypes.filter((t) => (t.kind ?? 'planet') === pick.centre);
  if (kinds.length) v.centralBodyTypes = kinds;
  if (pick.size !== 'any') v.centralBodyRadiusMultiplier = thirdOf(v.centralBodyRadiusMultiplier, THIRDS[pick.size]);
  if (pick.layout !== 'any') g.asteroids.layout = pick.layout;
  setAsteroids(g, pick.asteroids);
  if (cb.minefield && pick.minefield !== 'maybe') cb.minefield.share = pick.minefield === 'on' ? 1 : 0;
  if (cb.defensePlatforms && pick.platforms !== 'maybe') cb.defensePlatforms.perPlanet = PLATFORMS[pick.platforms];
  setFlares(g, pick.flares);
  setPowerUps(g, pick.powerUps);
  return g;
}

/** A third of a range: the first (0), the middle (1) or the last (2). */
function thirdOf([lo, hi]: Range, n: number): Range {
  const third = (hi - lo) / 3;
  return [lo + third * n, n === 2 ? hi : lo + third * (n + 1)];
}

function setAsteroids(g: GameConfig, pick: CustomHazards['asteroids']): void {
  if (pick === 'none') g.asteroids.count = [0, 0];
  else if (pick !== 'normal') scaleAsteroids(g.asteroids, g.customHazards.asteroidMultipliers[pick]);
}

function setFlares(g: GameConfig, pick: CustomHazards['flares']): void {
  if (pick === 'off') {
    delete g.centralBody.solarFlares;
    delete g.centralBody.ionJets;
  } else if (pick !== 'normal') sooner(g, g.customHazards.flareMultipliers[pick]);
}

function setPowerUps({ powerUps, customHazards }: GameConfig, pick: CustomHazards['powerUps']): void {
  if (pick === 'off') powerUps.enabled = false;
  else if (pick === 'many')
    for (const key of ['firstInterval', 'interval'] as const)
      powerUps[key] = powerUps[key].map((s) => s / customHazards.powerUpMultiplier) as Range;
}
