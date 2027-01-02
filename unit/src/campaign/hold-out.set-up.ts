// Campaigns at a station that is attacked, for the tests of fights that are won by lasting.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignGuards } from '../../../src/config/campaign-types.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { wellEquipped } from './equipped.ts';
import { onlyPlace } from './state.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  C = byId('talon_interceptor');

/** A campaign with the ark at a station that these ships are after. */
export function there(
  guards: string[],
  over: Partial<CampaignGuards> = {},
  tweaked: Partial<CampaignRules> = {},
): Campaign {
  const rules = { ...onlyPlace(campaign, 'station'), ...tweaked };
  Object.assign(rules.places[0].options[0].guards!, over);
  const c = wellEquipped(Campaign.start(rules, ships, 1)),
    [p] = c.state.places;
  arkAt(c, p);
  p.visited = true;
  p.guards = [guards];
  return c;
}
/** The station's fight was held, with one of the two enemies beaten. */
export function ourStation() {
  const c = there([C.id, B.id]);
  c.act(0);
  return { c, came: endFight(c, { theirs: [0, B.crew], flew: 2, task: { kind: 'lasted' } }) };
}
