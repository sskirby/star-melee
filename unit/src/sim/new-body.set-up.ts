// Fights whose central body changes, for the tests of it.
import { byId, config, destroy, seated, unhurt } from './arena.ts';
import { World } from '../../../src/sim/sim.ts';
import type { GameConfig } from '../../../src/config/types.ts';
/** No asteroids and no power-ups. */
export const quiet: GameConfig = {
  ...config,
  asteroids: { ...config.asteroids, count: [0, 0] },
  powerUps: { ...config.powerUps, enabled: false },
};
/** Two players with three ships each, far from each other and from the middle, where nothing hurts them. */
export function melee({
  rules = quiet,
  seed = 1,
  changes = true,
}: {
  rules?: GameConfig;
  seed?: number;
  changes?: boolean;
} = {}): World {
  const ship = byId('talon_interceptor'),
    w = new World(
      rules,
      seated([ship, ship], {
        reserves: [
          [ship, ship],
          [ship, ship],
        ],
      }),
      { seed, bodyChanges: changes },
    );
  unhurt(w.ships);
  return w;
}
export const lose = (w: World, player = 0) => destroy(w, w.ships[player]);
/** ...and the first ship is lost. */
export function afterLoss(opts: Parameters<typeof melee>[0] = {}): World {
  const w = melee(opts);
  lose(w);
  return w;
}
