// Fights of two teams, for the tests of them.
import { teamSeats } from '../../../src/sim/seats.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { weightless } from './arena.ts';

/** Players on these sides, with these ships for the two teams. */
export function teams(
  sides: number[],
  blue: ShipConfig[],
  orange: ShipConfig[],
  rules: GameConfig = weightless,
  options: WorldOptions = {},
): World {
  const teamFleets = [blue, orange];
  return new World(rules, teamSeats(teamFleets, sides), { seed: 3, teamFleets, ...options });
}
