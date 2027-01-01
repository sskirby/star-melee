// Fights with gates, for the tests of them.
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { byId, weightless, seated } from './arena.ts';
const RAIDER = byId('chrome_raider'),
  MARLIN = byId('red_marlin'),
  TALON = byId('talon_interceptor');

/** A fight of four, each with these ships after the first, out of each other's way. */
export function four(
  reserves: ShipConfig[][] = [[MARLIN], [MARLIN], [MARLIN], [MARLIN]],
  rules: GameConfig = weightless,
  { sides, ...options }: WorldOptions & { sides?: number[] } = {},
) {
  return new World(rules, seated([TALON, RAIDER, TALON, RAIDER], { reserves, sides }), { seed: 3, ...options });
}
export const lose = (w: World, seat: number) => {
  w.ships[seat].shield = w.ships[seat].invuln = w.ships[seat].arriving = 0;
  w.damageShip(w.ships[seat], 1000);
};
