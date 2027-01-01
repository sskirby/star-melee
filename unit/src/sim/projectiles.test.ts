// Projectile weapons: charge shots, missiles, bombs, discs, piercing shots,
// point defense and the shots that appear somewhere else.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { ships, still, weightless, byId, duel, run, hold, withAbility, seated } from './arena.ts';
import { damageShip } from '../../../src/sim/damage.ts';
import { subvertShot } from '../../../src/sim/abilities.ts';
import { applyStatus } from '../../../src/sim/ships.ts';
import { World } from '../../../src/sim/sim.ts';
import type { Ship, SimEvent } from '../../../src/sim/sim.ts';
import type { Asteroid, Projectile } from '../../../src/sim/entities.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import type { Ability, Input, ProjectileAbility, ShipConfig, Slot } from '../../../src/config/types.ts';
import { courseOf, speedOf } from '../../../src/sim/motion.ts';
import { goesAllRound } from '../../../src/config/abilities/projectile.ts';
import { shootDown, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { degrees, normAngle, radians, toDegrees, toRadians, fromDegrees } from '../../../src/maths/angles.ts';

/** A Veiled Crescent, weightless, with an enemy 250 ahead, holding its key down for as long as `holds` says. */
const lance = (options: Parameters<typeof duel>[2] = {}) => {
  const { w, s, t } = duel('veiled_crescent', 'iron_swarm', { rules: weightless, ...options });
  const ab = ability(s.cfg, 'primary', 'beam');
  const holds = (seconds: number, keys: Partial<Input> = {}) => run(w, seconds, [{ primary: true, ...keys }]);
  return { w, s, t, ab, holds, lances: () => w.events.filter((e) => e.type === 'beam').length };
};

/** A lance that has been held well past its charge, with the energy it had as it was charged. */
const chargedAndHeld = () => {
  const one = lance(),
    { w, s, ab, holds } = one;
  holds(ab.chargeTime + 2 * w.dt);
  const { energy } = s;
  holds(3);
  return { ...one, energy };
};
/** The same, then let go with a rock between it and the enemy. */
const letGoAtRock = () => {
  const one = chargedAndHeld(),
    { w, s } = one;
  const rock = w.spawnAsteroid({ x: 125, y: s.y, vx: 0, vy: 0, r: 15 }),
    { hp } = rock;
  w.step([{}]);
  return { ...one, rock, hp };
};

test('a lance takes half a second to charge, and then waits for as long as its key is held', () => {
  const { s, t, ab, lances } = chargedAndHeld();
  assert.equal(ab.chargeTime, 0.5);
  assert.deepEqual([s.charging?.t, lances(), t.crew], [0, 0, t.cfg.crew]);
});

test('holding a charged lance costs nothing more', () => {
  const { s, energy } = chargedAndHeld();
  assert.ok(
    s.energy >= Math.min(s.cfg.energy.max, energy + 2 * s.cfg.energy.regenPerSecond),
    `${s.energy} of ${energy}`,
  );
});

test('a charged lance fires once when its key is let go', () => {
  const { w, s, lances } = letGoAtRock();
  assert.deepEqual([s.charging, lances()], [null, 1]);
  run(w, 1);
  assert.equal(lances(), 1);
});

test('a lance fires through everything in its way', () => {
  const { t, rock, hp } = letGoAtRock();
  assert.ok(t.crew < t.cfg.crew && rock.hp < hp, 'both hit');
});

test('a lance let go before it is charged comes to nothing', () => {
  const steps = (n: number) => {
    const { w, s, ab, lances } = lance();
    s.energy = ab.energyCost;
    for (let i = 0; i < n; i++) w.step([{ primary: true }]);
    assert.ok(s.charging);
    w.step([{}]);
    assert.equal(s.charging, null);
    return lances();
  };
  // (The first step presses the key, and each one after it charges.)
  const { w, ab } = lance(),
    whole = Math.ceil(ab.chargeTime / w.dt);
  assert.deepEqual([steps(1), steps(whole), steps(whole + 1)], [0, 0, 1]);
});

/** A lance with this much energy, and none coming in. */
const lanceWith = (energy: number, options: Parameters<typeof duel>[2] = {}) => {
  const one = lance(options);
  one.s.cfg = { ...one.s.cfg, energy: { ...one.s.cfg.energy, regenPerSecond: 0 } };
  one.s.energy = energy;
  return one;
};

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a}, not ${b}`);

test('a lance takes its energy evenly over the charge, and none once it is charged', () => {
  const { w, s, ab, holds, lances } = lanceWith(30),
    used = () => 30 - s.energy;
  holds(w.dt);
  near(used(), 0);
  for (const share of [0.25, 0.5, 0.75, 1]) {
    for (let i = 0; i < 15; i++) w.step([{ primary: true }]);
    near(used(), ab.energyCost * share);
  }
  holds(1);
  near(used(), ab.energyCost);
  w.step([{}]);
  assert.equal(lances(), 1);
  near(used(), ab.energyCost);
});

test('a short press of a lance stops a shot for a little energy, though it could not pay for the beam', () => {
  const { w, s, t, ab, holds } = lanceWith(6);
  w.useAbility(t, 'primary');
  const [shot] = w.projectiles;
  Object.assign(shot, { x: s.x + s.r * 1.1, y: s.y + 14 /* from a gun on a wing */, vx: 0, vy: 0 });
  holds(0.05);
  w.step([{}]);
  assert.deepEqual([shot.alive, s.crew, s.charging], [false, s.cfg.crew, null]);
  assert.ok(s.energy > 6 - ab.energyCost * 0.12 - ab.glowCost * shot.damage, `${s.energy} left`);
});

/** A lance whose charge ran the battery dry part-way, its key still held. */
const ranDry = () => {
  const one = lanceWith(ability(byId('veiled_crescent'), 'primary', 'beam').energyCost / 2);
  one.holds(one.ab.chargeTime * 0.6);
  return one;
};

test('a charge that runs the battery dry is lost, and that is said once', () => {
  const { w, s } = ranDry();
  assert.equal(s.charging, null);
  assert.equal(w.events.filter((e) => e.type === 'refused').length, 1);
});

test('a key still held after a lost charge starts no other with less than all its energy', () => {
  const { s, ab, holds } = ranDry();
  s.energy = ab.energyCost - 1;
  holds(0.3);
  assert.equal(s.charging, null);
});

test('a key still held starts another charge once there is energy for all of it', () => {
  const { w, s, ab, holds, lances } = ranDry();
  s.energy = ab.energyCost - 1;
  holds(0.3);
  s.energy = ab.energyCost;
  holds(ab.chargeTime + 2 * w.dt);
  assert.equal(s.charging!.t, 0);
  w.step([{}]);
  assert.equal(lances(), 1);
});

test('after a lost charge, a new press starts one with less than all its energy', () => {
  const { w, s, ab, holds } = ranDry();
  run(w, 0.2);
  s.energy = ab.energyCost / 2;
  holds(0.2);
  assert.ok(s.charging);
});

test('a lance that pours in the whole battery does so as its key goes down', () => {
  const { s, w, holds } = lanceWith(30, {
    aCfg: withAbility('veiled_crescent', 'primary', { scalesWithEnergy: true }),
  });
  holds(w.dt);
  assert.equal(s.energy, 0);
  holds(1);
  assert.equal(s.charging?.t, 0);
});

test('a ship holding a charged lance can use its other ability, and still fires', () => {
  const { w, s, holds, lances } = lance();
  s.vx = 100;
  holds(0.6);
  holds(w.dt, { secondary: true });
  assert.ok(s.buff && s.charging);
  assert.equal(s.vx, 0, 'it stopped dead');
  w.step([{}]);
  assert.equal(lances(), 1);
  // Another beam has to wait: a ship charges one at a time.
  const two = lance({
    aCfg: {
      ...byId('veiled_crescent'),
      energy: { max: 99, regenPerSecond: 0 },
      secondary: byId('dawnstar_battleship').secondary,
    },
  });
  two.holds(0.6);
  two.holds(0.1, { secondary: true });
  assert.equal(two.s.charging?.slot, 'primary');
});

test('a cloaked ship stays hidden while it charges a lance, and hits harder on letting go', () => {
  const { firstShotMultiplier } = Object.values(byId('kharr_raptor')).find((a) => a?.type === 'cloak');
  const damage = (cloak: number) => {
    const { w, s, t, holds } = lance({
      aCfg: { ...byId('veiled_crescent'), secondary: { ...byId('kharr_raptor').secondary!, energyCost: 0 } },
    });
    s.cloak = cloak;
    holds(0.6);
    assert.equal(s.cloak > 0, cloak > 0);
    w.step([{}]);
    assert.equal(s.cloak, 0);
    return t.cfg.crew - t.crew;
  };
  assert.equal(damage(5), Math.min(byId('iron_swarm').crew, Math.round(damage(0) * firstShotMultiplier)));
});

/** A lance not yet held, and a way to count what its glow leaves of shots and drones put down near its nose. */
const glowing = () => {
  const { w, s, t, holds } = lance({ bCfg: byId('dominion_wedge') });
  const bolt = ability(byId('starwing_brawler'), 'primary', 'projectile'),
    missile = ability(byId('stasis_warden'), 'primary', 'projectile'),
    decoy = {
      ...ability(byId('ravager_hulk'), 'secondary', 'summon'),
      drone: 'decoy' as const,
      count: 1,
      crewFromShip: false,
    };
  const { glowRadius } = ability(s.cfg, 'primary', 'beam');
  const nose = s.x + s.r * 1.1;
  /** How many shots and drones are left of these, put down level with the glow's middle and this far beside it: a bolt, a missile and a drone. */
  const leaves = (aside: number, owner: Ship, keys: Partial<Input>) => {
    w.projectiles = [];
    w.drones = [];
    s.energy = s.cfg.energy.max;
    const at = { x: nose, y: s.y + aside };
    for (const ab of [bolt, missile])
      spawnProjectile(w, owner, { ...at, angle: radians(0), speed: 0, vx: 0, vy: 0, ab, ability: ab }).homing = null;
    const { cfg } = owner;
    Object.assign(owner, { cfg: { ...cfg, secondary: decoy }, energy: 99, cd: { primary: 0, secondary: 0 } });
    assert.ok(w.useAbility(owner, 'secondary'));
    Object.assign(owner, { cfg });
    Object.assign(w.drones[0], at, { vx: 0, vy: 0 });
    w.step([keys]);
    return [w.projectiles.length, w.drones.length];
  };
  return { w, s, t, holds, glowRadius, leaves };
};
/** The same, held until the lance is charged. */
const glowingCharged = () => {
  const one = glowing();
  one.holds(0.6);
  return one;
};
const held = { primary: true };

test('a lance has no glow before its key is held', () => {
  const { t, glowRadius, leaves } = glowing();
  assert.deepEqual(leaves(glowRadius, t, {}), [2, 1]);
});

test('the glow of a lance starts small', () => {
  const { w, t, glowRadius, leaves } = glowing();
  w.step([held]);
  assert.equal(leaves(glowRadius, t, held)[0], 2);
});

test('the glow of a charged lance destroys the enemy shots, missiles and drones that touch it', () => {
  const { t, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius, t, held), [0, 0]);
});

test('the glow of a lance leaves alone a drone that has latched on to the hull', () => {
  const { w, s, t, glowRadius, leaves } = glowingCharged();
  leaves(glowRadius * 6, t, held);
  Object.assign(w.drones[0], { type: 'leech', attached: s, offX: s.r * 1.1, offY: 0, drain: 99 });
  w.step([held]);
  assert.equal(w.drones.length, 1);
});

test('the glow of a lance leaves alone what is out of its reach', () => {
  const { t, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius * 6, t, held), [2, 1]);
});

test("the glow of a lance leaves alone its own ship's shots and drones", () => {
  const { s, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius, s, held), [2, 1]);
});

test('the glow of a lance lasts for as long as its key is held', () => {
  const { t, holds, glowRadius, leaves } = glowingCharged();
  holds(5);
  assert.deepEqual(leaves(glowRadius, t, held), [0, 0]);
});

test('the glow of a lance is gone once its key is let go', () => {
  const { t, holds, glowRadius, leaves } = glowingCharged();
  holds(5);
  leaves(glowRadius, t, {});
  assert.deepEqual(leaves(glowRadius, t, {}), [2, 1]);
});

/** A charged lance, and what stopping some shots of these abilities with this much energy takes, and how many are left of them. */
const blocking = (options: Parameters<typeof duel>[2] = {}) => {
  const { w, s, t, ab, holds } = lance(options),
    regen = s.cfg.energy.regenPerSecond * w.dt;
  holds(0.6);
  /** Just clear of the hull. */
  const inGlow = { x: s.x + s.r * 1.1 + 20, y: s.y, vx: 0, vy: 0 };
  /** The energy that a step with this much of it takes. */
  const taken = (energy: number) => {
    s.energy = energy;
    w.step([{ primary: true }]);
    assert.ok(s.charging, 'the lance stays charged');
    return Math.round((energy + regen - s.energy) * 1e6) / 1e6;
  };
  const stopping = (energy: number, shots: ProjectileAbility[], mult = 1) => {
    w.projectiles = [];
    for (const shot of shots)
      spawnProjectile(w, t, { ...inGlow, angle: radians(0), speed: 0, ab: shot, ability: shot, mult }).homing = null;
    return { took: taken(energy), left: w.projectiles.length };
  };
  return { w, s, t, ab, inGlow, taken, stopping };
};
const shotOf = (ship: string, slot: Slot = 'primary') => ability(byId(ship), slot, 'projectile');

const bolt = shotOf('starwing_brawler'),
  missile = shotOf('stasis_warden'),
  acid = shotOf('hex_bloom');

test('the shots that the glow is tried on do the damage that its prices count on', () => {
  assert.equal(ability(byId('veiled_crescent'), 'primary', 'beam').glowCost, 2);
  assert.deepEqual(
    [bolt.damage, missile.damage, acid.damage, acid.corrode],
    [2, 3, 1, { ...acid.corrode, damage: 1, ticks: 2 }],
  );
});

/** What the glow is given, with how much energy, and what it takes and leaves. */
const BLOCKED: [string, number, ProjectileAbility[], { took: number; left: number }, number?][] = [
  ['takes energy for each crew a bolt would cost', 20, [bolt], { took: 4, left: 0 }],
  ['pays for a bolt and a missile together', 20, [bolt, missile], { took: 10, left: 0 }],
  ['pays for the corrosion of a shot too', 20, [acid], { took: 6, left: 0 }],
  ['pays more for corrosion that is stronger', 20, [acid], { took: 12, left: 0 }, 2],
  ['pays by whole crew', 20, [bolt], { took: 4, left: 0 }, 1.2],
  ["lets through a shot it can't pay for", 3, [bolt], { took: 0, left: 1 }],
  ['stops the smaller of two shots when it can pay for that one only', 5, [missile, bolt], { took: 4, left: 1 }],
  ['counts a shot without damage as one crew', 20, [{ ...bolt, damage: 0 }], { took: 2, left: 0 }],
  ['pays for one of the hits that a tough shot takes', 20, [{ ...bolt, hitPoints: 2 }], { took: 4, left: 1 }],
  [
    'pays nothing for a nova bomb, which goes off all the same',
    20,
    [shotOf('nova_ascendant', 'secondary')],
    { took: 0, left: 0 },
  ],
  ['pays nothing for a flak shell, which goes off all the same', 20, [shotOf('bastion_carrier')], { took: 0, left: 0 }],
];
for (const [what, energy, shots, expected, mult] of BLOCKED) {
  test(`the glow of a lance ${what}`, () => assert.deepEqual(blocking().stopping(energy, shots, mult), expected));
}

test('the energy that the glow of a lance takes is counted as used', () => {
  const { w, s, stopping } = blocking();
  const used = w.energyUsed[s.player] ?? 0;
  stopping(20, [bolt]);
  assert.equal(Math.round((w.energyUsed[s.player] ?? 0) - used), 4);
});

test('the glow of a lance takes nothing behind a shield, where it saves no crew', () => {
  const { s, stopping } = blocking();
  s.shield = 9;
  assert.deepEqual(stopping(20, [bolt]), { took: 0, left: 0 });
});

test("the glow of a lance pays for a drone by its crew, or a swarmer's damage, and lets through one it can't pay for", () => {
  const stopping = (energy: number, drone: 'boarder' | 'swarmer') => {
    const { w, t, inGlow, taken } = blocking({
      bCfg: withAbility('ravager_hulk', 'secondary', { drone, count: 1, crewFromShip: false, droneCrew: 3, damage: 2 }),
    });
    t.energy = 99;
    assert.ok(w.useAbility(t, 'secondary'));
    const [d] = w.drones;
    Object.assign(d, inGlow);
    return { took: taken(energy), alive: d.alive };
  };
  assert.deepEqual(stopping(20, 'boarder'), { took: 6, alive: false });
  assert.deepEqual(stopping(20, 'swarmer'), { took: 4, alive: false });
  assert.deepEqual(stopping(5, 'boarder'), { took: 0, alive: true });
});

test('two glows of different sides that touch the same shot or drone both pay for it, and it is destroyed once', () => {
  const w = new World(
      weightless,
      seated(['veiled_crescent', 'veiled_crescent', 'starwing_brawler'].map(byId), { sides: [0, 1, 2] }),
      { seed: 2 },
    ),
    [a, b, foe] = w.ships;
  Object.assign(a, { x: -60, y: 900, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(b, { x: 60, y: 900, vx: 0, vy: 0, angle: toRadians(degrees(180)) });
  Object.assign(foe, { x: 0, y: -900 });
  const held = [{ primary: true }, { primary: true }];
  run(w, 0.6, held);
  a.energy = b.energy = 20;
  const bolt = shotOf('starwing_brawler');
  spawnProjectile(w, foe, { x: 0, y: 900, angle: radians(0), speed: 0, vx: 0, vy: 0, ab: bolt, ability: bolt });
  w.step(held);
  assert.deepEqual([w.projectiles.length, a.energy], [0, b.energy]);
  assert.ok(a.energy < 17);
  assert.ok(
    w.useAbility(
      Object.assign(foe, {
        cfg: withAbility('ravager_hulk', 'secondary', { count: 1, crewFromShip: false }),
        energy: 99,
      }),
      'secondary',
    ),
  );
  Object.assign(w.drones[0], { x: 0, y: 900, vx: 0, vy: 0 });
  a.energy = b.energy = 20;
  w.drainEvents();
  w.step(held);
  assert.deepEqual(
    [w.drones.length, a.energy, w.events.filter((e) => e.type === 'explosion').length],
    [0, b.energy, 1],
  );
});

test('a shot stopped in the middle of the charge can use up what the rest of it needs, and the charge is lost', () => {
  const chargedFrom = (energy: number, bolts: number) => {
    const { w, s, t, holds } = lanceWith(energy),
      bolt = shotOf('starwing_brawler');
    holds(0.25);
    for (let i = 0; i < bolts; i++)
      spawnProjectile(w, t, {
        x: s.x + s.r * 1.1 + 20,
        y: s.y,
        angle: radians(0),
        speed: 0,
        vx: 0,
        vy: 0,
        ab: bolt,
        ability: bolt,
      });
    holds(0.4);
    return !!s.charging;
  };
  assert.deepEqual([chargedFrom(20, 0), chargedFrom(20, 2), chargedFrom(23, 1)], [true, false, true]);
});

test('the glow of a lance spares what an ally launched, reaches across the edge of the arena, and sets bombs off', () => {
  const w = new World(
      weightless,
      seated(['veiled_crescent', 'nova_ascendant', 'iron_swarm'].map(byId), { sides: [0, 0, 1] }),
      { seed: 2 },
    ),
    [s, ally, foe] = w.ships;
  const edge = weightless.arena.width / 2,
    bolt = ability(byId('starwing_brawler'), 'primary', 'projectile'),
    nova = ability(byId('nova_ascendant'), 'secondary', 'projectile');
  Object.assign(s, { x: edge - 45, y: 900, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(ally, { x: 0, y: -900 });
  Object.assign(foe, { x: 300, y: -900 });
  run(w, 0.6, [{ primary: true }]);
  const put = (owner: Ship, ab: typeof bolt) => {
    w.projectiles = [];
    w.drainEvents();
    s.crew = s.crewMax;
    spawnProjectile(w, owner, { x: -edge + 10, y: 900, angle: radians(0), speed: 0, vx: 0, vy: 0, ab, ability: ab });
    w.step([{ primary: true }]);
    return { left: w.projectiles.length, hurt: s.crewMax - s.crew };
  };
  assert.deepEqual(put(ally, bolt), { left: 1, hurt: 0 });
  assert.deepEqual(put(foe, bolt), { left: 0, hurt: 0 });
  assert.deepEqual(put(foe, nova), { left: 0, hurt: nova.explode!.damage });
});

test('the glow of a lance kills a drone before it can latch on or blow itself up on the hull', () => {
  for (const drone of ['boarder', 'swarmer'] as const) {
    const after = (primary: boolean) => {
      const { w, s, t } = lance({
        bCfg: withAbility('ravager_hulk', 'secondary', { drone, count: 1, crewFromShip: false, damage: 3 }),
      });
      run(w, 0.6, [{ primary }]);
      t.energy = 99;
      assert.ok(w.useAbility(t, 'secondary'));
      Object.assign(w.drones[0], { x: s.x + s.r, y: s.y, vx: 0, vy: 0 });
      w.drainEvents();
      w.step([{ primary }]);
      return [w.events.some((e) => e.type === 'board'), s.crew < s.cfg.crew];
    };
    assert.deepEqual(after(true), [false, false], drone);
    assert.notDeepEqual(after(false), [false, false], `${drone}, without a glow`);
  }
});

test('a lance does the damage of the moment it is let go: a boost that has run out by then no longer counts', () => {
  const kind = weightless.powerUps.kinds.find((k) => k.damageMultiplier)!;
  const damage = (atPress: boolean, atRelease: boolean) => {
    const { w, s, t, holds } = lance({ bCfg: byId('dominion_wedge') });
    const boost = (on: boolean) => {
      s.boost = on ? { what: kind, t: 9, duration: 9 } : null;
    };
    boost(atPress);
    holds(0.6);
    boost(atRelease);
    w.step([{}]);
    return t.cfg.crew - t.crew;
  };
  const plain = damage(false, false);
  assert.deepEqual([damage(true, false), damage(false, true)], [plain, Math.round(plain * kind.damageMultiplier!)]);
});

test('a held lance stops shots at the nose, not from the side', () => {
  const hurt = (from: number, primary: boolean) => {
    const { w, s, t, holds } = lance();
    t.y += 900;
    s.cfg = { ...s.cfg, turnRate: degrees(0) };
    if (primary) holds(0.6);
    const ab = ability(byId('starwing_brawler'), 'primary', 'projectile');
    spawnProjectile(w, t, {
      ...w.arena.pointFrom(s, toRadians(degrees(from)), 150),
      angle: toRadians(degrees(from + 180)),
      ab,
      ability: ab,
      vx: 0,
      vy: 0,
    });
    run(w, 0.6, [{ primary }]);
    assert.equal(w.projectiles.length, 0);
    return s.crew < s.cfg.crew;
  };
  assert.deepEqual([hurt(0, true), hurt(0, false), hurt(90, true)], [false, true, true]);
});

test('a beam that charges by itself goes off when its time is up, key held or not', () => {
  for (const primary of [true, false]) {
    const { w, s, lances } = lance({ aCfg: withAbility('veiled_crescent', 'primary', { firesOnRelease: false }) });
    w.step([{ primary: true }]);
    s.energy = 0;
    run(w, 0.6, [{ primary }]);
    assert.equal(lances(), 1);
  }
});

test('broadsides fire out of both flanks', () => {
  const { w, s } = duel('basilica_dreadnought', 'iron_swarm');
  w.step([{ primary: true }]);
  const shots = w.projectiles.filter((p) => p.owner === s);
  assert.equal(shots.length, 6);
  assert.equal(shots.filter((p) => p.vy - s.vy > 100).length, 3);
  assert.equal(shots.filter((p) => p.vy - s.vy < -100).length, 3);
});

test('the gauss flayer drains energy as well as crew', () => {
  const { w, s, t } = duel('tomb_scythe', 'zealot_lantern');
  w.step([{ primary: true }]);
  assert.ok(t.crew < t.cfg.crew);
  assert.ok(t.energy <= t.cfg.energy.max - (ability(s.cfg, 'primary', 'beam').energyDrain ?? 0) + 0.1);
});

/** One press of the PDCs, followed until all its bullets are out: those from the nose and from the tail. */
const pdcBurst = () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  const ab = ability(s.cfg, 'primary', 'projectile');
  const shots = new Map<number, { way: number; ahead: number; step: number }>(),
    before = s.energy;
  for (let i = 0; i < 0.55 / w.dt; i++) {
    w.step([{ primary: i === 0 }]);
    for (const p of w.projectiles)
      if (p.owner === s && !shots.has(p.id))
        shots.set(p.id, {
          way: Math.round(toDegrees(courseOf(p)) + 360) % 360,
          ahead: p.x - s.x - p.vx * p.age,
          step: i,
        });
  }
  const nose = [...shots.values()].filter((p) => p.ahead > 0),
    tail = [...shots.values()].filter((p) => p.ahead < 0);
  return { w, s, ab, nose, tail, before };
};

test('one press of the PDCs fires 8 bullets from the nose, each 20 degrees further round than the last', () => {
  assert.deepEqual(
    pdcBurst().nose.map((p) => p.way),
    [0, 20, 40, 60, 80, 100, 120, 140],
  );
});

test('one press of the PDCs fires 8 bullets from the tail, each 20 degrees further round than the last', () => {
  assert.deepEqual(
    pdcBurst().tail.map((p) => p.way),
    [180, 200, 220, 240, 260, 280, 300, 320],
  );
});

test('both PDC cannons fire together, one bullet after another', () => {
  const { ab, nose, tail } = pdcBurst();
  assert.deepEqual(
    nose.map((p) => p.step),
    tail.map((p) => p.step),
  );
  assert.equal(new Set(nose.map((p) => p.step)).size, ab.salvo!.count);
});

test('a whole burst of the PDCs is paid for once', () => {
  const { s, ab, before } = pdcBurst();
  assert.ok(s.energy > before - ab.energyCost, `${s.energy} of ${before}`);
});

test('the next press of the PDCs starts from the nose and the tail again', () => {
  const { w, s } = pdcBurst();
  run(w, 0.5);
  w.step([{ primary: true }]);
  assert.deepEqual(
    w.projectiles.filter((p) => p.owner === s).map((p) => Math.round(toDegrees(courseOf(p)) + 360) % 360),
    [0, 180],
  );
});

test('guns that swivel across their own ship spare it, even flying so fast that a bullet hardly gets away', () => {
  const { w, s, t } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  s.y = t.y = 900;
  t.y = -900;
  s.vx = 880;
  s.angle = radians(Math.PI / 2);
  w.step([{ primary: true }]);
  run(w, 1);
  assert.equal(s.crew, s.cfg.crew);
});

const swivels = (count: number, turn: number) => ({ count, interval: 0.06, turn });
/** Changes to the PDCs, and whether the gun then goes all round. */
const ROUND: [string, object, boolean][] = [
  ['the PDCs as they are', {}, true],
  ['a fan all the way round', { salvo: null, sides: null, spread: 360 }, true],
  ['one gun that swivels all the way round', { sides: null, salvo: swivels(18, -20) }, true],
  ['guns ahead and astern that do not swivel', { salvo: null }, false],
  ['a salvo of no bullets, which never gets to swivel', { salvo: swivels(0, 90) }, false],
  ['a salvo of one bullet, which never gets to swivel', { salvo: swivels(1, 90) }, false],
  ['one arm that leaves a wide gap', { sides: null }, false],
  ['two arms on the same side', { sides: [0, 10] }, false],
  ['one gun that swivels round to where it was', { sides: null, salvo: swivels(8, 360) }, false],
];
for (const [what, patch, round] of ROUND) {
  test(`${what}: ${round ? 'goes' : 'does not go'} all round`, () => {
    assert.equal(goesAllRound({ ...ability(byId('torch_corvette'), 'primary', 'projectile'), ...patch }), round);
  });
}

test('swivelling guns turn along with the ship, and to the right with a negative turn', () => {
  const aCfg = withAbility('torch_corvette', 'primary', {
    sides: null,
    salvo: { count: 3, interval: 0.05, turn: -30 },
  });
  const { w, s } = duel('torch_corvette', 'iron_swarm', { aCfg, rules: weightless });
  s.angle = radians(Math.PI / 2);
  run(w, 0.2, [{ primary: true }]);
  assert.deepEqual(
    w.projectiles.map((p) => Math.round(toDegrees(courseOf(p)))),
    [90, 60, 30],
  );
});

test('the keel railgun kicks the ship backwards', () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  w.step([{ secondary: true }]);
  const ab = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(s.vy < (-0.9 * (ab.mass * ab.speed)) / s.mass, `vy ${s.vy}`);
});

test('the keel railgun reaches an enemy nearly half the arena away', () => {
  const { w, s, t } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  s.y = t.y = 900; // clear of the central body
  t.x = 2300;
  w.step([{ secondary: true }]);
  hold(w, 3, [{}], s, t);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'secondary', 'projectile').damage);
});

test('a railgun slug that flies all the way round the arena spares the ship that fired it', () => {
  const forEver = withAbility('torch_corvette', 'secondary', { lifetime: 0 });
  for (const [angle, aCfg] of [
    [Math.PI / 2, byId('torch_corvette')],
    [-Math.PI / 2, byId('torch_corvette')],
    [Math.PI / 2, forEver],
  ] as const) {
    const { w, s, t } = duel('torch_corvette', 'iron_swarm', { aCfg, rules: weightless });
    s.x = 1200;
    s.y = -300;
    s.angle = radians(angle);
    t.x = -1200;
    w.step([{ secondary: true }]);
    const slug = w.projectiles[0];
    let past = false; // has it been where the ship is, from behind?
    for (let i = 0; i < 3 / w.dt; i++) {
      w.step([{}]);
      past ||= slug.age > 2 && w.arena.distance(slug, s) < s.r;
    }
    assert.ok(past, 'it came round');
    assert.equal(s.crew, s.cfg.crew);
  }
});

test('the wave cannon pours in the whole battery and hits harder and wider for it', () => {
  const hit = (energy: number) => {
    const { w, s, t } = duel('dawnstar_battleship', 'dominion_wedge');
    let width = 0;
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'beam') width = e.width;
    };
    t.x = 400;
    s.energy = energy;
    w.step([{ secondary: true }]);
    assert.equal(s.energy < 1, true);
    for (let i = 0; i < ability(s.cfg, 'secondary', 'beam').chargeTime / w.dt + 2; i++) {
      t.x = 400;
      t.y = s.y;
      w.step([{}]);
    }
    return { lost: t.cfg.crew - t.crew, width };
  };
  const low = hit(10),
    full = hit(40);
  assert.equal(low.lost, 4);
  assert.equal(full.lost, 16);
  assert.ok(Math.abs(full.width / low.width - 2) < 0.01, 'four times the energy, twice the width');
});

/** A transporter charge just sent at an enemy that drifts along. */
const transported = () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = 600;
  t.vx = 30;
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  return { w, t, ab, bomb: w.projectiles[0] };
};

test('a transporter charge appears beside the enemy and drifts with it', () => {
  const { w, t, bomb } = transported();
  assert.equal(w.projectiles.length, 1);
  assert.ok(w.arena.distance(bomb, t) < t.r + bomb.r + 20);
  assert.equal(bomb.vx, t.vx);
});

test('a transporter charge blows up when its fuse runs out, and not before', () => {
  const { w, t, ab } = transported(),
    { crew } = t;
  run(w, ab.lifetime - 0.1);
  assert.equal(t.crew, crew);
  run(w, 0.2);
  assert.equal(w.projectiles.length, 0);
  assert.equal(t.crew, crew - ab.explode!.damage);
});

test('even at top speed there is time to turn away from a transporter charge, but flying on is no escape', () => {
  const crewLost = (keys: (seconds: number) => Partial<Input>) => {
    const { w, t } = duel('ragnarok_ark', 'concord_explorer', { rules: weightless });
    t.vx = t.cfg.maxSpeed;
    w.step([{ secondary: true }]);
    assert.equal(w.projectiles.length, 1);
    while (w.projectiles.length) w.step([{}, keys(w.time)]);
    w.step([{}, {}]);
    return t.cfg.crew - t.crew;
  };
  const blast = ability(byId('ragnarok_ark'), 'secondary', 'projectile').explode!.damage;
  assert.equal(
    crewLost(() => ({})),
    blast,
    'drifting',
  );
  assert.equal(
    crewLost(() => ({ thrust: true })),
    blast,
    'straight on',
  );
  assert.equal(
    crewLost((seconds) => ({ thrust: true, left: seconds > 0.3 && seconds < 1 })),
    0,
    'turning away',
  );
});

test('a transporter charge needs the enemy in range and costs nothing without it', () => {
  const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
  t.x = ability(s.cfg, 'secondary', 'projectile').range! + 300;
  const e = s.energy;
  w.step([{ secondary: true }]);
  assert.equal(w.projectiles.length, 0);
  assert.ok(s.energy >= e);
});

test('caustic missiles keep eating the hull after they hit', () => {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  const corrode = ab.corrode!;
  w.step([{ primary: true }]);
  let hitAt: number | null = null;
  for (let i = 0; i < 3 / w.dt && hitAt === null; i++) {
    w.step([{}]);
    if (t.crew < t.cfg.crew) hitAt = t.crew;
  }
  assert.equal(hitAt, t.cfg.crew - ab.damage);
  run(w, corrode.ticks * corrode.interval + 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.damage - corrode.ticks * corrode.damage);
  assert.equal(t.dots.length, 0);
});

test('knife missiles circle the ship, then strike when an enemy comes close', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  t.x = 2000; // far away
  for (let i = 0; i < 3; i++) {
    w.step([{ primary: true }]);
    run(w, 0.2);
  }
  run(w, 0.5);
  assert.equal(w.projectiles.length, 3);
  for (const k of w.projectiles) assert.ok(Math.abs(w.arena.distance(k, s) - ab.orbit!.radius) < 1, 'circling');
  t.x = 250;
  run(w, 0.1);
  assert.ok(w.projectiles.every((k) => k.launched));
  run(w, 1.5);
  assert.ok(t.crew <= t.cfg.crew - ab.damage * 2);
});

/** The gaps between neighbouring knives round the ship, in degrees. */
const knifeGaps = (w: World) => {
  const at = w.projectiles
    .filter((p) => p.alive && !p.launched)
    .map((p) => (toDegrees(p.theta) + 360) % 360)
    .sort((a, b) => a - b);
  return at.map((a, i) => (at[(i + 1) % at.length] - a + 360) % 360);
};
const evenlySpaced = (gaps: number[], places: number) => {
  assert.equal(gaps.length, places);
  for (const g of gaps) assert.ok(Math.abs(g - 360 / places) < 0.01, `gaps ${gaps.map((x) => x.toFixed(1))}`);
};

test('knife missiles fired by holding the key take up evenly spaced places round the ship', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const places = ability(s.cfg, 'primary', 'projectile').maxActive!;
  t.x = 2000; // far away
  for (let i = 0; i < 1.5 / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    w.step([{ primary: true }]);
  }
  evenlySpaced(knifeGaps(w), places);
});

test('a new knife missile takes the place of one that is gone, not one that is taken', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const places = ability(s.cfg, 'primary', 'projectile').maxActive!;
  t.x = 2000;
  const fill = () => {
    for (let i = 0; i < 1.5 / w.dt; i++) {
      s.energy = s.cfg.energy.max;
      w.step([{ primary: true }]);
    }
  };
  fill();
  for (const gone of [[0], [2], [1, 4], [0, 1, 5]]) {
    const knives = w.projectiles.filter((p) => p.alive);
    for (const k of gone) knives[k].alive = false;
    w.step([{}]);
    assert.equal(w.projectiles.length, places - gone.length);
    s.angle = radians(s.angle + 1); // where the ship points now makes no difference
    fill();
    evenlySpaced(knifeGaps(w), places);
  }
});

test('knives from both slots share the places on one circle, and keep to themselves on two', () => {
  const knives = ability(byId('polite_disagreement'), 'primary', 'projectile'),
    max = knives.maxActive!;
  /** Knives in both slots, the secondary's changed a little, and a way to throw all of one slot's. */
  const both = (change: Partial<typeof knives> = {}) => {
    const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
      rules: weightless,
      aCfg: withAbility('polite_disagreement', 'secondary', { ...knives, ...change }),
    });
    t.x = 2000;
    const fill = (slot: Slot) => {
      do {
        s.energy = s.cfg.energy.max;
        s.cd[slot] = 0;
      } while (w.projectiles.length < 40 && w.useAbility(s, slot));
    };
    const places = () => w.projectiles.map((p) => Math.round(toDegrees(normAngle(p.theta - w.projectiles[0].theta))));
    return { w, fill, places };
  };
  const one = both();
  one.fill('primary');
  evenlySpaced(knifeGaps(one.w), max); // on its own, a slot has the circle to itself
  one.fill('secondary');
  evenlySpaced(knifeGaps(one.w), max * 2);

  const uneven = both({ maxActive: 2 });
  uneven.fill('secondary');
  uneven.fill('primary');
  assert.equal(new Set(uneven.places()).size, max + 2, 'different limits, and still no two in one place');

  // Knives spaced for one slot are between the places of both. (1 and 2 throw from a slot, x loses the first knife, y the last.)
  for (const [limits, order] of [
    [[4, 5], '1111x222221'],
    [[3, 6], '22222y22111'],
  ] as const) {
    const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
      rules: weightless,
      aCfg: {
        ...byId('polite_disagreement'),
        primary: { ...knives, maxActive: limits[0] },
        secondary: { ...knives, maxActive: limits[1] },
      },
    });
    t.x = 2000;
    for (const act of order) {
      s.energy = s.cfg.energy.max;
      s.cd.primary = s.cd.secondary = 0;
      if (act === 'x') w.projectiles.shift();
      else if (act === 'y') w.projectiles.pop();
      else assert.ok(w.useAbility(s, act === '1' ? 'primary' : 'secondary'));
    }
    assert.ok(Math.min(...knifeGaps(w)) > 5, `limits ${limits}: gaps ${knifeGaps(w).map(Math.round)}`);
  }

  for (const orbit of [
    { ...knives.orbit!, radius: knives.orbit!.radius + 30 },
    { ...knives.orbit!, degPerSecond: degrees(knives.orbit!.degPerSecond + 40) },
  ]) {
    const two = both({ orbit });
    two.fill('primary');
    two.fill('secondary');
    const places = two.places();
    assert.deepEqual(places.slice(0, max), places.slice(max), 'each circle starts behind the ship');
  }
});

test("a new knife missile ignores knives that struck out and the other ship's", () => {
  const lone = (setUp: (w: World) => void) => {
    const { w, s, t } = duel('polite_disagreement', 'polite_disagreement', { rules: weightless });
    t.x = 2000;
    setUp(w);
    s.angle = radians(1);
    const before = w.projectiles.length;
    w.useAbility(s, 'primary');
    assert.equal(w.projectiles.length, before + 1);
    return w.projectiles.at(-1)!.theta;
  };
  const behind = lone(() => {});
  assert.ok(Math.abs(behind - (1 + Math.PI)) < 1e-9, 'the first goes behind the ship');
  assert.equal(
    lone((w) => {
      w.useAbility(w.ships[0], 'primary');
      w.projectiles[0].launched = true;
      w.ships[0].cd.primary = 0;
    }),
    behind,
    'one that struck out',
  );
  assert.equal(
    lone((w) => {
      w.useAbility(w.ships[1], 'primary');
    }),
    behind,
    "the other ship's",
  );
});

test('with no maxActive there are six places for knife missiles', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { maxActive: undefined }),
  });
  t.x = 2000;
  for (let i = 0; i < 12; i++) {
    s.energy = s.cfg.energy.max;
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
    if (i === 5) evenlySpaced(knifeGaps(w), 6);
  }
  const at = w.projectiles.map((p) => Math.round(toDegrees(radians(p.theta - w.projectiles[0].theta))) % 360);
  assert.deepEqual(at, [0, 60, 120, 180, 240, 300, 0, 60, 120, 180, 240, 300], 'the seventh and on double up in turn');
});

/** The plasma cannon's shot after its key was held this long and let go, with no energy coming in. */
const plasma = (seconds: number) => {
  const cfg = { ...byId('red_marlin'), energy: { ...byId('red_marlin').energy, regenPerSecond: 0 } };
  const { w, s, t } = duel('red_marlin', 'dominion_wedge', { aCfg: cfg });
  t.x = 400;
  for (let i = 0; i < seconds / w.dt; i++) w.step([{ primary: true }]);
  const whileHeld = w.projectiles.length;
  w.step([{}]);
  const p = w.projectiles[0];
  return { whileHeld, fired: w.projectiles.length, damage: p.damage, r: p.r, spent: s.cfg.energy.max - s.energy };
};
const plasmaCannon = ability(byId('red_marlin'), 'primary', 'projectile');

test('a held plasma cannon fires one shot, and only when its key is let go', () => {
  for (const { whileHeld, fired } of [plasma(0.05), plasma(3)]) assert.deepEqual([whileHeld, fired], [0, 1]);
});

test('a plasma shot held to the full does its most damage', () => {
  assert.ok(Math.abs(plasma(3).damage - plasmaCannon.damage * plasmaCannon.holdCharge!.maxMultiplier) < 1e-9);
});

test('a tapped plasma shot does little more than its least damage', () => {
  assert.ok(plasma(0.05).damage < plasmaCannon.damage * 1.2);
});

test('a plasma shot is bigger the longer it charged', () => assert.ok(plasma(3).r > plasma(0.05).r));

test('charging a plasma shot drains the battery', () => {
  const hc = plasmaCannon.holdCharge!;
  assert.ok(plasma(3).spent > plasma(0.05).spent + hc.drainPerSecond! * hc.maxTime * 0.9);
});

test('a decoy draws an enemy torpedo away from the ship', () => {
  const { w, s, t } = duel('red_marlin', 'talon_interceptor');
  t.x = 1300;
  t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // the decoy flies off sideways
  w.step([{ secondary: true }, { secondary: true }]);
  assert.equal(w.drones.length, 1);
  const decoy = w.drones[0];
  assert.equal(decoy.type, 'decoy');
  const torp = w.projectiles[0];
  hold(w, 4, [{}], s, t);
  assert.equal(torp.alive, false);
  assert.equal(decoy.alive, false, 'the torpedo got the decoy');
  assert.equal(s.crew, s.cfg.crew);
});

/** The enemy's decoy far off on one side of a seeker at (0, 900), and the enemy itself near it on the other. */
function decoyFarOff(attacker: string) {
  const { w, s, t } = duel('red_marlin', attacker);
  assert.ok(w.useAbility(s, 'secondary'));
  const decoy = w.drones[0];
  Object.assign(s, { x: 150, y: 900 });
  Object.assign(decoy, { x: -900, y: 900, vx: 0, vy: 0 });
  Object.assign(t, { x: 0, y: -900, energy: 99 });
  return { w, s, t, decoy };
}

for (const [what, ship, slot] of [
  ['a homing shot', 'talon_interceptor', 'secondary'],
  ['a mine that chases', 'mine_layer', 'secondary'],
  ['a fighter', 'bastion_carrier', 'secondary'],
  ['a swarmer', 'hive_kraken', 'secondary'],
  ['a boarder', 'ravager_hulk', 'secondary'],
  ['a leech', 'shard_lattice', 'secondary'],
] as const) {
  test(`${what} goes for a decoy far off, not the ship right beside it, until the decoy is gone`, () => {
    const { w, s, t, decoy } = decoyFarOff(ship);
    assert.ok(w.useAbility(t, slot));
    const seeker = [...w.projectiles, ...w.drones].find((e) => e.owner === t)!;
    const heads = () => {
      Object.assign(seeker, { x: 0, y: 900, vx: 0, vy: 150 });
      hold(w, 0.25, [{}], s, t);
      return Math.sign(seeker.vx);
    };
    assert.equal(heads(), -1, 'to the decoy');
    decoy.alive = false;
    assert.equal(heads(), 1, 'to the ship');
  });
}

test('of two decoys a seeker takes the nearer, and none that is destroyed', () => {
  const { w, s, t, decoy } = decoyFarOff('talon_interceptor');
  s.energy = 99;
  s.cd.secondary = 0;
  assert.ok(w.useAbility(s, 'secondary'));
  const near = w.drones[1],
    at = { x: 0, y: 900 };
  Object.assign(near, { x: -700, y: 900 });
  assert.equal(w.quarryOf(t, at), near);
  near.x = -1100;
  assert.equal(w.quarryOf(t, at), decoy, 'whichever was launched first');
  decoy.alive = false;
  assert.equal(w.quarryOf(t, at), near);
  decoy.alive = true;
  near.x = -700;
  near.alive = decoy.alive = false;
  assert.equal(w.quarryOf(t, at), s);
});

test('a decoy far off draws seekers from its own ship only, not from another enemy', () => {
  const w = new World(weightless, [byId('red_marlin'), byId('talon_interceptor'), byId('iron_swarm')], { seed: 2 });
  const [s, t, other] = w.ships,
    at = { x: 0, y: 900 };
  assert.ok(w.useAbility(s, 'secondary'));
  Object.assign(s, { x: 150, y: 900 });
  Object.assign(w.drones[0], { x: -900, y: 900 });
  Object.assign(t, { x: 0, y: -900 });
  Object.assign(other, { x: 0, y: 800 });
  assert.equal(w.quarryOf(t, at), other, 'the nearest enemy, which has no decoy');
  other.y = 200; // nearer to the ship that fired than the Marlin, but not to the seeker
  assert.equal(w.quarryOf(t, at), w.drones[0]);
});

test("a ship's own seekers ignore its decoy, and an enemy that is cloaked beside them draws them less than another's decoy", () => {
  const w = new World(weightless, [byId('red_marlin'), byId('talon_interceptor'), byId('kharr_raptor')], { seed: 2 });
  const [s, t, cloaked] = w.ships;
  assert.ok(w.useAbility(s, 'secondary'));
  const [decoy] = w.drones;
  Object.assign(decoy, { x: -900, y: 900 });
  Object.assign(t, { x: 0, y: -900 });
  Object.assign(cloaked, { x: 0, y: 800, cloak: 5 });
  assert.equal(w.quarryOf(s, decoy), t);
  assert.equal(w.quarryOf(t, { x: 0, y: 850 }), decoy);
});

test("between two ships with decoys on each other's side, a seeker keeps to one decoy", () => {
  const w = new World(
    weightless,
    seated([byId('bastion_carrier'), byId('red_marlin'), byId('red_marlin')], { sides: [0, 1, 1] }),
    { seed: 2 },
  );
  const [s, a, b] = w.ships;
  for (const marlin of [a, b]) assert.ok(w.useAbility(marlin, 'secondary'));
  const [far, farther] = w.drones;
  Object.assign(a, { x: -200, y: 900 });
  Object.assign(far, { x: 700, y: 900 });
  Object.assign(b, { x: 200, y: 900 });
  Object.assign(farther, { x: -750, y: 900 });
  for (const x of [-20, 20, 100, 300, 600]) assert.equal(w.quarryOf(s, { x, y: 900 }), far, `${x}`);
});

test('a knife strikes an enemy in reach though a nearer one has a decoy out', () => {
  const w = new World(
    weightless,
    seated([byId('polite_disagreement'), byId('red_marlin'), byId('iron_swarm')], { sides: [0, 1, 1] }),
    { seed: 2 },
  );
  const [s, marlin, other] = w.ships;
  assert.ok(w.useAbility(marlin, 'secondary'));
  Object.assign(s, { x: 0, y: 900 });
  Object.assign(marlin, { x: 120, y: 900 });
  Object.assign(other, { x: -300, y: 900 });
  Object.assign(w.drones[0], { x: 0, y: -900 });
  assert.ok(w.useAbility(s, 'primary'));
  const knife = w.projectiles[0];
  hold(w, 0.5, [{}], s, marlin, other, w.drones[0]);
  assert.equal(knife.launched, true);
});

test('a knife holds its circle while the enemy in reach has a decoy out of it', () => {
  const { w, s, t, decoy } = decoyFarOff('polite_disagreement');
  Object.assign(t, { x: 0, y: 900 });
  assert.ok(w.useAbility(t, 'primary'));
  const knife = w.projectiles[0];
  hold(w, 0.1, [{}], s, t);
  assert.equal(knife.launched, false);
  decoy.alive = false;
  hold(w, 0.1, [{}], s, t);
  assert.equal(knife.launched, true);
});

test('a torpedo goes for a decoy, whichever of it and the ship is nearer, and whatever the pilot who fired it aims at', () => {
  // The Talon sits 600 from the Marlin.
  const chases = (decoyX: number, torpX: number, pilotAimsAt: 'decoy' | 'ship') => {
    const { w, s, t } = duel('red_marlin', 'talon_interceptor');
    t.x = s.x + 600;
    t.y = s.y;
    t.angle = radians(Math.PI);
    w.step([{ secondary: true }, { secondary: true }]);
    const decoy = w.drones[0],
      torp = w.projectiles[0];
    decoy.x = t.x + decoyX;
    decoy.y = t.y;
    torp.x = t.x + torpX;
    torp.y = t.y + 50;
    const lure = w.quarryOf(t, torp);
    assert.equal(w.lureOf(t), pilotAimsAt === 'decoy' ? decoy : s, 'the pilot still judges from its own ship');
    // And the torpedo really turns that way (the planet's pull on it sideways is about a hundredth of the turn).
    torp.vx = 0;
    torp.vy = 300;
    const side = Math.sign(w.arena.dx(torp, lure!));
    hold(w, 0.3, [{}], s, t, decoy);
    assert.equal(Math.sign(torp.vx), side, 'it turned toward its target');
    return lure === decoy ? 'decoy' : 'ship';
  };
  // Decoy 1300 beyond the Talon (too far to fool its pilot), torpedo right beside the decoy.
  assert.equal(chases(1300, 1260, 'ship'), 'decoy');
  // Decoy 250 from the Talon on the Marlin's side (its pilot is fooled), torpedo right beside the Marlin.
  assert.equal(chases(-250, -560, 'decoy'), 'decoy');
});

test('a needle passes through everything in its path', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  t.x = 500;
  const rock = w.spawnAsteroid({ r: 30, x: 200, y: 400, vx: 0, vy: 0 });
  w.step([{ primary: true }]);
  hold(w, 0.8, [{}], rock, t);
  assert.ok(rock.hp < rock.maxHp || !rock.alive);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'primary', 'projectile').damage);
});

test('a molecular disruptor sets off a chain reaction through the rocks', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  t.x = 1800;
  t.y = -600;
  const rocks = [200, 330, 460, 590].map((x) => w.spawnAsteroid({ r: 30, x, y: 400, vx: 0, vy: 0 }));
  const far = w.spawnAsteroid({ r: 30, x: 900, y: 400, vx: 0, vy: 0 });
  w.step([{ secondary: true }]);
  run(w, 1);
  assert.ok(
    rocks.every((a) => !a.alive),
    'the whole line went up',
  );
  assert.ok(far.alive);
});

const disrupting = ability(byId('formic_breaker'), 'secondary', 'projectile').explode!;
type Put = (w: World, t: Ship) => (x: number, y: number) => void;
const shotAt =
  (id: string, slot: Slot): Put =>
  (w, t) =>
  (x, y) => {
    spawnProjectile(w, t, { x, y, angle: radians(0), speed: 0, ab: ability(byId(id), slot, 'projectile') });
  };
const droneWith =
  (crew: number): Put =>
  (w, t) =>
  (x, y) => {
    w.drones.push({
      kind: 'drone',
      type: 'decoy',
      id: w.nextId++,
      owner: t,
      x,
      y,
      vx: 0,
      vy: 0,
      r: 7,
      crew,
      life: 9,
      alive: true,
      ab: {},
    } as unknown as World['drones'][number]); // only what a blast reads
  };
const pebble: Put = (w) => (x, y) => {
  w.spawnAsteroid({ x, y, vx: 0, vy: 0, r: 10 });
};
const missileShot = shotAt('talon_interceptor', 'secondary'),
  slug = shotAt('torch_corvette', 'secondary');

/** Sets a disruptor off at (0, 900), with these 65 apart in a line from there: only a chain of them reaches the ship at the end. */
function disrupt(...line: Put[]) {
  const { w, s, t } = duel('formic_breaker', 'dominion_wedge', { rules: weightless });
  Object.assign(w, { projectiles: [], drones: [], asteroids: [], events: [] });
  const bomb = spawnProjectile(w, s, {
    x: 0,
    y: 900,
    angle: radians(0),
    speed: 0,
    ab: ability(s.cfg, 'secondary', 'projectile'),
  });
  bomb.age = bomb.lifetime - w.dt / 2;
  line.forEach((put, i) => put(w, t)((i + 1) * 65, 900));
  Object.assign(t, { x: (line.length + 1) * 65 + t.r, y: 900, vx: 0, vy: 0 });
  w.step([]);
  const sizes = w.events.flatMap((e) => (e.type === 'explosion' && e.what === 'blast' ? [e.size] : []));
  return { lost: t.cfg.crew - t.crew, sizes };
}

test("a molecular disruptor's blast does 10 damage", () => assert.equal(disrupting.damage, 10));

/** What goes off when a disruptor destroys it, with a blast like the disruptor's own that hurts the ship once. */
const GOES_OFF = {
  'a missile': missileShot,
  'a slug': slug,
  'a missile that weighs nothing': shotAt('hex_bloom', 'primary'),
  'a bomb': shotAt('ragnarok_ark', 'secondary'),
  'a thrown disc': shotAt('grid_lightjet', 'primary'),
  'a drone': droneWith(1),
  'a small rock': pebble,
};
for (const [what, put] of Object.entries(GOES_OFF)) {
  test(`${what} that a molecular disruptor destroys goes off with the same blast`, () => {
    assert.deepEqual(disrupt(put), { lost: disrupting.damage, sizes: [disrupting.radius, disrupting.radius] });
  });
}

test('what a disruptor sets off sets off the next, and one shot hurts a ship once', () => {
  assert.deepEqual(disrupt(missileShot, slug, pebble, droneWith(1)), {
    lost: disrupting.damage,
    sizes: Array(5).fill(disrupting.radius),
  });
});

/** What doesn't go off, so that the ship beyond it is not reached. */
const STAYS = {
  'a bolt of energy that a disruptor destroys just goes': shotAt('talon_interceptor', 'primary'),
  'a flame that a disruptor destroys does not go off': shotAt('ravager_hulk', 'primary'),
  "a drone that lives through a disruptor's blast does not go off": droneWith(disrupting.damage + 1),
};
for (const [name, put] of Object.entries(STAYS)) {
  test(name, () => assert.deepEqual(disrupt(put), { lost: 0, sizes: [disrupting.radius] }));
}

/** Three ships, each on its own side, the first two of them Formic Breakers whose disruptors are about to go off at (0, 900). */
function twoDisruptors(third: string) {
  const w = new World(weightless, ['formic_breaker', 'formic_breaker', third].map(byId), { seed: 2 });
  w.ships.forEach((s, i) => Object.assign(s, { x: -900 + 300 * i, y: -900, vx: 0, vy: 0 }));
  for (const s of w.ships.slice(0, 2)) w.useAbility(s, 'secondary');
  for (const p of w.projectiles) Object.assign(p, { x: 0, y: 900, vx: 0, vy: 0, age: p.lifetime - w.dt / 2 });
  return w;
}
const blasts = (w: World) => w.events.filter((e) => e.type === 'explosion' && e.what === 'blast').length;

test('a ship that a molecular disruptor destroys goes off too, and reaches the one behind it', () => {
  for (const [crew, lost] of [
    [11, 0],
    [10, 10],
  ]) {
    const w = twoDisruptors('dominion_wedge'),
      [, hit, behind] = w.ships;
    w.projectiles = w.projectiles.slice(0, 1);
    Object.assign(hit, { x: 60, y: 900, crew });
    Object.assign(behind, { x: 110 + behind.r, y: 900 });
    w.step([]);
    assert.deepEqual([hit.alive, behind.cfg.crew - behind.crew], [lost === 0, lost]);
  }
});

test('a missile or drone that two molecular disruptors catch in the same step goes off in the chain of both, whoever is first', () => {
  for (const caught of ['missile', 'drone']) {
    const w = twoDisruptors('talon_interceptor'),
      owner = w.ships[2];
    if (caught === 'missile')
      spawnProjectile(w, owner, {
        x: 50,
        y: 900,
        angle: radians(0),
        speed: 0,
        ab: ability(owner.cfg, 'secondary', 'projectile'),
      });
    else
      w.drones.push({
        kind: 'drone',
        type: 'decoy',
        id: w.nextId++,
        owner,
        x: 50,
        y: 900,
        vx: 0,
        vy: 0,
        r: 7,
        crew: 1,
        life: 9,
        alive: true,
        ab: {},
      } as unknown as World['drones'][number]);
    // Each Formic Breaker is out of reach of the other's shot, but not of what that sets off.
    w.ships[0].x = w.ships[1].x = 100 + w.ships[0].r;
    w.ships[0].y = w.ships[1].y = 900;
    w.step([]);
    assert.equal(blasts(w), 4, caught);
    assert.deepEqual(
      w.ships.slice(0, 2).map((s) => s.cfg.crew - s.crew),
      [10, 10],
      caught,
    );
  }
});

test("a missile that a claw destroys in a molecular disruptor's blast goes off in its chain", () => {
  const w = twoDisruptors('scrap_krusha'),
    [, hit, krusha] = w.ships,
    talon = ability(byId('talon_interceptor'), 'secondary', 'projectile');
  w.projectiles = w.projectiles.slice(0, 1);
  w.projectiles[0].age = 0.1;
  Object.assign(hit, { x: hit.r, y: 900 });
  spawnProjectile(w, hit, { x: -50, y: 900, angle: radians(0), speed: 0, ab: talon });
  spawnProjectile(w, krusha, {
    x: -50,
    y: 900,
    angle: radians(0),
    speed: 0,
    ab: ability(krusha.cfg, 'secondary', 'projectile'),
  });
  w.collide();
  assert.equal(blasts(w), 3, 'the bomb, the missile and the claw, which the blast destroys');
});

test('a missile that a molecular disruptor hits head-on goes off as well', () => {
  const { w, s, t } = duel('formic_breaker', 'talon_interceptor', { rules: weightless });
  spawnProjectile(w, s, { x: 0, y: 900, angle: radians(0), speed: 0, ab: ability(s.cfg, 'secondary', 'projectile') });
  spawnProjectile(w, t, { x: 8, y: 900, angle: radians(0), speed: 0, ab: ability(t.cfg, 'secondary', 'projectile') });
  w.step([]);
  assert.equal(blasts(w), 2);
});

test('a ship that takes two molecular disruptors to destroy goes off in the chain of both, whoever is first', () => {
  const w = twoDisruptors('talon_interceptor'),
    third = w.ships[2];
  Object.assign(third, { x: 60, y: 900, crew: 15 });
  w.ships[0].x = w.ships[1].x = 100 + w.ships[0].r;
  w.ships[0].y = w.ships[1].y = 900;
  w.step([]);
  assert.equal(third.alive, false);
  assert.deepEqual(
    w.ships.slice(0, 2).map((s) => s.cfg.crew - s.crew),
    [10, 10],
  );
});

test('a missile that flak shoots down in the step in which a disruptor reaches it goes off, whichever is first, and so do two disruptors that a flak cloud shreds', () => {
  for (const flakFirst of [true, false]) {
    const w = new World(weightless, ['formic_breaker', 'bastion_carrier', 'talon_interceptor'].map(byId), { seed: 2 });
    w.ships.forEach((s, i) => Object.assign(s, { x: -900 + 300 * i, y: -900, vx: 0, vy: 0 }));
    const [formic, bastion, talon] = w.ships;
    const about = (owner: Ship, slot: Slot, x: number, y: number) => {
      const p = spawnProjectile(w, owner, {
        x,
        y,
        angle: radians(0),
        speed: 0,
        ab: ability(owner.cfg, slot, 'projectile'),
      });
      p.age = p.lifetime - w.dt / 2;
    };
    if (flakFirst) about(bastion, 'primary', 10, 890);
    about(formic, 'secondary', 0, 850);
    if (!flakFirst) about(bastion, 'primary', 10, 890);
    spawnProjectile(w, talon, {
      x: 0,
      y: 900,
      angle: radians(0),
      speed: 0,
      ab: ability(talon.cfg, 'secondary', 'projectile'),
    });
    w.step([]);
    assert.equal(blasts(w), 2, `flak first: ${flakFirst}`);
  }
  const w = twoDisruptors('bastion_carrier'),
    bastion = w.ships[2];
  for (const p of w.projectiles) p.age = 0;
  w.zones.push({
    id: w.nextId++,
    kind: 'zone',
    look: 'flak',
    owner: bastion,
    x: 0,
    y: 900,
    vx: 0,
    vy: 0,
    radius: 40,
    dps: 0,
    damage: 1,
    shredsShots: true,
    hit: {},
    acc: {},
    t: 1,
    duration: 1,
    color: '#ffffff',
    alive: true,
  } as unknown as World['zones'][number]);
  w.step([]);
  assert.equal(blasts(w), 2);
});

test('a molecular disruptor shot down beside a ship destroys it before the jump it makes after its own shot', () => {
  const w = new World(weightless, ['formic_breaker', 'nova_ascendant', 'umbral_weaver'].map(byId), { seed: 2 });
  const [formic, nova, weaver] = w.ships;
  for (const [s, x, y] of [
    [formic, 150, 900],
    [nova, -20, 1130],
    [weaver, 0, 900],
  ] as const)
    Object.assign(s, { x, y, vx: 0, vy: 0 });
  weaver.crew = 10;
  spawnProjectile(w, formic, {
    x: 0,
    y: 965,
    angle: radians(0),
    speed: 0,
    ab: ability(formic.cfg, 'secondary', 'projectile'),
  });
  w.step([{}, { primary: true }, { primary: true, secondary: true }]);
  assert.equal(weaver.alive, false);
});

test('a ship at the end of a long chain reaction is gone before the dive it makes after its own shot', () => {
  const w = new World(
    weightless,
    ['formic_breaker', 'nova_ascendant', 'teardrop_probe', 'talon_interceptor'].map(byId),
    { seed: 2 },
  );
  const [formic, nova, probe, talon] = w.ships;
  for (const [s, x, y] of [
    [formic, -1500, 900],
    [nova, -20, 800],
    [probe, 0, 1240],
    [talon, 100, 1240],
  ] as const)
    Object.assign(s, { x, y, vx: 0, vy: 0, angle: 0 });
  probe.crew = 5;
  const rest = (owner: Ship, y: number) =>
    spawnProjectile(w, owner, {
      x: 0,
      y,
      angle: radians(0),
      speed: 0,
      ab: ability(owner.cfg, 'secondary', 'projectile'),
    });
  rest(formic, 965);
  for (const y of [1030, 1095, 1160]) rest(talon, y);
  w.step([{}, { primary: true }, { primary: true, secondary: true }]);
  assert.equal(probe.alive, false);
  assert.ok(!w.events.some((e) => e.type === 'blink'));
});

test('point-defense lasers shoot down an incoming missile before the ship', () => {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor');
  t.x = 500;
  t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // facing away: the lasers aim themselves
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  const range = ability(s.cfg, 'primary', 'beam').range;
  for (let i = 0; i < 2 / w.dt && torp.alive; i++) w.step([{ primary: w.arena.distance(s, torp) < range }]);
  assert.equal(torp.alive, false);
  assert.equal(s.crew, s.cfg.crew);
});

/** A Nova Ascendant and, at these places around it, enemy bolts that hang still. */
function underFire(places: { x: number; y: number }[], lasers: Partial<Ability> = {}) {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor', {
    aCfg: withAbility('nova_ascendant', 'primary', lasers),
    rules: weightless,
  });
  Object.assign(t, { x: s.x - 1000, y: s.y });
  for (const { x, y } of places)
    spawnProjectile(w, t, {
      x: s.x + x,
      y: s.y + y,
      angle: radians(0),
      speed: 0,
      ab: ability(t.cfg, 'primary', 'projectile'),
    });
  const bolts = [...w.projectiles];
  for (const bolt of bolts) Object.assign(bolt, { vx: 0, vy: 0 });
  run(w, w.dt); // (a shot can't be hit in the step it was fired)
  w.drainEvents();
  const energy = s.energy;
  const fire = () => {
    w.step([{ primary: true }]);
    return w.drainEvents().filter((e) => e.type === 'beam').length;
  };
  return { w, s, t, bolts, fire, spent: () => energy - s.energy };
}
const cost = ability(byId('nova_ascendant'), 'primary', 'beam').energyCost;

test('point-defense lasers shoot down every shot in range at once, one behind another too, for the price of one', () => {
  const { bolts, fire, spent } = underFire([
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 0, y: -150 },
    { x: -120, y: 120 },
    { x: 600, y: 0 },
  ]);
  assert.equal(fire(), 4);
  assert.deepEqual(
    bolts.map((b) => b.alive),
    [false, false, false, false, true],
    'the last is out of range',
  );
  assert.ok(Math.abs(spent() - cost) < 0.1, `${spent()} energy`);
});

test('without everyShot, a laser that aims itself fires at the nearest shot only', () => {
  const { bolts, fire } = underFire(
    [
      { x: 200, y: 0 },
      { x: 0, y: -150 },
    ],
    { everyShot: false },
  );
  assert.equal(fire(), 1);
  assert.deepEqual(
    bolts.map((b) => b.alive),
    [true, false],
  );
});

test('a point-defense laser is stopped by a ship in front of the shot it is for', () => {
  const { s, t, bolts, fire } = underFire([
    { x: 250, y: 0 },
    { x: 0, y: -150 },
  ]);
  Object.assign(t, { x: s.x + 150, y: s.y });
  assert.equal(fire(), 2);
  assert.deepEqual(
    bolts.map((b) => b.alive),
    [true, false],
  );
  assert.equal(t.crew, t.cfg.crew - 1);
});

test('point-defense lasers hurt a ship in front of many shots only once a press', () => {
  const { s, t, fire } = underFire([200, 220, 240, 260, 280].map((x) => ({ x, y: 0 })));
  Object.assign(t, { x: s.x + 120, y: s.y });
  assert.equal(fire(), 5);
  assert.equal(t.crew, t.cfg.crew - 1);
});

test('a ship that dodges one point-defense laser is passed by the others of that press too', () => {
  const { s, t, bolts, fire } = underFire([200, 220, 240].map((x) => ({ x, y: 0 })));
  Object.assign(t, { x: s.x + 120, y: s.y });
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 5 };
  assert.equal(fire(), 3);
  assert.equal(t.crew, t.cfg.crew);
  assert.deepEqual(
    bolts.map((b) => b.alive),
    [false, false, false],
  );
});

test('with no shots in range, point defense fires one laser, at a ship', () => {
  const { s, t, fire, spent } = underFire([]);
  assert.equal(fire(), 0);
  assert.ok(spent() <= 0, 'nothing in range costs nothing');
  Object.assign(t, { x: s.x + 200, y: s.y });
  assert.equal(fire(), 1);
  assert.equal(t.crew, t.cfg.crew - 1);
});

const rocksAt = (w: World, s: Ship, places: number[][]) =>
  places.map(([x, y, r = 12]) => w.spawnAsteroid({ x: s.x + x, y: s.y + y, vx: 0, vy: 0, r }));

/** Point defense among two rocks in range and one beyond it, with a shot, a ship or nothing else there. */
function amongRocks(foe: 'shot' | 'ship' | 'nothing') {
  const one = underFire(foe === 'shot' ? [{ x: 0, y: -150 }] : []),
    { w, s, t, fire } = one;
  if (foe === 'ship') Object.assign(t, { x: s.x, y: s.y - 200 });
  const rocks = rocksAt(w, s, [
    [150, 0],
    [0, 200],
    [600, 0],
  ]);
  return { ...one, rocks, lasers: fire() };
}
const BESIDES = [
  ['shot', 'a shot', 3],
  ['ship', 'a ship', 3],
  ['nothing', 'nothing else', 2],
] as const;
for (const [foe, what, count] of BESIDES) {
  test(`point-defense lasers fire at every asteroid in range, with ${what} there`, () => {
    const { t, rocks, lasers } = amongRocks(foe);
    assert.equal(lasers, count);
    assert.deepEqual(
      rocks.map((a) => a.alive),
      [false, false, true],
    );
    assert.equal(t.crew, t.cfg.crew - (foe === 'ship' ? 1 : 0));
  });
}

test('point-defense lasers that fire at asteroids still shoot down a shot', () => {
  assert.deepEqual(
    amongRocks('shot').bolts.map((b) => b.alive),
    [false],
  );
});

test('all the point-defense lasers of one press cost the price of one', () => {
  for (const [foe] of BESIDES) {
    const spent = amongRocks(foe).spent();
    assert.ok(Math.abs(spent - cost) < 0.1, `${foe}: ${spent} energy`);
  }
});

test('a big asteroid takes several presses of point defense, however many lasers it stops', () => {
  const { w, s, fire } = underFire([{ x: 250, y: 0 }]),
    [big] = rocksAt(w, s, [[150, 0, 34]]);
  assert.equal(fire(), 2);
  assert.equal(big.hp, big.maxHp - 1);
});

test('point-defense lasers without the setting for it fire at no asteroid', () => {
  const plain = underFire([], { everyAsteroid: false });
  rocksAt(plain.w, plain.s, [[150, 0]]);
  assert.equal(plain.fire(), 0);
});

test("point-defense lasers don't fire at an asteroid that nothing can hit yet, or that the central body hides", () => {
  const { w, s, fire, spent } = underFire([]),
    body = w.centralBody;
  const rock = w.spawnAsteroid({ x: s.x + 150, y: s.y, vx: 0, vy: 0, r: 12 });
  rock.presence = 0.1;
  assert.equal(fire(), 0);
  w.arena.place(s, body.x - body.r - s.r - 10, body.y);
  w.arena.place(rock, body.x + body.r + 13, body.y);
  rock.presence = 1;
  const rocks = () =>
    w.autoTargets(s, { ...ability(s.cfg, 'primary', 'beam'), range: 1000 }).filter((t) => t.kind === 'asteroid');
  assert.deepEqual(rocks(), []);
  // One that shows past its edge, but whose middle, where the laser goes, does not.
  w.arena.place(rock, body.x, body.y + body.r + 5);
  w.arena.place(s, body.x - body.r - s.r - 60, body.y);
  assert.deepEqual(rocks(), []);
  w.arena.place(rock, s.x - 150, s.y);
  assert.deepEqual(rocks(), [rock]);
  assert.ok(spent() <= 0);
});

test("point-defense lasers leave alone a rock on a claw of their own side, not one on the enemy's", () => {
  for (const mine of [true, false]) {
    const { w, s, t } = underFire([]);
    const rock = w.spawnAsteroid({ x: s.x + 150, y: s.y, vx: 0, vy: 0, r: 12 });
    rock.held = { side: (mine ? s : t).side } as Asteroid['held'];
    assert.deepEqual(w.autoTargets(s, ability(s.cfg, 'primary', 'beam')), mine ? [] : [rock]);
  }
});

test('a nova bomb hurts everyone in the blast, its owner too', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  s.angle = radians(Math.PI);
  t.x = 160; // the bomb goes off on the planet side, both ships inside
  const cfgFuse = { ...ab, lifetime: 0.05 };
  s.cfg = { ...s.cfg, secondary: cfgFuse };
  w.step([{ secondary: true }]);
  run(w, 0.1);
  assert.equal(t.crew, t.cfg.crew - ab.explode!.damage);
  assert.equal(s.crew, byId('nova_ascendant').crew - ab.explode!.damage);
});

const novaBlast = ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!;

/**
 * Throws a nova bomb that flies past an enemy at rest, `gap` from its hull, and is level with it `ahead` of us. Says how far off it is
 * when it blows, along its way, and how far off our ship is clear of the blast.
 */
function throwPast(gap: number, ahead: number, patch: object = {}) {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', {
    aCfg: withAbility('nova_ascendant', 'secondary', patch),
    rules: weightless,
  });
  Object.assign(t, { x: s.x + ahead, y: s.y + t.r + gap });
  w.step([{ secondary: true }]);
  const bomb = w.projectiles[0];
  hold(w, 3, [{}], s, t);
  assert.equal(bomb.alive, false);
  return { at: bomb.x - s.x, clear: novaBlast.radius + s.r, own: s.cfg.crew - s.crew, theirs: t.cfg.crew - t.crew };
}

test('a nova bomb goes off near an enemy that it would miss, on its way past', () => {
  const passing = throwPast(novaBlast.proximity! - 20, 450);
  assert.ok(passing.at > passing.clear && passing.at < 450, `${passing.at}`);
  assert.deepEqual([passing.own, passing.theirs], [0, novaBlast.damage]);
});

test('a nova bomb flies on past an enemy beyond its trigger distance, to the end of its time', () => {
  assert.ok(throwPast(novaBlast.proximity! + 20, 300).at > 500);
});

test('a nova bomb holds until its own ship is out of the blast', () => {
  const near = throwPast(novaBlast.proximity! - 60, 250);
  assert.ok(near.at > near.clear && near.at < near.clear + 10, `${near.at}`);
  assert.deepEqual([near.own, near.theirs], [0, novaBlast.damage]);
});

// A tweak can leave the blast smaller than the trigger distance.
test('a nova bomb with a small blast never goes off out of its own reach', () => {
  const small = throwPast(-20, 450, { explode: { ...novaBlast, radius: 100 } });
  assert.deepEqual([small.own, small.theirs], [0, novaBlast.damage]);
});

test('a nova bomb that spares its owner does not wait for it to get clear', () => {
  const { hurtsOwner: _, ...harmless } = novaBlast;
  const near = throwPast(novaBlast.proximity! - 60, 250, { explode: harmless });
  assert.ok(near.at < near.clear - 50, `${near.at}`);
});

test('a nova bomb on a timer does not go off early', () => {
  assert.ok(throwPast(novaBlast.proximity! - 60, 300, { fuse: true }).at > 500);
});

/** A bomb level with us and `ahead` of us, that old, with a talon (or a decoy) 100 above it. Does it go off in the next step? */
function trips({ age = 1, ahead = 600, ally = false, drone = false, dead = false }) {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor', { rules: weightless });
  w.step([{ secondary: true }]);
  const bomb = w.projectiles[0];
  Object.assign(bomb, { x: s.x + ahead, y: s.y, vx: 0, vy: 0, age });
  Object.assign(t, { x: bomb.x, y: bomb.y + 100 + t.r });
  if (ally) t.side = s.side;
  if (dead) s.alive = false;
  if (drone) {
    w.drones.push({
      kind: 'drone',
      type: 'decoy',
      id: w.nextId++,
      owner: t,
      x: bomb.x,
      y: bomb.y + 100,
      vx: 0,
      vy: 0,
      r: 7,
      crew: 1,
      life: 9,
      alive: true,
      ab: {},
    } as unknown as World['drones'][number]);
    Object.assign(t, { x: bomb.x + 1500 });
  }
  w.step([]);
  return !bomb.alive;
}
const TRIGGERS: [string, Parameters<typeof trips>[0], boolean][] = [
  ['an enemy ship sets off a nova bomb', {}, true],
  ['a nova bomb just thrown is not armed yet', { age: 0.1 }, false],
  ['an ally does not set off a nova bomb', { ally: true }, false],
  ['an enemy drone sets off a nova bomb', { drone: true }, true],
  ['a nova bomb waits while its own ship is in the blast', { ahead: 250 }, false],
  ['a nova bomb does not wait for the wreck of its own ship', { ahead: 250, dead: true }, true],
];
for (const [name, at, goesOff] of TRIGGERS) test(name, () => assert.equal(trips(at), goesOff));

test('an identity disc comes back to be caught and refunds energy', () => {
  const drained: ShipConfig = { ...byId('grid_lightjet'), energy: { max: 22, regenPerSecond: 0 } };
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge', { aCfg: drained });
  t.x = 2000;
  const ab = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  const afterThrow = s.energy;
  let caught = false;
  w.onEvent = (e: SimEvent) => {
    if (e.type === 'catch') caught = true;
  };
  hold(w, 3, [{}], s);
  assert.ok(caught);
  assert.equal(disc.alive, false);
  assert.equal(s.energy, afterThrow + ab.returns!.refund!);
});

/** A disc on its way back, right at the ship that threw it, and what the next step tells. */
function discAtHand(patch: object, prepare: (s: Ship, disc: Projectile) => void = () => {}): string[] {
  const { w, s, t } = duel('grid_lightjet', 'dominion_wedge', {
    aCfg: withAbility('grid_lightjet', 'primary', patch),
    rules: weightless,
  });
  w.step([{ primary: true }]);
  const disc = w.projectiles[0],
    events: string[] = [];
  Object.assign(disc, { x: s.x, y: s.y, age: 2, returning: true });
  t.x = s.x + 100;
  t.y = s.y;
  prepare(s, disc);
  w.onEvent = (e: SimEvent) => {
    events.push(e.type);
  };
  w.step([]);
  return events;
}

test('a disc that is a mine too does not go off as it is caught', () => {
  const events = discAtHand({ triggerRadius: 80 });
  assert.ok(events.includes('catch'));
  assert.ok(!events.includes('explosion'));
});

test('a disc whose ship is gone fizzles out', () =>
  assert.ok(
    discAtHand({}, (s) => {
      s.alive = false;
    }).includes('fizzle'),
  ));

test('an identity disc bounces off the planet', () => {
  const { w, s } = duel('grid_lightjet', 'dominion_wedge');
  s.angle = radians(-Math.PI / 2); // straight down at the planet
  w.step([{ primary: true }]);
  const disc = w.projectiles[0];
  run(w, 0.5);
  assert.ok(disc.alive);
  assert.ok(disc.bounces < ability(s.cfg, 'primary', 'projectile').bounces!);
});

test("a spore mine drops out the back with 80% of the ship's speed, and lasts", () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  s.vx = 200;
  t.x = 1500;
  t.y = 1200; // out of its way
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  assert.ok(mine.x < s.x - s.r, 'behind the ship');
  assert.ok(Math.abs(mine.vx - 160) < 3, `80% of the ship's speed (${mine.vx})`);
  t.cloak = Infinity; // nothing for it to chase
  hold(w, 60, [{}], t, s);
  assert.ok(mine.alive, 'still around after a minute');
});

