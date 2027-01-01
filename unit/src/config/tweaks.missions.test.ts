// The migrations of saved tweaks to missions and teams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { MIGRATIONS, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json } from '../../../src/config/types.ts';
import { CAMPAIGN, fsRead, loadTweaked, migrateCampaign } from './tweaks.set-up.ts';

/** The teams' settings as they play with a tweak of them that was saved at version 10, with nothing warned of. */
function teamsFromTen(patch: Json) {
  const { files, warnings } = migrateTweaks({ 'config/teams.json': patch }, 10);
  assert.deepEqual(warnings, []);
  return loadTweaked(files).config.teams;
}

test('migration 11: team budgets with a fraction become whole numbers that the game takes', () => {
  const { defaultBudget, minBudget, maxBudget, budgetStep, drawSlack } = teamsFromTen({
    meleeBudget: 70.4,
    minBudget: 0.2,
    maxBudget: 250.7,
    budgetStep: 2.5,
    drawSlack: 1.5,
  });
  assert.deepEqual([defaultBudget, minBudget, maxBudget, budgetStep, drawSlack], [70, 0, 251, 3, 1.5]);
});

// A step of 0 would leave the budget where it is.
test('migration 11: a step of the budget below 1 becomes 1', () => {
  assert.equal(teamsFromTen({ budgetStep: 0.25 }).budgetStep, 1);
});

test('migration 11: a budget that was taken out comes back as shipped', () => {
  assert.equal(teamsFromTen({ meleeBudget: null }).defaultBudget, 60);
});

{
  const MISSIONS = 'config/missions.json';
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('missions, the goals of two teams')); // (the version)
  const moved = (campaign: object) => migrateCampaign(campaign, before);

  test('saved tweaks of missions, goals, convoys, wrecks and ships to protect move to the file of the missions', () => {
    const { list } = loadConfig(fsRead).missions,
      parts = { goals: { tug: { wrecks: 3 } }, convoys: { speed: 90 }, tugs: { mass: 20 }, wards: { hp: 300 } };
    const { files, warnings } = moved({ missions: list.slice(1), ...parts });
    assert.deepEqual([files, warnings], [{ [MISSIONS]: { list: list.slice(1), ...parts } }, []]);
    // (The gauntlet has the mission that is gone, and says so.)
    const { missions } = loadConfig(tweakedReadJson(fsRead, files), (problems) =>
      assert.deepEqual(
        problems.filter((p) => !p.harmless),
        [],
      ),
    );
    assert.deepEqual(
      [missions.list.length, missions.goals.tug.wrecks, missions.convoys.speed, missions.tugs.mass, missions.wards.hp],
      [list.length - 1, 3, 90, 20, 300],
    );
  });

  test('saved tweaks of the rest of the campaign, its flagship, platforms and mines too, stay where they are', () => {
    const rest = { flagship: { name: 'Mine' }, platforms: { hp: 9 }, mines: { damage: 5 }, countdown: 2 };
    assert.deepEqual(moved({ ...rest, tugs: { mass: 20 } }).files, {
      [CAMPAIGN]: rest,
      [MISSIONS]: { tugs: { mass: 20 } },
    });
    assert.deepEqual(moved(rest).files, { [CAMPAIGN]: rest });
  });
}

{
  const TEAMS = 'config/teams.json';
  const before = 1 + MIGRATIONS.findIndex(({ note }) => note.startsWith('team battles are gone')); // (the version)

  test('a saved budget of the melee goes on as the only one there is', () => {
    const { files, warnings } = migrateTweaks({ [TEAMS]: { meleeBudget: 90, budgetStep: 10 } }, before);
    assert.deepEqual([files, warnings], [{ [TEAMS]: { defaultBudget: 90, budgetStep: 10 } }, []]);
  });

  test('saved tweaks of the team battles that are gone go, each with a warning', () => {
    const { files, warnings } = migrateTweaks(
      {
        [TEAMS]: {
          defaultBudget: 150,
          survivorKeepsCrew: false,
          survivorKeepsEnergy: true,
          intermissionSeconds: 9,
          minBudget: 10,
        },
      },
      before,
    );
    assert.deepEqual(files, { [TEAMS]: { minBudget: 10 } });
    assert.equal(warnings.length, 4);
    assert.ok(warnings[0].includes('team battles'), warnings[0]);
  });

  test('the budget of the melee does not get lost to that of a team battle', () => {
    assert.deepEqual(migrateTweaks({ [TEAMS]: { defaultBudget: 150, meleeBudget: 90 } }, before).files, {
      [TEAMS]: { defaultBudget: 90 },
    });
  });
}
