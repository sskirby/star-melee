// Fights with gates, for the tests of them.
import { Fight } from '../../../../src/sim/fight.ts';
import type { WorldOptions } from '../../../../src/sim/world/world.ts';
import type { GameConfig, ShipConfig } from '../../../../src/config/types.ts';
import { byId, destroy, weightless, seated } from '../arena.ts';

export const RAIDER = byId('chrome_raider'),
  MARLIN = byId('red_marlin'),
  TALON = byId('talon_interceptor');

/** A fight of four, each with these ships after the first, out of each other's way. */
export function four(
  reserves: ShipConfig[][] = [[MARLIN], [MARLIN], [MARLIN], [MARLIN]],
  rules: GameConfig = weightless,
  { sides, ...options }: WorldOptions & { sides?: number[] } = {},
) {
  return new Fight(rules, seated([TALON, RAIDER, TALON, RAIDER], { reserves, sides }), { seed: 3, ...options });
}
/** The ship in this seat is shot down. */
export const lose = (w: Fight, seat: number) => destroy(w, w.ships[seat]);
