// Platforms in the battles of a campaign (src/campaign/campaign-battle.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';
import { guardedBattles } from './platforms.set-up.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;

test("battles for the Dominion's worlds that weaken the flagship have platforms on its side, and others have none", () => {
  let planets = 0;
  for (const { kind, platforms, w } of guardedBattles()) {
    assert.equal(w.platforms.length, platforms ?? 0, kind.id);
    assert.ok(w.platforms.every((p) => p.side === 1));
    if (platforms) {
      planets++;
      assert.equal(kind.look, 'planet');
    }
  }
  assert.equal(planets, 5);
});

test("a battle for one of the Dominion's planets is fought round a planet, unless there is a star or a black hole beside it", () => {
  let seen = 0;
  for (const { c, kind } of guardedBattles()) {
    if (kind.look !== 'planet') continue;
    seen++;
    assert.equal(
      battleTheme(game, 'normal', c.battle!.seed, c.battle!.setting)!.centralBody!.kind ?? 'planet',
      c.setting.body ?? 'planet',
    );
  }
  assert.ok(seen);
});
