// The rules of the campaign (src/campaign/campaign.ts) that hold whatever its player does (random-player.ts). `mise run explore` tries new campaigns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../../support/property.ts';
import type { Campaign } from '../../../src/campaign/campaign.ts';
import { reload } from './state.set-up.ts';
import { anyCampaign, begin, doOne } from './random-player.ts';
import { allShips, builtAs } from '../../../src/campaign/fleet.ts';

const RUNS = 12;

/** What is kept of a campaign. */
const kept = (c: Campaign): unknown => JSON.parse(JSON.stringify(c.state));

test('whatever the player does, a campaign that is kept and loaded again goes on as it would have', () =>
  check(
    anyCampaign,
    (campaign) => {
      const c = begin(campaign);
      for (const pick of campaign.picks) {
        const loaded = reload(c);
        assert.ok(loaded, 'it loads');
        assert.deepEqual([kept(loaded), loaded.fight], [kept(c), c.fight], 'it loads as it was');
        const done = doOne(c, pick);
        if (!done) return;
        doOne(loaded, pick);
        assert.deepEqual(kept(loaded), kept(c), `after: ${done}`);
      }
    },
    { runs: RUNS },
  ));

test('whatever the player does, the ark never owes anything, and no ship has more crew than bunks', () =>
  check(
    anyCampaign,
    (campaign) => {
      const c = begin(campaign);
      for (const pick of campaign.picks) {
        const done = doOne(c, pick),
          { metal, crew } = c.state;
        assert.ok(metal >= 0 && crew >= 0, `${metal} metal and ${crew} crew after: ${done}`);
        for (const ship of allShips(c))
          assert.ok(ship.crew > 0 && ship.crew <= builtAs(c, ship).crew, `${ship.crew} on ${ship.id} after: ${done}`);
      }
    },
    { runs: RUNS },
  ));
