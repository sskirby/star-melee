// The firing rules: energy pays for everything, held keys repeat at one shared rate,
// and an ability that lasts is never renewed early.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { ability } from '../../support/helpers.ts';
import { ships, calm, weightless, duel, hold, run, byId, withAbility } from './arena.ts';
import type { Ship } from '../../../src/sim/sim.ts';
import type { Input, ShipConfig, Slot } from '../../../src/config/types.ts';
import { radians } from '../../../src/maths/angles.ts';

test('energy is spent by abilities and regenerates', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  const full = s.energy;
  w.step([{ primary: true }]);
  assert.ok(s.energy < full);
  const after = s.energy;
  for (let i = 0; i < 60; i++) w.step([]);
  assert.ok(s.energy > after);
});

test('holding fire repeats at the shared rate for every ship', () => {
  const { w, s } = duel('iron_swarm', 'chrome_raider');
  const { w: w2, s: s2 } = duel('chrome_raider', 'iron_swarm');
  for (const [world, ship] of [
    [w, s],
    [w2, s2],
  ] as const) {
    ship.energy = 999;
    ship.cfg = { ...ship.cfg, energy: { ...ship.cfg.energy, max: 999 } };
    let uses = 0;
    world.onEvent = undefined;
    for (let i = 0; i < 120; i++) {
      world.step([{ primary: true }]);
      uses += world.events.filter((e) => e.type === 'ability' && e.id === ship.id).length;
      world.events.length = 0;
    }
    assert.equal(uses, 8, ship.cfg.id);
  }
});

test('a secondary pressed for just under a quarter of a second is used once, and a held one repeats four times a second', () => {
  const cases = [
    'starwing_brawler',
    'teardrop_probe',
    'formic_breaker',
    'concord_explorer',
    'polite_disagreement',
    'paradox_box',
  ];
  for (const id of cases) {
    const uses = (heldFor: number) => {
      const { w, s } = duel(id, 'iron_swarm');
      let n = 0;
      w.onEvent = (e) => {
        if (e.type === 'ability' && e.id === s.id && e.slot === 'secondary') n++;
      };
      for (let i = 0; i < 1.4 / w.dt; i++) {
        s.crew = s.cfg.crew;
        s.energy = s.cfg.energy.max;
        w.step([{ secondary: i < heldFor / w.dt }]);
      }
      return n;
    };
    assert.equal(uses(0.24), 1, `${id}: one press`);
    assert.equal(uses(1.4), 6, `${id}: held`);
  }
});

test('combat.secondaryRepeatsPerSecond sets how often a held secondary repeats', () => {
  const usesInASecond = (rate: number) => {
    const w = new World(
      { ...calm, combat: { ...calm.combat, secondaryRepeatsPerSecond: rate } },
      [byId('starwing_brawler'), byId('iron_swarm')],
      { seed: 1 },
    );
    const s = w.ships[0];
    let n = 0;
    w.onEvent = (e) => {
      if (e.type === 'ability' && e.id === s.id) n++;
    };
    for (let i = 0; i < 0.95 / w.dt; i++) {
      s.energy = s.cfg.energy.max;
      w.step([{ secondary: true }]);
    }
    return n;
  };
  assert.equal(usesInASecond(5), 5);
  assert.equal(usesInASecond(4), 4);
});

test('pressing or holding the cloak key while cloaked does nothing until the cloak runs out', () => {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  run(w, 1);
  const seen: string[] = [];
  w.onEvent = (e) => {
    if ('id' in e && e.id === s.id) seen.push(e.type);
  };
  s.energy = s.cfg.energy.max;
  const left = s.cloak;
  run(w, 0.5, [{ secondary: true }]);
  assert.ok(s.cloak > 0 && s.cloak < left);
  assert.equal(s.energy, s.cfg.energy.max);
  assert.ok(!seen.includes('decloak') && !seen.includes('cloak'), seen.join());
  // Still held when it runs out: cloaks again, once.
  while (s.cloak > w.dt) w.step([{ secondary: true }]);
  s.energy = s.cfg.energy.max;
  run(w, 0.5, [{ secondary: true }]);
  assert.deepEqual(
    seen.filter((e) => e === 'decloak' || e === 'cloak'),
    ['decloak', 'cloak'],
  );
  assert.ok(s.cloak > 0);
});

