// What the campaign makes of a ship that came over (src/campaign/campaign-fight.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canHelp } from '../../../src/fight-setup/ark-help.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/fight-result.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, outOfShips } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight } from '../sim/gates/turncoat.set-up.ts';
import { turned } from '../fight-setup/turncoat.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson);
const B = byId('chrome_raider'),
  C = byId('talon_interceptor');
const { flagship } = Campaign.start(campaignRules(loaded), loaded.ships, 1, loaded.gauntlet.upgrades);

test("the flagship doesn't listen", () => {
  const w = fight([flagship, C]);
  assert.ok(w.ships[2].flagship);
  outOfShips(w, w.ships[3]);
  assert.ok(!canHelp(w, 'turncoat'));
});

test("for the enemy's fleet it is lost", () => {
  const { w } = turned();
  assert.deepEqual(crewLeft(w, THEIRS), [0, w.ships[3].crew, B.crew]);
});

test("it is none of the ark's fleet", () => {
  const { w } = turned();
  assert.deepEqual([flewIn(w, OURS), crewLeft(w, OURS).length], [2, 2]);
});
