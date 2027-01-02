import test from 'node:test';
import assert from 'node:assert/strict';
import { rulesetOf, sameRules, tweaksCampaigns, tweaksFights, tweaksMelee } from '../../../src/match/ruleset.ts';
import type { Config } from '../../../src/config/types.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';

const shipped = loadConfig(readJson);

/** Whether a game with this config can be played with the shipped one. */
const fits = (config: Config): boolean => sameRules(rulesetOf(config), rulesetOf(shipped));

test('the same rules are the same, whoever they are from', () => {
  assert.ok(sameRules(rulesetOf(shipped), rulesetOf(structuredClone(shipped), {}, 'host')));
});

const { game, ships, teams, missions, campaign, net } = shipped;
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

test('a ruleset leaves out what everyone keeps their own of', () => {
  const own: Config = { ...shipped, net: { ...net } };
  assert.equal('net' in rulesetOf(own).rules, false);
  assert.equal('sound' in rulesetOf(own).rules, false);
});

for (const [file, ...goesBy] of [
  ['config/game.json', true, true, true],
  ['config/missions.json', false, true, false],
  ['config/campaign.json', false, false, true],
  ['config/sound.json', false, false, false],
] as const)
  test(`a tweak to ${file} counts where it is played by`, () => {
    const ruleset = rulesetOf(shipped, { [file]: {} });
    assert.deepEqual([tweaksFights(ruleset), tweaksMelee(ruleset), tweaksCampaigns(ruleset)], goesBy);
  });
