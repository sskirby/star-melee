// The battles that a campaign has for the Dominion's places, for the tests of their platforms.
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  {
    game,
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);

/** Every battle that the campaign has for a place of the Dominion's: the campaign as the fight begins, the choice that led to it, and its world. */
export function* everyGuardedBattle() {
  for (const kind of campaign.places)
    for (const [option, o] of kind.options.entries()) {
      if (!o.guards) continue;
      const c = Campaign.start({ ...campaign, map: { ...campaign.map, worlds: 9 } }, ships, 3, upgrades),
        at = c.state.places.findIndex((p) => p.kind === kind.id);
      if (at < 0) continue;
      const { row, col } = c.state.places[at];
      Object.assign(c.state, { ark: { row, col } });
      c.state.places[at].visited = true;
      c.uncover(c.state.ark);
      c.act(option);
      if (c.battle) yield { c, at, option, kind, platforms: o.guards.platforms, w: worldOf(game, c.battle) };
    }
}
export function guardedBattles() {
  const all = [...everyGuardedBattle()];
  assert.ok(all.length >= 5, `${all.length} battles`);
  return all;
}
