// Platforms in the battles of a campaign, and what the player reads of them (src/campaign/campaign-battle.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const loaded = loadConfig(readJson), { game, ships, gauntlet: { upgrades } } = loaded, campaign = campaignRules(loaded);

/** Every battle that the campaign has for a place of the Dominion's: the campaign as the fight begins, the choice that led to it, and its world. */
function* everyGuardedBattle() {
  for (const kind of campaign.places) for (const [option, o] of kind.options.entries()) {
    if (!o.guards) continue;
    const c = Campaign.start({ ...campaign, map: { ...campaign.map, worlds: 9 } }, ships, 3, upgrades), at = c.state.places.findIndex((p) => p.kind === kind.id);
    if (at < 0) continue;
    const { row, col } = c.state.places[at];
    Object.assign(c.state, { ark: { row, col } });
    c.state.places[at].visited = true;
    c.uncover(c.state.ark);
    c.act(option);
    if (c.battle) yield { c, at, option, kind, platforms: o.guards.platforms, w: worldOf(game, c.battle) };
  }
}
function guardedBattles() {
  const all = [...everyGuardedBattle()];
  assert.ok(all.length >= 5, `${all.length} battles`);
  return all;
}
const defenses = (c: Campaign, find: Parameters<typeof hexInfo>[2]) => hexInfo(c, c.state.ark, find).facts?.find(([name]) => name === 'Defenses');

test('battles for the Dominion\'s worlds that weaken the flagship have platforms on its side, and others have none', () => {
  let planets = 0;
  for (const { kind, platforms, w } of guardedBattles()) {
    assert.equal(w.platforms.length, platforms ?? 0, kind.id);
    assert.ok(w.platforms.every((p) => p.side === 1));
    if (platforms) { planets++; assert.equal(kind.look, 'planet'); }
  }
  assert.equal(planets, 5);
});

test('a battle for one of the Dominion\'s planets is fought round a planet, unless there is a star or a black hole beside it', () => {
  let seen = 0;
  for (const { c, kind } of guardedBattles()) {
    if (kind.look !== 'planet') continue;
    seen++;
    assert.equal(battleTheme(game, 'normal', c.battle!.seed, c.battle!.setting)!.centralBody!.kind ?? 'planet', c.setting.body ?? 'planet');
  }
  assert.ok(seen);
});

test('the panel tells of a place\'s platforms while its guards are there', () => {
  for (const { c, platforms } of guardedBattles()) {
    assert.equal(defenses(c, (id) => ships.find((s) => s.id === id))?.[1], platforms ? '2 beam platforms. They aim before they fire: get out of the line.' : undefined);
  }
});

test('the panel tells of no platforms once nobody is left who fires them', () => {
  for (const { c, at, option } of guardedBattles()) {
    c.state.battle = null;
    c.state.places[at].guards[option] = [];
    assert.equal(defenses(c, () => undefined), undefined);
  }
});
