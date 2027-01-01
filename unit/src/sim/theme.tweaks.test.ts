// Arenas by tweaks from before a migration (src/sim/theme.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePatch } from '../../../src/config/merge-patch.ts';
import { migrateTweaks } from '../../../src/config/migrations.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import { rollTheme } from '../../../src/sim/theme.ts';
import { fsRead } from '../config/tweaks.set-up.ts';

test('migration 7: a player who switched variety off still gets their old fixed body every match', () => {
  const shipped = fsRead('config/game.json') as GameConfig;
  const mine = { centralBody: { kind: 'star', mass: 10000000, clouds: null }, variety: { enabled: false } };
  const game = mergePatch(
    shipped,
    migrateTweaks({ 'config/game.json': mine }, 6).files['config/game.json'],
  ) as GameConfig;
  for (const seed of [1, 2, 3]) {
    const b = rollTheme(game, seed).centralBody;
    assert.deepEqual(
      {
        name: b.name,
        kind: b.kind,
        look: b.look,
        radius: b.radius,
        mass: b.mass,
        colors: b.colors,
        atmosphereColor: b.atmosphereColor,
        clouds: b.clouds,
        rotationSpeed: b.rotationSpeed,
      },
      {
        name: 'Kirby Prime',
        kind: 'star',
        look: 'terran',
        radius: 90,
        mass: 10000000,
        colors: ['#2b6fb3', '#3f8f5a', '#c9b27a', '#e8e8f0'],
        atmosphereColor: '#6ab8ff',
        clouds: 0.75,
        rotationSpeed: 6,
      },
    );
    assert.equal(rollTheme(game, seed).asteroidColor, '#8a8178');
  }
});
