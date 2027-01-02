// The firing rules: energy pays for everything, held keys repeat at one shared rate,
// and an ability that lasts is never renewed early.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { ability, near } from '../../../support/helpers.ts';
import { ships, calm, weightless, duel, hold, run, until, eventsOf, crewLost, byId, withAbility } from '../arena.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Wall } from '../../../../src/sim/world/entities.ts';
import type { Input, ShipConfig, Slot } from '../../../../src/config/types.ts';
import { radians } from '../../../../src/maths/angles.ts';

/** Calls `step`, which steps the world once, for as long as this, and returns what each call said. */
function perStep<T>(w: Fight, seconds: number, step: (i: number) => T): T[] {
  const said: T[] = [];
  for (let i = 0; i < seconds / w.dt; i++) said.push(step(i));
  return said;
}

/** How often the ship used an ability (or the one in `slot`) since the events were last taken. */
const uses = (w: Fight, s: Ship, slot?: Slot) =>
  eventsOf(w, 'ability').filter((e) => e.id === s.id && (!slot || e.slot === slot)).length;

/** Gives the ship a battery that a test can't empty. */
function hugeBattery(s: Ship) {
  s.energy = 999;
  s.cfg = { ...s.cfg, energy: { ...s.cfg.energy, max: 999 } };
}

