// What happens to the ships there are when something changes what they are like: an improved blueprint, an ace's perk, the ark's mods. Crew for
// new bunks come with the change, as in the gauntlet (src/fight-setup/crew.ts), and those without a bunk go to the ark.

import { addImprovement, canImprove } from './blueprints.ts';
import type { Campaign, FleetShip } from './campaign.ts';
import { crewAfterRefit } from '../fight-setup/crew.ts';
import { allShips, builtAs } from './fleet.ts';
import { questsOf } from './quest-state.ts';

/** Give a blueprint one of the improvements on offer. The ships of that kind get it at once. */
export function improveBlueprint(c: Campaign, id: string, improvement: string): boolean {
  if (!canImprove(c, id, improvement)) return false;
  const those = allShips(c).filter((s) => s.id === id);
  refit(c, those, () => addImprovement(c, id, improvement));
  return true;
}

/** Change what these ships are like, and their crews with it. */
export function refit(c: Campaign, ships: readonly FleetShip[], change: () => void): void {
  const before = ships.map((s) => builtAs(c, s).crew);
  change();
  for (const [i, ship] of ships.entries()) {
    const bunks = builtAs(c, ship).crew;
    // (Nobody mends a ship between two rounds of a quest's, so nobody comes aboard.)
    const crew = crewAfterRefit(ship.crew, { bunks, before: isBetweenRounds(c, ship) ? bunks : before[i] });
    c.state.crew += Math.max(0, ship.crew - crew);
    ship.crew = crew;
  }
}

const isBetweenRounds = (c: Campaign, ship: FleetShip): boolean => questsOf(c).some((q) => q.entered === ship);

/** Those of any crew who have no bunk go to the ark: with another best ace, some ships may have fewer (`sharedPerk`). */
export function allSettleIn(c: Campaign): void {
  for (const ship of allShips(c)) settleIn(c, ship);
}

/** Those of a ship's crew who have no bunk go to the ark. */
function settleIn(c: Campaign, ship: FleetShip): void {
  const over = Math.max(0, ship.crew - builtAs(c, ship).crew);
  ship.crew -= over;
  c.state.crew += over;
}
