// A ship to protect from asteroids, for the tests of it.
import { Fight } from '../../../../src/sim/fight.ts';
import type { WorldOptions } from '../../../../src/sim/world/world.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { rollTheme, type Theme } from '../../../../src/sim/world/theme.ts';
import { MOST_ASTEROIDS, withHazardLevel } from '../../../../src/sim/world/hazard-level.ts';
import { lookOf } from '../../../../src/sim/missions/ward.ts';
import type { Asteroid } from '../../../../src/sim/world/entities.ts';
import type { GameConfig } from '../../../../src/config/types.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { byId, calm } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import { OURS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');

/** An arena round a planet whose asteroids all fly in from outside, `times` as many as usual. */
export function shower(rules: GameConfig, hazards: 'low' | 'high', seed: number, times = 1): Theme {
  const { variety, asteroids, ...rest } = withHazardLevel(rules, hazards),
    planets = variety.centralBodyTypes.filter((t) => (t.kind ?? 'planet') === 'planet');
  return rollTheme(
    {
      ...rest,
      variety: { ...variety, centralBodyTypes: planets },
      asteroids: {
        ...asteroids,
        count: asteroids.count.map((n) => Math.min(MOST_ASTEROIDS, n * times)) as [number, number],
        layout: 'shower',
      },
    },
    seed,
  );
}
/** Ships of one side with a ship to protect, and no other asteroids than those sent at it. */
export function fight({
  fleet = [A],
  change = {},
  seed = 4,
  seconds = 60,
  ...more
}: WorldOptions & { fleet?: typeof ships; change?: object; seconds?: number } = {}): Fight {
  return new Fight(
    calm,
    fleet.map((s) => ({ ship: s, side: OURS })),
    {
      seed,
      theme: shower(calm, 'low', seed),
      holdOut: { side: OURS, seconds, toTheEnd: true },
      ward: { side: OURS, spec: { ...spec, ...change }, look: lookOf(A) },
      ...more,
    },
  );
}
/** An asteroid that flies straight at the ship to protect from the side away from the central body. */
export function asteroidAt(w: Fight, away = 500, speed = 200, r = 30): Asteroid {
  const [e] = w.wards,
    out = w.arena.bearing(w.centralBody, e),
    at = w.arena.pointFrom(e, out, away);
  return w.spawnAsteroid({ ...at, vx: -Math.cos(out) * speed, vy: -Math.sin(out) * speed, r });
}
