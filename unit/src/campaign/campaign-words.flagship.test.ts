// What the player reads of the final fight (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { inFinalFight, ofFlagship, rebelsHeld, onYourSide } from './flagship.set-up.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);

test("the map says that the flagship's shield holds until its escorts are gone", () => {
  const { text } = ofFlagship(inFinalFight().c);
  assert.ok(text.includes('shield holds until its escorts'), text);
});

test("the map doesn't speak of a shield once the flagship has no escorts", () => {
  const c = Campaign.start(campaign, ships, 3, upgrades);
  assert.match(ofFlagship(c).text, /shield/);
  c.state.escorts = [];
  assert.doesNotMatch(ofFlagship(c).text, /shield/);
});

test('the map says that two rebel ships are on your side', () => {
  assert.deepEqual(onYourSide(rebelsHeld().c), ['On your side', '2 rebel ships']);
});