test('a spore mine catches a ship that comes after the Leech or passes slowly by', () => {
  // Where the enemy is from the Leech, how fast the Leech flies (to the right), and the enemy's course.
  for (const [what, x, leechSpeed, vx, vy] of [
    ['chasing the Leech', -300, 200, 200, 0],
    ['meeting it head-on', 400, 150, -150, 0],
    ['flying away slowly ahead', 300, 200, 100, 0],
    ['crossing slowly ahead', 300, 200, 0, 100],
  ] as const) {
    const { w, s, t } = duel('mine_layer', 'talon_interceptor', { rules: weightless });
    s.vx = leechSpeed;
    t.x = x;
    t.vx = vx;
    t.vy = vy;
    const crew = t.crew;
    w.step([{ secondary: true }]);
    for (let i = 0; i < 8 / w.dt && t.crew === crew; i++) {
      w.step([{}]);
      if (i === 60) {
        s.x = -2000;
        s.y = -1000;
        s.vx = 0;
      }
    } // the ships don't meet
    assert.equal(t.crew, crew - ability(s.cfg, 'secondary', 'projectile').damage, what);
  }
});

test('a spore mine never circles a ship that sits still, whichever way it was thrown', () => {
  for (const away of [200, 400])
    for (let angle = 0; angle <= 180; angle += 30)
      for (const leechSpeed of [0, 250]) {
        const { w, s, t } = duel('mine_layer', 'talon_interceptor', { rules: weightless });
        s.vx = leechSpeed;
        t.x = away * Math.cos(fromDegrees(angle));
        t.y = s.y + away * Math.sin(fromDegrees(angle));
        const crew = t.crew;
        w.step([{ secondary: true }]);
        for (let i = 0; i < 8 / w.dt && t.crew === crew; i++) hold(w, w.dt, [{}], t);
        assert.ok(t.crew < crew, `enemy ${away} away, ${angle} degrees off the nose, Leech at ${leechSpeed}`);
      }
});

