// Platforms in the fights of a campaign (src/campaign/campaign-fight.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import { fightTheme } from '../../../src/fight-setup/fight-setting.ts';
import { guardedFights } from './platforms.set-up.ts';
import { THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { game } = loaded;

test("fights for the Dominion's worlds that weaken the flagship have platforms on its side, and others have none", () => {
  let planets = 0;
  for (const { kind, platforms, w } of guardedFights()) {
    assert.equal(w.platforms.length, platforms ?? 0, kind.id);
    assert.ok(w.platforms.every((p) => p.side === THEIRS));
    if (platforms) {
      planets++;
      assert.equal(kind.look, 'planet');
    }
  }
  assert.equal(planets, 5);
});

test("a fight for one of the Dominion's planets is fought round a planet, unless there is a star or a black hole beside it", () => {
  let seen = 0;
  for (const { c, kind } of guardedFights()) {
    if (kind.look !== 'planet') continue;
    seen++;
    assert.equal(
      fightTheme(game, 'normal', c.fight!.seed, c.fight!.setting)!.centralBody!.kind ?? 'planet',
      c.setting.body ?? 'planet',
    );
  }
  assert.ok(seen);
});
