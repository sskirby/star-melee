// What the player reads of the last battle (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo, holdText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { damage } from '../../../src/sim/damage.ts';
import { readJson } from '../../support/helpers.ts';
import { facing } from '../sim/flagship.set-up.ts';
import { lastFight, told, rebelsHeld } from './flagship.set-up.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);

test("the map says that the flagship's shield holds until its escorts are gone", () => {
  const { c } = lastFight(),
    { text } = hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id));
  assert.ok(text.includes('shield holds until its escorts'), text);
});

test("the words don't speak of escorts or a shield that aren't there", () => {
  const { w, e } = facing({ escort: true });
  damage(w, e, 1000, e.x, e.y);
  assert.equal(holdText(w), 'Shield down: shoot it apart', 'before the flagship takes notice');
  const c = Campaign.start(campaign, ships, 3, upgrades),
    text = () => hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id)).text;
  assert.match(text(), /shield/);
  c.state.escorts = [];
  assert.doesNotMatch(text(), /shield/);
});
const onYourSide = (c: Campaign) => told(c).facts!.find(([name]) => name === 'On your side');

test('the map says that two rebel ships are on your side', () => {
  assert.deepEqual(onYourSide(rebelsHeld().c), ['On your side', '2 rebel ships']);
});