test('energy is spent by abilities and regenerates', () => {
  const w = new Fight(calm, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  const full = s.energy;
  w.step([{ primary: true }]);
  assert.ok(s.energy < full);
  const after = s.energy;
  run(w, 60 * w.dt, []);
  assert.ok(s.energy > after);
});

for (const [id, enemy] of [
  ['iron_swarm', 'chrome_raider'],
  ['chrome_raider', 'iron_swarm'],
])
  test(`holding fire repeats at the shared rate: ${id}`, () => {
    const { w, s } = duel(id, enemy);
    hugeBattery(s);
    run(w, 120 * w.dt, [{ primary: true }]);
    assert.equal(uses(w, s), 8);
  });

/** How often the ship uses its secondary in 1.4 s, with the key down for the first `heldFor` of them, and its crew and battery kept full. */
function secondaryUses(id: string, heldFor: number): number {
  const { w, s } = duel(id, 'iron_swarm');
  perStep(w, 1.4, (i) => {
    s.crew = s.cfg.crew;
    s.energy = s.cfg.energy.max;
    w.step([{ secondary: i < heldFor / w.dt }]);
  });
  return uses(w, s, 'secondary');
}

for (const id of [
  'starwing_brawler',
  'teardrop_probe',
  'formic_breaker',
  'concord_explorer',
  'polite_disagreement',
  'paradox_box',
]) {
  test(`${id}: a secondary pressed for just under a quarter of a second is used once`, () => {
    assert.equal(secondaryUses(id, 0.24), 1);
  });

  test(`${id}: a held secondary repeats four times a second`, () => {
    assert.equal(secondaryUses(id, 1.4), 6);
  });
}

/** How often a Brawler's held secondary is used in a second, when the config repeats it `rate` times a second. */
function usesInASecond(rate: number): number {
  const rules = { ...calm, combat: { ...calm.combat, secondaryRepeatsPerSecond: rate } };
  const w = new Fight(rules, [byId('starwing_brawler'), byId('iron_swarm')], { seed: 1 });
  const s = w.ships[0];
  perStep(w, 0.95, () => {
    s.energy = s.cfg.energy.max;
    w.step([{ secondary: true }]);
  });
  return uses(w, s);
}

test('combat.secondaryRepeatsPerSecond sets how often a held secondary repeats', () => {
  assert.equal(usesInASecond(5), 5);
  assert.equal(usesInASecond(4), 4);
});

/** A Raptor a second into its cloak, with what happened until then forgotten. */
function aSecondCloaked() {
  const { w, s } = duel('kharr_raptor', 'iron_swarm');
  w.step([{ secondary: true }]);
  run(w, 1);
  w.drainEvents();
  return { w, s };
}

/** Each time the ship cloaked or came out of its cloak since the events were last taken, in order. */
const cloakings = (w: Fight, s: Ship) =>
  w.events.flatMap((e) => ((e.type === 'cloak' || e.type === 'decloak') && e.id === s.id ? [e.type] : []));

/** The cloak key is pressed on a full battery and held for half a second. */
function holdCloakKey(w: Fight, s: Ship) {
  s.energy = s.cfg.energy.max;
  run(w, 0.5, [{ secondary: true }]);
}

test('pressing or holding the cloak key while cloaked does nothing', () => {
  const { w, s } = aSecondCloaked();
  const left = s.cloak;
  holdCloakKey(w, s);
  assert.ok(s.cloak > 0 && s.cloak < left);
  assert.equal(s.energy, s.cfg.energy.max);
  assert.deepEqual(cloakings(w, s), []);
});

test('a cloak key still held when the cloak runs out cloaks again, once', () => {
  const { w, s } = aSecondCloaked();
  holdCloakKey(w, s);
  until(w, () => s.cloak <= w.dt, 8, [{ secondary: true }]);
  holdCloakKey(w, s);
  assert.deepEqual(cloakings(w, s), ['decloak', 'cloak']);
  assert.ok(s.cloak > 0);
});

test('a transformation flips once per press', () => {
  const { w, s } = duel('variable_kestrel', 'iron_swarm');
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(s.mode, 1);
});

test('a quick second press flips a transformation back', () => {
  const { w, s } = duel('variable_kestrel', 'iron_swarm');
  run(w, 0.2, [{ secondary: true }]);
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
  run(w, 120 * w.dt, [{ primary: true }]);
  const fired = uses(w, s);
  assert.ok(fired >= 3 && fired < 8, `fired ${fired}`);
  assert.ok(s.energy < 1);
});

test('burst crystal shatters into shards on release', () => {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  run(w, 11 * w.dt, [{ primary: true }]);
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
  run(w, seconds, [{ secondary: true }]);
  const early = w.zones.length;
  w.step([{}]);
  return {
    early,
    zones: w.zones.length,
    flying: w.projectiles.length,
    flew: w.zones.length ? w.arena.distance(from, w.zones[0]) - s.r : null,
  };
}

for (const seconds of [0.25, 1, 1.75])
  test(`a psychic storm flies on while its key is held, and opens where it is let go: after ${seconds} s`, () => {
    const { speed } = ability(byId('psion_arbiter'), 'secondary', 'projectile');
    const { early, zones, flying, flew } = stormHeldFor(seconds);
    assert.deepEqual([early, zones, flying], [0, 1, 0]);
    near(flew!, speed * seconds, speed * 0.05, 'how far it flew');
  });

test('a psychic storm whose key stays down opens at the end of its range, once', () => {
  const { speed, lifetime } = ability(byId('psion_arbiter'), 'secondary', 'projectile');
  const { early, zones, flying, flew } = stormHeldFor(lifetime + 0.5); // (long enough for a second one, if holding fired again)
  assert.deepEqual([early, zones, flying], [1, 1, 0]);
  near(flew!, speed * lifetime, speed * 0.05, 'how far it flew');
});

test('a gravity well that waits for its key opens on release too', () => {
  const { w } = duel('singularity_frigate', 'iron_swarm', {
    aCfg: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true }),
    rules: weightless,
  });
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(w.wells.length, 0);
  w.step([{}]);
  assert.deepEqual([w.wells.length, w.projectiles.length], [1, 0]);
});

/** A storm that lasts half a second, changed by `patch`, its key held this long and then let go: the fields and blasts by then, and the shots in flight. */
function stormLetGo(patch: object, seconds: number) {
  const { w, s } = duel('psion_arbiter', 'iron_swarm', {
    aCfg: withAbility('psion_arbiter', 'secondary', { lifetime: 0.5, ...patch }),
    rules: weightless,
  });
  s.angle = radians(Math.PI / 2);
  run(w, seconds, [{ secondary: true }]);
  w.step([{}]);
  return { zones: w.zones.length, blasts: eventsOf(w, 'explosion').length, flying: w.projectiles.length };
}

