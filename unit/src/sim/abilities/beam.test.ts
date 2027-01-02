// The lance: a beam that charges while its key is held, with a glow round the nose meanwhile that stops enemy
// shots and drones.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import {
  weightless,
  byId,
  duel,
  run,
  withAbility,
  seated,
  put,
  crewLost,
  eventsOf,
  useAgain,
  stillShot,
  stillAsteroid,
  steps,
} from '../arena.ts';
import { shotOf } from '../projectile/projectile.set-up.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Drone } from '../../../../src/sim/world/entities.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Input, ProjectileAbility } from '../../../../src/config/types.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { degrees, radians, toRadians } from '../../../../src/maths/angles.ts';
import { OURS, ownSide, THEIRS } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

/** A Veiled Crescent, weightless, with an enemy 250 ahead, holding its key down for as long as `holds` says. */
const lance = (options: Parameters<typeof duel>[2] = {}) => {
  const { w, s, t } = duel('veiled_crescent', 'iron_swarm', { rules: weightless, ...options });
  const ab = ability(s.cfg, 'primary', 'beam');
  const holds = (seconds: number, keys: Partial<Input> = {}) => run(w, seconds, [{ primary: true, ...keys }]);
  return { w, s, t, ab, holds, lances: () => eventsOf(w, 'beam').length };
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
/** The same, then let go with an asteroid between it and the enemy. */
const letGoAtAsteroid = () => {
  const one = chargedAndHeld(),
    { w, s } = one;
  const asteroid = stillAsteroid(w, 125, s.y, 15),
    { hp } = asteroid;
  w.step([{}]);
  return { ...one, asteroid, hp };
};

test('a lance takes half a second to charge, and then waits for as long as its key is held', () => {
  const { s, t, ab, lances } = chargedAndHeld();
  assert.equal(ab.chargeTime, 0.5);
  assert.deepEqual([s.charging?.t, lances(), crewLost(t)], [0, 0, 0]);
});

test('holding a charged lance costs nothing more', () => {
  const { s, energy } = chargedAndHeld();
  assert.ok(
    s.energy >= Math.min(s.cfg.energy.max, energy + 2 * s.cfg.energy.regenPerSecond),
    `${s.energy} of ${energy}`,
  );
});

test('a charged lance fires once when its key is let go', () => {
  const { w, s, lances } = letGoAtAsteroid();
  assert.deepEqual([s.charging, lances()], [null, 1]);
  run(w, 1);
  assert.equal(lances(), 1);
});

test('a lance fires through everything in its way', () => {
  const { t, asteroid, hp } = letGoAtAsteroid();
  assert.ok(crewLost(t) > 0 && asteroid.hp < hp, 'both hit');
});

test('a lance let go before it is charged comes to nothing', () => {
  const lancesAfter = (count: number) => {
    const { w, s, ab, lances } = lance();
    s.energy = ab.energyCost;
    steps(w, count, [{ primary: true }]);
    assert.ok(s.charging);
    w.step([{}]);
    assert.equal(s.charging, null);
    return lances();
  };
  // (The first step presses the key, and each one after it charges.)
  const { w, ab } = lance(),
    whole = Math.ceil(ab.chargeTime / w.dt);
  assert.deepEqual([lancesAfter(1), lancesAfter(whole), lancesAfter(whole + 1)], [0, 0, 1]);
});

/** A lance with this much energy, and none coming in. */
const lanceWith = (energy: number, options: Parameters<typeof duel>[2] = {}) => {
  const one = lance(options);
  one.s.cfg = { ...one.s.cfg, energy: { ...one.s.cfg.energy, regenPerSecond: 0 } };
  one.s.energy = energy;
  return one;
};

test('a lance takes its energy evenly over the charge, and none once it is charged', () => {
  const { w, s, ab, holds, lances } = lanceWith(30),
    used = () => 30 - s.energy;
  holds(w.dt);
  near(used(), 0, 1e-3);
  for (const share of [0.25, 0.5, 0.75, 1]) {
    steps(w, 15, [{ primary: true }]);
    near(used(), ab.energyCost * share, 1e-3);
  }
  holds(1);
  near(used(), ab.energyCost, 1e-3);
  w.step([{}]);
  assert.equal(lances(), 1);
  near(used(), ab.energyCost, 1e-3);
});

test('a short press of a lance stops a shot for a little energy, though it could not pay for the beam', () => {
  const { w, s, t, ab, holds } = lanceWith(6);
  w.useAbility(t, 'primary');
  const [shot] = w.projectiles;
  put(shot, s.x + s.r * 1.1, s.y + 14 /* from a gun on a wing */);
  holds(0.05);
  w.step([{}]);
  assert.deepEqual([shot.alive, crewLost(s), s.charging], [false, 0, null]);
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
  assert.equal(eventsOf(w, 'refused').length, 1);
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
});

test('a ship charges one beam at a time', () => {
  const { s, holds } = lance({
    aCfg: {
      ...byId('veiled_crescent'),
      energy: { max: 99, regenPerSecond: 0 },
      secondary: byId('dawnstar_battleship').secondary,
    },
  });
  holds(0.6);
  holds(0.1, { secondary: true });
  assert.equal(s.charging?.slot, 'primary');
});

/** A Crescent with the Raptor's cloak, free to use, that has this long left to run (none with 0). */
const cloakedLance = (cloak: number) => {
  const one = lance({
    aCfg: { ...byId('veiled_crescent'), secondary: { ...byId('kharr_raptor').secondary!, energyCost: 0 } },
  });
  one.s.cloak = cloak;
  return one;
};

test('a cloaked ship stays hidden while it charges a lance', () => {
  const { s, holds } = cloakedLance(5);
  holds(0.6);
  assert.ok(s.cloak > 0);
});

test('letting go of a lance takes the cloak off', () => {
  const { w, s, holds } = cloakedLance(5);
  holds(0.6);
  w.step([{}]);
  assert.equal(s.cloak, 0);
});

test('a lance let go from a cloak hits harder', () => {
  const { firstShotMultiplier } = ability(byId('kharr_raptor'), 'secondary', 'cloak');
  const damage = (cloak: number) => {
    const { w, s, t, holds } = cloakedLance(cloak);
    holds(0.6);
    assert.equal(s.cloak > 0, cloak > 0);
    w.step([{}]);
    assert.equal(s.cloak, 0);
    return crewLost(t);
  };
  assert.equal(damage(5), Math.min(byId('iron_swarm').crew, Math.round(damage(0) * firstShotMultiplier)));
});

/** A decoy that any ship can launch. */
const DECOY = {
  ...ability(byId('ravager_hulk'), 'secondary', 'summon'),
  drone: 'decoy' as const,
  count: 1,
  crewFromShip: false,
};

/** Has the ship launch a decoy, whatever its own second ability is. */
function launchDecoy(w: Fight, owner: Ship): Drone {
  const { cfg } = owner;
  Object.assign(owner, { cfg: { ...cfg, secondary: DECOY }, energy: 99, cd: { primary: 0, secondary: 0 } });
  assert.ok(w.useAbility(owner, 'secondary'));
  Object.assign(owner, { cfg });
  return w.drones[0];
}

/** Turns a drone into a leech that has latched on to the ship's nose and drains it. */
const latchOnNose = (drone: Drone, s: Ship) =>
  Object.assign(drone, { type: 'leech', attached: s, offX: s.r * 1.1, offY: 0, drain: 99 });

const HELD = { primary: true };

/** A lance not yet held, and a way to count what its glow leaves of shots and drones put down near its nose. */
const glowing = () => {
  const { w, s, t, holds } = lance({ bCfg: byId('dominion_wedge') });
  const bolt = shotOf('starwing_brawler'),
    missile = shotOf('stasis_warden');
  const { glowRadius } = ability(s.cfg, 'primary', 'beam');
  const nose = s.x + s.r * 1.1;
  /** How many shots and drones are left of these, put down level with the glow's middle and this far beside it: a bolt, a missile and a drone. */
  const leaves = (aside: number, owner: Ship, keys: Partial<Input>) => {
    w.projectiles = [];
    w.drones = [];
    s.energy = s.cfg.energy.max;
    const at = { x: nose, y: s.y + aside };
    for (const ab of [bolt, missile]) stillShot(w, owner, at, ab).homing = null;
    put(launchDecoy(w, owner), at.x, at.y);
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

test('a lance has no glow before its key is held', () => {
  const { t, glowRadius, leaves } = glowing();
  assert.deepEqual(leaves(glowRadius, t, {}), [2, 1]);
});

test('the glow of a lance starts small', () => {
  const { w, t, glowRadius, leaves } = glowing();
  w.step([HELD]);
  assert.equal(leaves(glowRadius, t, HELD)[0], 2);
});

test('the glow of a charged lance destroys the enemy shots, missiles and drones that touch it', () => {
  const { t, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius, t, HELD), [0, 0]);
});

test('the glow of a lance leaves alone a drone that has latched on to the hull', () => {
  const { w, s, t, glowRadius, leaves } = glowingCharged();
  leaves(glowRadius * 6, t, HELD);
  latchOnNose(w.drones[0], s);
  w.step([HELD]);
  assert.equal(w.drones.length, 1);
});

test('the glow of a lance leaves alone what is out of its reach', () => {
  const { t, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius * 6, t, HELD), [2, 1]);
});

test("the glow of a lance leaves alone its own ship's shots and drones", () => {
  const { s, glowRadius, leaves } = glowingCharged();
  assert.deepEqual(leaves(glowRadius, s, HELD), [2, 1]);
});

test('the glow of a lance lasts for as long as its key is held', () => {
  const { t, holds, glowRadius, leaves } = glowingCharged();
  holds(5);
  assert.deepEqual(leaves(glowRadius, t, HELD), [0, 0]);
});

test('the glow of a lance is gone once its key is let go', () => {
  const { t, holds, glowRadius, leaves } = glowingCharged();
  holds(5);
  leaves(glowRadius, t, {});
  assert.deepEqual(leaves(glowRadius, t, {}), [2, 1]);
});

/** A place in the glow of a lance, just clear of the hull. */
const inGlowOf = (s: Ship): Point => ({ x: s.x + s.r * 1.1 + 20, y: s.y });

/** A charged lance, and what stopping some shots of these abilities with this much energy takes, and how many are left of them. */
const blocking = (options: Parameters<typeof duel>[2] = {}) => {
  const { w, s, t, ab, holds } = lance(options),
    regen = s.cfg.energy.regenPerSecond * w.dt;
  holds(0.6);
  const inGlow = { ...inGlowOf(s), vx: 0, vy: 0 };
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

/** What a charged lance with this much energy takes for an enemy drone of 3 crew and 2 damage in its glow, and if the drone lives. */
const stoppingDrone = (energy: number, drone: 'boarder' | 'swarmer') => {
  const { w, t, inGlow, taken } = blocking({
    bCfg: withAbility('ravager_hulk', 'secondary', { drone, count: 1, crewFromShip: false, droneCrew: 3, damage: 2 }),
  });
  assert.ok(useAgain(w, t, 'secondary', 99));
  const [d] = w.drones;
  Object.assign(d, inGlow);
  return { took: taken(energy), alive: d.alive };
};

test('the glow of a lance pays for a drone by its crew', () =>
  assert.deepEqual(stoppingDrone(20, 'boarder'), { took: 6, alive: false }));

test('the glow of a lance pays for a swarmer by its damage, not by its crew', () =>
  assert.deepEqual(stoppingDrone(20, 'swarmer'), { took: 4, alive: false }));

test("the glow of a lance lets through a drone it can't pay for", () =>
  assert.deepEqual(stoppingDrone(5, 'boarder'), { took: 0, alive: true }));

const BOTH_HELD = [HELD, HELD];

/** Two lances of different sides, charged, nose to nose with 20 energy each, and a ship of a third side far off. */
function twoGlows() {
  const w = new Fight(
      weightless,
      seated(['veiled_crescent', 'veiled_crescent', 'starwing_brawler'].map(byId), {
        sides: [0, 1, 2].map(shipNumber).map(ownSide),
      }),
      { seed: 2 },
    ),
    [a, b, enemy] = w.ships;
  put(a, -60, 900, { angle: radians(0) });
  put(b, 60, 900, { angle: toRadians(degrees(180)) });
  put(enemy, 0, -900);
  run(w, 0.6, BOTH_HELD);
  a.energy = b.energy = 20;
  return { w, a, b, enemy };
}

test('two glows of different sides that touch the same shot both pay for it', () => {
  const { w, a, b, enemy } = twoGlows();
  stillShot(w, enemy, { x: 0, y: 900 }, shotOf('starwing_brawler'));
  w.step(BOTH_HELD);
  assert.deepEqual([w.projectiles.length, a.energy], [0, b.energy]);
  assert.ok(a.energy < 17);
});

test('two glows that touch the same drone both pay for it, and it is destroyed once', () => {
  const { w, a, b, enemy } = twoGlows();
  enemy.cfg = withAbility('ravager_hulk', 'secondary', { count: 1, crewFromShip: false });
  assert.ok(useAgain(w, enemy, 'secondary', 99));
  put(w.drones[0], 0, 900);
  w.drainEvents();
  w.step(BOTH_HELD);
  assert.deepEqual([w.drones.length, a.energy, eventsOf(w, 'explosion').length], [0, b.energy, 1]);
});

test('a shot stopped in the middle of the charge can use up what the rest of it needs, and the charge is lost', () => {
  const chargedFrom = (energy: number, bolts: number) => {
    const { w, s, t, holds } = lanceWith(energy),
      bolt = shotOf('starwing_brawler');
    holds(0.25);
    for (let i = 0; i < bolts; i++) stillShot(w, t, inGlowOf(s), bolt);
    holds(0.4);
    return !!s.charging;
  };
  assert.deepEqual([chargedFrom(20, 0), chargedFrom(20, 2), chargedFrom(23, 1)], [true, false, true]);
});

/**
 * A charged lance by the right edge of the arena, with an ally and an enemy far off. `acrossTheEdge` puts a shot of
 * one of theirs just past that edge, and says what a step leaves of it and how much crew the lance's ship loses.
 */
function lanceAtTheEdge() {
  const w = new Fight(
      weightless,
      seated(['veiled_crescent', 'nova_ascendant', 'iron_swarm'].map(byId), { sides: [OURS, OURS, THEIRS] }),
      { seed: 2 },
    ),
    [s, ally, enemy] = w.ships;
  const edge = weightless.arena.width / 2;
  put(s, edge - 45, 900, { angle: radians(0) });
  put(ally, 0, -900);
  put(enemy, 300, -900);
  run(w, 0.6, [HELD]);
  const acrossTheEdge = (owner: Ship, ab: ProjectileAbility) => {
    stillShot(w, owner, { x: -edge + 10, y: 900 }, ab);
    w.step([HELD]);
    return { left: w.projectiles.length, hurt: s.crewMax - s.crew };
  };
  return { ally, enemy, acrossTheEdge };
}

test('the glow of a lance spares what an ally launched', () => {
  const { ally, acrossTheEdge } = lanceAtTheEdge();
  assert.deepEqual(acrossTheEdge(ally, shotOf('starwing_brawler')), { left: 1, hurt: 0 });
});

test('the glow of a lance reaches across the edge of the arena', () => {
  const { enemy, acrossTheEdge } = lanceAtTheEdge();
  assert.deepEqual(acrossTheEdge(enemy, shotOf('starwing_brawler')), { left: 0, hurt: 0 });
});

test('the glow of a lance sets bombs off', () => {
  const { enemy, acrossTheEdge } = lanceAtTheEdge();
  const nova = shotOf('nova_ascendant', 'secondary');
  assert.deepEqual(acrossTheEdge(enemy, nova), { left: 0, hurt: nova.explode!.damage });
});

/** Whether an enemy drone right on the hull of a lance that is held (or not) gets to board, and whether it costs crew. */
const droneOnHull = (drone: 'boarder' | 'swarmer', held: boolean) => {
  const { w, s, t } = lance({
    bCfg: withAbility('ravager_hulk', 'secondary', { drone, count: 1, crewFromShip: false, damage: 3 }),
  });
  run(w, 0.6, [{ primary: held }]);
  assert.ok(useAgain(w, t, 'secondary', 99));
  put(w.drones[0], s.x + s.r, s.y);
  w.drainEvents();
  w.step([{ primary: held }]);
  return [eventsOf(w, 'board').length > 0, crewLost(s) > 0];
};

for (const drone of ['boarder', 'swarmer'] as const) {
  test(`the glow of a lance kills a ${drone} before it can latch on or blow itself up on the hull`, () => {
    assert.deepEqual(droneOnHull(drone, true), [false, false]);
    assert.notDeepEqual(droneOnHull(drone, false), [false, false], 'without a glow');
  });
}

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
    return crewLost(t);
  };
  const plain = damage(false, false);
  assert.deepEqual([damage(true, false), damage(false, true)], [plain, Math.round(plain * kind.damageMultiplier!)]);
});

/** Fires an enemy bolt at the ship from 150 away, this many degrees round from its nose. */
function fireAt(w: Fight, enemy: Ship, s: Ship, from: number) {
  const ab = shotOf('starwing_brawler');
  spawnProjectile(w, enemy, {
    ...w.arena.pointFrom(s, toRadians(degrees(from)), 150),
    angle: toRadians(degrees(from + 180)),
    ab,
    ability: ab,
    vx: 0,
    vy: 0,
  });
}

test('a held lance stops shots at the nose, not from the side', () => {
  const hurt = (from: number, primary: boolean) => {
    const { w, s, t, holds } = lance();
    t.y += 900;
    s.cfg = { ...s.cfg, turnRate: degrees(0) };
    if (primary) holds(0.6);
    fireAt(w, t, s, from);
    run(w, 0.6, [{ primary }]);
    assert.equal(w.projectiles.length, 0);
    return crewLost(s) > 0;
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
