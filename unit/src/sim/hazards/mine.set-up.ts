// Fights among mines, for the tests of them.
import { radians } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { MineConfig } from '../../../../src/config/mission-types.ts';
import { byId, weightless } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.mines;

/** Two ships far from a field of mines round the central body. */
export function field(
  count = 1,
  { a = byId('chrome_raider'), b = byId('dominion_wedge'), change = {} as Partial<MineConfig>, seed = 1 } = {},
): Fight {
  const w = new Fight(weightless, [a, b], {
    seed,
    mines: { count, spec: { ...spec, orbitSpeed: 0 as MineConfig['orbitSpeed'], ...change } },
  });
  w.ships.forEach((s, i) => {
    Object.assign(s, { vx: 0, vy: 0, angle: radians(0) });
    w.arena.place(s, i ? 2300 : -2300, 1250);
  });
  return w;
}