test('a transformation flips once per press, and a quick second press flips it back', () => {
  const { w, s } = duel('variable_kestrel', 'iron_swarm');
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(s.mode, 1);
  w.step([{}]);
  run(w, 0.8, [{ secondary: true }]);
  assert.equal(s.mode, 0);
});

test("a secondary's wait between uses leaves the primary free to fire", () => {
  const { w, s } = duel('starwing_brawler', 'iron_swarm');
  w.step([{ secondary: true }]);
  const before = w.projectiles.length;
  w.step([{ primary: true }]);
  assert.equal(w.projectiles.length, before + 1);
  assert.ok(s.cd.secondary > s.cd.primary);
});

test('energy, not a cooldown, limits firing', () => {
  const { w, s } = duel('talon_interceptor', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  s.energy = 3;
  let fired = 0;
  for (let i = 0; i < 120; i++) {
    w.step([{ primary: true }]);
    fired += w.events.filter((e) => e.type === 'ability' && e.id === s.id).length;
    w.events.length = 0;
  }
  assert.ok(fired >= 3 && fired < 8, `fired ${fired}`);
  assert.ok(s.energy < 1);
});

test('burst crystal shatters into shards on release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  w.step([{ primary: true }]);
  for (let i = 0; i < 10; i++) w.step([{ primary: true }]);
  w.step([{}]);
  assert.equal(
    w.projectiles.filter((p) => p.look === 'shard').length,
    ability(s.cfg, 'primary', 'projectile').burst?.count,
  );
});

/** Seconds the storm's key is held, and where the storm opens then: how far it flew (null if it is still flying), how many opened. */
function stormHeldFor(seconds: number) {
  const { w, s } = duel('psion_arbiter', 'iron_swarm', { rules: weightless });
  s.angle = radians(Math.PI / 2);
  const from = { x: s.x, y: s.y };
  hold(w, seconds, [{ secondary: true }]);
  const early = w.zones.length;
  w.step([{}]);
  return {
    early,
    zones: w.zones.length,
    flying: w.projectiles.length,
    flew: w.zones.length ? w.arena.distance(from, w.zones[0]) - s.r : null,
  };
}

test('a psionic storm flies on while its key is held, and opens where it is let go', () => {
  const { speed } = ability(byId('psion_arbiter'), 'secondary', 'projectile');
  for (const seconds of [0.25, 1, 1.75]) {
    const { early, zones, flying, flew } = stormHeldFor(seconds);
    assert.deepEqual([early, zones, flying], [0, 1, 0], `held ${seconds} s`);
    assert.ok(Math.abs(flew! - speed * seconds) < speed * 0.05, `held ${seconds} s, it flew ${flew}`);
  }
});

test('a psionic storm whose key stays down opens at the end of its range, once', () => {
  const { speed, lifetime } = ability(byId('psion_arbiter'), 'secondary', 'projectile');
  const { early, zones, flying, flew } = stormHeldFor(lifetime + 0.5); // (long enough for a second one, if holding fired again)
  assert.deepEqual([early, zones, flying], [1, 1, 0]);
  assert.ok(Math.abs(flew! - speed * lifetime) < speed * 0.05, `it flew ${flew}`);
});

test('a gravity well that waits for its key opens on release too', () => {
  const { w } = duel('singularity_frigate', 'iron_swarm', {
    aCfg: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true }),
    rules: weightless,
  });
  hold(w, 0.2, [{ secondary: true }]);
  assert.equal(w.wells.length, 0);
  w.step([{}]);
  assert.deepEqual([w.wells.length, w.projectiles.length], [1, 0]);
});

