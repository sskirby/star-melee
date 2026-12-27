// The campaign that is under way, kept in this browser (localStorage) after everything that is done in it, so that it
// goes on where it was after the page closes. There is one: a new campaign takes its place.

import { parseCampaign, type Campaign } from './campaign.ts';
import type { Config } from './types.ts';

const KEY = 'kirbyMelee.campaign';

export interface KeptCampaign {
  campaign: Campaign | null;
  /** There is one under way, but not one that these rules and ships allow: they were tweaked, or are of another release. It stays kept. */
  unfit: boolean;
}

export class CampaignStore {
  /** What the browser wouldn't take (storage blocked or full). It lasts until the page closes. */
  private unsaved: string | null = null;

  load({ campaign: rules, ships, gauntlet }: Pick<Config, 'campaign' | 'ships' | 'gauntlet'>): KeptCampaign {
    let text = this.unsaved;
    try { text ??= localStorage.getItem(KEY); } catch { /* blocked */ }
    const campaign = parseCampaign(text, rules, ships, gauntlet.upgrades);
    return { campaign, unfit: !campaign && underWay(text) };
  }

  save({ state }: Campaign): void { this.write(JSON.stringify(state)); }

  /** The player gives it up: there is none any more. */
  clear(): void { this.write('null'); }

  private write(text: string): void {
    try { localStorage.setItem(KEY, text); this.unsaved = null; } catch { this.unsaved = text; }
  }
}

/** Does this look like a campaign that isn't over? */
function underWay(text: string | null): boolean {
  try {
    const state: unknown = JSON.parse(text ?? 'null');
    return !!state && typeof state === 'object' && 'version' in state && 'over' in state && state.over === null;
  } catch { return false; }
}