const BOMB = { explode: { radius: 50, damage: 1 } };

test('letting go does not end the flight of a storm that carries a blast', () => {
  assert.deepEqual(stormLetGo(BOMB, 0.2), { zones: 0, blasts: 0, flying: 1 });
});

test('a storm that carries a blast goes off at the end of its flight', () => {
  assert.deepEqual(stormLetGo(BOMB, 0.6), { zones: 0, blasts: 1, flying: 0 });
});

test('letting go does not end the flight of a storm that was charged up', () => {
  const charged = { holdCharge: { maxTime: 1, maxMultiplier: 2 } };
  assert.deepEqual(stormLetGo(charged, 0.2), { zones: 0, blasts: 0, flying: 1 });
});

/** A ship that holds the key of its shot in flight, one step into a shutdown. `step` takes that key. */
function shutDownMidFlight(id: string, slot: Slot) {
  const { w, s } = duel(id, 'iron_swarm', { rules: weightless });
  s.angle = radians(Math.PI / 2);
  const step = (down: boolean) => w.step([{ [slot]: down }]);
  run(w, 10 * w.dt, [{ [slot]: true }]);
  s.status.shutdown = 0.2;
  step(true);
  return { w, s, step };
}

for (const [id, slot] of [
  ['psion_arbiter', 'secondary'],
  ['shard_lattice', 'primary'],
] as const) {
  test(`a shutdown lets go of the shot that ${id} holds in flight`, () => {
    const { w, s } = shutDownMidFlight(id, slot);
    assert.equal(
      w.projectiles.some((p) => p.ability === s.cfg[slot]),
      false,
    );
  });

  test(`a key held all through a shutdown does not fire another shot of ${id}`, () => {
    const { w, s } = shutDownMidFlight(id, slot);
    run(w, 0.5, [{ [slot]: true }]);
    assert.equal(uses(w, s), 1);
  });

  test(`a new press after a shutdown fires the shot of ${id} again`, () => {
    const { w, s, step } = shutDownMidFlight(id, slot);
    run(w, 0.5, [{ [slot]: true }]);
    step(false);
    step(true);
    assert.equal(uses(w, s), 2);
  });
}

// A charged shot doesn't end on release, so it charges anew, as others do.
for (const burstOnRelease of [true, false])
  test(`a charged shot charges anew under a key held through a shutdown (burstOnRelease: ${burstOnRelease})`, () => {
    const { w, s } = duel('psion_arbiter', 'iron_swarm', {
      aCfg: withAbility('psion_arbiter', 'secondary', { burstOnRelease, holdCharge: { maxTime: 1, maxMultiplier: 2 } }),
      rules: weightless,
    });
    run(w, 0.1, [{ secondary: true }]);
    s.status.shutdown = 0.2;
    run(w, 0.5, [{ secondary: true }]);
    assert.ok(s.holdCharge);
  });