test('a drifting shot is pulled toward the enemy, but never past its top drift speed', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  mine.x = 0;
  mine.y = 1200;
  mine.vx = mine.vy = 0;
  s.x = -900;
  t.x = 0;
  t.y = 0;
  let fastest = 0;
  for (let i = 0; i < 3 / w.dt; i++) {
    hold(w, w.dt, [{}], t, s);
    fastest = Math.max(fastest, speedOf(mine));
  }
  assert.ok(mine.vy < 0 && Math.abs(mine.vx) < 1, 'straight at the enemy');
  assert.ok(Math.abs(fastest - ab.drift!.maxSpeed) < 1, `reaches its top speed and no more (${fastest})`);
});

test('a drifting shot that flies past the enemy loses its sideways speed', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  Object.assign(mine, { x: 0, y: 900, vx: 0, vy: 100 });
  s.x = -900;
  t.x = 1200;
  t.y = 900;
  hold(w, 1.5, [{}], t, s);
  assert.ok(Math.abs(mine.vy) < 20, `still flies up at ${mine.vy}`);
});

test('a mine that has crept up to the enemy goes off', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge');
  const ab = ability(s.cfg, 'secondary', 'projectile');
  w.step([{ secondary: true }]);
  const mine = w.projectiles[0];
  mine.x = 0;
  mine.y = 400;
  mine.vx = mine.vy = 0;
  s.x = -900;
  t.x = 0;
  t.y = 400 - (ab.triggerRadius! + t.r + 30);
  const crew = t.crew;
  hold(w, 3, [{}], t, s);
  assert.equal(mine.alive, false);
  assert.equal(t.crew, crew - ab.damage);
});

