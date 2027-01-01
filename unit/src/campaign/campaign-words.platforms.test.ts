// What the player reads of platforms round the Dominion's worlds (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { guardedBattles } from './platforms.set-up.ts';
import { infoAt } from './words.set-up.ts';

const defenses = (c: Campaign) => infoAt(c).facts?.find(([name]) => name === 'Defenses');

test("the panel tells of a place's platforms while its guards are there", () => {
  for (const { c, platforms } of guardedBattles()) {
    assert.equal(
      defenses(c)?.[1],
      platforms ? '2 beam platforms. They aim before they fire: get out of the line.' : undefined,
    );
  }
});

test('the panel tells of no platforms once nobody is left who fires them', () => {
  for (const { c, at, option } of guardedBattles()) {
    c.state.battle = null;
    c.state.places[at].guards[option] = [];
    assert.equal(defenses(c), undefined);
  }
});
