// Which central body comes after this one, in a match where a lost ship changes it (WorldOptions.bodyChanges). It hangs only on the match's seed
// and how many have come before, so everyone who plays or replays it sees the same. How one turns into the other: src/sim/hazards/new-body.ts.

import { rollTheme } from './theme.ts';
import type { Theme } from './theme.ts';
import type { World } from './world.ts';

/** Sets the seeds of the bodies to come apart from each other and from the match's own. */
const NEXT_SEED = 0x6a09e667;
/** How many bodies to draw in search of one of another type, if the rules have any. */
const TRIES = 20;

/** The seed of the match's nth body: the first has the match's own. */
export const bodySeed = (world: World, nth: number): number => (world.seed ^ Math.imul(nth, NEXT_SEED)) >>> 0;

/** The body after the one that is here: of another type, if there is one. */
function nextBody(world: World): Theme['centralBody'] {
  const seed = bodySeed(world, world.bodiesSoFar),
    draw = (i: number) => rollTheme(world.game, (seed + i) >>> 0).centralBody,
    first = draw(0);
  for (let i = 0, body = first; i < TRIES; body = draw(++i))
    if (body.type !== world.theme.centralBody.type) return body;
  return first;
}

/** A ship was lost: the body changes, unless it is doing so already or the fight is decided. */
export function shipLost(world: World): void {
  const cfg = world.game.centralBody.change;
  if (!world.bodyChanges || world.bodyChange || world.endTimer !== null) return;
  world.bodiesSoFar++;
  world.bodyChange = { from: world.theme.centralBody, to: nextBody(world), since: -cfg.delaySeconds, started: false };
}