test('a hit says what struck the ship, so it can sound like it', () => {
  const struck = (shooter: string) => {
    const { w } = duel(shooter, 'iron_swarm');
    const hits: SimEvent[] = [];
    w.onEvent = (e: SimEvent) => {
      if (e.type === 'hit' || e.type === 'deflect') hits.push(e);
    };
    run(w, 1, [{ primary: true }]);
    return hits[0]?.type === 'hit' ? hits[0].by : undefined;
  };
  assert.deepEqual(struck('singularity_frigate'), { look: 'slug', kinetic: true });
  assert.deepEqual(struck('talon_interceptor'), { look: 'bolt', kinetic: false });
});

test('a shield or invulnerability stops shots, beams, blasts and corrosion, all of it, and only while it is up', () => {
  const weapons = [
    ['iron_swarm', 'primary'],
    ['chrome_raider', 'primary'],
    ['wraithsong_corsair', 'primary'],
    ['ragnarok_ark', 'secondary'],
    ['hex_bloom', 'primary'],
  ] as const;
  for (const [id, slot] of weapons) {
    /** Crew lost to one use of the weapon with `guard` up for 2 seconds (or until a bomb on a timer has gone off), in which it lands, and in the 3 after; then to a second use. */
    const lost = (guard: 'shield' | 'invuln' | null) => {
      const { w, s, t } = duel(id, 'dominion_wedge');
      let landed = 0;
      w.onEvent = (e: SimEvent) => {
        if ((e.type === 'hit' || e.type === 'deflect') && e.id === t.id) landed++;
      };
      const ab = s.cfg[slot],
        up = ab?.type === 'projectile' && ab.fuse ? ab.lifetime + 0.5 : 2;
      if (guard) t[guard] = up;
      w.step([{ [slot]: true }]);
      hold(w, up - 0.05, [{}], s, t);
      assert.ok(landed > 0, `${id} landed, ${guard}`);
      hold(w, 3, [{}], s, t);
      const first = t.cfg.crew - t.crew;
      s.energy = s.cfg.energy.max;
      w.step([{ [slot]: true }]);
      hold(w, 5, [{}], s, t);
      return [first, t.cfg.crew - t.crew - first];
    };
    const [full, again] = lost(null);
    assert.ok(full > 0 && again === full, id);
    assert.deepEqual(lost('shield'), [0, full], `${id} against a shield`);
    assert.deepEqual(lost('invuln'), [0, full], `${id} against invulnerability`);
  }
});

