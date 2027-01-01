// Fights with a convoy, for the tests of it.
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { byId, run, weightless } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider');
const SIDES = [0, 0, 1];

/** Two ships after a convoy of side 1, with one ship to escort it. Nobody is hurt, unless they are to be. */
export function battle(count = 3, { seed = 2, theirs = [B], ours = [A, B], spec = campaign.convoys } = {}): World {
  const teamFleets = [ours, theirs],
    w = new World(weightless, teamSeats(teamFleets, SIDES), { seed, teamFleets, convoy: { side: 1, count, spec } });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}
export const beat = (w: World, ...which: number[]) => {
  for (const i of which) {
    w.ships[i].invuln = 0;
    damageShip(w, w.ships[i], 999);
  }
};
export const until = (w: World, done: () => boolean) => {
  while (!done() && w.time < 120) run(w, 0.1);
  assert.ok(done());
};