test('letting go does not end the flight of a storm that was charged up, or that carries a blast', () => {
  const ends = (patch: object, seconds: number) => {
    const { w } = duel('psion_arbiter', 'iron_swarm', {
      aCfg: withAbility('psion_arbiter', 'secondary', { lifetime: 0.5, ...patch }),
      rules: weightless,
    });
    w.ships[0].angle = radians(Math.PI / 2);
    hold(w, seconds, [{ secondary: true }]);
    w.step([{}]);
    return {
      zones: w.zones.length,
      blasts: w.events.filter((e) => e.type === 'explosion').length,
      flying: w.projectiles.length,
    };
  };
  const bomb = { explode: { radius: 50, damage: 1 } };
  assert.deepEqual(ends(bomb, 0.2), { zones: 0, blasts: 0, flying: 1 });
  assert.deepEqual(ends(bomb, 0.6), { zones: 0, blasts: 1, flying: 0 });
  assert.deepEqual(ends({ holdCharge: { maxTime: 1, maxMultiplier: 2 } }, 0.2), { zones: 0, blasts: 0, flying: 1 });
});

test('a shutdown opens the storm in flight, and a key held all through it does not fire another', () => {
  for (const id of ['psion_arbiter', 'shard_lattice']) {
    const slot = id === 'psion_arbiter' ? 'secondary' : 'primary';
    const { w, s } = duel(id, 'iron_swarm', { rules: weightless });
    s.angle = radians(Math.PI / 2);
    const step = (down: boolean) => w.step([{ [slot]: down }]);
    const shots = () => w.events.filter((e) => e.type === 'ability' && e.id === s.id).length;
    for (let i = 0; i < 10; i++) step(true);
    s.status.shutdown = 0.2;
    step(true);
    assert.equal(
      w.projectiles.some((p) => p.ability === s.cfg[slot]),
      false,
      `${id}: let go of`,
    );
    for (let i = 0; i < 0.5 / w.dt; i++) step(true);
    assert.equal(shots(), 1, id);
    step(false);
    step(true);
    assert.equal(shots(), 2, `${id}: a new press fires`);
  }
  // A charged shot doesn't end on release, so it charges anew, as others do.
  const charges = [true, false].map((burstOnRelease) => {
    const { w, s } = duel('psion_arbiter', 'iron_swarm', {
      aCfg: withAbility('psion_arbiter', 'secondary', { burstOnRelease, holdCharge: { maxTime: 1, maxMultiplier: 2 } }),
      rules: weightless,
    });
    hold(w, 0.1, [{ secondary: true }]);
    s.status.shutdown = 0.2;
    hold(w, 0.5, [{ secondary: true }]);
    return !!s.holdCharge;
  });
  assert.deepEqual(charges, [true, true]);
});

test('holding the burst crystal key keeps one crystal until release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  const crystals = () => w.projectiles.filter((p) => p.alive && p.owner === s && p.ability === s.cfg.primary);
  for (let i = 0; i < 0.5 / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
  // Still held after the crystal expires: no new crystal until the key is pressed again.
  for (let i = 0; i < (ability(s.cfg, 'primary', 'projectile').lifetime + 0.5) / w.dt; i++) w.step([{ primary: true }]);
  assert.equal(crystals().length, 0);
  w.step([{}]);
  w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
});

test('holding a duration ability never renews it early, but fires again once it runs out', () => {
  const cases: [string, Slot, (s: Ship) => number][] = [
    ['tomb_scythe', 'secondary', (s) => s.shield],
    ['wraithsong_corsair', 'secondary', (s) => s.buff?.t ?? 0],
  ];
  for (const [id, slot, active] of cases) {
    const { w, s, t } = duel(id, 'zealot_lantern');
    t.x = 3000;
    s.energy = s.cfg.energy.max;
    const ab = s.cfg[slot];
    const dur = ab && 'duration' in ab ? ab.duration : 0;
    const held: Partial<Input> = { [slot]: true };
    w.step([held]);
    let last = active(s),
      uses = 1;
    assert.ok(last > 0, id);
    for (let i = 0; i < (dur * 1.5) / w.dt; i++) {
      s.energy = s.cfg.energy.max;
      w.step([held]);
      const now = active(s);
      if (now > last) uses++;
      else assert.ok(last - now < w.dt * 1.01 || now === 0, `${id} renewed early`);
      last = now;
    }
    assert.equal(uses, 2, `${id} should fire again right after it expires`);
  }
});

