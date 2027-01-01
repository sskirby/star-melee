// Battles that are won by lasting, for the tests of them.
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { starters } from '../../../../src/sim/world/sides.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { HoldOut } from '../../../../src/sim/world/plans.ts';
import { byId, destroy, run, seated, unhurt, weightless } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';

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
}: Partial<HoldOut> & { arrivals?: number[]; theirs?: (typeof A)[] } = {}): Fight {
  const teamFleets = [[A, B], theirs];
  const w = new Fight(weightless, seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals }), {
    seed: 2,
    teamFleets,
    holdOut: { side: 0, seconds: 10, ...holdOut },
    ...(holdOut.exit && { wayOut: campaign.retreat }),
  });
  unhurt(w.ships);
  return w;
}
/** Shoots down the ships in these seats. */
export const beat = (w: Fight, ...seats: number[]) => destroy(w, ...seats.map((i) => w.ships[i]));
/** Plays out the fight's last moments, after which it is over. */
export const playOut = (w: Fight) => run(w, w.game.match.endDelay + 0.1);

/** A moment before the time is up. */
export function lastMoments(): Fight {
  const w = battle();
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

/** The same battle, but whoever lasts has to leave through a gate then: the time is just up. */
export function wayOutOpen(): Fight {
  const w = battle({ arrivals: [0, 0, 0, 0], exit: true });
  run(w, 10.1);
  return w;
}
