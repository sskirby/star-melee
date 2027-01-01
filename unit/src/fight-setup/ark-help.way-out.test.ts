// The ark's help once its ships leave (src/fight-setup/ark-help.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { readJson } from '../../support/helpers.ts';
import { calledOff } from '../sim/gates/way-out.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);

test('the ark can send no ship once the way out is called', () => {
  assert.ok(!sendHelp(calledOff().w, 'reserve', campaign.help));
});