test('a second klaw cannot renew a hold that is still on', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  for (let i = 0; i < 40 && !s.tether; i++) w.step([{}]);
  assert.ok(s.tether);
  for (let i = 0; i < 30; i++) w.step([{}]);
  const left = s.tether!.t,
    e = (s.energy = s.cfg.energy.max);
  w.step([{ secondary: true }]);
  assert.equal(s.energy > e - s.cfg.secondary!.energyCost, true);
  assert.ok(s.tether!.t < left);
});

test('a key held through a shutdown is not a new press, but one pressed during it and still held is', () => {
  const after = (keys: (step: number) => boolean) => {
    const { w, s } = duel('variable_kestrel', 'iron_swarm');
    const step = (i: number) => w.step([{ secondary: keys(i) }]);
    step(0);
    s.status.shutdown = 0.2;
    for (let i = 1; i < 0.5 / w.dt; i++) step(i);
    return s.mode;
  };
  assert.equal(
    after(() => true),
    1,
    'held all along: flipped once',
  );
  assert.equal(
    after((i) => i !== 5),
    0,
    'let go and pressed again during it',
  );
  assert.equal(
    after((i) => i !== 40),
    0,
    'let go and pressed again after it',
  );
  assert.equal(
    after((i) => i >= 5),
    1,
    'first pressed during it',
  );
});

test('a battery never holds more than its maximum', () => {
  const { w, s } = duel('iron_swarm', 'dominion_wedge');
  const { max } = s.cfg.energy;
  s.energy = max - 0.01;
  for (let i = 0; i < 0.5 / w.dt; i++) {
    w.step([{}]);
    assert.ok(s.energy <= max, `${s.energy} of ${max}`);
  }
  assert.equal(s.energy, max);
});

test('a ship charging a beam or spooling up a jump can use nothing else until it is done', () => {
  const slow = (id: string, slot: Slot, other: ShipConfig['primary'], cfg = byId(id)): ShipConfig => ({
    ...cfg,
    [slot === 'primary' ? 'secondary' : 'primary']: other,
  });
  const gun = byId('iron_swarm').primary,
    chargedGun = byId('red_marlin').primary;
  const lance = withAbility('veiled_crescent', 'primary', { firesOnRelease: false }); // (one that is held leaves the other free)
  const cases = [
    [slow('veiled_crescent', 'primary', byId('tomb_scythe').secondary, lance), 'primary', 'charging'],
    [slow('veiled_crescent', 'primary', chargedGun, lance), 'primary', 'charging'],
    [slow('chrome_raider', 'secondary', gun), 'secondary', 'spool'],
    [slow('chrome_raider', 'secondary', chargedGun), 'secondary', 'spool'],
  ] as const;
  for (const [cfg, slot, what] of cases) {
    const { w, s } = duel(cfg.id, 'dominion_wedge', { aCfg: cfg });
    const other = slot === 'primary' ? 'secondary' : 'primary';
    w.step([{ [slot]: true }]);
    s.energy = 15;
    assert.ok(s[what], `${cfg.id} started`);
    const uses = () => s.shield > 0 || !!s.holdCharge || w.projectiles.length > 0;
    for (let i = 0; i < 3 / w.dt && s[what]; i++) {
      assert.equal(uses(), false, `${cfg.id} ${what}`);
      w.step([{ [other]: true }]);
    }
    assert.equal(s[what], null);
    run(w, 0.1, [{ [other]: true }]);
    assert.equal(uses(), true, 'and can again afterwards');
  }
});

/** The ships with a held ability, all in the secondary slot. */
const HELD = ['zealot_lantern', 'dominion_wedge', 'stasis_warden', 'grid_lightjet'];
/** A held ability with the enemy in its sights and nothing else going on. `step` says whether the ability worked. */
const holding = (id: string, energy: number, rules = weightless) => {
  const { w, s, t } = duel(id, 'iron_swarm', { rules });
  const ab = ability(s.cfg, 'secondary', 'channel');
  s.energy = energy;
  const step = (down: boolean) => {
    hold(w, w.dt, [{ secondary: down }], s, t);
    return s.channel === ab;
  };
  return { w, s, t, ab, step, regen: s.cfg.energy.regenPerSecond };
};

