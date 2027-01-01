// The campaign's quest with a ship to protect, for the tests of it.
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { sameHex } from '../../../src/maths/hex.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded;

/** The ark at the ship to protect. */
export function atIt(rules = campaignRules(loaded), seed = 3): Campaign {
  const c = Campaign.start(rules, ships, seed);
  c.state.terrain = [];
  c.state.places = c.state.places.filter((p) => !sameHex(p, c.state.ark));
  c.state.quests = [{ id: 'cold-start', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  return c;
}
