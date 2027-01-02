// Fights that are won by lasting, for the tests of them.
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { OURS, starters, THEIRS } from '../../../../src/sim/world/sides.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { HoldOut } from '../../../../src/sim/world/plans.ts';
import { byId, run, seated, unhurt, weightless, playOut } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const SIDES = [OURS, OURS, THEIRS, THEIRS];
/** Two ships that have to last ten seconds, against two that come in after `arrivals`. */
export function fight({
  arrivals = [0, 0, 0, 5],
  theirs = [B, C],
  ...holdOut
}: Partial<HoldOut> & { arrivals?: number[]; theirs?: (typeof A)[] } = {}): Fight {
  const teamFleets = [[A, B], theirs];
  const w = new Fight(weightless, seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals }), {
    seed: 2,
    teamFleets,
    holdOut: { side: OURS, seconds: 10, ...holdOut },
    ...(holdOut.exit && { wayOut: campaign.retreat }),
  });
  unhurt(w.ships);
  return w;
}

/** A moment before the time is up. */
export function lastMoments(): Fight {
  const w = fight();
  run(w, 9.8);
  return w;
}
/** The time has just run out. */
export function timeUp(): Fight {
  const w = lastMoments();
  w.drainEvents();
  run(w, 0.4);
  return w;
}
/** And the fight's last moments are over. */
export function heldOut(): Fight {
  const w = timeUp();
  playOut(w);
  return w;
}

// ---------------------------------------------------------------- with a way out to reach

/** The same fight, but whoever lasts has to leave through a gate then: the time is just up. */
export function wayOutOpen(): Fight {
  const w = fight({ arrivals: [0, 0, 0, 0], exit: true });
  run(w, 10.1);
  return w;
}
