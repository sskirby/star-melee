// What happens to a campaign that the browser won't keep (src/campaign/saved-campaign.ts).
import '../../support/chance.ts';
import { full } from '../telemetry/storage.set-up.ts'; // (first: see unit/src/telemetry/fakes/reports.ts)
import { errors } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPage } from '../../support/fakes/page.ts';
import { readJson } from '../../support/helpers.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { CampaignStore } from '../../../src/campaign/saved-campaign.ts';
import type { Campaign } from '../../../src/campaign/campaign.ts';

test("a campaign that can't be saved is reported", (t) => {
  full(t);
  new CampaignStore().save({ state: {} } as Campaign);
  assert.deepEqual(
    errors.map(({ tags }) => tags.key),
    ['starMelee.campaign'],
  );
});

test('what a lost campaign leaves has the ships of it that were renamed since', () => {
  const lost = { over: 'lost', blueprints: ['scrap_krusha', 'hex_bloom'] };
  newPage({ 'starMelee.campaign': JSON.stringify(lost) });
  assert.deepEqual(new CampaignStore().load(loadConfig(readJson)).leaves?.blueprints.toSorted(), [
    'hex_bloom',
    'scrap_crusher',
  ]);
});
