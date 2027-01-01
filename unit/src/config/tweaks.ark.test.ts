// The migrations of saved tweaks to what the ark has: its parts, and the mods that took their place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS } from '../../../src/config/migrations.ts';
import type { CampaignPlace, Json } from '../../../src/config/types.ts';
import { CAMPAIGN, migrateCampaign, shippedCampaign } from './tweaks.set-up.ts';

/** What one migration alone makes of a tweaked list of the ark's parts, which a later one takes away. */
const partsAfter = (nth: number, refits: Json[]) =>
  (
    migrateCampaign({ refits }, nth - 1, MIGRATIONS.slice(0, nth - 1)).files[CAMPAIGN] as {
      refits: { id: string; metal: number }[];
    }
  ).refits;
const DOCKS = { id: 'docks', metal: 15 };

test("migration 42: a tweaked list of the ark's parts gets the launch bays and the help in a battle", () => {
  assert.deepEqual(
    partsAfter(42, []).map((r) => r.id),
    ['bay-2', 'bay-3', 'crates', 'guns', 'scramble', 'standby'],
  );
});

test("migration 42: a part of the player's own in a tweaked list of the ark's parts stays", () => {
  const [, ...others] = partsAfter(42, []);
  const own = [DOCKS, { id: 'bay-2', metal: 99 }];
  assert.deepEqual(partsAfter(42, own), [...others, ...own]);
});

test('migration 42: the sick bay costs more, unless the player has set a price', () => {
  assert.deepEqual(
    [15, 12].map((metal) => partsAfter(42, [{ id: 'sickbay', metal }]).at(-1)!.metal),
    [35, 12],
  );
});

test("migration 43: a tweaked list of the ark's parts gets the escape pods, unless it has them", () => {
  assert.deepEqual(
    partsAfter(43, [DOCKS]).map((r) => r.id),
    ['docks', 'pods'],
  );
  assert.deepEqual(partsAfter(43, [{ id: 'pods', metal: 1 }]), [{ id: 'pods', metal: 1 }]);
});

/** What the ark's mods (migration 54) make of a tweak to the campaign's rules from just before them. */
const withMods = (rules: object) => migrateCampaign(rules, 54);

test("migration 54: a tweaked list of the ark's parts goes, and the player is told", () => {
  const { files, warnings } = withMods({ refits: [DOCKS], wing: 2 });
  assert.deepEqual(files[CAMPAIGN], { wing: 2 });
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('the ark has slots for mods in place of parts'), warnings[0]);
});

test('migration 54: parts that a place, a quest or a market gives are now a mod to pick', () => {
  const { files, warnings } = withMods({
    places: [
      {
        id: 'mine',
        options: [
          { name: 'Go', gives: { refits: 1, metal: 5 } },
          { name: 'Look', gives: { plans: 1 } },
          { name: 'Trade', market: { deals: [{ takes: { metal: 5 }, gives: { refit: true, crew: 2 } }] } },
        ],
      },
    ],
    quests: { list: [{ id: 'own', gives: { refits: 2 } }] },
  });
  assert.deepEqual(files[CAMPAIGN], {
    places: [
      {
        id: 'mine',
        options: [
          { name: 'Go', gives: { mods: 1, metal: 5 } },
          { name: 'Look', gives: { mods: 1 } },
          { name: 'Trade', market: { deals: [{ takes: { metal: 5 }, gives: { mods: 1, crew: 2 } }] } },
        ],
      },
    ],
    quests: { list: [{ id: 'own', gives: { mods: 2 } }] },
  });
  assert.deepEqual(warnings, []);
});

test('migration 54: parts for a whole convoy are now mods to pick', () => {
  const { files } = withMods({
    places: [
      {
        id: 'own',
        options: [{ name: 'Stop them', guards: { convoy: { transports: 3, all: { refits: 1, plans: 1, aces: 1 } } } }],
      },
    ],
  });
  assert.deepEqual(files[CAMPAIGN], {
    places: [
      { id: 'own', options: [{ name: 'Stop them', guards: { convoy: { transports: 3, all: { mods: 2, aces: 1 } } } }] },
    ],
  });
});

test('migration 54: a start with parts has the mods that they come to', () => {
  const { files } = withMods({
    starts: [
      {
        id: 'own',
        refits: ['bay-2', 'drive', 'sensors', 'probe'],
        unlock: { by: 'parts', count: 3, text: 'Three parts' },
      },
    ],
  });
  assert.deepEqual(files[CAMPAIGN], {
    starts: [{ id: 'own', mods: ['bays', 'drive', 'sensors'], unlock: { by: 'mods', count: 3, text: 'Three parts' } }],
  });
});

/** The places of the campaign as they were before the ark had mods: with rare parts, and plans of them. */
function beforeMods(places: CampaignPlace[]) {
  const old = JSON.parse(JSON.stringify(places)) as {
    id: string;
    description: string;
    options: {
      name: string;
      holds?: boolean;
      left?: string;
      gives?: Record<string, number>;
      market?: { shop: { goods: Lot[] }; deals: Lot[] };
    }[];
  }[];
  type Lot = { takes: Record<string, number>; gives: Record<string, unknown> };
  for (const p of old)
    for (const o of p.options) {
      if (o.left === 'mod') Object.assign(o, { left: 'part', name: 'Take out the rare part' });
      if (p.id === 'shipyard')
        Object.assign(p, {
          description: p.description.replace(
            'Take a mod for the ark and be gone, or beat the guards and take what is in the stores too',
            'Copy the plans of a rare part and be gone, or beat the guards and have one fitted',
          ),
        });
      if (o.name === 'Take a mod') Object.assign(o, { name: 'Copy the plans', gives: { plans: 1 } });
      else if (o.gives?.mods) {
        delete o.gives.mods;
        if (!o.holds) o.gives.refits = 1;
      }
      if (o.name === 'Take the yard') delete o.gives!.metal;
      for (const lot of o.market ? [...o.market.shop.goods, ...o.market.deals] : [])
        if (lot.gives.mods)
          Object.assign(lot, {
            takes: lot.takes.crew ? { metal: 40, crew: 10 } : { metal: 60 },
            gives: { refit: true },
          });
    }
  return old;
}

test('migration 54: a tweaked list of the places as they were is that of today', () => {
  const { places } = shippedCampaign(),
    old = beforeMods(places);
  assert.notDeepEqual(old, places);
  assert.deepEqual((withMods({ places: old }).files[CAMPAIGN] as { places: unknown }).places, places);
});
