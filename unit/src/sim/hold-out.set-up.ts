// Battles that are won by lasting, for the tests of them.
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { starters } from '../../../src/sim/sides.ts';
import { World } from '../../../src/sim/sim.ts';
import type { HoldOut } from '../../../src/sim/hold-out.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { byId, run, weightless, seated } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const SIDES = [0, 0, 1, 1];
/** Two ships that have to last ten seconds, against two that come in after `arrivals`. */
export function battle({
  arrivals = [0, 0, 0, 5],
  theirs = [B, C],
  ...holdOut
}: Partial<HoldOut> & { arrivals?: number[]; theirs?: (typeof A)[] } = {}): World {
  const teamFleets = [[A, B], theirs];
  const w = new World(weightless, seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals }), {
    seed: 2,
    teamFleets,
    holdOut: { side: 0, seconds: 10, ...holdOut },
    ...(holdOut.exit && { wayOut: campaign.retreat }),
  });
  for (const s of w.ships) s.invuln = 999;
  return w;
}
export const beat = (w: World, ...which: number[]) => {
  for (const i of which) {
    w.ships[i].invuln = 0;
    damageShip(w, w.ships[i], 999);
  }
};
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

/** A moment before the time is up. */
export function lastMoments(): World {
  const w = battle();
  run(w, 9.8);
  return w;
}
/** The time has just run out. */
export function timeUp(): World {
  const w = lastMoments();
  w.drainEvents();
  run(w, 0.4);
  return w;
}
/** And the fight's last moments are over. */
export function heldOut(): World {
  const w = timeUp();
  end(w);
  return w;
}

// ---------------------------------------------------------------- with a way out to reach

/** The same battle, but whoever lasts has to leave through a gate then: the time is just up. */
export function wayOutOpen(): World {
  const w = battle({ arrivals: [0, 0, 0, 0], exit: true });
  run(w, 10.1);
  return w;
}
