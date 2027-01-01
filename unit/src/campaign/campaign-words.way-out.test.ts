// What the player reads of leaving a battle (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { callWayOut } from '../../../src/sim/gates/way-out.ts';
import { holdText } from '../../../src/campaign/campaign-words.ts';
import { run } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle } from '../sim/gates/way-out.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);

test('what there was to do stays on the clock, as those that stay can still do it', () => {
  const w = battle({ holdOut: { side: 0, seconds: 20 } });
  run(w, 5);
  callWayOut(w, 0);
  assert.equal(holdText(w), 'Gate opens in 3 s\nHold out: 15 s');
  const v = battle({ convoy: { side: 1, count: 3, spec: campaign.convoys } });
  callWayOut(v, 0);
  assert.equal(holdText(v), 'Gate opens in 3 s\n3 transports to stop');
});
