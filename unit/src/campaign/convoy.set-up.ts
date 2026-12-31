// Campaigns with a convoy, for the tests of it.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';

const loaded = loadConfig(readJson), { ships } = loaded, campaign = campaignRules(loaded);
const A = byId('iron_swarm'), C = byId('talon_interceptor'), kind = campaign.places.find((p) => p.id === 'convoy')!;

/** A campaign with the ark at a convoy that these ships escort. */
export function there(guards = [A.id, C.id], change: (rules: CampaignRules) => void = () => {}): Campaign {
  const rules: CampaignRules = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(kind), count: 1 }] };
  change(rules);
  const c = wellEquipped(Campaign.start(rules, ships, 1)), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [guards];
  return c;
}
export const beside = (c: Campaign, at: Hex) => hexesOf(c.rules.map).find((h) => hexDistance(h, at) === 1)!;
