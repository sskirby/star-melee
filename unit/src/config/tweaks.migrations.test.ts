// How saved tweaks are brought up to a newer config format (src/config/migrations.ts). What each shipped migration
// does: the other tweaks.<subject>.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, CONFIG_VERSION, migrateTweaks } from '../../../src/config/migrations.ts';
import { TEST_MIGRATIONS } from './tweaks.set-up.ts';
import { assertSays } from '../../support/says.ts';

test('CONFIG_VERSION counts the migrations', () => {
  assert.equal(CONFIG_VERSION, 1 + MIGRATIONS.length);
  for (const m of MIGRATIONS) assert.equal(typeof m.run, 'function', m.note);
});

/** Tweaks saved before TEST_MIGRATIONS. */
const versionOne = () => ({
  'config/game.json': { planet: { colours: ['#fff'] }, ai: { skill: 2 } },
  'config/ships/a.json': { turnRate: 200, energy: { overcharge: 3, max: 9 } },
  'config/ships/old.json': { crew: 5 },
});

test('migrations run in order from the saved version', () => {
  const r = migrateTweaks(versionOne(), 1, TEST_MIGRATIONS);
  assert.equal(r.version, 3);
  assert.ok(r.changed);
  assert.deepEqual(r.files, {
    'config/game.json': { planet: { colors: ['#fff'] } },
    'config/ai.json': { skill: 2 },
    'config/ships/a.json': { turnRate: 100, energy: { max: 9 } },
    'config/ships/new.json': { crew: 5 },
  });
});

test('migrations say what they dropped', () => {
  const { warnings } = migrateTweaks(versionOne(), 1, TEST_MIGRATIONS);
  assert.equal(warnings.length, 1);
  assertSays(warnings[0], 'energy.overcharge in config/ships/a.json: overcharge was removed');
});

test('migrations that came before the saved version do not run again', () => {
  assert.deepEqual(migrateTweaks({ 'config/ships/a.json': { turnRate: 50 } }, 2, TEST_MIGRATIONS).files, {
    'config/ships/a.json': { turnRate: 25 },
  });
});

test('tweaks of the current version pass straight through', () => {
  assert.equal(migrateTweaks(versionOne(), 3, TEST_MIGRATIONS).changed, false);
});

test('tweaks from a newer build are switched off, not overwritten', () => {
  const r = migrateTweaks({ 'config/game.json': { a: 1 } }, 9, TEST_MIGRATIONS);
  assert.ok(r.newer);
  assert.deepEqual(r.files, {});
  assert.ok(r.warnings[0].includes('newer version'), r.warnings[0]);
});

test('a migration that throws removes the tweaks with a warning', () => {
  const r = migrateTweaks({ x: 1 }, 1, [
    {
      note: 'broken',
      run: () => {
        throw new Error('boom');
      },
    },
  ]);
  assert.deepEqual(r.files, {});
  assert.ok(r.warnings[0].includes('broken: boom'), r.warnings[0]);
});
