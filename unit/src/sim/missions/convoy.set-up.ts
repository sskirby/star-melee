// Fights with a convoy, for the tests of it.
import { teamSeats } from '../../../../src/sim/world/seats.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { byId, unhurt, until, weightless } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import { damageTransport } from '../../../../src/sim/missions/convoy.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider');
const SIDES = [0, 0, 1];

/** Two ships after a convoy of side 1, with one ship to escort it. Nobody is hurt, unless they are to be. */
export function battle(count = 3, { seed = 2, theirs = [B], ours = [A, B], spec = campaign.convoys } = {}): Fight {
  const teamFleets = [ours, theirs],
    w = new Fight(weightless, teamSeats(teamFleets, SIDES), { seed, teamFleets, convoy: { side: 1, count, spec } });
  unhurt(w.ships);
  return w;
}
/** The first transport has just come in. */
export function firstIn(count = 3, options?: Parameters<typeof battle>[1]): Fight {
  const w = battle(count, options);
  until(w, () => w.transports.length > 0);
  return w;
}

/** The first transport is stopped. */
export const stop = (w: Fight) => damageTransport(w, w.transports[0], 1e6);
