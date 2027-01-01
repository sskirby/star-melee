// The hazards a player picks one by one in the panel behind Custom (src/melee/ui/arena-panel.tsx), in place of a level: what is in the middle and
// how big it is, the asteroids, the minefield, the platforms, the flares and jets, and the power-ups. What is left to
// chance (`any`, `maybe`) or `normal` is as the config has it, so that all of it left alone is a normal match.
//
// Pure data: no three.js, so the headless simulator can use it too.

import { MOST_ASTEROIDS, sooner } from './hazard-level.ts';
import type { GameConfig, Range } from '../config/types.ts';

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

/** Everything as in a normal match, to start from. */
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

/** Which third of the sizes a match can roll. */
const THIRDS = { small: 0, medium: 1, large: 2 } as const;
const PLATFORMS = { none: 0, one: 1, two: 2 } as const;

/** `game` with these hazards. */
export function withCustomHazards(game: GameConfig, pick: CustomHazards): GameConfig {
  const g = structuredClone(game),
    { variety: v, centralBody: cb, asteroids: a, powerUps, customHazards: by } = g;
  const kinds = v.centralBodyTypes.filter((t) => (t.kind ?? 'planet') === pick.centre);
  if (kinds.length) v.centralBodyTypes = kinds;
  if (pick.size !== 'any') {
    const [lo, hi] = v.centralBodyRadiusMultiplier,
      third = (hi - lo) / 3,
      n = THIRDS[pick.size];
    v.centralBodyRadiusMultiplier = [lo + third * n, n === 2 ? hi : lo + third * (n + 1)];
  }
  if (pick.layout !== 'any') a.layout = pick.layout;
  if (pick.asteroids === 'none') a.count = [0, 0];
  else if (pick.asteroids !== 'normal') {
    const m = by.asteroidMultipliers[pick.asteroids];
    a.count = a.count.map((n) => Math.min(MOST_ASTEROIDS, Math.round(n * m))) as Range;
    a.respawnDelay /= m;
  }
  if (cb.minefield && pick.minefield !== 'maybe') cb.minefield.share = pick.minefield === 'on' ? 1 : 0;
  if (cb.defensePlatforms && pick.platforms !== 'maybe') cb.defensePlatforms.perPlanet = PLATFORMS[pick.platforms];
  if (pick.flares === 'off') {
    delete cb.solarFlares;
    delete cb.ionJets;
  } else if (pick.flares !== 'normal') sooner(g, by.flareMultipliers[pick.flares]);
  if (pick.powerUps === 'off') powerUps.enabled = false;
  else if (pick.powerUps === 'many')
    for (const key of ['firstInterval', 'interval'] as const)
      powerUps[key] = powerUps[key].map((s) => s / by.powerUpMultiplier) as Range;
  return g;
}
