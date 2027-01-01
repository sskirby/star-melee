// The ark's help in a fight with a convoy (src/fight-setup/ark-help.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { run, until } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { Ship, Transport } from '../../../src/sim/world/entities.ts';
import { battle, beat } from '../sim/missions/convoy.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);

/** Puts `me` at rest 400 short of the transport, and the enemy 900 beyond it. */
function nearerThanTheEnemy(w: Fight, t: Transport, me: Ship, foe: Ship) {
  w.arena.place(me, t.x, t.y - 400);
  w.arena.place(foe, t.x, t.y + 900);
  Object.assign(me, { vx: 0, vy: 0 });
}

test("the ark's volley is for a transport too, once it is the nearest", () => {
  const { help } = campaign,
    w = battle(1);
  until(w, () => w.transports.length > 0);
  const [t] = w.transports,
    [me, , foe] = w.ships;
  beat(w, 2);
  nearerThanTheEnemy(w, t, me, foe);
  assert.ok(sendHelp(w, 'volley', help));
  run(w, 2);
  assert.ok(t.hp < t.maxHp, 'hit');
});
