// Planets with defenses, for the tests of them.
import { radians } from '../../../src/maths/angles.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, config, weightless } from './arena.ts';
import type { DefensePlatformConfig, GameConfig } from '../../../src/config/types.ts';

const shipped = config.centralBody.defensePlatforms!;
const pair = [byId('iron_swarm'), byId('chrome_raider')];
/** These rules, with platforms like this. */
export const withPlatforms = (game: GameConfig, more: Partial<DefensePlatformConfig>): GameConfig => ({
  ...game,
  centralBody: { ...game.centralBody, defensePlatforms: { ...shipped, ...more } },
});

/** One platform that is ready to aim, at the right of the planet, with the first ship far away behind the planet and the second at `away` from the platform. */
export function guarded(away: number, ships = pair) {
  const w = new World(
      withPlatforms(weightless, { perPlanet: 1, orbitSpeed: 0 as DefensePlatformConfig['orbitSpeed'] }),
      ships,
      { seed: 2 },
    ),
    [s, t] = w.ships,
    [p] = w.platforms;
  p.orbit = p.angle = radians(0);
  p.rest = 0;
  w.step([{}]);
  Object.assign(s, { x: -1500, y: 0, vx: 0, vy: 0, invuln: 0 });
  Object.assign(t, { x: p.x + away, y: p.y, vx: 0, vy: 0, invuln: 0 });
  return { w, s, t, p };
}