const beam = ability(byId('zealot_lantern'), 'secondary', 'channel'),
  web = ability(byId('stasis_warden'), 'secondary', 'channel'),
  wall = ability(byId('grid_lightjet'), 'secondary', 'channel');
/** A ship with these two held abilities, and what one step with some keys down ran, and what it cost. */
function fly(primary: typeof beam, secondary: typeof beam) {
  const base = byId('zealot_lantern');
  const { w, s, t } = duel('zealot_lantern', 'dominion_wedge', {
    rules: weightless,
    aCfg: { ...base, primary, secondary },
  });
  const step = (...keys: Slot[]) => {
    const before = s.energy;
    w.step([Object.fromEntries(keys.map((k) => [k, true]))]);
    return { ran: s.channel, cost: before - s.energy };
  };
  return { w, s, t, step };
}
/** A held beam on the primary and a web on the secondary, with no energy coming in. */
function beamAndWeb() {
  const one = fly(beam, web);
  one.s.cfg = { ...one.s.cfg, energy: { ...one.s.cfg.energy, regenPerSecond: 0 } };
  return one;
}
/** The same after both keys went down on an empty battery, with enough by now for the web but not for the beam to come back. */
function waitingForTheBeam() {
  const one = beamAndWeb(),
    { w, s, step } = one;
  s.energy = 0;
  step('primary', 'secondary');
  s.energy = web.drainPerSecond * w.heldRestartSeconds;
  return one;
}

test('with a held ability in each slot, the primary key runs its own', () => {
  const { w, t, step } = beamAndWeb(),
    { crew } = t;
  for (let i = 0; i < 1 / w.dt; i++) assert.equal(step('primary').ran, beam);
  assert.ok(t.crew < crew, 'the beam burns');
});

test('with a held ability in each slot, the secondary key runs its own', () => {
  const { s, t, step } = beamAndWeb();
  assert.equal(step('secondary').ran, web);
  assert.equal(s.tractorTarget, t);
});

test('with both held keys down, the primary goes first, and only it is paid for', () => {
  const { w, s, step } = beamAndWeb();
  step('secondary');
  const both = step('primary', 'secondary');
  assert.equal(both.ran, beam);
  assert.ok(Math.abs(both.cost - beam.drainPerSecond * w.dt) < 1e-9, `${both.cost}`);
  assert.equal(s.tractorTarget, null, 'the web has let go');
});

test("the held secondary takes hold again once the primary's key is let go", () => {
  const { step } = beamAndWeb();
  step('secondary');
  step('primary', 'secondary');
  assert.equal(step('secondary').ran, web);
});

test('a held primary still goes first while it waits for the battery', () => {
  const { step } = waitingForTheBeam();
  assert.equal(step('primary', 'secondary').ran, null);
});

test("a held secondary runs while the primary waits for the battery, once the primary's key is let go", () => {
  const { step } = waitingForTheBeam();
  step('primary', 'secondary');
  assert.equal(step('secondary').ran, web);
});

/** The secondary pressed on an empty battery, and then held while the primary's key goes first. */
function secondaryPressedWhileThePrimaryHasIt() {
  const one = beamAndWeb(),
    { w, s, step } = one;
  s.energy = 0;
  step('secondary');
  step('primary');
  w.drainEvents();
  step('primary', 'secondary');
  return one;
}

test("a press of the held secondary counts, though it has to wait for the primary's key", () => {
  assert.ok(
    secondaryPressedWhileThePrimaryHasIt()
      .w.drainEvents()
      .some((e) => e.type === 'refused' && e.slot === 'secondary'),
  );
});

test('a held secondary pressed anew runs on what energy there is', () => {
  const { s, step } = secondaryPressedWhileThePrimaryHasIt();
  s.energy = web.drainPerSecond * 0.5;
  assert.equal(step('secondary').ran, web);
});

