// The migrations of saved tweaks to the quests of the campaign.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CampaignQuest, Json } from '../../../src/config/types.ts';
import { entry, migratedQuests, shippedCampaign, updated, withGuards } from './tweaks.set-up.ts';

/** The quest with this id, and what comes of a list of quests that was saved at version `from` without it. */
function addedBack(id: string, from: number, list = shippedCampaign().quests.list) {
  const quest = entry(list, id);
  return { quest, ...updated({ quests: { list: list.filter((q) => q !== quest) } }, from) };
}

test('migration 24: tweaked quests of the campaign get the egg, and tweaked places the Krakens after it', () => {
  const {
      places,
      quests: { list },
    } = shippedCampaign(),
    kraken = entry(places, 'kraken'),
    egg = entry(list, 'egg'),
    later = ['improbable-cargo', 'tournament', 'ghost-signal', 'tow-job'];
  const old = {
    places: places.filter((p) => p !== kraken),
    quests: { list: list.filter((q) => q !== egg && !later.includes(q.id)) },
  };
  const { campaign, problems, files, twice } = updated(old, 23);
  assert.deepEqual(
    [campaign.places.at(-1), campaign.quests.list.filter((q) => !later.includes(q.id)).at(-1), problems],
    [kraken, egg, []],
  );
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

test('migration 28: tweaked quests of the campaign get the improbable cargo', () => {
  const list = shippedCampaign().quests.list.filter((q) => !['tournament', 'ghost-signal'].includes(q.id));
  const { quest, campaign, files, twice } = addedBack('improbable-cargo', 27, list);
  assert.deepEqual(entry(campaign.quests.list, quest.id), quest);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

test('migration 30: tweaked quests of the campaign get the tournament', () => {
  const { quest, campaign, files, twice } = addedBack('tournament', 29);
  assert.deepEqual(entry(campaign.quests.list, quest.id), quest);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

test('migration 32: tweaked quests of the campaign get the ghost signal', () => {
  const { quest, campaign, files, twice } = addedBack('ghost-signal', 31);
  assert.deepEqual(campaign.quests.list.at(-1), quest);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});

test('migration 33: tweaked places of the campaign get the wreck to tow, and tweaked quests the tow job', () => {
  const {
      places,
      quests: { list },
    } = shippedCampaign(),
    wreck = entry(places, 'tug'),
    job = entry(list, 'tow-job');
  const old = { places: places.filter((p) => p !== wreck), quests: { list: list.filter((q) => q !== job) } };
  const { campaign, problems, files, twice } = updated(old, 32);
  assert.deepEqual([campaign.places.at(-1), campaign.quests.list.at(-1), problems], [wreck, job, []]);
  assert.deepEqual(twice, files, 'and those that have them keep their own');
});

{
  const listThen = () => shippedCampaign().quests.list.filter((q) => q.id !== 'cold-start');
  /** The quests before migration 38, with no storm in the arena of the shower, and these changes to it. */
  const stormless = (changes: object = {}) =>
    withGuards(listThen(), 'shower-season', ({ setting, ...guards }) => {
      const { storm: _, ...rest } = setting!;
      return { ...guards, setting: { ...rest, ...changes } };
    });
  const migrated = (quests: object[]) => migratedQuests(quests, 37).filter((q) => q.id !== 'cold-start');

  test('migration 38: a tweaked list of quests gets the shower that turns into a storm', () => {
    assert.deepEqual(migrated(stormless()), listThen());
  });

  test("migration 38: a number of the player's own in the arena of the shower stays, without a storm", () => {
    const own = stormless({ asteroids: 5 });
    assert.deepEqual(migrated(own), own);
  });

  for (const [what, changes] of [
    ['with its shower switched off', { shower: false }],
    ['round a star', { body: 'star' }],
  ] as const) {
    test(`migration 38: an arena of the player's own ${what} gets no storm either`, () => {
      const own = stormless(changes);
      assert.deepEqual(migrated(own), own);
    });
  }

  test('migration 38: a shower quest without steps is left as it is', () => {
    assert.deepEqual(migrated([{ id: 'shower-season' }]), [{ id: 'shower-season' }]);
  });
}

{
  const { list } = shippedCampaign().quests;
  const migrated = (quests: object[]) => migratedQuests(quests, 38).filter((q) => q.id !== 'cold-start'); // (a later one adds that)
  const before: Record<string, object[]> = {
    'last-duel': [{ ship: true }, { blueprint: true }],
    'borrowed-wings': [{ ship: true }],
    lifeboat: [{ crew: 30 }, { crew: 5, improvements: 1 }],
    'trojan-freighter': [{ weakens: 0.5 }],
    'smugglers-run': [{ metal: 45 }, { blueprints: 1, alarm: 2 }],
    'old-friends': [{ ship: true }],
    'shower-season': [{ crew: 30 }],
    egg: [{ ship: true }],
    'improbable-cargo': [{ blueprint: true }],
    tournament: [{ refits: 1 }],
    'ghost-signal': [{ rareImprovements: 1 }],
    'tow-job': [{ ship: true }],
  };
  /** The quests whose pay went up, paying what `pay` makes of their old pay. */
  const paying = (pay: (gives: object) => object) =>
    list
      .filter((q) => before[q.id])
      .map((q) => ({
        ...q,
        ...(q.gives ? { gives: pay(before[q.id][0]) } : {}),
        steps: q.steps.map((s) =>
          s.choose
            ? {
                ...s,
                choose: s.choose.map((e, i) => ({
                  ...e,
                  text: e.text.replace('Plans of ships', 'Plans of a ship'),
                  gives: pay(before[q.id][i]),
                })),
              }
            : s,
        ),
      })) as unknown as Json[];
  const only = (id: string) => paying((g) => g).filter((q) => (q as { id: string }).id === id);
  /** This quest with one of the two ways it can end, paying as before, and this changed in it. */
  const ending = (id: string, i: number, change: object) =>
    only(id).map((q) => {
      const [go, last] = (q as unknown as { steps: { choose: object[] }[] }).steps;
      return { ...(q as object), steps: [go, { ...last, choose: [last.choose[i]].map((e) => ({ ...e, ...change })) }] };
    }) as unknown as Json[];

  test('migration 39: a tweaked list of quests gets the higher pay', () => {
    assert.equal(paying((g) => g).length, 12);
    assert.deepEqual(
      migrated(paying((g) => g)),
      list.filter((q) => before[q.id]),
    );
  });

  test('migration 39: the old pay is known whatever order it is written in', () => {
    assert.deepEqual(
      migrated(paying((g) => Object.fromEntries(Object.entries(g).reverse()))),
      list.filter((q) => before[q.id]),
    );
  });

  test("migration 39: what the other ending paid is the player's own pay here, and stays", () => {
    const swapped = [
      ...ending('smugglers-run', 0, { gives: { blueprints: 1, alarm: 2 } }),
      ...ending('lifeboat', 0, { gives: { crew: 5, improvements: 1 } }),
    ];
    assert.deepEqual(migrated(swapped), swapped);
  });

  test('migration 39: an ending whose own text speaks of one plan does not get two', () => {
    const [run] = only('smugglers-run') as unknown as CampaignQuest[];
    run.steps[1].choose![1].text = 'One secret plan.';
    const [after] = migrated([run]);
    assert.deepEqual(after.steps[1].choose![1], run.steps[1].choose![1]);
  });

  for (const [what, own] of [
    ['with something added to it', paying((g) => ({ ...g, probes: 1 }))],
    ['of another number', paying(() => ({ crew: 7 }))],
    [
      'in quests that are not as the game has them',
      [{ id: 'egg' }, { id: 'constructor', gives: { ship: true } }, 'egg'],
    ],
  ] as [string, Json[]][]) {
    test(`migration 39: a pay of the player's own ${what} stays`, () =>
      assert.deepEqual(
        migrated(own),
        JSON.parse(JSON.stringify(own).replaceAll('"refits"', '"mods"')) /* (since migration 53) */,
      ));
  }
}

test('migration 40: tweaked quests of the campaign get the ship to protect', () => {
  const { quest, campaign, files, twice } = addedBack('cold-start', 39);
  assert.deepEqual(campaign.quests.list.at(-1), quest);
  assert.deepEqual(twice, files, 'and those that have it keep their own');
});
