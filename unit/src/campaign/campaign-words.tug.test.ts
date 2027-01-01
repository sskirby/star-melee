// What the player reads of a tug of war (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { battleResult, hexInfo, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { atWreck, theyTowed, changed } from './tug.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  kind = campaign.places.find((p) => p.id === 'tug')!;
const shipOf = (id: string) => ships.find((s) => s.id === id);
/** Whether the panel of this place tells of a tug of war. */
const tellsOfTug = (c: Parameters<typeof hexInfo>[0], at: Parameters<typeof hexInfo>[1]) =>
  hexInfo(c, at, shipOf).facts.some(([what]) => what === 'Tug of war');

test('a wreck on the map says what the battle is about', () => {
  const { c, y } = atWreck(),
    [option] = kind.options;
  assert.equal(optionText(c, y, option, 0), '40 metal and 1 blueprint, 2 ships to beat');
  assert.ok(tellsOfTug(c, y));
});

test('the player reads that the Dominion has towed the wreck away', () => {
  const { c, y, came } = theyTowed(),
    says = outcomeText(came, shipOf, campaign.quests.list);
  assert.ok(says.includes(`The Dominion has towed ${y.name} away`), says);
  assert.equal(battleResult(c, 'lost', true, false, false, false, 1).title, 'They got the wreck');
});

test('the panel tells of the wreck only if it is sure that somebody is after it, and nothing else is the twist', () => {
  const told = (guards: object) => {
    const { c, y } = atWreck(changed(guards));
    assert.ok(y.guards[0].length);
    return tellsOfTug(c, y);
  };
  assert.deepEqual([{}, { chance: 0.999 }, { holdOut: { seconds: 30, first: 0, every: 10 } }].map(told), [
    true,
    false,
    false,
  ]);
});
