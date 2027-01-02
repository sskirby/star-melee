// What the tests of tweaks share.
import '../../support/chance.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../../../src/config/config.ts';
import type { Migration } from '../../../src/config/migrations.ts';
import type { Problem } from '../../../src/config/schema.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { CampaignGuards, CampaignQuest } from '../../../src/config/campaign-types.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { assertSays } from '../../support/says.ts';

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

/** `run` throws, and its message says each of these, in this order. */
export const assertFails = (run: () => unknown, ...parts: string[]) =>
  assert.throws(run, (e: Error) => {
    assertSays(e.message, ...parts);
    return true;
  });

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

/** The quests, with the guards in the fights of one of them changed. */
export const withGuards = (
  list: readonly CampaignQuest[],
  id: string,
  change: (guards: CampaignGuards) => object,
): CampaignQuest[] =>
  list.map((q) =>
    q.id === id
      ? {
          ...q,
          steps: q.steps.map((s) =>
            s.fight ? { ...s, fight: { ...s.fight, guards: change(s.fight.guards) as CampaignGuards } } : s,
          ),
        }
      : q,
  );

// Pretend the format changed twice since FIRST_VERSION.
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