/** A Lattice half a second into holding its crystal's key, and its crystals in flight. */
function holdingACrystal() {
  const { w, s } = duel('shard_lattice', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  const crystals = () => w.projectiles.filter((p) => p.alive && p.owner === s && p.ability === s.cfg.primary);
  run(w, 0.5, [{ primary: true }]);
  return { w, s, crystals };
}

/** The same, with the key held on until the crystal is gone. */
function heldPastTheCrystal() {
  const held = holdingACrystal();
  run(held.w, ability(held.s.cfg, 'primary', 'projectile').lifetime + 0.5, [{ primary: true }]);
  return held;
}

test('holding the burst crystal key keeps one crystal', () => {
  assert.equal(holdingACrystal().crystals().length, 1);
});

test('a burst crystal key still held after the crystal expires makes no new one', () => {
  assert.equal(heldPastTheCrystal().crystals().length, 0);
});

test('the burst crystal key makes a new crystal when it is pressed again', () => {
  const { w, crystals } = heldPastTheCrystal();
  w.step([{}]);
  w.step([{ primary: true }]);
  assert.equal(crystals().length, 1);
});

/** How long the ability has left after each step, from its first use on, its key down for one and a half durations and the battery kept full. */
function timeLeftWhileHeld(id: string, slot: Slot, left: (s: Ship) => number) {
  const { w, s, t } = duel(id, 'zealot_lantern');
  t.x = 3000;
  s.energy = s.cfg.energy.max;
  const ab = s.cfg[slot];
  const duration = ab && 'duration' in ab ? ab.duration : 0;
  const held: Partial<Input> = { [slot]: true };
  w.step([held]);
  const first = left(s);
  const later = perStep(w, duration * 1.5, () => {
    s.energy = s.cfg.energy.max;
    w.step([held]);
    return left(s);
  });
  return { w, lefts: [first, ...later] };
}

const LASTING: [string, Slot, (s: Ship) => number][] = [
  ['tomb_scythe', 'secondary', (s) => s.shield],
  ['wraithsong_corsair', 'secondary', (s) => s.buff?.t ?? 0],
];
for (const [id, slot, left] of LASTING)
  test(`a held ${id} ability fires again only once it has run out`, () => {
    const { w, lefts } = timeLeftWhileHeld(id, slot, left);
    assert.ok(lefts[0] > 0, 'it was used');
    const rises = lefts.filter((now, i) => i > 0 && now > lefts[i - 1]);
    assert.equal(rises.length, 1, 'it fires again right after it expires');
    const cutShort = lefts.filter(
      (now, i) => i > 0 && now <= lefts[i - 1] && !(lefts[i - 1] - now < w.dt * 1.01 || now === 0),
    );
    assert.deepEqual(cutShort, [], 'it only counts down');
  });

test('a second claw cannot renew a hold that is still on', () => {
  const { w, s, t } = duel('scrap_krusha', 'zealot_lantern');
  t.x = 300;
  w.step([{ secondary: true }]);
  until(w, () => !!s.tether, 40 * w.dt);
  run(w, 30 * w.dt);
  const left = s.tether!.t;
  s.energy = s.cfg.energy.max;
  w.step([{ secondary: true }]);
  assert.equal(s.energy > s.cfg.energy.max - s.cfg.secondary!.energyCost, true);
  assert.ok(s.tether!.t < left);
});

/** The mode a Kestrel is in after half a second in which its transform key is down in the steps `keys` says, shut down after the first. */
function modeAfterShutdown(keys: (step: number) => boolean): number {
  const { w, s } = duel('variable_kestrel', 'iron_swarm');
  const step = (i: number) => w.step([{ secondary: keys(i) }]);
  step(0);
  s.status.shutdown = 0.2;
  perStep(w, 0.5, (i) => i > 0 && step(i));
  return s.mode;
}

const KEYS_IN_A_SHUTDOWN: [string, (step: number) => boolean, number][] = [
  ['a key held all through a shutdown is not a new press: it flips once', () => true, 1],
  ['a key let go and pressed again during a shutdown flips back', (i) => i !== 5, 0],
  ['a key let go and pressed again after a shutdown flips back', (i) => i !== 40, 0],
  ['a key first pressed during a shutdown and still held flips', (i) => i >= 5, 1],
];
for (const [name, keys, mode] of KEYS_IN_A_SHUTDOWN)
  test(name, () => {
    assert.equal(modeAfterShutdown(keys), mode);
  });

test('a battery never holds more than its maximum', () => {
  const { w, s } = duel('iron_swarm', 'dominion_wedge');
  const { max } = s.cfg.energy;
  s.energy = max - 0.01;
  const levels = perStep(w, 0.5, () => {
    w.step([{}]);
    return s.energy;
  });
  assert.ok(
    levels.every((level) => level <= max),
    `${Math.max(...levels)} of ${max}`,
  );
  assert.equal(s.energy, max);
});

/** Steps with these keys until the ship is no longer `busy`, and says whether it had anything of its other ability before one of them. */
function usedWhileBusy(w: Fight, busy: () => boolean, used: () => boolean, keys: Partial<Input>): boolean {
  return perStep(w, 3, () => {
    if (!busy()) return false;
    const already = used();
    w.step([keys]);
    return already;
  }).includes(true);
}

/** This ship with another ability in the slot beside `slot`. */
const beside = (cfg: ShipConfig, slot: Slot, other: ShipConfig['primary']): ShipConfig => ({
  ...cfg,
  [slot === 'primary' ? 'secondary' : 'primary']: other,
});

const GUN = byId('iron_swarm').primary,
  CHARGED_GUN = byId('red_marlin').primary;
const LANCE = withAbility('veiled_crescent', 'primary', { firesOnRelease: false }); // (one that is held leaves the other free)
const BUSY = [
  [
    'charging a beam cannot raise a shield',
    beside(LANCE, 'primary', byId('tomb_scythe').secondary),
    'primary',
    'charging',
  ],
  ['charging a beam cannot charge a shot', beside(LANCE, 'primary', CHARGED_GUN), 'primary', 'charging'],
  ['spooling up a teleport cannot fire a gun', beside(byId('chrome_raider'), 'secondary', GUN), 'secondary', 'spool'],
  [
    'spooling up a teleport cannot charge a shot',
    beside(byId('chrome_raider'), 'secondary', CHARGED_GUN),
    'secondary',
    'spool',
  ],
] as const;
for (const [name, cfg, slot, what] of BUSY)
  test(`a ship ${name} until it is done`, () => {
    const { w, s } = duel(cfg.id, 'dominion_wedge', { aCfg: cfg });
    const other = slot === 'primary' ? 'secondary' : 'primary';
    w.step([{ [slot]: true }]);
    s.energy = 15;
    assert.ok(s[what], 'it started');
    const used = () => s.shield > 0 || !!s.holdCharge || w.projectiles.length > 0;
    assert.equal(
      usedWhileBusy(w, () => !!s[what], used, { [other]: true }),
      false,
    );
    assert.equal(s[what], null);
    run(w, 0.1, [{ [other]: true }]);
    assert.equal(used(), true, 'and can again afterwards');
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
  const ran = perStep(w, 1, () => step('primary').ran);
  assert.ok(ran.every((ab) => ab === beam));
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
  near(both.cost, beam.drainPerSecond * w.dt, 1e-9, 'the cost');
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

/** How far a stretch of light wall runs. */
const lengthOf = (wall: Wall) => Math.hypot(wall.dx, wall.dy);

for (const [primary, secondary, slot] of [
  [wall, web, 'primary'],
  [web, wall, 'secondary'],
] as const) {
  /** A wall laid with the key of its slot, then off while the other key is held, then on again. */
  const laidTwice = () => {
    const { w, s, t, step } = fly(primary, secondary);
    t.x = 2000; // out of the way
    s.vx = 300;
    const press = (seconds: number, key: Slot) => perStep(w, seconds, () => step(key));
    press(0.5, slot);
    const laid = w.walls.length;
    press(0.5, slot === 'primary' ? 'secondary' : 'primary');
    press(0.2, slot);
    return { w, laid };
  };

  test(`a wall in the ${slot} slot is laid with its own key, and again after the other key`, () => {
    const { w, laid } = laidTwice();
    assert.ok(laid > 3, `${laid}`);
    assert.ok(w.walls.length > laid, 'laid again');
  });

  test(`a wall in the ${slot} slot is not laid across the gap where it was off`, () => {
    assert.ok(laidTwice().w.walls.every((x) => lengthOf(x) < 30));
  });
}

/** The crew that a held beam burns for each energy, over 3 s with its key down for `press` seconds and up as long, again and again. */
function crewPerEnergy(press: number): number {
  const { w, s, t, step, regen } = holding('zealot_lantern', 25);
  t.crew = 100;
  const down = Math.round(press / w.dt);
  perStep(w, 3, (i) => step(i % (2 * down) < down));
  return (100 - t.crew) / (25 + 3 * regen - s.energy);
}

test('short presses of a held beam burn as much for their energy as one long one', () => {
  near(crewPerEnergy(0.1), crewPerEnergy(1.5), 0.1, 'crew per energy of short presses');
});

/** Holds the key on a tenth of a second's worth of energy until the held ability cuts out. */
function burst(s: Ship, drainPerSecond: number, step: (down: boolean) => boolean) {
  step(false);
  s.energy = drainPerSecond * 0.1;
  while (step(true)) {
    /* until it cuts out */
  }
}

test('a held beam that cuts out keeps what it had built up for when it comes back', () => {
  const { w, s, t, ab, step } = holding('zealot_lantern', 0);
  t.crew = 100;
  // Each burst is worth half a crew.
  for (let i = 0; i < 4; i++) burst(s, ab.drainPerSecond, step);
  assert.ok(t.crew < 100 && w.time < 1, `${t.crew} crew`);
});

/** A held ability whose key stays down for 20 s from an empty battery: whether it ran in each step, and the energy when it first did. */
function heldFromEmpty(id: string) {
  const { w, s, ab, step, regen } = holding(id, 0);
  let energyBack: number | null = null;
  const on = perStep(w, 20, () => {
    const ran = step(true);
    if (ran) energyBack ??= s.energy;
    return ran;
  });
  return { ab, regen, on, energyBack: energyBack as number | null, seconds: on.filter(Boolean).length * w.dt };
}

for (const id of HELD) {
  test(`${id}: an empty battery has nothing to run a held ability on`, () => {
    assert.equal(heldFromEmpty(id).on[0], false);
  });

  test(`${id}: a cut-out held ability comes back once there is a second of its drain`, () => {
    const { ab, energyBack } = heldFromEmpty(id);
    near(energyBack!, ab.drainPerSecond, 0.2, 'the energy it came back at');
  });

  test(`${id}: a held ability runs for as long as the energy that the battery makes lasts`, () => {
    // It can only spend what the battery makes, and has at most a second of drain left over.
    const { ab, regen, seconds } = heldFromEmpty(id);
    assert.ok(seconds * ab.drainPerSecond <= 20 * regen + 1e-6, `on for ${seconds} s of 20`);
    assert.ok(seconds * ab.drainPerSecond >= 20 * regen - ab.drainPerSecond - 0.2, `on for only ${seconds} s of 20`);
  });

  test(`${id}: a held ability comes back in spells, without flicker`, () => {
    const { ab, regen, on } = heldFromEmpty(id);
    const starts = on.filter((x, i) => x && !on[i - 1]).length;
    assert.ok(starts > 1 && starts <= 20 / (ab.drainPerSecond / regen), `${starts} spells`);
  });
}

/** A held ability that cut out, its key still down, with a quarter of a second of its drain in the battery since. */
function cutOutWithALittle(id: string) {
  const held = holding(id, 0);
  held.step(true);
  held.s.energy = held.ab.drainPerSecond / 4;
  return held;
}

for (const id of HELD) {
  test(`${id}: a cut-out held ability does not come back on a little energy while its key stays down`, () => {
    assert.equal(cutOutWithALittle(id).step(true), false);
  });

  test(`${id}: pressing its key again brings a cut-out held ability back for as long as the energy lasts`, () => {
    const { w, s, ab, step } = cutOutWithALittle(id);
    step(true);
    step(false);
    let steps = 0;
    while (steps < 2 / w.dt && step(true)) steps++;
    const lasts = 0.25 / (1 - s.cfg.energy.regenPerSecond / ab.drainPerSecond);
    near(steps * w.dt, lasts, 0.05, 'seconds it ran');
  });
}

test('a cut-out held beam burns nothing', () => {
  const { w, t, step } = holding('zealot_lantern', 0);
  perStep(w, 1, () => step(true));
  assert.equal(crewLost(t), 0);
});

for (const [id, what] of [
  ['dominion_wedge', 'pull'],
  ['stasis_warden', 'web'],
]) {
  test(`a cut-out held ${what} leaves the enemy alone`, () => {
    const { w, s, t } = holding(id, 0);
    t.vy = 50;
    run(w, 0.5, [{ secondary: true }]);
    assert.equal(s.tractorTarget, null);
    assert.deepEqual([t.vx, t.vy], [0, 50]);
  });
}

test('a cut-out light wall lays nothing', () => {
  const { w, s } = holding('grid_lightjet', 0);
  s.vy = 200;
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(w.walls.length, 0);
});

/** Holds the key until the held ability runs, and returns the energy then: null if it does not in this long. */
function energyWhenBack(w: Fight, s: Ship, step: (down: boolean) => boolean, seconds: number): number | null {
  for (let i = 0; i < seconds / w.dt; i++) if (step(true)) return s.energy;
  return null;
}

/** The energy at which a cut-out held ability comes back after a shutdown, its key down all along, or let go near the end of it. */
function backAfterShutdown(id: string, letGo: boolean): number | null {
  const { w, s, step } = holding(id, 0);
  step(true);
  s.status.shutdown = 0.5;
  while (s.status.shutdown > 0) step(!letGo || s.status.shutdown > 0.25);
  return energyWhenBack(w, s, step, 10);
}

for (const id of HELD) {
  test(`${id}: a held ability still waits after a shutdown if its key was down all along`, () => {
    const { ab } = holding(id, 0);
    near(backAfterShutdown(id, false)!, ab.drainPerSecond, 0.2, 'the energy it came back at');
  });

  test(`${id}: a held ability does not wait after a shutdown if its key was pressed anew`, () => {
    const { regen } = holding(id, 0);
    near(backAfterShutdown(id, true)!, regen / 2, 0.2, 'the energy it came back at');
  });
}

test('a light wall that cut out starts afresh, with no wall across the gap', () => {
  const { w, s, ab } = holding('grid_lightjet', 2);
  s.vx = 200;
  run(w, 4, [{ secondary: true }]);
  const spacing = ab.trail!.spacing!;
  assert.ok(w.walls.length > 10);
  const longest = Math.max(...w.walls.map(lengthOf));
  assert.ok(longest < 2 * spacing, `a stretch ${longest} long`);
  assert.ok(gapsIn(w, spacing) >= 1, 'it did cut out and come back');
});

/** How many times the next stretch of wall starts further than `apart` from where the one before it ends. */
function gapsIn(w: Fight, apart: number): number {
  const gapAfter = (p: Wall, i: number) => {
    const next = w.walls[i + 1];
    return !!next && w.arena.distance({ x: p.x + p.dx, y: p.y + p.dy }, next) > apart;
  };
  return w.walls.filter(gapAfter).length;
}

/** A held beam on an empty battery: returns how long it runs in all with these keys held for so long. */
function cutOutBeam() {
  const { w, s, ab } = holding('zealot_lantern', 0);
  return (seconds: number, input: Partial<Input>) => {
    const on = perStep(w, seconds, () => {
      w.step([input]);
      return s.channel === ab;
    });
    return on.filter(Boolean).length * w.dt;
  };
}

test('a gun held along with a cut-out ability can keep the battery too low for it', () => {
  assert.equal(cutOutBeam()(10, { primary: true, secondary: true }), 0);
});

test('letting go of the gun brings back a cut-out ability that it kept off', () => {
  const onFor = cutOutBeam();
  onFor(10, { primary: true, secondary: true });
  assert.ok(onFor(5, { secondary: true }) > 0.5);
});

/** The energy at which a cut-out held ability comes back when the config says it waits for this many seconds of its drain. */
function backAt(heldRestartSeconds: number): number | null {
  const { w, s, step } = holding('dominion_wedge', 0, {
    ...weightless,
    combat: { ...weightless.combat, heldRestartSeconds },
  });
  const energy = energyWhenBack(w, s, step, 3000 * w.dt);
  return energy === null ? null : Math.round(energy);
}

test('combat.heldRestartSeconds sets how much energy a cut-out held ability waits for', () => {
  const { drainPerSecond } = ability(byId('dominion_wedge'), 'secondary', 'channel');
  assert.equal(backAt(1), drainPerSecond);
  assert.equal(backAt(2), 2 * drainPerSecond);
});

test('a cut-out held ability never waits for more than a full battery', () => {
  assert.equal(backAt(1000), byId('dominion_wedge').energy.max);
});
