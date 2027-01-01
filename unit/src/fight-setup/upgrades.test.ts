// What an upgrade makes of a ship's stats (src/fight-setup/upgrades.ts). What the parts that it builds in do in a fight: unit/src/sim/gear.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { suits, withUpgrade } from '../../../src/fight-setup/upgrades.ts';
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

const reaching = (ship: string, by: number) => withUpgrade(byId(ship), { multiply: { primaryRange: by } });

test('longer main gun range: a beam reaches further', () => {
  const { primary } = reaching('fold_navigator', 1.5);
  assert.equal(primary!.type === 'beam' && primary!.range, 630);
});

test('longer main gun range: a shot flies for longer, at the same speed', () => {
  const plain = byId('singularity_frigate').primary!,
    { primary } = reaching('singularity_frigate', 1.5);
  assert.deepEqual(primary, { ...plain, lifetime: 1.5 });
});

test('longer main gun range: a disc turns back later', () => {
  const { primary } = reaching('grid_lightjet', 2);
  assert.equal(primary!.type === 'projectile' && primary!.returns!.after, 1.2);
});

test('longer main gun range: knives strike from further off, and circle for as long as before', () => {
  const { primary } = reaching('polite_disagreement', 2);
  assert.ok(primary!.type === 'projectile');
  assert.equal(primary.orbit!.strikeRange, 760);
  assert.equal(primary.lifetime, 12);
});

test('longer main gun range: the special stays as it was', () => {
  assert.deepEqual(reaching('veiled_crescent', 2).secondary, byId('veiled_crescent').secondary);
});

test('longer main gun range: no use to a ship whose main gun reaches nowhere', () => {
  const barrel = upgrades.find((u) => u.id === 'barrel')!,
    ship = byId('fold_navigator');
  assert.ok(suits(ship, barrel));
  assert.ok(!suits({ ...ship, primary: byId('basilica_dreadnought').secondary }, barrel));
  assert.ok(!suits({ ...ship, primary: undefined }, barrel));
});
