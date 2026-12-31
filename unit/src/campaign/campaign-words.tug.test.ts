// What the player reads of a tug of war (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { battleResult, hexInfo, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { atWreck, theyTowed } from './tug.set-up.ts';

const loaded = loadConfig(readJson), { ships } = loaded, campaign = campaignRules(loaded), kind = campaign.places.find((p) => p.id === 'tug')!;

test('a wreck on the map says what the battle is about', () => {
  const { c, y } = atWreck(), [option] = kind.options;
  assert.equal(optionText(c, y, option, 0), '40 metal and 1 blueprint, 2 ships to beat');
  assert.ok(hexInfo(c, y, (id) => ships.find((s) => s.id === id)).facts.some(([what]) => what === 'Tug of war'));
});

test('the player reads that the Dominion has towed the wreck away', () => {
  const { c, y, came } = theyTowed(), says = outcomeText(came, (id) => ships.find((s) => s.id === id), campaign.quests.list);
  assert.ok(says.includes(`The Dominion has towed ${y.name} away`), says);
  assert.equal(battleResult(c, 'lost', true, false, false, false, 1).title, 'They got the wreck');
});
