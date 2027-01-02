import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rulesetOf,
  sameRules,
  campaignIsTweaked,
  fightsAreTweaked,
  missionsAreTweaked,
} from '../../../src/match/ruleset.ts';
import type { Config } from '../../../src/config/types.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';

const shipped = loadConfig(readJson);

/** Whether a game with this config can be played with the shipped one. */
const fits = (config: Config): boolean => sameRules(rulesetOf(config), rulesetOf(shipped));

test('the same rules are the same, whoever they are from', () => {
  assert.ok(sameRules(rulesetOf(shipped), rulesetOf(structuredClone(shipped), {}, 'host')));
});

const { game, ships, teams, missions, campaign } = shipped;
for (const [what, other] of [
  ['the arena', { ...shipped, game: { ...game, arena: { ...game.arena, width: 3000 } } }],
  ['the ships', { ...shipped, ships: ships.slice(1) }],
  ['what a team may cost', { ...shipped, teams: { ...teams, maxBudget: 50 } }],
  ['the missions', { ...shipped, missions: { ...missions, list: missions.list.slice(1) } }],
] as const)
  test(`rules that differ in ${what} are not the same`, () => assert.equal(fits(other), false));

test('what only a campaign has keeps nobody from playing together', () => {
  assert.ok(fits({ ...shipped, campaign: { ...campaign, places: [] } }));
});

test('a ruleset leaves out the sound, keys and connection settings, which everyone keeps their own of', () => {
  const { rules } = rulesetOf(shipped);
  assert.deepEqual(['sound' in rules, 'controls' in rules, 'net' in rules], [false, false, false]);
});

for (const [what, file, tweaked] of [
  [
    'the rules of a fight is one to missions and the campaign too',
    'config/game.json',
    ['fights', 'missions', 'campaign'],
  ],
  ['the missions is one to the campaign too, which has some of them', 'config/missions.json', ['missions', 'campaign']],
  ['the campaign is one to nothing else', 'config/campaign.json', ['campaign']],
  ['the sounds is one to no rules', 'config/sound.json', []],
] as const)
  test(`a tweak to ${what}`, () => {
    const ruleset = rulesetOf(shipped, { [file]: {} });
    assert.deepEqual(
      [
        fightsAreTweaked(ruleset) && 'fights',
        missionsAreTweaked(ruleset) && 'missions',
        campaignIsTweaked(ruleset) && 'campaign',
      ].filter(Boolean),
      tweaked,
    );
  });
