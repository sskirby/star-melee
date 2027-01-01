// What the player reads of the last battle (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { holdText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { damage } from '../../../src/sim/encounters/damage.ts';
import { readJson } from '../../support/helpers.ts';
import { facing } from '../sim/turn/flagship.set-up.ts';
import { lastFight, told, rebelsHeld } from './flagship.set-up.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);

test("the map says that the flagship's shield holds until its escorts are gone", () => {
  const { text } = told(lastFight().c);
  assert.ok(text.includes('shield holds until its escorts'), text);
});

test("the words over the fight don't speak of a shield once the escort is beaten", () => {
  const { w, e } = facing({ escort: true });
  damage(w, e, 1000, e.x, e.y);
  assert.equal(holdText(w), 'Shield down: shoot it apart', 'before the flagship takes notice');
});

test("the map doesn't speak of a shield once the flagship has no escorts", () => {
  const c = Campaign.start(campaign, ships, 3, upgrades);
  assert.match(told(c).text, /shield/);
  c.state.escorts = [];
  assert.doesNotMatch(told(c).text, /shield/);
});
const onYourSide = (c: Campaign) => told(c).facts!.find(([name]) => name === 'On your side');

test('the map says that two rebel ships are on your side', () => {
  assert.deepEqual(onYourSide(rebelsHeld().c), ['On your side', '2 rebel ships']);
});
