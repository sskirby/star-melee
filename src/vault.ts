// The precursor vault on the campaign's map: a trial (an option whose guards have `lends`, in config/campaign.json). The player
// is lent a ship, and duels with another just like it. No ship of the ark's is at stake, and whoever fails finds the vault
// shut for good. The words are in src/campaign-words.ts.

import { both, nothing } from './quests.ts';
import type { Campaign, Outcome, Place } from './campaign.ts';
import type { CampaignPlace } from './types.ts';

/**
 * Is this option of a kind of place a trial? It takes `lends` with `duel` and one ship that is sure to be there, with nothing that
 * makes one side stronger, and at a place that is gone afterwards. Otherwise `lends` does nothing.
 */
export function isTrial({ options, moves }: Pick<CampaignPlace, 'options' | 'moves'>, i: number): boolean {
  const { guards: g, holds } = options[i];
  return !!g?.lends && !!g.duel && !moves && !holds && g.ships.every((n) => n === 1) && (g.chance ?? 1) >= 1 && !g.same && !g.joins && !g.convoy && !g.tug && !g.holdOut
    && !g.multiply && !g.platforms && !g.ambush;
}

/** The option of a place that is a trial now. -1 if none is. */
export const trialOf = (c: Campaign, place: Place): number => c.kindOf(place).options.findIndex((_, i) => c.isTrial(place, i));

/** The trial is over. `gain`: what the option brings, for those who pass. */
export const settleTrial = (c: Campaign, place: Place, passed: boolean, gain: () => Outcome): Outcome =>
  both({ ...nothing(), trial: passed ? 'passed' : 'failed' }, passed ? gain() : c.leave(place))!;
