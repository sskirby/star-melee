// Fights of two teams, for the tests of them.
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { WorldOptions } from '../../../src/sim/world/world.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { weightless } from './arena.ts';
import type { Side } from '../../../src/sim/world/sides.ts';

/** Players on these sides, with these ships for the two teams. */
export function teams(
  sides: Side[],
  blue: ShipConfig[],
  orange: ShipConfig[],
  rules: GameConfig = weightless,
  options: WorldOptions = {},
): Fight {
  const teamFleets = [blue, orange];
  return new Fight(rules, teamSeats(teamFleets, sides), { seed: 3, teamFleets, ...options });
}
