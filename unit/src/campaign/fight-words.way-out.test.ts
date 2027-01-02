// What the player reads of leaving a fight (src/campaign/fight-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { callWayOut } from '../../../src/sim/gates/way-out.ts';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { outOfShips, run, until } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight } from '../sim/gates/way-out.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);

test('how long to hold out stays over a fight that ours leave, as those that stay can still do it', () => {
  const w = fight({ holdOut: { side: OURS, seconds: 20 } });
  run(w, 5);
  callWayOut(w, OURS);
  assert.equal(holdText(w), 'Gate opens in 3 s\nHold out: 15 s');
});

test('how many transports to stop stays over a fight that ours leave', () => {
  const w = fight({ convoy: { side: THEIRS, count: 3, spec: campaign.convoys } });
  callWayOut(w, OURS);
  assert.equal(holdText(w), 'Gate opens in 3 s\n3 transports to stop');
});

test('the gate is not spoken of any more as soon as the others are beaten', () => {
  const w = fight();
  callWayOut(w, OURS);
  outOfShips(w, ...w.ships.filter((s) => s.side === THEIRS));
  until(w, () => w.endTimer !== null);
  assert.equal(holdText(w), '');
});
