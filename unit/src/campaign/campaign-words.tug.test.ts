// What the player reads of a tug of war (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { fightHeadline, hexInfo, optionText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { atWreck, theyTowed, changed } from './tug.set-up.ts';
import { told, infoAt } from './words.set-up.ts';
import { LOST } from './fight-result.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  kind = campaign.places.find((p) => p.id === 'tug')!;
/** Whether the panel of this place tells of a tug of war. */
const tellsOfTug = (c: Parameters<typeof hexInfo>[0], at: Parameters<typeof hexInfo>[1]) =>
  infoAt(c, at).facts.some(([what]) => what === 'Tug of war');

test('a wreck on the map says what the fight is about', () => {
  const { c, y } = atWreck(),
    [option] = kind.options;
  assert.equal(optionText(c, y, option, 0), '40 metal and 1 blueprint, 2 ships to beat');
  assert.ok(tellsOfTug(c, y));
});

test('the player reads that the Dominion has towed the wreck away', () => {
  const { c, y, came } = theyTowed(),
    says = told(came);
  assert.ok(says.includes(`The Dominion has towed ${y.name} away`), says);
  assert.equal(fightHeadline(c, { ...LOST, task: { kind: 'wreck', to: 'them' } }).title, 'They got the wreck');
});

test('the ark falls back from a wreck that burned up', () => {
  const { sub } = fightHeadline(atWreck().c, { ...LOST, task: { kind: 'wreck', to: 'nobody' } });
  assert.ok(sub.endsWith('The ark falls back.'), sub);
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