test('no weapon or drone that seeks a target goes for a cloaked ship', () => {
  /** Each says whether the weapon went for the enemy, `t`. */
  const latching = (id: string) => (cloak: number) => {
    const { w, t } = duel(id, 'dominion_wedge');
    // up and to the side
    t.y = 1100;
    t.cloak = cloak;
    w.step([{ secondary: true }]);
    const d = w.drones[0],
      from = courseOf(d);
    run(w, 0.3);
    return Math.abs(normAngle(courseOf(d) - from)) > 0.1;
  };
  const seekers: Record<string, (cloak: number) => boolean> = {
    leech: latching('shard_lattice'),
    boarder: latching('ravager_hulk'),
    swarmer: latching('hive_kraken'),
    'stasis web': (cloak) => {
      const { w, t } = duel('stasis_warden', 'dominion_wedge', { rules: weightless });
      t.vy = 100;
      t.cloak = cloak;
      run(w, 0.3, [{ secondary: true }]);
      return t.vy < 99;
    },
    'chain arc': (cloak) => {
      const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
      // off the beam's line
      t.y = 520;
      t.cloak = cloak;
      w.spawnAsteroid({ r: 15, x: 250, y: 400, vx: 0, vy: 0 });
      w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
      return t.crew < t.cfg.crew;
    },
    'auto-aimed laser': (cloak) => {
      const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
      t.cloak = cloak;
      const { energy } = s;
      const fired = w.useAbility(s, 'primary');
      assert.equal(s.energy < energy, fired, 'free when there is nothing to shoot at');
      return fired && t.crew < t.cfg.crew;
    },
    'tractor beam': (cloak) => {
      const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
      t.cloak = cloak;
      w.step([{ secondary: true }]);
      assert.equal(t.vx < 0, s.tractorTarget === t);
      return s.tractorTarget === t;
    },
    'homing shot': (cloak) => {
      const { w, t } = duel('zealot_lantern', 'dominion_wedge');
      // up and to the side
      t.y = 900;
      t.cloak = cloak;
      w.step([{ primary: true }]);
      const from = courseOf(w.projectiles[0]);
      run(w, 0.3);
      return courseOf(w.projectiles[0]) - from > 0.1;
    },
    'drifting mine': (cloak) => {
      const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
      // up and to the side
      t.x = 600;
      t.y = 1000;
      t.cloak = cloak;
      w.useAbility(s, 'secondary');
      run(w, 0.3);
      return w.projectiles[0].vy > 0;
    },
    'knife missile': (cloak) => {
      const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
      t.cloak = cloak;
      w.useAbility(s, 'primary');
      run(w, 0.3);
      return w.projectiles[0].launched;
    },
    'transporter charge': (cloak) => {
      const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
      t.cloak = cloak;
      return w.useAbility(s, 'secondary');
    },
    fighter: (cloak) => {
      const { w, s, t } = duel('bastion_carrier', 'dominion_wedge');
      t.cloak = cloak;
      w.useAbility(s, 'secondary');
      run(w, 0.8);
      return w.projectiles.length > 0;
    },
  };
  for (const [name, wentForIt] of Object.entries(seekers)) {
    assert.equal(wentForIt(0), true, `${name}, enemy in plain sight`);
    assert.equal(wentForIt(5), false, `${name}, enemy cloaked`);
  }
});

