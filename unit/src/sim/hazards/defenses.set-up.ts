// Planets with defenses, for the tests of them.
import { radians } from '../../../../src/maths/angles.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, config, put, weightless } from '../arena.ts';
import type { DefensePlatformConfig, GameConfig } from '../../../../src/config/types.ts';

const shipped = config.centralBody.defensePlatforms!;
const pair = [byId('iron_swarm'), byId('chrome_raider')];
/** These rules, with platforms like this. */
export const withPlatforms = (game: GameConfig, more: Partial<DefensePlatformConfig>): GameConfig => ({
  ...game,
  centralBody: { ...game.centralBody, defensePlatforms: { ...shipped, ...more } },
});

/** One platform that is ready to aim, at the right of the planet, with the first ship far away behind the planet and the second at `away` from the platform. */
export function guarded(away: number, ships = pair) {
  const w = new Fight(
      withPlatforms(weightless, { perPlanet: 1, orbitSpeed: 0 as DefensePlatformConfig['orbitSpeed'] }),
      ships,
      { seed: 2 },
    ),
    [s, t] = w.ships,
    [p] = w.platforms;
  p.orbit = p.angle = radians(0);
  p.rest = 0;
  w.step([{}]);
  put(s, -1500, 0, { invuln: 0 });
  put(t, p.x + away, p.y, { invuln: 0 });
  return { w, s, t, p };
}
