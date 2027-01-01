// Campaigns at their last battle, for the tests of it.
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';
import { arkAt } from './ark.set-up.ts';
import { infoAt } from './words.set-up.ts';

const loaded = loadConfig(readJson),
  {
    game,
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);

/** The campaign's last battle, one step in. */
export function lastFight() {
  const c = wellEquipped(Campaign.start(campaign, ships, 3, upgrades));
  arkAt(c, c.state.flagship);
  assert.ok(c.attackFlagship());
  const w = worldOf(game, c.battle!);
  w.step([{}]);
  const [b, ...escorts] = w.ships.filter((s) => s.side === 1);
  return { c, w, b, escorts };
}

/** A campaign just before the last battle, with a fleet of so many, that holds these worlds. */
export function lastBattle(held: string[], fleet = 3) {
  const c = wellEquipped(Campaign.start({ ...campaign, map: { ...campaign.map, worlds: 9 } }, ships, 3, upgrades));
  for (const p of c.state.places) p.held = held.includes(p.kind);
  c.state.fleet = Array.from({ length: fleet }, () => ({
    id: 'concord_explorer',
    crew: byId('concord_explorer').crew,
  }));
  arkAt(c, c.state.flagship);
  return c;
}
/** What the map's panel says of the flagship. */
export const ofFlagship = (c: Campaign) => infoAt(c, c.state.flagship);
/** What it says of those who will help the ark, if any will. */
export const onYourSide = (c: Campaign) => ofFlagship(c).facts.find(([name]) => name === 'On your side');

/** The last battle of a campaign in which the rebel world is held is ahead. */
export function rebelsHeld() {
  const c = lastBattle(['rebel-world']);
  return { c, rebels: c.rebels };
}
