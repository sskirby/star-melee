// What the player reads of a fight that is won by lasting (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { fightHeadline, optionText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { CampaignGuards } from '../../../src/config/types.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { there, heldStation } from './hold-out.set-up.ts';
import { WON } from './fight-result.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const station = campaign.places.find((p) => p.id === 'station')!,
  { holdOut } = station.options[0].guards!;

/** What the choice to fight at the station is said to be, when the enemies are these. */
function fightSays(over: Partial<CampaignGuards> = {}): string {
  const c = there([C.id, B.id]),
    [option] = station.options;
  return optionText(c, c.state.places[0], { ...option, guards: { ...option.guards!, ...over } }, 0);
}

test('the choice says that the ships can be held off for the time, or beaten', () => {
  const says = fightSays();
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds, or beat'), says);
});

test('where the fight goes to the end, the choice says only that the ships are to be held off', () => {
  const says = fightSays({ holdOut: { ...holdOut!, toTheEnd: true } });
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds'), says);
});

test('the result says whether you held out or beat them all', () => {
  const { c } = heldStation();
  assert.equal(fightHeadline(c, { ...WON, task: { kind: 'lasted' } }).title, 'You held out');
  assert.equal(fightHeadline(c, WON).title, 'Fight won');
});