for (const [primary, secondary, slot] of [
  [wall, web, 'primary'],
  [web, wall, 'secondary'],
] as const) {
  /** A wall laid with the key of its slot, then off while the other key is held, then on again. */
  const laidTwice = () => {
    const { w, s, t, step } = fly(primary, secondary);
    t.x = 2000; // out of the way
    s.vx = 300;
    for (let i = 0; i < 0.5 / w.dt; i++) step(slot);
    const laid = w.walls.length;
    for (let i = 0; i < 0.5 / w.dt; i++) step(slot === 'primary' ? 'secondary' : 'primary');
    for (let i = 0; i < 0.2 / w.dt; i++) step(slot);
    return { w, laid };
  };

  test(`a wall in the ${slot} slot is laid with its own key, and again after the other key`, () => {
    const { w, laid } = laidTwice();
    assert.ok(laid > 3, `${laid}`);
    assert.ok(w.walls.length > laid, 'laid again');
  });

  test(`a wall in the ${slot} slot is not laid across the gap where it was off`, () => {
    assert.ok(laidTwice().w.walls.every((x) => Math.hypot(x.dx, x.dy) < 30));
  });
}

test('short presses of a held beam burn as much for their energy as one long one', () => {
  const crewPerEnergy = (press: number) => {
    const { w, s, t, step, regen } = holding('zealot_lantern', 25, {
      ...weightless,
      asteroids: { ...weightless.asteroids, count: [0, 0] },
    });
    t.crew = 100;
    for (let i = 0; i < 3 / w.dt; i++) step(i % (2 * Math.round(press / w.dt)) < Math.round(press / w.dt));
    return (100 - t.crew) / (25 + 3 * regen - s.energy);
  };
  assert.ok(
    Math.abs(crewPerEnergy(0.1) - crewPerEnergy(1.5)) < 0.1,
    `${crewPerEnergy(0.1)} and ${crewPerEnergy(1.5)} crew per energy`,
  );
});

test('a held beam that cuts out keeps what it had built up for when it comes back', () => {
  const { w, s, t, ab, step } = holding('zealot_lantern', 0);
  t.crew = 100;
  // Bursts of 0.1 s, each worth half a crew, and each ended by the battery running dry.
  for (let burst = 0; burst < 4; burst++) {
    step(false);
    s.energy = ab.drainPerSecond * 0.1;
    while (step(true)) {
      /* until it cuts out */
    }
  }
  assert.ok(t.crew < 100 && w.time < 1, `${t.crew} crew`);
});

test('a held ability that empties the battery cuts out, and comes back once there is a second of its drain', () => {
  for (const id of HELD) {
    const { w, s, ab, step, regen } = holding(id, 0);
    const on: boolean[] = [];
    let energyBack: number | null = null;
    for (let i = 0; i < 20 / w.dt; i++) {
      on.push(step(true));
      if (energyBack === null && on[i]) energyBack = s.energy;
    }
    assert.equal(on[0], false, `${id}: nothing to run on`);
    assert.ok(Math.abs(energyBack! - ab.drainPerSecond) < 0.2, `${id}: back at ${energyBack}`);
    // It can only spend what the battery makes, and has at most a second of drain left over.
    const seconds = on.filter(Boolean).length * w.dt;
    assert.ok(seconds * ab.drainPerSecond <= 20 * regen + 1e-6, `${id}: on for ${seconds} s of 20`);
    assert.ok(
      seconds * ab.drainPerSecond >= 20 * regen - ab.drainPerSecond - 0.2,
      `${id}: on for only ${seconds} s of 20`,
    );
    const starts = on.filter((x, i) => x && !on[i - 1]).length;
    assert.ok(starts > 1 && starts <= 20 / (ab.drainPerSecond / regen), `${id}: ${starts} spells, no flicker`);
  }
});

test('pressing the key of a cut-out held ability again brings it back for as long as the energy lasts', () => {
  for (const id of HELD) {
    const { w, s, ab, step } = holding(id, 0);
    step(true);
    s.energy = ab.drainPerSecond / 4;
    assert.equal(step(true), false, `${id}: still held`);
    step(false);
    let steps = 0;
    while (steps < 2 / w.dt && step(true)) steps++;
    const lasts = 0.25 / (1 - s.cfg.energy.regenPerSecond / ab.drainPerSecond);
    assert.ok(Math.abs(steps * w.dt - lasts) < 0.05, `${id}: ${steps * w.dt} s, not ${lasts}`);
  }
});

