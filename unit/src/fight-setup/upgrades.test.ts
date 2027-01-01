// What an upgrade makes of a ship's stats (src/fight-setup/upgrades.ts). What the parts that it builds in do in a fight: unit/src/sim/ship/gear.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { suits, withUpgrade } from '../../../src/fight-setup/upgrades.ts';
import type { Ability, ProjectileAbility } from '../../../src/config/types.ts';
import { near, readJson } from '../../support/helpers.ts';
import { firesUpTo } from '../ai/ai.set-up.ts';
import { byId } from '../sim/arena.ts';

const {
  gauntlet: { upgrades },
} = loadConfig(readJson);

test('swinging gun: the main gun costs less, but not the special', () => {
  const plain = byId('talon_interceptor'),
    ship = withUpgrade(plain, upgrades.find((u) => u.id === 'swing')!);
  near(ship.primary!.energyCost / plain.primary!.energyCost, 0.8, 1e-9, 'of the cost');
  assert.equal(ship.secondary!.energyCost, plain.secondary!.energyCost);
});

const reaching = (ship: string, by: number) => withUpgrade(byId(ship), { multiply: { primaryRange: by } });

test('longer main gun range: a beam reaches further', () => {
  const { primary } = reaching('fold_navigator', 1.5);
  assert.equal(primary!.type === 'beam' && primary!.range, 630);
});

test('longer main gun range: a beam that is held on reaches further', () => {
  const { primary } = reaching('concord_explorer', 2);
  assert.equal(primary!.type === 'channel' && primary!.range, 900);
});

test('longer main gun range: a shot flies for longer, at the same speed', () => {
  const plain = byId('singularity_frigate').primary!,
    { primary } = reaching('singularity_frigate', 1.5);
  assert.deepEqual(primary, { ...plain, lifetime: 1.5 });
});

test('longer main gun range: a disc turns back later, and has the time to come home', () => {
  const { primary } = reaching('grid_lightjet', 2);
  assert.ok(primary!.type === 'projectile');
  assert.equal(primary.returns!.after, 1.2);
  assert.equal(primary.lifetime, 8);
});

test('longer main gun range: knives strike from further off, with more time to get there, and circle for as long as before', () => {
  const { primary } = reaching('polite_disagreement', 2);
  assert.ok(primary!.type === 'projectile');
  assert.equal(primary.orbit!.strikeRange, 760);
  assert.equal(primary.orbit!.strikeTime, 5);
  assert.equal(primary.lifetime, 12);
});

test('longer main gun range: a shot that appears at the enemy does so from further off, with the same fuse', () => {
  const charge = byId('ragnarok_ark').secondary!,
    ship = { ...byId('ragnarok_ark'), primary: charge };
  assert.ok(charge.type === 'projectile' && charge.spawnAt === 'enemy');
  assert.deepEqual(withUpgrade(ship, { multiply: { primaryRange: 2 } }).primary, {
    ...charge,
    range: charge.range! * 2,
  });
});

test('longer main gun range: the special stays as it was', () => {
  assert.deepEqual(reaching('veiled_crescent', 2).secondary, byId('veiled_crescent').secondary);
});

const gun = byId('talon_interceptor').primary as ProjectileAbility;
const REACHES_NOWHERE: Record<string, Ability | undefined> = {
  'no main gun': undefined,
  'a ram': byId('basilica_dreadnought').secondary,
  'a light wall': byId('grid_lightjet').secondary,
  'a shot that flies for ever': { ...gun, lifetime: 0 },
  'a mine': { ...gun, speed: 0 },
};
for (const [what, primary] of Object.entries(REACHES_NOWHERE))
  test(`longer main gun range: not offered for ${what}`, () => {
    const barrel = upgrades.find((u) => u.id === 'barrel')!;
    assert.ok(!suits({ ...byId('talon_interceptor'), primary }, barrel));
  });

test('longer main gun range: two of them count together', () => {
  assert.equal(withUpgrade(reaching('kharr_raptor', 2), { multiply: { primaryRange: 1.5 } }).rangeGained, 3);
});

// (They need the energy for when the fight gets close: firing from further off, they win less.)
for (const id of ['kharr_raptor', 'dominion_wedge', 'hive_kraken', 'paradox_box'])
  test(`longer main gun range: the computer in a ${id} fires from no further`, () => {
    assert.equal(firesUpTo(reaching(id, 1.4)), firesUpTo(byId(id)));
  });

test('longer main gun range: the computer in a ship that gains by long shots fires from further', () => {
  assert.ok(firesUpTo(reaching('scrap_krusha', 1.4)) > firesUpTo(byId('scrap_krusha')));
});
