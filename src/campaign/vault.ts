// The precursor vault on the campaign's map: a trial (an option whose guards have `lends`, in config/campaign.json). The player
// is lent a ship, and duels with another just like it. No ship of the ark's is at stake, and whoever fails finds the vault
// shut for good. The words are in src/campaign/campaign-words.ts.

import type { Campaign, Outcome, Place } from './campaign.ts';
import { both, nothing } from './outcome.ts';

/** The option of a place that is a trial now. -1 if none is. */
export const trialOf = (c: Campaign, place: Place): number =>
  c.kindOf(place).options.findIndex((_, i) => c.isTrial(place, i));

/** The trial is over. `gain`: what the option brings, for those who pass. */
export const settleTrial = (c: Campaign, place: Place, passed: boolean, gain: () => Outcome): Outcome =>
  both({ ...nothing(), trial: passed ? 'passed' : 'failed' }, passed ? gain() : c.leave(place))!;
