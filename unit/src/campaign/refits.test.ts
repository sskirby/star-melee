// What happens to the ships of a campaign's ark when an improvement changes them (src/campaign/refits.ts). Perks and mods do the same: aces.test.ts and ark-mods.test.ts. A ship between two duels: quests.tournament.test.ts.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { improved } from '../../../src/fight-setup/improvements.ts';
import { builtOf } from '../../../src/campaign/fleet.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { improvementOf, offered, raider, swarm } from './campaign.set-up.ts';

test('people come aboard a ship with its new bunks, at no cost to the ark', () => {
  const c = offered('bunks', 'armor'),
    before = c.state.crew;
  c.state.fleet[0].crew = 2;
  improveBlueprint(c, 'iron_swarm', 'bunks');
  const more = builtOf(c, 'iron_swarm').crew - swarm.crew;
  assert.ok(more > 0);
  assert.deepEqual([c.state.fleet.map((s) => s.crew), c.state.crew], [[2 + more, raider.crew], before]);
});

test('people without a bunk after an improvement go back to the ark', () => {
  const c = offered('stripped'),
    fewer = improved(raider, [improvementOf(c, 'stripped')]).crew;
  assert.ok(fewer < raider.crew);
  improveBlueprint(c, 'chrome_raider', 'stripped');
  assert.deepEqual([c.state.fleet[1].crew, c.state.crew], [fewer, 60 + raider.crew - fewer]);
});

test('an improvement that is not on offer changes nothing', () => {
  const c = offered('bunks'),
    before = structuredClone(c.state);
  assert.ok(!improveBlueprint(c, 'iron_swarm', 'stripped'));
  assert.deepEqual(c.state, before);
});
