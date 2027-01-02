// What the surroundings of a fight make of its arena: the terrain it is fought in (src/campaign/terrain.ts), or a mission.

import { hazardMultiplier, MOST_ASTEROIDS, withHazardLevel, type Hazards } from '../sim/world/hazard-level.ts';
import { rollTheme, type Theme } from '../sim/world/theme.ts';
import type { CampaignTerrain } from '../config/campaign-types.ts';
import type { GameConfig, StormConfig } from '../config/types.ts';

/** What the terrain around a fight makes of its arena. */
export type FightSetting = Pick<NonNullable<CampaignTerrain['fight']>, 'body' | 'asteroids'> & {
  /** The rocks fly in from outside, all one way. */
  shower?: boolean;
  /** Power-ups come this many times as often. */
  powerUps?: number;
  /** The rocks come as a shower that gets worse and worse. */
  storm?: StormConfig;
};

/** Hazards picked one by one, without what goes against the fight: a storm has rocks of its own, and it is round the body it needs. */
export const hazardsWith = (hazards: Hazards, { body, storm }: FightSetting = {}): Hazards =>
  typeof hazards === 'object'
    ? { ...hazards, ...(body && { centre: body }), ...(storm && { asteroids: 'normal' }) }
    : hazards;

/** The arena of a fight in terrain: the same as anywhere (rollTheme), but around a star or a black hole, or with more asteroids or power-ups. Undefined if there is nothing special about it. */
export function fightTheme(
  game: GameConfig,
  hazards: Hazards,
  seed: number,
  { body, asteroids = 1, shower, powerUps = 1, storm }: FightSetting = {},
): Theme | undefined {
  if (!body && asteroids === 1 && !shower && powerUps === 1 && !storm) return undefined;
  const { variety, asteroids: rocks, ...rest } = withHazardLevel(game, hazards),
    kinds = variety.centralBodyTypes.filter((t) => !body || (t.kind ?? 'planet') === body);
  const count = rocks.count.map((n) => Math.min(MOST_ASTEROIDS, Math.round(n * asteroids))) as typeof rocks.count;
  const theme = rollTheme(
    {
      ...rest,
      variety: { ...variety, centralBodyTypes: kinds.length ? kinds : variety.centralBodyTypes },
      asteroids: { ...rocks, count, ...(shower || storm ? { layout: 'shower' as const } : {}) },
    },
    seed,
  );
  return {
    ...theme,
    ...(powerUps === 1 ? {} : { powerUps }),
    ...(storm
      ? { storm: { ...storm, asteroids: Math.max(1, storm.asteroids / asteroids / hazardMultiplier(game, hazards)) } }
      : {}),
  };
}
