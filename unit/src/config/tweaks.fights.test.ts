// The migration of saved tweaks from when the fights of the campaign were called battles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMPAIGN, migrateCampaign, shippedCampaign, updated } from './tweaks.set-up.ts';

/** Entries of a list as they were saved then: what is `now` the name of a field was `then`. */
const asSaved = (list: readonly object[], now: string, then: string) =>
  list.map((one) => Object.fromEntries(Object.entries(one).map(([key, value]) => [key === now ? then : key, value])));

test('migration 56: what tweaked terrain does to a fight stays', () => {
  const { terrain } = shippedCampaign();
  const { campaign } = updated({ terrain: asSaved(terrain, 'fight', 'battle') }, 56);
  assert.deepEqual(campaign.terrain, terrain);
});

test('migration 56: what tweaked places change in the final fight stays', () => {
  const { places } = shippedCampaign();
  const { campaign } = updated({ places: asSaved(places, 'finalFight', 'lastBattle') }, 56);
  assert.deepEqual(campaign.places, places);
});

test('migration 56: the trust that a tweak gives for a fight stays', () => {
  const { files } = migrateCampaign({ factions: { trust: { battle: 5, quest: 4 } } }, 56);
  assert.deepEqual(files[CAMPAIGN], { factions: { trust: { fight: 5, quest: 4 } } });
});
