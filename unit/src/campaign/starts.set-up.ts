// Campaigns from each of the ways to set off, for the tests of them.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { startOf, type StartsRecord, withCampaign } from '../../../src/campaign/campaign-starts.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignFeat } from '../../../src/config/campaign-types.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);

/** A new campaign from this start: the first one, if left out. */
export const begin = (id?: string): Campaign => Campaign.start(rules, ships, 7, upgrades, { from: startOf(rules, id) });
/** The start that this kind of feat unlocks. */
export const startBy = (by: CampaignFeat) => rules.starts.find((s) => s.unlock?.by === by)!;
/** The record after this campaign was won, too. */
export function winning(record: StartsRecord, c: Campaign): StartsRecord {
  c.state.over = 'won';
  return withCampaign(record, c);
}