/** A transporter charge shot down among both sides' ships, drones and shots, and a rock tough enough to outlast it. */
function blown() {
  const ark: ShipConfig = { ...byId('ragnarok_ark'), primary: byId('hive_kraken').secondary }; // with drones of its own
  const { w, s, t } = duel('ragnarok_ark', 'bastion_carrier', { aCfg: ark, rules: weightless });
  const blast = ability(ark, 'secondary', 'projectile').explode!;
  w.useAbility(s, 'secondary');
  const bomb = w.projectiles[0];
  w.useAbility(t, 'secondary');
  w.useAbility(s, 'primary');
  w.useAbility(t, 'primary');
  const enemyDrone = w.drones.find((d) => d.owner === t)!,
    ownDrone = w.drones.find((d) => d.owner === s)!;
  const [shell, farShell] = w.projectiles.filter((p) => p.owner === t);
  const ownShot = Object.assign(w.projectiles[w.projectiles.length - 1], { owner: s });
  const rock = w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 40 }),
    hp = blast.damage + 5;
  rock.hp = hp;
  const { x, y } = bomb;
  Object.assign(t, { x: x + 100, y });
  Object.assign(s, { x: x - 60, y });
  Object.assign(rock, { x, y: y + 80 });
  for (const e of [enemyDrone, ownDrone, shell, ownShot]) Object.assign(e, { x, y: y - 50, vx: 0, vy: 0 });
  Object.assign(farShell, { x, y: y - blast.radius - farShell.r - 5 });
  shootDown(w, bomb);
  return { s, t, blast, enemyDrone, ownDrone, shell, farShell, ownShot, rock, hp };
}

test('a blast hurts an enemy ship, whose crew are also short of those gone in its drones', () => {
  const { t, blast } = blown(),
    { droneCrew, count } = ability(t.cfg, 'secondary', 'summon');
  assert.equal(t.crew, t.cfg.crew - blast.damage - droneCrew * count);
});

test('a blast pushes a ship straight away from it', () => {
  const { t } = blown();
  assert.ok(t.vx > 0 && Math.abs(t.vy) < 1e-9, `${t.vx}, ${t.vy}`);
});

test('a blast hurts and pushes rocks', () => {
  const { rock, hp, blast } = blown();
  assert.equal(rock.hp, hp - blast.damage);
  assert.ok(rock.vy > 0);
});

test('a blast kills enemy drones and wipes out enemy shots', () => {
  const { enemyDrone, shell } = blown();
  assert.equal(enemyDrone.alive, false);
  assert.equal(shell.alive, false);
});

test('a blast leaves alone what is out of its reach', () => assert.ok(blown().farShell.alive));

test("a blast spares its own side's ship, drones and shots", () => {
  const { s, ownDrone, ownShot } = blown();
  assert.deepEqual([s.crew, s.vx, ownDrone.alive, ownShot.alive], [s.cfg.crew, 0, true, true]);
});

test('a kinetic shot shoves what it hits by its momentum, and an energy shot does not', () => {
  for (const [id, kinetic] of [
    ['singularity_frigate', true],
    ['talon_interceptor', false],
  ] as const) {
    const { w, s, t } = duel(id, 'dominion_wedge', { rules: weightless });
    const rock = w.spawnAsteroid({ x: 0, y: 800, vx: 0, vy: 0, r: 30 });
    const { speed, mass = 0 } = ability(s.cfg, 'primary', 'projectile');
    assert.equal(mass > 0, kinetic);
    for (const target of [t, rock]) {
      w.useAbility(s, 'primary');
      const shot = w.projectiles[w.projectiles.length - 1];
      Object.assign(shot, { x: target.x - target.r, y: target.y });
      w.collide();
      assert.equal(shot.alive, false);
      assert.ok(Math.abs(target.vx - (speed * mass) / target.mass) < 1e-9, `${id} on a ${target.kind}: ${target.vx}`);
      s.cd.primary = 0;
    }
  }
});

test('a mine arms before it goes off', () => {
  const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
  w.useAbility(s, 'secondary');
  const mine = w.projectiles[0];
  Object.assign(mine, { x: t.x - t.r - 40, y: t.y });
  const arming = still.combat.projectileArmTime * 2;
  run(w, arming - 0.05);
  assert.ok(mine.alive, 'the enemy is close enough, but it is not armed yet');
  assert.equal(t.crew, t.cfg.crew);
  run(w, 0.1);
  assert.equal(mine.alive, false);
  assert.equal(t.crew, t.cfg.crew - ability(s.cfg, 'secondary', 'projectile').damage);
});

test('a ship can fly into its own shot once it has armed, unless own shots are set not to hurt', () => {
  const hurt = (ownShotsHurt: boolean, age: number) => {
    const { w, s } = duel('talon_interceptor', 'dominion_wedge', {
      rules: { ...still, combat: { ...still.combat, ownShotsHurt } },
    });
    w.useAbility(s, 'primary');
    Object.assign(w.projectiles[0], { x: s.x, y: s.y, age });
    w.collide();
    return s.crew < s.cfg.crew;
  };
  const arm = still.combat.projectileArmTime;
  assert.equal(hurt(true, arm + 0.01), true);
  assert.equal(hurt(true, arm - 0.01), false, 'not armed yet');
  assert.equal(hurt(false, arm + 0.01), false, 'own shots do not hurt');
});

