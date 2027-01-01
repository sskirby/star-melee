// Campaigns at a station that is attacked, for the tests of battles that are won by lasting.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignGuards } from '../../../src/config/types.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endBattle } from './battle-end.set-up.ts';
import { wellEquipped } from './equipped.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const station = campaign.places.find((p) => p.id === 'station')!;

/** A campaign with the ark at a station that these ships are after. */
export function there(guards: string[], over: Partial<CampaignGuards> = {}): Campaign {
  const rules: CampaignRules = {
    ...structuredClone(campaign),
    terrain: [],
    places: [{ ...structuredClone(station), count: 1 }],
  };
  Object.assign(rules.places[0].options[0].guards!, over);
  const c = wellEquipped(Campaign.start(rules, ships, 1)),
    [p] = c.state.places;
  arkAt(c, p);
  p.visited = true;
  p.guards = [guards];
  return c;
}
/** The station's battle was held, with one of the two enemies beaten. */
export function heldStation() {
  const c = there([C.id, B.id]);
  c.act(0);
  return { c, came: endBattle(c, { theirs: [0, B.crew], flew: 2, held: true }) };
}
