// Arenas by tweaks from before a migration (src/sim/world/theme.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePatch } from '../../../../src/config/merge-patch.ts';
import { migrateTweaks } from '../../../../src/config/migrations.ts';
import type { GameConfig } from '../../../../src/config/types.ts';
import { rollTheme } from '../../../../src/sim/world/theme.ts';
import { fsRead } from '../../config/tweaks.set-up.ts';

/** game.json with the tweaks of a player from before migration 7 who set their own central body and switched variety off. */
function tweakedBeforeMigration7(): GameConfig {
  const shipped = fsRead('config/game.json') as GameConfig;
  const mine = { centralBody: { kind: 'star', mass: 10000000, clouds: null }, variety: { enabled: false } };
  return mergePatch(shipped, migrateTweaks({ 'config/game.json': mine }, 6).files['config/game.json']) as GameConfig;
}
/** A theme's central body but for what is rolled of it (its size and type). */
const bodyOf = ({ centralBody: b }: ReturnType<typeof rollTheme>) => ({
  name: b.name,
  kind: b.kind,
  look: b.look,
  radius: b.radius,
  mass: b.mass,
  colors: b.colors,
  atmosphereColor: b.atmosphereColor,
  clouds: b.clouds,
  rotationSpeed: b.rotationSpeed,
});

test('migration 7: a player who switched variety off still gets their old fixed body every match', () => {
  const game = tweakedBeforeMigration7();
  for (const seed of [1, 2, 3]) {
    assert.deepEqual(bodyOf(rollTheme(game, seed)), {
      name: 'Kirby Prime',
      kind: 'star',
      look: 'terran',
      radius: 90,
      mass: 10000000,
      colors: ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'],
      atmosphereColor: '#6ab8ff',
      clouds: 0.75,
      rotationSpeed: 6,
    });
    assert.equal(rollTheme(game, seed).asteroidColor, '#8a8178');
  }
});