test('a holo-field decides once per shot whether it passes', () => {
  const { w, s, t } = duel('iron_swarm', 'wraithsong_corsair');
  const field = (evadeChance: number) => {
    t.buff = { ab: { ...ability(t.cfg, 'secondary', 'buff'), evadeChance }, t: 9 };
  };
  field(1);
  w.useAbility(s, 'primary');
  const shot = w.projectiles[0];
  Object.assign(shot, { x: t.x - t.r, y: t.y });
  w.collide();
  field(0); // it would be hit now if the field were asked again
  Object.assign(shot, { x: t.x, y: t.y });
  w.collide();
  assert.ok(shot.alive);
  assert.equal(t.crew, t.cfg.crew);
});

test('two shots that can be shot down take each other out', () => {
  const { w, s, t } = duel('talon_interceptor', 'talon_interceptor');
  w.useAbility(s, 'secondary');
  w.useAbility(t, 'secondary');
  const [a, b] = w.projectiles;
  Object.assign(a, { x: 0, y: 900 });
  Object.assign(b, { x: a.r + b.r, y: 900 });
  w.collide();
  assert.deepEqual([a.alive, b.alive], [false, false]);
});

/** A Teardrop whose needles pierce but can't be shot down, which only a mod has. */
const unstopped = withAbility('teardrop_probe', 'primary', { stoppedByShots: false });

test('a shot that shoots down a missile or a mine is used up, unless it pierces or is flak', () => {
  /** Puts player 1's shot in the middle of two of player 2's, and says what is left. */
  const meet = (id: string, slot: Slot, foe: string, foeSlot: Slot, first = true, aCfg = byId(id)) => {
    const { w, s, t } = duel(id, foe, { aCfg, rules: weightless });
    const fire = [
      () => w.useAbility(s, slot),
      () => {
        w.useAbility(t, foeSlot);
        t.cd[foeSlot] = 0;
        w.useAbility(t, foeSlot);
      },
    ];
    for (const f of first ? fire : fire.reverse()) f();
    for (const p of w.projectiles) Object.assign(p, { x: 0, y: 900 });
    const shot = w.projectiles.find((p) => p.owner === s)!;
    w.collide();
    const left = () => w.projectiles.filter((p) => p.alive && p.owner === t).length;
    return { w, shot, left: left() };
  };
  // Whichever was fired first.
  for (const first of [true, false]) {
    const bolt = meet('talon_interceptor', 'primary', 'talon_interceptor', 'secondary', first);
    assert.deepEqual([bolt.shot.alive, bolt.left], [false, 1], 'a bolt stops at the first missile');
  }
  const mine = meet('talon_interceptor', 'primary', 'mine_layer', 'secondary');
  assert.deepEqual([mine.shot.alive, mine.left], [false, 1], 'and at the first mine');
  const flak = meet('torch_corvette', 'primary', 'talon_interceptor', 'secondary');
  assert.deepEqual([flak.shot.alive, flak.left], [true, 0], 'flak flies on');
  const piercing = meet('teardrop_probe', 'primary', 'talon_interceptor', 'secondary', true, unstopped);
  assert.deepEqual([piercing.shot.alive, piercing.left], [true, 0], 'and so does a piercing shot');
});

test('fast shots that fly at each other never skip past one another between two steps', () => {
  for (const id of ['teardrop_probe', 'talon_interceptor'])
    for (const beside of [0, 5])
      for (let start = 0; start < 20; start++) {
        const { w, s, t } = duel('teardrop_probe', id, { rules: weightless });
        w.useAbility(s, 'primary');
        w.useAbility(t, 'primary');
        const needle = w.projectiles.find((p) => p.owner === s)!,
          shot = w.projectiles.find((p) => p.owner === t)!;
        w.projectiles = [needle, shot];
        Object.assign(needle, { x: 0, y: 900, vx: 900, vy: 0 });
        Object.assign(shot, { x: 200 + start * 0.8, y: 900 + beside, vx: -900, vy: 0 });
        run(w, 0.2);
        assert.deepEqual([needle.alive, shot.alive], [false, false], `${id}, ${beside} beside, from ${shot.x}`);
      }
});

/** Player 1's shot where player 2's needle is: which are left. */
function meet(id: string, slot: Slot = 'primary', { first = true, aCfg = byId(id) } = {}) {
  const { w, s, t } = duel(id, 'teardrop_probe', { aCfg, rules: weightless });
  const fire = [() => w.useAbility(s, slot), () => w.useAbility(t, 'primary')];
  for (const f of first ? fire : fire.reverse()) f();
  const shot = w.projectiles.find((p) => p.owner === s)!,
    needle = w.projectiles.find((p) => p.owner === t)!;
  w.projectiles = w.projectiles.filter((p) => p === shot || p === needle); // (some fire several)
  for (const p of w.projectiles) Object.assign(p, { x: 0, y: 900 });
  w.collide();
  return [shot.alive, needle.alive];
}
/** Whether the other shot and then the needle are left when they meet. */
const MEETINGS: [string, () => boolean[], boolean[]][] = [
  [
    'a needle and a bolt fired before it take each other out',
    () => meet('talon_interceptor', 'primary', { first: true }),
    [false, false],
  ],
  [
    'a needle and a bolt fired after it take each other out',
    () => meet('talon_interceptor', 'primary', { first: false }),
    [false, false],
  ],
  ['two needles take each other out', () => meet('teardrop_probe'), [false, false]],
  ['a needle and a missile take each other out', () => meet('talon_interceptor', 'secondary'), [false, false]],
  [
    'a shot that pierces flies on through a needle',
    () => meet('teardrop_probe', 'primary', { aCfg: unstopped }),
    [true, false],
  ],
  ['flak flies on through a needle', () => meet('torch_corvette'), [true, false]],
];
for (const [name, met, left] of MEETINGS) test(name, () => assert.deepEqual(met(), left));

test('a beam destroys the first needle in its way, and stops there', () => {
  const { w, s, t } = duel('nova_ascendant', 'teardrop_probe', { rules: weightless });
  w.useAbility(t, 'primary');
  const [needle] = w.projectiles;
  Object.assign(needle, { x: 125, y: 400, vx: 0, vy: 0 });
  w.step([{}, {}]); // (a beam passes shots fired in the same step)
  w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
  assert.equal(needle.alive, false);
  assert.equal(t.crew, t.cfg.crew);
});

/** A shot that meets an enemy missile, and what is left of the two. */
function meetsMissile(id: string, slot: Slot, aCfg = byId(id), foe = 'talon_interceptor') {
  const { w, s, t } = duel(id, foe, { aCfg, rules: weightless });
  w.useAbility(s, slot);
  const [shot] = w.projectiles;
  w.useAbility(t, 'secondary');
  for (const p of w.projectiles) Object.assign(p, { x: 0, y: 900 });
  w.collide();
  return { w, shot, missile: w.projectiles.find((p) => p.owner === t)! };
}

test('a gravity charge that shoots a missile down leaves its well there', () => {
  const { w, shot, missile } = meetsMissile('singularity_frigate', 'secondary');
  assert.deepEqual([shot.alive, missile.alive, w.wells.length], [false, false, 1]);
});

test('a storm that shoots a missile down starts there', () => {
  const { w, shot, missile } = meetsMissile('psion_arbiter', 'secondary');
  assert.deepEqual([shot.alive, missile.alive, w.zones.length], [false, false, 1]);
});

test('a disruptor that shoots a missile down goes off there', () => {
  const { w, shot, missile } = meetsMissile('formic_breaker', 'secondary');
  assert.deepEqual([shot.alive, missile.alive], [false, false]);
  assert.ok(w.events.some((e) => e.type === 'explosion' && e.what === 'blast'));
});

test('a disc that shoots a missile down turns back', () => {
  const { shot, missile } = meetsMissile('grid_lightjet', 'primary');
  assert.deepEqual([shot.alive, shot.returning, missile.alive], [true, true, false]);
});

test('a bomb on a timer flies on past a missile', () => {
  const { shot, missile } = meetsMissile('ragnarok_ark', 'secondary');
  assert.deepEqual([shot.alive, missile.alive], [true, false]);
});

// Two that only a mod has.
test('a mine for a ship flies on past a missile', () => {
  const { shot, missile } = meetsMissile(
    'mine_layer',
    'secondary',
    withAbility('mine_layer', 'secondary', { shootable: false }),
  );
  assert.deepEqual([shot.alive, missile.alive], [true, false]);
});

test('a shell that hits a missile bursts there', () => {
  const { w, shot, missile } = meetsMissile(
    'bastion_carrier',
    'primary',
    withAbility('bastion_carrier', 'primary', { destroysProjectiles: false }),
  );
  assert.deepEqual([shot.alive, missile.alive, w.zones.length], [false, false, 1]);
});

test('a nova bomb that is hit goes off, and its blast takes what the shot carried with it', () => {
  const { w, shot, missile } = meetsMissile('singularity_frigate', 'secondary', undefined, 'nova_ascendant');
  assert.deepEqual([shot.alive, missile.alive, w.wells.length], [false, false, 0]);
});

// Which only a mod has.
test('a flak shell that can be shot down bursts when it is hit, and takes what the shot carried with it', () => {
  const { w, s, t } = duel('singularity_frigate', 'bastion_carrier', {
    bCfg: withAbility('bastion_carrier', 'primary', { destroysProjectiles: false, shootable: true }),
    rules: weightless,
  });
  w.useAbility(s, 'secondary');
  w.useAbility(t, 'primary');
  for (const p of w.projectiles) Object.assign(p, { x: 0, y: 900 });
  w.collide();
  assert.deepEqual([w.zones.length, w.wells.length], [1, 0]);
});

test('a claw or a corroding shot that destroys the ship leaves nothing on the wreck', () => {
  for (const [id, slot] of [
    ['scrap_krusha', 'secondary'],
    ['hex_bloom', 'primary'],
  ] as const) {
    const { w, s, t } = duel(id, 'red_marlin', { rules: weightless });
    w.useAbility(s, slot);
    t.crew = 1;
    for (const p of w.projectiles) Object.assign(p, { x: t.x, y: t.y });
    w.collide();
    assert.equal(t.alive, false, id);
    assert.deepEqual([s.tether, t.dots.length], [null, 0]);
  }
});

test('a piercing shot goes on through a ship to what is behind it, hitting each once', () => {
  const { w, s, t } = duel('teardrop_probe', 'dominion_wedge');
  const rock = w.spawnAsteroid({ x: 450, y: 400, vx: 0, vy: 0, r: 34 }),
    hp = rock.hp;
  const { damage } = ability(s.cfg, 'primary', 'projectile');
  w.step([{ primary: true }]);
  hold(w, 0.7, [{}], t, rock);
  assert.equal(t.crew, t.cfg.crew - damage);
  assert.equal(rock.hp, hp - damage);
});

test('a knife missile that breaks off has its strike time to find its mark', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const strikeTime = ability(s.cfg, 'primary', 'projectile').orbit!.strikeTime!;
  w.useAbility(s, 'primary');
  w.step([{}]);
  const knife = w.projectiles[0];
  assert.ok(knife.launched);
  t.y = -1200;
  t.x = 2300; // gone, out of its reach
  run(w, strikeTime - 0.1);
  assert.ok(knife.alive);
  run(w, 0.2);
  assert.equal(knife.alive, false);
});

test('a knife missile lives no longer than its lifetime from when it was thrown, however late it breaks off', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const { lifetime, orbit } = ability(s.cfg, 'primary', 'projectile');
  const left = 1;
  assert.ok(left < orbit!.strikeTime!);
  t.x = 2300;
  t.y = -1200; // far off
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  run(w, lifetime - left);
  assert.ok(knife.alive && !knife.launched, 'still circling');
  t.x = s.x + orbit!.strikeRange - orbit!.radius;
  t.y = s.y;
  w.step([{}]);
  assert.ok(knife.launched);
  t.x = 2300;
  t.y = -1200; // gone again, out of its reach
  run(w, left - 0.1);
  assert.ok(knife.alive);
  run(w, 0.2);
  assert.equal(knife.alive, false);
});

test('a knife missile with no lifetime still has only its strike time once it breaks off', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { lifetime: 0 }),
  });
  const { strikeTime } = ability(s.cfg, 'primary', 'projectile').orbit!;
  t.x = 2300;
  t.y = -1200; // far off
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  run(w, 20);
  assert.ok(knife.alive && !knife.launched, 'still circling');
  t.x = 300;
  t.y = s.y;
  w.step([{}]);
  assert.ok(knife.launched);
  t.x = 2300;
  t.y = -1200;
  run(w, strikeTime! - 0.1);
  assert.ok(knife.alive);
  run(w, 0.2);
  assert.equal(knife.alive, false);
});

test('a knife missile with no lifetime has none again once an effector turns it round in mid-strike', () => {
  const { w, s, t } = duel('polite_disagreement', 'polite_disagreement', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { lifetime: 0 }),
  });
  t.x = s.x + 300;
  t.y = s.y;
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  w.step([{}]);
  assert.ok(knife.launched && knife.lifetime);
  subvertShot(w, t, knife, ability(t.cfg, 'secondary', 'area'));
  assert.equal(knife.owner, t);
  assert.equal(knife.lifetime, 0);
});

test('a knife missile is used up on a rock or a shot that can be shot down, circling or striking', () => {
  for (const launched of [false, true])
    for (const what of ['rock', 'missile', 'mine'] as const) {
      const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
      t.x = 2300;
      t.y = -1200;
      w.useAbility(s, 'primary');
      w.step([{}]);
      const knife = w.projectiles[0];
      knife.launched = launched;
      const at = { x: knife.x, y: knife.y, vx: 0, vy: 0 };
      const other =
        what === 'rock'
          ? w.spawnAsteroid({ ...at, r: 34 })
          : spawnProjectile(w, t, {
              ...at,
              angle: radians(0),
              speed: 0,
              ab: {
                damage: 1,
                radius: 6,
                lifetime: 5,
                mass: 0,
                gravity: false,
                color: '#ffffff',
                look: 'missile',
                shootable: true,
                ...(what === 'mine' ? { triggerRadius: 20 } : {}),
              },
            });
      const hp = other.kind === 'asteroid' ? other.hp : 0;
      w.step([{}]);
      const name = `${what}, ${launched ? 'striking' : 'circling'}`;
      assert.equal(knife.alive, false, name);
      if (other.kind === 'asteroid') assert.ok(other.hp < hp, name);
      else assert.equal(other.alive, false, name);
    }
});

test('a volley fans out over its spread, jitter stays within its limit, and alternating muzzles take turns', () => {
  const courses = (id: string, volleys: number) => {
    const { w, s } = duel(id, 'dominion_wedge', { rules: weightless });
    for (let i = 0; i < volleys; i++) {
      s.energy = 99;
      s.cd.primary = 0;
      s.salvo.primary = null;
      w.useAbility(s, 'primary');
    }
    return w.projectiles.map((p) => courseOf(p));
  };
  const fan = ability(byId('paradox_box'), 'primary', 'projectile'),
    spread = toRadians(fan.spread!);
  const shots = courses('paradox_box', 1);
  assert.equal(shots.length, fan.count);
  shots.forEach((a, i) => assert.ok(Math.abs(a - (i / (shots.length - 1) - 0.5) * spread) < 1e-9, `shot ${i} at ${a}`));

  const jitter = toRadians(ability(byId('variable_kestrel'), 'primary', 'projectile').jitter!);
  const wobble = courses('variable_kestrel', 60);
  assert.ok(Math.max(...wobble) > jitter / 2 && Math.min(...wobble) < -jitter / 2, 'to both sides');
  assert.ok(wobble.every((a) => Math.abs(a) <= jitter));

  const twin = withAbility('starwing_brawler', 'primary', {
    muzzles: [
      { x: 12, y: 5 },
      { x: 12, y: -5 },
    ],
    alternateMuzzles: true,
  });
  const { w, s } = duel('starwing_brawler', 'dominion_wedge', { aCfg: twin });
  for (let i = 0; i < 4; i++) {
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
  }
  assert.deepEqual(
    w.projectiles.map((p) => Math.round(p.y - s.y)),
    [5, -5, 5, -5],
  );
});

