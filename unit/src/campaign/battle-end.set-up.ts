// How battles of the campaign end, in the tests, and the campaign as it loads afterwards.
import { type Campaign, type Outcome, parseCampaign } from '../../../src/campaign/campaign.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';

const {
  ships,
  gauntlet: { upgrades },
} = loadConfig(readJson);

/** The crew of each of the ark's ships. */
export const crews = (c: Campaign): number[] => c.state.fleet.map((s) => s.crew);

/** How a battle ended. What is left out is as it is for `Campaign.settle`. */
interface BattleEnd {
  /** The crew left in each of the ark's ships that flew: all they had, if left out. */
  ours?: readonly number[];
  /** The crew left in each of the other side's. */
  theirs: readonly number[];
  /** How many of ours came in. */
  flew?: number;
  /** Whether those who held out, escorted or stopped something did it. */
  held?: boolean;
  /** How many transports were stopped. */
  stopped?: number;
  /** The ids of the rebels' ships that are left: all of them, if left out. */
  rebels?: string[];
  /** Whether the other side towed the wreck away. */
  taken?: boolean;
}

/** The battle that is on ends like this. */
export const endBattle = (
  c: Campaign,
  { ours = crews(c), theirs, flew, held, stopped, rebels, taken }: BattleEnd,
): Outcome => c.settle([ours, theirs], flew, held, stopped, rebels, taken);

/** The campaign after the page was loaded again, by its own rules and the shipped ships: null if it doesn't load. */
export const reload = (c: Campaign): Campaign | null =>
  parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
