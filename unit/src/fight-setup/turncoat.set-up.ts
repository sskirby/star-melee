// Battles in which an enemy ship has come over, for the tests of it.
import assert from 'node:assert/strict';
import { sendHelp, type ArkHelp } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { readJson } from '../../support/helpers.ts';
import { battle } from '../sim/gates/turncoat.set-up.ts';

const help: ArkHelp = { ...campaignRules(loadConfig(readJson)).help, calls: { turncoat: 1 } };

/** That battle once the nearest enemy has come over: `turned`, which was in seat 2. */
export function turned(w = battle(), near = w.ships[2]): { w: Fight; turned: Ship } {
  assert.ok(sendHelp(w, 'turncoat', help));
  return { w, turned: near };
}
