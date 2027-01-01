// What happens to a campaign that the browser won't keep (src/campaign/saved-campaign.ts).
import '../../support/chance.ts';
import { full } from '../telemetry/storage.set-up.ts'; // (first: see unit/src/telemetry/fakes/reports.ts)
import { errors } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
