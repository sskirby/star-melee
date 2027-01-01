// A ship to protect from rocks, for the tests of it.
import assert from 'node:assert/strict';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { rollTheme, type Theme } from '../../../src/sim/theme.ts';
import { MOST_ASTEROIDS, withHazardLevel } from '../../../src/sim/hazard-level.ts';
import { lookOf } from '../../../src/sim/ward.ts';
import type { Asteroid } from '../../../src/sim/entities.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, calm } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');

/** An arena round a planet whose rocks all fly in from outside, `times` as many as usual. */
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
/** Ships of one side with a ship to protect, and no other rocks than those sent at it. */
export function battle({
  fleet = [A],
  change = {},
  seed = 4,
  seconds = 60,
  ...more
}: WorldOptions & { fleet?: typeof ships; change?: object; seconds?: number } = {}): World {
  return new World(
    calm,
    fleet.map((s) => ({ ship: s, side: 0 })),
    {
      seed,
      theme: shower(calm, 'low', seed),
      holdOut: { side: 0, seconds, toTheEnd: true },
      ward: { side: 0, spec: { ...spec, ...change }, look: lookOf(A) },
      ...more,
    },
  );
}
/** A rock that flies straight at the ship to protect from the side away from the central body. */
export function rockAt(w: World, away = 500, speed = 200, r = 30): Asteroid {
  const [e] = w.wards,
    out = w.arena.bearing(w.centralBody, e),
    at = w.arena.pointFrom(e, out, away);
  return w.spawnAsteroid({ ...at, vx: -Math.cos(out) * speed, vy: -Math.sin(out) * speed, r });
}
export const until = (w: World, done: () => boolean, seconds = 70) => {
  while (!done() && w.time < seconds) w.step();
  assert.ok(done(), `not by ${w.time.toFixed(1)} s`);
};