test('a cut-out held ability does nothing: no burn, no pull, no web, no wall', () => {
  const zealot = holding('zealot_lantern', 0);
  for (let i = 0; i < 1 / zealot.w.dt; i++) zealot.step(true);
  assert.equal(zealot.t.crew, zealot.t.cfg.crew);
  for (const id of ['dominion_wedge', 'stasis_warden']) {
    const { w, s, t } = holding(id, 0);
    t.vy = 50;
    run(w, 0.5, [{ secondary: true }]);
    assert.equal(s.tractorTarget, null);
    assert.deepEqual([t.vx, t.vy], [0, 50], id);
  }
  const { w, s } = holding('grid_lightjet', 0);
  s.vy = 200;
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(w.walls.length, 0);
});

test('a held ability still waits after a shutdown if its key was down all along, but not if it was pressed anew', () => {
  for (const id of HELD) {
    const returnsAt = (letGo: boolean) => {
      const { w, s, step } = holding(id, 0);
      step(true);
      s.status.shutdown = 0.5;
      while (s.status.shutdown > 0) step(!letGo || s.status.shutdown > 0.25);
      for (let i = 0; i < 10 / w.dt; i++) if (step(true)) return s.energy;
      return null;
    };
    const { ab, regen } = holding(id, 0);
    assert.ok(Math.abs(returnsAt(false)! - ab.drainPerSecond) < 0.2, `${id}: held, back at ${returnsAt(false)}`);
    assert.ok(Math.abs(returnsAt(true)! - regen / 2) < 0.2, `${id}: pressed anew, back at ${returnsAt(true)}`);
  }
});

test('a light wall that cut out starts afresh, with no wall across the gap', () => {
  const { w, s, ab } = holding('grid_lightjet', 2);
  s.vx = 200;
  run(w, 4, [{ secondary: true }]);
  const spacing = ab.trail!.spacing!;
  assert.ok(w.walls.length > 10);
  let gaps = 0;
  w.walls.forEach((p, i) => {
    assert.ok(Math.hypot(p.dx, p.dy) < 2 * spacing, `a stretch ${Math.hypot(p.dx, p.dy)} long`);
    const next = w.walls[i + 1];
    if (next && w.arena.distance({ x: p.x + p.dx, y: p.y + p.dy }, next) > spacing) gaps++;
  });
  assert.ok(gaps >= 1, 'it did cut out and come back');
});

/** A held ability, and how long it runs in all with these keys held for so long. */
function cutOut() {
  const { w, s, ab } = holding('zealot_lantern', 0);
  const onFor = (seconds: number, input: Partial<Input>) => {
    let n = 0;
    for (let i = 0; i < seconds / w.dt; i++) {
      w.step([input]);
      if (s.channel === ab) n++;
    }
    return n * w.dt;
  };
  return onFor;
}

test('a gun held along with a cut-out ability can keep the battery too low for it', () => {
  assert.equal(cutOut()(10, { primary: true, secondary: true }), 0);
});

test('letting go of the gun brings back a cut-out ability that it kept off', () => {
  const onFor = cutOut();
  onFor(10, { primary: true, secondary: true });
  assert.ok(onFor(5, { secondary: true }) > 0.5);
});

test('combat.heldRestartSeconds sets how much energy a cut-out held ability waits for, never more than a full battery', () => {
  const backAt = (heldRestartSeconds: number) => {
    const { s, step } = holding('dominion_wedge', 0, {
      ...weightless,
      combat: { ...weightless.combat, heldRestartSeconds },
    });
    for (let i = 0; i < 3000; i++) if (step(true)) return Math.round(s.energy);
    return null;
  };
  const { drainPerSecond } = ability(byId('dominion_wedge'), 'secondary', 'channel');
  assert.equal(backAt(1), drainPerSecond);
  assert.equal(backAt(2), 2 * drainPerSecond);
  assert.equal(backAt(1000), byId('dominion_wedge').energy.max);
});
