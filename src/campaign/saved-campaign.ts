// The campaign that is under way, kept in this browser (localStorage) after everything that is done in it, so that it
// goes on where it was after the page closes. There is one: a new campaign takes its place.

import { parseCampaign } from './parse-campaign.ts';
import { type Campaign, type CampaignState } from './campaign.ts';
import { campaignRules } from '../config/campaign-rules.ts';
import { withShipIdsOfNow } from '../config/old-ship-ids.ts';
import { type LastArk, lastArkFits, leftBy } from './last-ark.ts';
import { keep, readKept } from '../browser/storage.ts';
import type { Config } from '../config/types.ts';

const KEY = 'starMelee.campaign';

export interface KeptCampaign {
  campaign: Campaign | null;
  /** There is one under way, but not one that these rules and ships allow: they were tweaked, or are of another release. It stays kept. */
  unfit: boolean;
  /** What it leaves for the next one to find, if it was lost: also if it doesn't fit these rules any more. */
  leaves?: LastArk;
  /** It was played with tweaked rules or ships at some time. */
  tweaked: boolean;
}

export class CampaignStore {
  /** What the browser wouldn't take (storage blocked or full). It lasts until the page closes. */
  private unsaved: string | null = null;

  load(config: Pick<Config, 'campaign' | 'missions' | 'ships' | 'gauntlet'>): KeptCampaign {
    const { ships, gauntlet } = config,
      rules = campaignRules(config);
    const text = this.unsaved ?? readKept(KEY);
    const campaign = parseCampaign(text, rules, ships, gauntlet.upgrades);
    return { campaign, unfit: !campaign && underWay(text), ...remains(text, rules, ships) };
  }

  save({ state }: Campaign): void {
    this.write(JSON.stringify(state));
  }

  /** The player gives it up: there is none any more. */
  clear(): void {
    this.write('null');
  }

  private write(text: string): void {
    this.unsaved = keep(KEY, text) ? null : text;
  }
}

/** What is left of a lost campaign, whatever else is in it. */
function remains(
  text: string | null,
  rules: Config['campaign'],
  ships: Config['ships'],
): Pick<KeptCampaign, 'leaves' | 'tweaked'> {
  try {
    const state = JSON.parse(withShipIdsOfNow(text ?? 'null')) as CampaignState | null,
      leaves = state && leftBy(state, rules, ships);
    return { tweaked: !!state?.tweaked, ...(leaves && lastArkFits(leaves) ? { leaves } : {}) };
  } catch {
    return { tweaked: false };
  } // (it is nothing like a campaign)
}

/** Does this look like a campaign that isn't over? */
function underWay(text: string | null): boolean {
  try {
    const state: unknown = JSON.parse(text ?? 'null');
    return !!state && typeof state === 'object' && 'version' in state && 'over' in state && state.over === null;
  } catch {
    return false;
  }
}
