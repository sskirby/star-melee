// What an upgrade makes of a ship's stats (src/fight-setup/upgrades.ts). What the parts that it builds in do in a fight: unit/src/sim/gear.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { withUpgrade } from '../../../src/fight-setup/upgrades.ts';
import { readJson } from '../../support/helpers.ts';
import { byId } from '../sim/arena.ts';

const {
  gauntlet: { upgrades },
} = loadConfig(readJson);

test('swinging gun: the main gun costs less, but not the special', () => {
  const plain = byId('talon_interceptor'),
    ship = withUpgrade(plain, upgrades.find((u) => u.id === 'swing')!);
  assert.ok(Math.abs(ship.primary!.energyCost / plain.primary!.energyCost - 0.8) < 1e-9);
  assert.equal(ship.secondary!.energyCost, plain.secondary!.energyCost);
});
