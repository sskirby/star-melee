// What the tests of the campaign write into its state, or load it from.
import { type Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import type { CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { Hex } from '../../../src/maths/hex.ts';
import { readJson } from '../../support/helpers.ts';

const {
  ships,
  gauntlet: { upgrades },
} = loadConfig(readJson);

/**
 * The campaign after the page was loaded again, by its own rules and the shipped ships: null if it doesn't load.
 * `over`: what was saved otherwise than it is now.
 */
export const reload = (c: Campaign, over: object = {}): Campaign | null =>
  parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);

/** The number by which the campaign's state knows a hex. */
export const hexIndex = (c: Campaign, { row, col }: Hex): number => row * c.rules.map.width + col;

/** The ark has not seen this hex. */
export function coverUp(c: Campaign, h: Hex): void {
  c.state.seen = c.state.seen.filter((i) => i !== hexIndex(c, h));
}

/** The campaign goes on by rules with this changed. */
export const withRules = (c: Campaign, over: Partial<CampaignRules>): Campaign =>
  Object.assign(c, { rules: { ...c.rules, ...over } });
