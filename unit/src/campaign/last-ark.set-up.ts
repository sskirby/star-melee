// Campaigns with a wreck, for the tests of the last ark.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { LastArk } from '../../../src/campaign/last-ark.ts';
import { readJson } from '../../support/helpers.ts';
import { placeOf } from './state.set-up.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);
export const begin = (last?: LastArk, changed: CampaignRules = rules) =>
  Campaign.start(changed, ships, 7, upgrades, undefined, last);

/** The wreck of the last ark. */
export const wreckOf = (c: Campaign) => placeOf(c, 'last-ark');
