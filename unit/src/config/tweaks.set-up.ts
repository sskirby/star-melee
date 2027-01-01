// What the tests of tweaks share.
import '../../support/chance.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../../../src/config/config.ts';
import { MIGRATIONS, migrateTweaks, type Migration } from '../../../src/config/migrations.ts';
import type { Problem } from '../../../src/config/schema.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { CampaignGuards, CampaignPlace, CampaignQuest, Json, TweakFiles } from '../../../src/config/types.ts';

export const fsRead = (path: string) => {
  let text: string;
  try {
    text = readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  } catch {
    throw new Error(`Could not load ${path} (404)`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
};

export const CAMPAIGN = 'config/campaign.json',
  SHIP_LIST = 'config/ships/index.json';

/** `text` says each of these parts, in this order. */
export function assertInOrder(text: string, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not${text.includes(part) ? ' at that point' : ''} in: ${text}`);
    from = at + part.length;
  }
}

/** `run` throws, and its message says each of these, in this order. */
export const assertFails = (run: () => unknown, ...parts: string[]) =>
  assert.throws(run, (e: Error) => {
    assertInOrder(e.message, ...parts);
    return true;
  });

/** One of the warnings says each of these, in this order. */
export function assertWarns(warnings: string[], ...parts: string[]): void {
  const has = (text: string) => {
    let from = 0;
    return parts.every((part) => {
      const at = text.indexOf(part, from);
      from = at + part.length;
      return at >= 0;
    });
  };
  assert.ok(warnings.some(has), `no warning says ${JSON.stringify(parts)}:\n${warnings.join('\n')}`);
}

/** A tweak that takes these settings out of a file. */
export const removed = (fields: readonly string[]) => Object.fromEntries(fields.map((field) => [field, null]));

/** The config with these tweaks on, and what it points out as wrong with them but plays with. */
export function loadTweaked(files: TweakFiles) {
  const problems: Problem[] = [];
  const config = loadConfig(tweakedReadJson(fsRead, files), (found) => problems.push(...found));
  return { config, problems };
}

/** The campaign as it is shipped, read afresh. */
export const shippedCampaign = () => loadConfig(fsRead).campaign;

/** The one with this id in a list of places, quests and the like. */
export const entry = <T extends { id: string }>(list: readonly T[], id: string): T => list.find((x) => x.id === id)!;

/** What the migrations from version `from` on make of a tweak to the campaign's rules. */
export const migrateCampaign = (rules: object, from: number, migrations?: Migration[]) =>
  migrateTweaks({ [CAMPAIGN]: rules as Json }, from, migrations);

/**
 * A tweak to the campaign's rules saved at version `from`, brought up to date and played with. `twice`: what the
 * same migrations make of the files once more.
 */
export function updated(rules: object, from: number) {
  const { files } = migrateCampaign(rules, from);
  const { config, problems } = loadTweaked(files);
  return { campaign: config.campaign, problems, files, twice: migrateTweaks(files, from).files };
}

/** The list of places that the migrations from version `from` on make of a tweaked one. */
export const migratedPlaces = (places: object[], from: number): CampaignPlace[] =>
  (migrateCampaign({ places }, from).files[CAMPAIGN] as unknown as { places: CampaignPlace[] }).places;

/** The list of quests that the migrations from version `from` on make of a tweaked one. */
export const migratedQuests = (list: object[], from: number): CampaignQuest[] =>
  (migrateCampaign({ quests: { list } }, from).files[CAMPAIGN] as unknown as { quests: { list: CampaignQuest[] } })
    .quests.list;

/** The quests, with the guards in the fights of one of them changed. */
export const withGuards = (
  list: readonly CampaignQuest[],
  id: string,
  change: (guards: CampaignGuards) => object,
): CampaignQuest[] =>
  list.map((q) =>
    q.id !== id
      ? q
      : {
          ...q,
          steps: q.steps.map((s) =>
            s.fight ? { ...s, fight: { ...s.fight, guards: change(s.fight.guards) as CampaignGuards } } : s,
          ),
        },
  );

/** The migrations up to the one that took the signatures out of config/campaign.json. */
export const LISTED = MIGRATIONS.slice(0, 47);

// Pretend the format changed twice since version 1.
export const TEST_MIGRATIONS: Migration[] = [
  {
    note: 'colours -> colors, AI gets its own file',
    run: (m) => {
      m.rename('config/game.json', 'planet.colours', 'planet.colors');
      m.move('config/game.json', 'ai', 'config/ai.json', '');
    },
  },
  {
    note: 'turn rate halves, overcharge removed, ship renamed',
    run: (m) => {
      m.transform('config/ships/*.json', 'turnRate', (v) => v / 2);
      m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
      m.renameFile('config/ships/old.json', 'config/ships/new.json');
    },
  },
];