test('a volley sends only as many shots as the ship may have out, still evenly spread', () => {
  const { w, s } = duel('iron_swarm', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('iron_swarm', 'primary', {
      type: 'projectile',
      count: 3,
      spread: 40,
      jitter: 0,
      maxActive: 5,
      lifetime: 9,
    }),
  });
  const fire = () => {
    const n = w.projectiles.length;
    s.energy = 99;
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
    return w.projectiles.slice(n).map((p) => Math.round(toDegrees(p.angle)));
  };
  assert.deepEqual([fire(), fire(), fire()], [[-20, 0, 20], [-20, 20], []]);
});

test('a volley cut short is shared among the sides and muzzles', () => {
  for (const patch of [
    { sides: [90, -90] },
    {
      muzzles: [
        { x: 0, y: 10 },
        { x: 0, y: -10 },
      ],
      spacing: 1,
    },
  ]) {
    const { w, s } = duel('iron_swarm', 'dominion_wedge', {
      rules: weightless,
      aCfg: withAbility('iron_swarm', 'primary', {
        type: 'projectile',
        count: 3,
        spread: 0,
        jitter: 0,
        maxActive: 4,
        ...patch,
      }),
    });
    s.energy = 99;
    w.useAbility(s, 'primary');
    assert.deepEqual(
      [1, -1].map((side) => w.projectiles.filter((p) => (p.y - s.y) * side > 0).length),
      [2, 2],
    );
  }
});

test('a charged shot is not started with all shots out, but one already paid for is always fired', () => {
  const { w, s, t } = duel('red_marlin', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('red_marlin', 'primary', { maxActive: 1, lifetime: 9 }),
  });
  t.x = 2000;
  run(w, 0.2, [{ primary: true }]);
  run(w, 0.5, [{}]);
  assert.equal(w.projectiles.length, 1);
  const [first] = w.projectiles;
  s.energy = 10;
  w.step([{ primary: true }]);
  assert.equal(s.holdCharge, null);
  assert.ok(s.energy >= 10);
  w.step([{}]);
  first.owner = t; // stolen while the next one charges, and turned back
  first.launcher = s;
  run(w, 0.2, [{ primary: true }]);
  assert.ok(s.holdCharge);
  first.owner = s;
  w.step([{}]);
  assert.equal(w.projectiles.length, 2);
});

test('a gunpod burst is paid for once and goes on after a tap, each round where the nose points by then', () => {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', {
    aCfg: withAbility('variable_kestrel', 'primary', { jitter: degrees(0) }),
    rules: weightless,
  });
  const gun = ability(s.cfg, 'primary', 'projectile'),
    { count, interval } = gun.salvo!;
  s.angle = radians(Math.PI / 2); // away from the enemy
  const full = s.energy;
  w.step([{ primary: true }]);
  assert.equal(w.projectiles.length, 1);
  assert.equal(s.energy, full - gun.energyCost);
  run(w, interval * (count + 2), [{ left: true }]);
  const headings = w.projectiles.map((p) => normAngle(radians(p.angle - Math.PI / 2)));
  assert.equal(headings.length, count);
  headings.slice(1).forEach((a, i) => assert.ok(a > headings[i], 'each round is further round to the left'));
  assert.equal(s.salvo.primary, null);
});

test("held fire leaves a full repeat between one burst's last round and the next burst", () => {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', { rules: weightless });
  const { count, interval } = ability(s.cfg, 'primary', 'projectile').salvo!;
  const rounds: number[] = [];
  w.onEvent = (e) => {
    if (e.type === 'ability') rounds.push(w.time);
  };
  run(w, 0.7, [{ primary: true }]);
  assert.ok(rounds.length >= 2 * count, `${rounds.length} rounds`);
  rounds.slice(1).forEach((at, i) => {
    const gap = at - rounds[i],
      least = (i + 1) % count ? interval : w.repeatInterval.primary;
    assert.ok(
      gap > least - 1.01 * w.dt && gap < least + 1.01 * w.dt,
      `round ${i + 1} came ${gap} s after the one before`,
    );
  });
});

/** A Kestrel pointed away from its enemy, with these changes to its gun and its second ability, and a count of the rounds each slot fires. */
function burster(gun: object, secondary?: Ability) {
  const cfg = withAbility('variable_kestrel', 'primary', { energyCost: 1, ...gun });
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', {
    aCfg: secondary ? { ...cfg, secondary } : cfg,
    rules: weightless,
  });
  s.angle = radians(Math.PI / 2);
  const rounds = { primary: 0, secondary: 0 };
  w.onEvent = (e) => {
    if (e.type === 'ability' && e.id === s.id) rounds[e.slot]++;
  };
  return { w, s, t, rounds };
}
const five = { salvo: { count: 5, interval: 0.1 } };

type Burster = ReturnType<typeof burster>;
const thenPress = ({ w }: Burster) => {
  w.step([{ secondary: true }]);
};
// Rounds so far apart that the cloak or the jump is over before the next is due.
const slow = { salvo: { count: 3, interval: 0.55 } };
/** What happens after the first round of a burst, and how many rounds it then comes to. */
const BURSTS: [string, number, (b: Burster) => void, object?, Ability?][] = [
  ['a burst left alone fires all its five rounds', 5, () => {}],
  [
    'a shutdown ends a burst for good',
    1,
    ({ w, s }) => {
      applyStatus(w, s, { kind: 'shutdown', duration: 1 }, '#ffffff');
    },
  ],
  [
    'a ship that blows up fires no more of its burst',
    1,
    ({ w, s }) => {
      damageShip(w, s, 99);
      assert.equal(s.salvo.primary, null);
    },
  ],
  ['a cloak ends a burst for good', 1, thenPress, five, byId('kharr_raptor').secondary],
  ['a jump ends a burst for good', 1, thenPress, five, byId('chrome_raider').secondary],
  [
    'a cloak that is off again has still ended the burst',
    1,
    ({ w, s }) => {
      w.step([{ secondary: true }]);
      damageShip(w, s, 1);
      assert.equal(s.cloak, 0);
    },
    slow,
    byId('kharr_raptor').secondary,
  ],
  [
    'a jump made at once has still ended the burst',
    1,
    thenPress,
    slow,
    { ...byId('chrome_raider').secondary, spoolTime: 0 } as Ability,
  ],
  ['a beam that starts to charge ends a burst for good', 1, thenPress, five, byId('dawnstar_battleship').secondary],
  // The shots are gone well before the burst would be over.
  [
    'a burst with all its shots out does not start up again when they are gone',
    2,
    () => {},
    { salvo: { count: 5, interval: 0.1 }, maxActive: 2, lifetime: 0.25 },
  ],
];
for (const [name, rounds, spoil, gun = five, secondary] of BURSTS) {
  test(name, () => {
    const b = burster(gun, secondary);
    b.w.step([{ primary: true }]);
    spoil(b);
    run(b.w, 0.6);
    assert.equal(b.s.salvo.primary, null);
    assert.equal(b.rounds.primary, rounds);
  });
}

test('a burst that starts from a cloak goes on, as the shot takes the cloak off', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', {
    aCfg: withAbility('kharr_raptor', 'primary', { ...five, count: 1 }),
  });
  s.cloak = 3;
  w.step([{ primary: true }]);
  assert.deepEqual([s.cloak, s.salvo.primary?.left], [0, 4]);
});

test('a charged burst let go of during a jump or a charging beam is one round', () => {
  const gun = {
    ...ability(byId('variable_kestrel'), 'primary', 'projectile'),
    ...five,
    energyCost: 1,
    holdCharge: { maxTime: 1, maxMultiplier: 2 },
  };
  for (const id of ['chrome_raider', 'dawnstar_battleship']) {
    const { w, rounds } = burster(gun, byId(id).secondary);
    w.step([{ primary: true }]);
    w.step([{ primary: true, secondary: true }]);
    run(w, 0.45);
    assert.equal(rounds.primary, 1, id);
  }
});

test('a charged shot let go of under a cloak ends it, hits as hard as any first shot from a cloak, and goes on as a burst', () => {
  const holdCharge = { maxTime: 1, maxMultiplier: 1 };
  const damageOf = (cloaks: boolean, count = 1) => {
    const aCfg = withAbility('kharr_raptor', 'primary', {
      ...five,
      count: 1,
      salvo: { count, interval: 0.1 },
      holdCharge,
    });
    const { w, s } = duel('kharr_raptor', 'dominion_wedge', { aCfg });
    w.step([{ primary: true }]);
    w.step([{ primary: true, secondary: cloaks }]);
    assert.equal(s.cloak > 0, cloaks);
    w.step([{}]);
    assert.deepEqual([s.cloak, s.salvo.primary?.left ?? 0], [0, count - 1]);
    return w.projectiles[0].damage;
  };
  assert.equal(
    damageOf(true),
    damageOf(false) * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier,
  );
  damageOf(true, 5);
});

test('a charged shot begun under a cloak keeps it on until it is let go of, and hits as hard for it', () => {
  const aCfg = withAbility('kharr_raptor', 'primary', { holdCharge: { maxTime: 1, maxMultiplier: 1 } });
  const damageOf = (cloaked: boolean) => {
    const { w, s } = duel('kharr_raptor', 'dominion_wedge', { aCfg });
    w.step([{ secondary: cloaked }]);
    w.step([{ primary: true }]);
    assert.equal(s.cloak > 0, cloaked);
    w.step([{}]);
    assert.equal(s.cloak, 0);
    return w.projectiles[0].damage;
  };
  assert.equal(
    damageOf(true),
    damageOf(false) * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier,
  );
});

test('a held beam ends a cloak as any attack does', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', {
    aCfg: withAbility('kharr_raptor', 'primary', ability(byId('zealot_lantern'), 'secondary', 'channel')),
  });
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  w.step([{ primary: true }]);
  assert.ok(s.channel);
  assert.equal(s.cloak, 0);
});

test('a charged shot that is beamed in needs an enemy in range that it can see, to start it and to let it go', () => {
  const lost: [string, (t: Ship) => void][] = [
    [
      'cloaked',
      (t) => {
        t.cloak = 5;
      },
    ],
    [
      'too far',
      (t) => {
        t.x += 1000;
      },
    ],
  ];
  const gun = { ...five, spawnAt: 'enemy', range: 400, holdCharge: { maxTime: 1, maxMultiplier: 2 } };
  const seen = burster(gun);
  seen.w.step([{ primary: true }]);
  seen.w.step([{}]);
  assert.equal(seen.w.projectiles.length, 1);
  for (const [what, hide] of lost) {
    const before = burster(gun);
    hide(before.t);
    const { energy } = before.s;
    before.w.step([{ primary: true }]);
    assert.deepEqual([before.s.holdCharge, before.s.energy], [null, energy], `${what}: it costs nothing`);
    const { w, s, t } = burster(gun);
    w.step([{ primary: true }]);
    assert.ok(s.holdCharge);
    hide(t);
    w.step([{}]);
    assert.deepEqual([s.holdCharge, w.projectiles.length], [null, 0], what);
  }
});

test('shots beamed in one after another stop once the enemy has cloaked or left their range', () => {
  const arrived = (spoil: (t: Ship) => void) => {
    const { w, t, rounds } = burster({ ...five, spawnAt: 'enemy', range: 400 });
    w.step([{ primary: true }]);
    spoil(t);
    run(w, 0.6);
    return rounds.primary;
  };
  assert.deepEqual(
    [
      arrived(() => {}),
      arrived((t) => {
        t.x += 1000;
      }),
      arrived((t) => {
        t.cloak = 5;
      }),
    ],
    [5, 1, 1],
  );
});

test('each slot has a burst of its own', () => {
  const second = {
    ...ability(byId('variable_kestrel'), 'primary', 'projectile'),
    energyCost: 1,
    salvo: { count: 10, interval: 0.1 },
  };
  const both = burster(five, second);
  run(both.w, 0.95, [{ primary: true, secondary: true }]);
  assert.deepEqual(both.rounds, { primary: 10, secondary: 10 });
  // Letting go of a charged shot leaves the other slot's burst alone.
  const charged = burster({ ...five, holdCharge: { maxTime: 1, maxMultiplier: 2 } }, second);
  charged.w.step([{ primary: true }]);
  charged.w.step([{ primary: true, secondary: true }]);
  run(charged.w, 1.2);
  assert.deepEqual(charged.rounds, { primary: 5, secondary: 10 });
});

test('a world saved in the middle of a burst goes on the same once loaded', () => {
  const { w, s } = burster(five),
    copy = burster(five).w;
  run(w, 0.25, [{ primary: true }]);
  assert.ok(s.salvo.primary);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  for (const world of [w, copy]) run(world, 0.4);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.equal(copy.projectiles.length, w.projectiles.length);
});

test('a Talon fires from its wingtips, each in turn, and still hits any ship it faces', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
  for (let i = 0; i < 2; i++) {
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
  }
  const [left, right] = w.projectiles.map((p) => p.y - s.y);
  assert.ok(left > 0.8 * s.r && left < s.r, `${left} to the left`);
  assert.equal(right, -left);
  for (const cfg of ships) assert.ok(left < cfg.radius + w.projectiles[0].r, `passes a ${cfg.id} on both sides`);
});

test('a blast shell that passes close still hurts, once it bursts at the end of its flight', () => {
  const { w, s, t } = duel('chrome_raider', 'dominion_wedge', { rules: weightless });
  const shell = ability(s.cfg, 'primary', 'projectile');
  const end = shell.speed * shell.lifetime + s.r;
  const lost = (gap: number) => {
    t.crew = t.cfg.crew;
    w.step([{ primary: true }]);
    hold(
      w,
      shell.lifetime + 0.1,
      [{}],
      Object.assign(s, { x: -600, y: 600 }),
      Object.assign(t, { x: end - 600, y: 600 + t.r + gap }),
    );
    return t.cfg.crew - t.crew;
  };
  Object.assign(s, { x: -600, y: 600 });
  assert.equal(lost(shell.explode!.radius - 10), shell.explode!.damage);
  assert.equal(lost(shell.explode!.radius + 10), 0);
});

/** The crew an Iron Swarm's one press takes from an enemy this far from its hull. */
const swarmed = (gap: number) => {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { rules: weightless });
  t.x = s.r + t.r + gap;
  w.step([{ primary: true }]);
  hold(w, 1, [{}], s, t);
  return t.cfg.crew - t.crew;
};

test('the Iron Swarm hits twice for one press up close', () => assert.equal(swarmed(150), 2));

test('the Iron Swarm does not reach an enemy further off', () => assert.equal(swarmed(350), 0));

test('the Talon fires from either side in turn', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
  s.energy = s.cfg.energy.max;
  run(w, 0.2, [{ primary: true }]);
  const [first, second] = w.projectiles.map((p) => p.y - s.y);
  assert.ok(first > 4 && second < -4, `${first}, ${second}`);
});
