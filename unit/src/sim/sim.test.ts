// The world: gravity and orbits, wraparound, the central body, collisions, whole matches, and the
// limit on how many things it may hold.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODIES, World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { rollTheme } from '../../../src/sim/theme.ts';
import { damage, destroyAsteroid } from '../../../src/sim/damage.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../../../src/sim/hazard-level.ts';
import { normalizeShip } from '../../../src/config/config.ts';
import { ability } from '../../support/helpers.ts';
import { config, ships, game, calm, still, weightless, byId, duel, run, withAbility } from './arena.ts';
import type { Drone, Projectile, Ship } from '../../../src/sim/sim.ts';
import type { Input, ShipConfig, Slot } from '../../../src/config/types.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { speedOf, courseOf } from '../../../src/sim/motion.ts';
import { loadWorld, saveWorld } from '../../../src/sim/netstate.ts';

test('every ship config loads with both abilities', () => {
  assert.ok(ships.length >= 2);
  for (const s of ships) {
    assert.ok(s.primary && s.secondary, s.id);
    assert.equal(typeof s.score, 'number');
  }
  assert.throws(() => normalizeShip({ id: 'x', primary: { type: 'nope' } }), /unknown ability type/);
});

test('ships that start orbiting stay in orbit for 10 seconds when idle', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  const r0 = w.arena.distance(w.ships[0], w.centralBody);
  for (let i = 0; i < 10 / w.dt; i++) w.step([]);
  assert.ok(w.ships.every((s) => s.alive));
  assert.ok(Math.abs(w.arena.distance(w.ships[0], w.centralBody) - r0) < r0 * 0.05);
});

test('a shot flies at the speed it is made for, and what its ship adds to that takes it no further than the top speed', () => {
  const flies = (speed: number, forward: number) => {
    const { w, s } = duel('red_marlin', 'dominion_wedge', { rules: weightless, aCfg: withAbility('red_marlin', 'primary', { speed, holdCharge: undefined }) });
    s.vx = Math.cos(s.angle) * forward; s.vy = Math.sin(s.angle) * forward;
    w.useAbility(s, 'primary');
    w.step([{}, {}]);
    return Math.round(speedOf(w.projectiles[0]));
  };
  const top = config.physics.absoluteMaxSpeed;
  assert.deepEqual([flies(700, 0), flies(700, 300), flies(top + 150, 0), flies(top + 150, 300)], [700, top, top + 150, top + 150]);
});

test('a ship by itself is a seat, whatever a mod has put in it', () => {
  const s = { ...ships[0], ship: 'a note' }, w = new World(calm, [s, { ship: s, side: 7 }], { seed: 1 });
  assert.deepEqual(w.ships.map(({ cfg, side }) => [cfg, side]), [[s, 0], [s, 7]]);
});

test('ships wrap across the arena edge', () => {
  const w = new World(still, [ships[0]], { seed: 1 });
  const s = w.ships[0];
  s.x = w.arena.width / 2 - 1; s.y = w.arena.height / 2 - 50; s.vx = 300; s.vy = 0;
  w.step([]);
  assert.ok(s.x < 0, `expected to wrap, got x=${s.x}`);
});

test('crew reaching zero destroys the ship and ends the match', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  assert.equal(w.ships[1].alive, false);
  for (let i = 0; i < (game.match.endDelay + 0.5) / w.dt; i++) w.step([]);
  assert.equal(w.over, true);
  assert.equal(w.winner, 0);
});

/** Destroys player 1's ship at once and player 2's `later` seconds after (null = never), and steps until the match ends. */
function endOfMatch(later: number | null) {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  const announced: (number | null)[] = [], early: (number | null)[] = [];
  w.onEvent = (e) => { if (e.type === 'over') announced.push(e.winner); };
  w.damageShip(w.ships[0], 999);
  let took = 0;
  while (!w.over && took < 10) {
    if (later !== null && took >= later) w.damageShip(w.ships[1], 999);
    w.step([]);
    took += w.dt;
    if (!w.over) early.push(w.winner);
  }
  run(w, 0.1);
  return { winner: w.winner, took, early, announced };
}
const DRAWS: [string, number | null, number][] = [
  ['ships that die in the same step draw', 0, -1],
  ['ships that die within the end delay of each other draw', game.match.endDelay - 0.1, -1],
  ['a ship that outlives the end delay wins', null, 1],
];
for (const [name, later, winner] of DRAWS) test(name, () => assert.equal(endOfMatch(later).winner, winner));

test('a match is over only after the end delay, and undecided until then', () => {
  for (const [name, later] of DRAWS) {
    const { took, early } = endOfMatch(later);
    assert.ok(Math.abs(took - game.match.endDelay) < 0.05, `${name}: over after ${took} s`);
    assert.ok(early.length && early.every((winner) => winner === null), name);
  }
});

test('the end of a match is announced once', () => {
  for (const [name, later] of DRAWS) {
    const { winner, announced } = endOfMatch(later);
    assert.deepEqual(announced, [winner], name);
  }
});

/** One step of two ships in each other's sights with these keys down, after `ready` has set them up: `a` as player 1, then as player 2. What `read` says of each. */
function bothWays<T>(a: ShipConfig, b: ShipConfig, keys: [Partial<Input>, Partial<Input>], read: (s: Ship, w: World) => T, ready?: (a: Ship, b: Ship, w: World) => void): { a: T; b: T }[] {
  return [false, true].map((swapped) => {
    const { w } = duel(a.id, b.id, swapped ? { aCfg: b, bCfg: a } : { aCfg: a, bCfg: b });
    w.ships[1].angle = radians(Math.PI);
    const [one, two] = swapped ? [w.ships[1], w.ships[0]] : w.ships;
    ready?.(one, two, w);
    w.step(swapped ? [keys[1], keys[0]] : keys);
    return { a: read(one, w), b: read(two, w) };
  });
}
const FIRE = { primary: true }, BOTH = { primary: true, secondary: true };
const oneCrewEach = (a: Ship, b: Ship) => { a.crew = b.crew = 1; };
const crewOf = (s: Ship) => { assert.equal(s.alive, s.crew > 0); return s.crew; };
/** The same, whichever player is first. */
const same = <T>(seen: T) => [seen, seen];

test('ships that destroy each other with beams in the same step both blow up, once each, and draw', () => {
  for (const [a, b] of [['mire_leech', 'mire_leech'], ['tomb_scythe', 'mire_leech']]) {
    const worlds: World[] = [];
    const seen = bothWays(byId(a), byId(b), [FIRE, FIRE], (s, w) => { worlds.push(w); return crewOf(s); }, (s, t) => {
      oneCrewEach(s, t);
      t.energy = ability(t.cfg, 'primary', 'beam').energyCost; // the Tomb Scythe's beam drains what the other needs to fire back
    });
    assert.deepEqual(seen, same({ a: 0, b: 0 }), `${a} vs ${b}`);
    for (const w of new Set(worlds)) {
      assert.equal(w.events.filter((e) => e.type === 'explosion' && e.what === 'ship').length, 2);
      run(w, w.game.match.endDelay + 0.1);
      assert.equal(w.winner, -1);
    }
  }
  // One that doesn't fire loses.
  assert.deepEqual(bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, {}], crewOf, oneCrewEach), same({ a: 2, b: 0 }));
});

test('a shield counts from the step it is raised in, whichever player is first', () => {
  const scythe = byId('tomb_scythe'), leech = byId('mire_leech');
  assert.deepEqual(bothWays(scythe, scythe, [BOTH, BOTH], crewOf, oneCrewEach), same({ a: 1, b: 1 }), 'raised by both as they fire');
  assert.deepEqual(bothWays(scythe, leech, [BOTH, FIRE], crewOf, oneCrewEach), same({ a: 1, b: 0 }), 'raised by one');
  const ending = (s: Ship, t: Ship, w: World) => { oneCrewEach(s, t); s.shield = t.shield = w.dt / 2; };
  assert.deepEqual(bothWays(leech, leech, [FIRE, FIRE], crewOf, ending), same({ a: 0, b: 0 }), 'run out by the time they fire');
});

test('a hit that drains, shuts down or uncloaks a ship leaves it its turn in that step, whichever player is first', () => {
  const leech = byId('mire_leech'), scythe = byId('tomb_scythe'), damage = ability(leech, 'primary', 'beam').damage;
  const justEnough = (_: Ship, t: Ship) => { t.energy = ability(t.cfg, 'primary', 'beam').energyCost; };
  assert.deepEqual(bothWays(scythe, leech, [FIRE, FIRE], (s) => s.cfg.crew - s.crew, justEnough).map((r) => r.a), [damage, damage], 'drained');
  // Shut down by a pulse, then by a beam.
  const status = { kind: 'shutdown', duration: 1 };
  const pulse = bothWays(byId('hex_bloom'), leech, [{ secondary: true }, FIRE], (s) => [s.cfg.crew - s.crew, s.status.shutdown], (a, b) => { b.x = a.x + (b.x > a.x ? 150 : -150); });
  assert.deepEqual(pulse.map((r) => r.a), [[damage, 0], [damage, 0]]);
  assert.ok(pulse.every((r) => r.b[1] > 0), 'shut down all the same');
  const stunning = withAbility('tomb_scythe', 'primary', { status });
  assert.deepEqual(bothWays(stunning, leech, [FIRE, FIRE], (s) => s.cfg.crew - s.crew).map((r) => r.a), [damage, damage]);
  // Its first shot from the cloak hits harder, and the cloak is off afterwards.
  for (const crew of [1, 20]) {
    const raptor = bothWays(leech, byId('kharr_raptor'), [FIRE, FIRE], (s, w) => ({ cloak: s.cloak, shot: w.projectiles[0].damage }), (_, t) => { t.crew = crew; t.cloak = 5; });
    const shot = ability(byId('kharr_raptor'), 'primary', 'projectile').damage * ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier!;
    assert.deepEqual(raptor.map((r) => r.b), same({ cloak: 0, shot }), `with ${crew} crew`);
  }
});

test('a shot let go of bursts in the step it is shot down in, and a pulse turns what it bursts into, whichever player is first', () => {
  const lattice = byId('shard_lattice');
  const shards = (foe: string, key: Partial<Input>, whose: 'a' | 'b') => bothWays(lattice, byId(foe), [{}, key], (s, w) => w.projectiles.filter((p) => p.look === 'shard' && p.owner === s && p.lifetime < 1).length, (a, b, w) => {
    w.useAbility(a, 'primary');
    a.prev = FIRE;
    a.heldShot.primary = true;
    b.x = a.x + (b.x > a.x ? 160 : -160);
    w.projectiles[0].x = (a.x + b.x) / 2;
  }).map((r) => r[whose]);
  const { count } = ability(lattice, 'primary', 'projectile').burst!;
  assert.deepEqual(shards('nova_ascendant', FIRE, 'a'), [count, count], 'shot down by a laser');
  assert.deepEqual(shards('polite_disagreement', { secondary: true }, 'b'), [count, count], 'turned by an effector');
});

/** A ship of this kind pressing fire and its other ability in one step, in both orders: what it and its shot are like after. */
const fireAndUse = (id: string, ready?: (a: Ship, b: Ship, w: World) => void) =>
  bothWays(byId(id), byId('dominion_wedge'), [BOTH, {}], (s, w) => ({ s, w, shot: w.projectiles.find((p) => p.owner === s) }), ready).map((r) => r.a);

test('a ship that fires as it cloaks fires an ordinary shot first, and stays cloaked', () => {
  for (const { s, shot } of fireAndUse('kharr_raptor')) {
    assert.ok(s.cloak > 1, 'the cloak stays on');
    assert.equal(shot!.damage, ability(s.cfg, 'primary', 'projectile').damage);
  }
});

test('a ship that fires as it dives fires first, from where it was', () => {
  for (const { s, w, shot } of fireAndUse('teardrop_probe')) assert.ok(w.arena.distance(s, shot!) > ability(s.cfg, 'secondary', 'blink').distance / 2);
});

test('a ship that fires as it jumps fires, and starts its jump', () => {
  for (const { s, shot } of fireAndUse('chrome_raider')) assert.ok(shot && s.spool);
});

test('a ship with energy for its gun or its other ability alone fires the gun', () => {
  for (const { s, w } of fireAndUse('golden_improbability', (s) => { s.energy = ability(s.cfg, 'primary', 'beam').energyCost + 1; })) {
    assert.ok(w.events.some((e) => e.type === 'beam') && s.energy < 2);
  }
});

test('a ship that fires as it shields gets its shield up', () => {
  for (const { s } of fireAndUse('tomb_scythe')) assert.ok(s.shield > 0);
});

test('a ship that fires from its cloak puts on a new one', () => {
  for (const { s, w } of fireAndUse('kharr_raptor', (s) => { s.cloak = 3; })) {
    assert.ok(s.cloak > 3 && w.events.some((e) => e.type === 'decloak'));
  }
});

test('a ship destroyed as it fires does not get to its other ability, nor pay for it', () => {
  const raptor = bothWays(byId('kharr_raptor'), byId('mire_leech'), [BOTH, FIRE], (s, w) => ({ alive: s.alive, spent: Math.round(s.cfg.energy.max - s.energy), cloaks: w.events.filter((e) => e.type === 'cloak').length }), (a) => { a.crew = 1; });
  assert.deepEqual(raptor.map((r) => r.a), same({ alive: false, spent: ability(byId('kharr_raptor'), 'primary', 'projectile').energyCost, cloaks: 0 }));
});

test('a ship with energy for its gun alone is told once that it can\'t use the other', () => {
  const told = bothWays(byId('kharr_raptor'), byId('dominion_wedge'), [BOTH, {}], (_, w) => w.events.filter((e) => e.type === 'refused').length, (a) => { a.energy = ability(a.cfg, 'primary', 'projectile').energyCost + 1; });
  assert.deepEqual(told.map((r) => r.a), [1, 1]);
});

test('a ship shut down as it fires does not start its jump', () => {
  const raider = bothWays(byId('chrome_raider'), byId('hex_bloom'), [BOTH, { secondary: true }], (s, w) => ({ stopped: s.status.shutdown > 0, spool: s.spool, shots: w.projectiles.length }), (a, b) => { b.x = a.x + (b.x > a.x ? 150 : -150); });
  for (const { a } of raider) assert.ok(a.stopped && !a.spool && a.shots > 0, JSON.stringify(a));
});

test('of two abilities that rule each other out, a ship that uses both at once gets and pays for one, and otherwise both', () => {
  const shield = ability(byId('tomb_scythe'), 'secondary', 'shield');
  const cfg = { ...byId('tomb_scythe'), primary: shield };
  const { w, s } = duel('tomb_scythe', 'dominion_wedge', { aCfg: cfg });
  const before = s.energy;
  w.step([BOTH]);
  assert.ok(s.shield > 0 && s.energy > before - 1.5 * shield.energyCost);
  // Those that don't both go.
  const both = duel('tomb_scythe', 'dominion_wedge', { aCfg: { ...cfg, primary: ability(byId('variable_kestrel'), 'secondary', 'transform') } });
  both.w.step([BOTH]);
  assert.deepEqual([both.s.mode, both.s.shield > 0], [1, true]);
});

test('ships that shoot down each other\'s bombs in the same step are both hurt by their own, whichever player is first', () => {
  const nova = byId('nova_ascendant');
  const lost = bothWays(nova, nova, [FIRE, FIRE], (s) => s.cfg.crew - s.crew, (a, b, w) => {
    const mid = (a.x + b.x) / 2, out = Math.sign(b.x - a.x);
    a.x = mid - 250 * out; b.x = mid + 250 * out;
    for (const s of [a, b]) w.useAbility(s, 'secondary');
    for (const p of w.projectiles) { p.x = mid + (p.owner === a ? 60 : -60) * out; p.y = a.y; p.vx = p.vy = 0; p.age = 1; }
  });
  const { a } = lost[0];
  assert.ok(a > 0);
  assert.deepEqual(lost, same({ a, b: a }));
});

test('bombs and flak whose time is up in the same step all go off, each in the other\'s blast or not, and ships they destroy together draw', () => {
  for (const id of ['ragnarok_ark', 'bastion_carrier'] as const) {
    const slot = id === 'ragnarok_ark' ? 'secondary' : 'primary';
    const { w, s, t } = duel(id, id, { rules: weightless });
    oneCrewEach(s, t);
    t.x = s.x + s.r + t.r + 5;
    for (const ship of [s, t]) w.useAbility(ship, slot);
    const shots = [s, t].map((ship) => w.projectiles.find((p) => p.owner === ship)!);
    w.projectiles = shots;
    for (const p of shots) Object.assign(p, { x: (s.x + t.x) / 2, y: s.y, vx: 0, vy: 0, age: p.lifetime - w.dt / 2 });
    w.step([]);
    assert.deepEqual([s.alive, t.alive], [false, false], id);
    run(w, w.game.match.endDelay + 0.1);
    assert.equal(w.winner, -1, id);
  }
});

test('bombs that hit in the same step all go off, on hulls or on each other, and a rock between two that set rocks off blows for both', () => {
  const pair = (id: string, slot: Slot, put: (w: World, shots: Projectile[], s: Ship, t: Ship) => void, swap: boolean) => {
    const { w, s, t } = duel(id, id, { rules: weightless });
    for (const ship of [s, t]) { w.useAbility(ship, slot); ship.crew = 5; }
    const shots = [s, t].map((ship) => w.projectiles.find((p) => p.owner === ship)!);
    w.projectiles = swap ? [shots[1], shots[0]] : shots;
    for (const p of shots) Object.assign(p, { y: s.y, vx: 0, vy: 0 });
    put(w, shots, s, t);
    w.step([]);
    return { blasts: w.events.filter((e) => e.type === 'explosion' && e.what === 'blast').length, alive: [s.alive, t.alive] };
  };
  for (const swap of [false, true]) {
    // Each on the other's hull, in the other's blast: both ships go off too.
    assert.deepEqual(pair('formic_breaker', 'secondary', (_, [mine, theirs], s, t) => {
      t.x = s.x + s.r + t.r + 20;
      mine.x = t.x - t.r; theirs.x = s.x + s.r;
    }, swap), { blasts: 4, alive: [false, false] });
    // Two that meet halfway, too far off to hurt.
    assert.deepEqual(pair('nova_ascendant', 'secondary', (_, shots, s, t) => {
      t.x = s.x + 1200;
      for (const p of shots) p.x = s.x + 600;
    }, swap), { blasts: 2, alive: [true, true] });
    // A rock between two whose time is up: its own blast is the one that reaches the ships, which then go off.
    const rock = pair('formic_breaker', 'secondary', (w, [mine, theirs], s, t) => {
      t.x = s.x + 300;
      w.spawnAsteroid({ x: s.x + 150, y: s.y, vx: 0, vy: 0, r: 40 });
      mine.x = s.x + 90; theirs.x = t.x - 90;
      for (const p of [mine, theirs]) p.age = p.lifetime - w.dt / 2;
    }, swap);
    assert.deepEqual(rock, { blasts: 6, alive: [false, false] });
  }
});

test('a rock that a shot breaks in the step in which a bomb sets it off goes off all the same', () => {
  for (const r of [40, 15]) {
    const { w, s, t } = duel('formic_breaker', 'red_marlin', { rules: weightless });
    w.useAbility(s, 'secondary');
    w.useAbility(t, 'primary');
    const [bomb] = w.projectiles, bolt = w.projectiles.find((p) => p.owner === t)!;
    w.projectiles = [bomb, bolt];
    Object.assign(w.spawnAsteroid({ x: 0, y: 900, vx: 0, vy: 0, r }), { hp: 0.5 });
    Object.assign(bomb, { x: -r, y: 900, vx: 0, vy: 0 });
    Object.assign(bolt, { x: r, y: 900, vx: 0, vy: 0 });
    w.collide();
    const pieces = w.asteroids.slice(1);
    assert.equal(pieces.length > 0, r === 40);
    const { explode } = ability(s.cfg, 'secondary', 'projectile');
    assert.deepEqual(w.events.flatMap((e) => (e.type === 'explosion' && e.what === 'blast' ? [e.size] : [])), [explode!.radius, r, ...pieces.map((a) => a.r)].map((size, i) => (i ? size * explode!.chain!.radiusPerSize : size)));
    assert.equal(w.asteroids.filter((a) => a.alive).length, 0, 'nor is anything left of it');
  }
});

test('flak whose time is up in the same step as a storm or a well beside it leaves it to open, whichever was launched first', () => {
  for (const [foe, list] of [['psion_arbiter', 'zones'], ['singularity_frigate', 'wells']] as const) {
    for (const swap of [false, true]) {
      const { w, s, t } = duel('bastion_carrier', foe, { rules: weightless });
      w.useAbility(s, 'primary');
      w.useAbility(t, 'secondary');
      const shots = [s, t].map((ship) => w.projectiles.find((p) => p.owner === ship)!);
      w.projectiles = swap ? shots.reverse() : shots;
      for (const p of shots) Object.assign(p, { x: 0, y: 900, vx: 0, vy: 0, age: p.lifetime - w.dt / 2 });
      w.step([]);
      assert.equal(w[list].filter((z) => z.owner === t).length, 1, `${foe} ${swap}`);
    }
  }
});

/** Two Ravager Hulks with one crew each, their boarding parties out in this order. */
function boardings(first: 0 | 1) {
  const { w } = duel('ravager_hulk', 'ravager_hulk', { rules: weightless });
  const parties = [first, 1 - first].map((i) => {
    assert.ok(w.useAbility(w.ships[i], 'secondary'));
    return w.drones[w.drones.length - 1];
  });
  oneCrewEach(w.ships[0], w.ships[1]);
  /** This one is on the enemy's hull, about to kill one more of its crew. */
  const board = (d: Drone) => Object.assign(d, { attached: w.ships[1 - d.owner.player], offX: 0, offY: 30, acc: 1 - d.ab.crewPerSecond * w.dt / 2, drain: 1 });
  return { w, parties: first ? parties.reverse() : parties, board };
}

test('boarding parties that destroy both ships in the same step make a draw, whichever was launched first', () => {
  for (const first of [0, 1] as const) {
    const { w, parties, board } = boardings(first);
    parties.forEach(board);
    w.step([]);
    assert.deepEqual(w.ships.map((s) => s.alive), [false, false]);
    run(w, w.game.match.endDelay + 0.1);
    assert.equal(w.winner, -1);
  }
});

test('a boarding party that comes home as its ship falls to boarders is too late to save it, whichever was launched first', () => {
  for (const first of [0, 1] as const) {
    const { w, parties: [mine, theirs], board } = boardings(first), [s] = w.ships;
    board(theirs);
    Object.assign(mine, { returning: true, x: s.x, y: s.y });
    w.step([]);
    assert.deepEqual([s.alive, s.crew], [false, 0]);
    w.step([]);
    assert.equal(w.drones.includes(mine), false, 'and has nowhere to go');
  }
});

test('stolen crew does not save the thief from a bomb that goes off in the same step, whichever player is first', () => {
  const thief = { ...byId('nova_ascendant'), primary: byId('mire_leech').primary };
  const crew = bothWays(thief, byId('mire_leech'), [FIRE, FIRE], crewOf, (a, b, w) => {
    a.crew = ability(a.cfg, 'secondary', 'projectile').explode!.damage;
    b.x = a.x + (b.x > a.x ? 200 : -200);
    w.useAbility(a, 'secondary');
    Object.assign(w.projectiles[0], { x: (a.x + b.x) / 2, y: a.y, vx: 0, vy: 0 });
  }).map((r) => r.a);
  assert.deepEqual(crew, same(0));
});

test('improbability drives, and pulses with them, do the same whichever player is first', () => {
  const drive = (kind: 'swap' | 'spin' | 'whale') => withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
  const SECOND = { secondary: true };
  for (const kind of ['spin', 'whale'] as const) {
    const [one, two] = bothWays(drive('swap'), drive(kind), [SECOND, SECOND], (s, w) => ({ vy: Math.round(s.vy), rocks: w.asteroids.map((r) => Math.round(w.arena.distance(r, s))) }), (a, b) => {
      Object.assign(a, { x: -300, vx: 0, vy: 70, angle: radians(0) });
      Object.assign(b, { x: 300, vx: -40, vy: 0, angle: radians(Math.PI) });
    });
    assert.deepEqual(one, two, `swap and ${kind}`);
  }
  // The ring goes off where the ship was, so that is where it pushes.
  const pushed = bothWays(byId('concord_explorer'), drive('swap'), [SECOND, SECOND], (_, w) => w.asteroids.map((r) => speedOf(r) > 1), (a, b, w) => {
    for (const s of [a, b]) w.spawnAsteroid({ x: s.x + 10, y: s.y + 100, vx: 0, vy: 0, r: 10 });
  });
  assert.deepEqual(pushed.map((r) => r.a), [[true, false], [true, false]]);
  // One whose ship is destroyed in the same step does nothing.
  const dead = bothWays(drive('swap'), byId('mire_leech'), [SECOND, FIRE], (s, w) => ({ alive: s.alive, swapped: w.events.some((e) => e.type === 'improbable') }), (a) => { a.crew = 1; });
  assert.deepEqual(dead.map((r) => r.a), same({ alive: false, swapped: false }));
});

test('two effectors turn each other\'s shots, pushed or not, whichever player is first', () => {
  for (const push of [0, 400]) {
    const ship = withAbility('polite_disagreement', 'secondary', { push });
    const turned = bothWays(ship, ship, [{ secondary: true }, { secondary: true }], (s, w) => w.projectiles.filter((p) => p.owner === s).map((p) => [Math.round(Math.abs(p.vx)), Math.round(p.vy)]), (a, b, w) => {
      b.x = a.x + (b.x > a.x ? 200 : -200);
      for (const s of [a, b]) w.useAbility(s, 'primary');
      for (const p of w.projectiles) p.y += 80;
    });
    assert.ok(turned[0].a.length > 0);
    assert.deepEqual(turned[0].a, turned[0].b, 'both alike');
    assert.deepEqual(turned[0], turned[1], `push ${push}`);
  }
});

test('beams and arcs pass by a shot launched in the same step, whichever player is first', () => {
  for (const foe of ['mire_leech', 'psion_arbiter']) {
    const seen = bothWays(byId('hex_bloom'), byId(foe), [FIRE, FIRE], (s, w) => [s.crew, w.projectiles.filter((p) => p.owner === s).length], (a, b) => { b.x = a.x + (b.x > a.x ? 150 : -150); });
    assert.ok(seen[0].a[1] > 0, foe);
    assert.deepEqual(seen[0].a, seen[1].a, foe);
  }
});

test('a charge beamed next to a ship drifts as the ship did before the recoil of its own gun, whichever player is first', () => {
  const gun = byId('ravager_hulk');
  const drift = bothWays(byId('ragnarok_ark'), gun, [{ secondary: true }, FIRE], (s, w) => Math.abs(w.projectiles.find((p) => p.owner === s)!.vx)).map((r) => r.a);
  assert.ok(drift.every((v) => v < 0.5), `${drift}`);
});

test('a jump behind an enemy that cloaks in the step it finishes still finds it, whichever player is first', () => {
  const near = bothWays(byId('fold_navigator'), byId('kharr_raptor'), [{}, { secondary: true }], (s, w) => Math.round(w.arena.distance(s, w.ships[1 - s.player])), (a, _, w) => {
    const ab = ability(a.cfg, 'secondary', 'teleport');
    a.spool = { ab, t: w.dt / 2 };
  }).map((r) => r.a);
  assert.deepEqual(near, same(ability(byId('fold_navigator'), 'secondary', 'teleport').behindDistance));
});

test('a drone is destroyed once, however much hits it at the same time', () => {
  const { w, s } = duel('formic_breaker', 'dominion_wedge');
  w.drones.push({ kind: 'drone', id: w.nextId++, owner: s, x: 300, y: 600, vx: 0, vy: 0, r: 7, crew: 1, alive: true } as unknown as Drone); // only what damage reads
  for (let i = 0; i < 2; i++) damage(w, w.drones[0], 1);
  assert.equal(w.events.filter((e) => e.type === 'explosion').length, 1);
});

test('a cloak put on hides the ship from a laser that aims itself in the same step, and corrosion then does not take it off, whichever player is first', () => {
  const raptor = byId('kharr_raptor');
  const cloaks = (foe: string, ready?: (a: Ship, b: Ship, w: World) => void) => bothWays(raptor, byId(foe), [{ secondary: true }, foe === 'iron_swarm' ? {} : FIRE], (s) => s.cloak > 0, ready).map((r) => r.a);
  assert.deepEqual(cloaks('nova_ascendant'), [true, true], 'hidden from the laser');
  assert.deepEqual(cloaks('iron_swarm', (s, _, w) => s.dots.push({ damage: 1, left: 1, interval: 1, next: w.dt / 2, color: '#fff' })), [true, true], 'by corrosion');
});

test('a ship that a storm destroys at the start of a step does not get a turn in it, nor lose crew to a beam', () => {
  const seen = bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, FIRE], crewOf, (a, b, w) => {
    oneCrewEach(a, b);
    w.zones.push({ id: w.nextId++, kind: 'zone', owner: a, x: b.x, y: b.y, vx: 0, vy: 0, look: 'storm', radius: 40, dps: 5 / w.dt, damage: 0, shredsShots: false, t: 1, duration: 1, acc: {}, hit: {}, color: '#fff', alive: true });
  });
  assert.deepEqual(seen, same({ a: 1, b: 0 }));
});

test('a ship that dies after the match is over does not change who won', () => {
  const w = new World(calm, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[0], 999);
  run(w, game.match.endDelay + 0.1);
  w.damageShip(w.ships[1], 999);
  run(w, game.match.endDelay + 0.1);
  assert.equal(w.winner, 1);
});

test('kinetic shots fall toward the planet, energy shots fly straight', () => {
  const w = new World(calm, [ships[0]], { seed: 1 });
  const mk = (gravity: boolean) => ({ id: 0, kind: 'projectile', owner: w.ships[0], x: 0, y: 200, vx: 100, vy: 0, r: 2, age: 0, lifetime: 9, gravity, alive: true }) as unknown as Projectile; // only the fields the physics step reads
  const kin = mk(true), en = mk(false);
  w.projectiles.push(kin, en);
  for (let i = 0; i < 30; i++) w.step([]);
  assert.ok(kin.y < 199);
  assert.equal(en.y, 200);
});

test('AI vs AI matches finish', () => {
  for (const [a, b] of [[0, 1], [1, 2], [0, 2], [3, 11], [5, 8], [6, 10], [4, 9], [7, 2]]) {
    const w = new World(game, [ships[a], ships[b]], { seed: 3 });
    const ai = w.ships.map((s) => new AIPilot(w, s));
    for (let i = 0; i < 180 / w.dt && !w.over; i++) w.step(ai.map((p) => p.update()));
    assert.ok(w.over, `${ships[a].id} vs ${ships[b].id} did not finish`);
  }
});

test('a ramming prow deals its ram damage and takes none', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'tomb_scythe');
  t.x = s.r + t.r + 40;
  w.step([{ secondary: true }]);
  assert.ok(s.buff?.ab.ramDamage);
  s.vx = 300;
  for (let i = 0; i < 60 && s.buff; i++) w.step([{}]);
  assert.equal(s.buff, null);
  assert.equal(s.crew, s.cfg.crew);
  assert.ok(t.crew <= t.cfg.crew - ability(s.cfg, 'secondary', 'buff').ramDamage);
});

/** Two ships that can ram are about to meet head on. */
function headOn() {
  const { w, s, t } = duel('basilica_dreadnought', 'basilica_dreadnought', { rules: weightless });
  Object.assign(t, { x: s.x + s.r + t.r + 10, vx: -150 });
  s.vx = 150;
  return { w, s, t };
}

test('it does not matter which player rams, and two ramming ships hurt each other', () => {
  /** Crew each ship loses when they meet head on, the first `rams` flags saying who has the ram on. */
  const collide = (...rams: [boolean, boolean]) => {
    const { w, s, t } = headOn();
    [s, t].forEach((ship, i) => { if (rams[i]) w.useAbility(ship, 'secondary'); });
    run(w, 0.2);
    for (const ship of [s, t]) assert.equal(ship.buff, null, 'the ram is spent');
    return [s, t].map((ship) => ship.cfg.crew - ship.crew);
  };
  const ram = ability(byId('basilica_dreadnought'), 'secondary', 'buff').ramDamage;
  const bump = Math.round(300 * game.collisions.damagePerSpeed);
  assert.deepEqual(collide(false, false), [bump, bump], 'a plain bump hurts both');
  assert.deepEqual(collide(true, false), [0, ram + bump]);
  assert.deepEqual(collide(false, true), [ram + bump, 0]);
  assert.deepEqual(collide(true, true), [ram + bump, ram + bump]);
});

for (const rams of [0, 1]) {
  test(`player ${rams + 1}'s ramming ship is seen and heard to ram`, () => {
    const { w } = headOn();
    w.useAbility(w.ships[rams], 'secondary');
    run(w, 0.2);
    assert.deepEqual(w.drainEvents().flatMap((e) => (e.type === 'ram' ? [e.id] : [])), [w.ships[rams].id]);
  });
}

test('ships that bump lose at least one crew each from minDamageSpeed up, and none below it', () => {
  const { minDamageSpeed } = game.collisions;
  const lost = (speed: number) => {
    const rules = { ...weightless, collisions: { ...game.collisions, damagePerSpeed: 0.001 } }; // rounds to nothing
    const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { rules });
    t.x = s.x + s.r + t.r - 1;
    s.vx = speed;
    w.collide();
    return [s, t].map((ship) => ship.cfg.crew - ship.crew);
  };
  assert.deepEqual(lost(minDamageSpeed + 1), [1, 1]);
  assert.deepEqual(lost(minDamageSpeed - 1), [0, 0]);
});

test('hitting the central body hurts by the speed, with a moment\'s grace before it can hurt again', () => {
  const minDamage = 3; // more than a slow crash comes to by itself
  const { w, s } = duel('iron_swarm', 'dominion_wedge', { rules: { ...weightless, centralBody: { ...weightless.centralBody, minDamage } } });
  const { damagePerSpeed } = game.centralBody;
  const crash = (speed: number) => {
    const before = s.crew;
    Object.assign(s, { x: w.centralBody.r + s.r - 1, y: 0, vx: -speed, vy: 0 });
    w.collide();
    assert.ok(s.vx > 0, 'bounces off');
    return before - s.crew;
  };
  assert.equal(crash(200), Math.round(200 * damagePerSpeed));
  assert.equal(crash(200), 0, 'straight after');
  s.x = 1000;
  run(w, 0.3);
  assert.equal(crash(200), 0, 'nor a third of a second later');
  s.x = 1000;
  run(w, 0.2);
  assert.equal(crash(35), minDamage, 'a slow one');
});

const zone = config.centralBody.slingshot!;
const noGravity = { ...calm, physics: { ...calm.physics, gravitationalConstant: 0 }, match: { ...calm.match, startOrbiting: false } };

test('game.json turns the slingshot on', () => assert.ok(zone.radiusMultiplier > 0 && zone.maxSpeedMultiplier > 1));

test('outside the slingshot zone, thrust stops at top speed', () => {
  const far = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const f = far.ships[0];
  f.x = far.centralBody.x + 1000; f.y = far.centralBody.y; f.vx = f.vy = 0; f.angle = radians(Math.PI / 2);
  let farTop = 0;
  for (let i = 0; i < 3 / far.dt; i++) { far.step([{ thrust: true }]); farTop = Math.max(farTop, speedOf(f)); }
  assert.ok(farTop <= f.cfg.maxSpeed + 1e-6, `outside: ${farTop} > ${f.cfg.maxSpeed}`);
});

test('inside the slingshot zone, thrust passes top speed, up to the zone\'s cap', () => {
  // Burn straight across the zone past the planet.
  const w = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const s = w.ships[0];
  const x = w.centralBody.r + s.r + 10, edge = w.centralBody.r * zone.radiusMultiplier;
  s.x = w.centralBody.x - x; s.y = w.centralBody.y - Math.sqrt(edge * edge - x * x) * 0.95;
  s.vx = s.vy = 0; s.angle = radians(Math.PI / 2);
  assert.ok(w.inSlingshotZone(s));
  let top = 0;
  while (w.inSlingshotZone(s) || s.y < w.centralBody.y) {
    w.step([{ thrust: true }]);
    if (w.inSlingshotZone(s)) top = Math.max(top, speedOf(s));
  }
  assert.ok(top > s.cfg.maxSpeed * 1.2, `inside the zone thrust reached only ${top}`);
  assert.ok(top <= s.cfg.maxSpeed * zone.maxSpeedMultiplier + 1e-6);
});

test('the slingshot\'s cap on speed rises in a straight line from the zone\'s edge to the surface', () => {
  const w = new World(noGravity, [byId('zealot_lantern')], { seed: 1 });
  const at = (radii: number) => w.slingshotMultiplier('maxSpeedMultiplier', w.centralBody.r * radii);
  assert.deepEqual([at(zone.radiusMultiplier), at(zone.radiusMultiplier + 1)], [1, 1], 'none from the edge out');
  assert.ok(Math.abs(at(1) - zone.maxSpeedMultiplier) < 1e-9);
  assert.ok(Math.abs(at((zone.radiusMultiplier + 1) / 2) - (1 + zone.maxSpeedMultiplier) / 2) < 1e-9);
});

test('thrust never takes away speed a ship has from a dive', () => {
  const w = new World(weightless, [byId('zealot_lantern')], { seed: 1 }), [s] = w.ships;
  for (const radii of [3, 8]) {
    Object.assign(s, { x: w.centralBody.r * radii, y: 0, vx: s.cfg.maxSpeed * 3.5, vy: 0, angle: radians(0) });
    w.step([{ thrust: true }]);
    assert.ok(s.vx >= s.cfg.maxSpeed * 3.5 - 1e-6 && s.vx < s.cfg.maxSpeed * 3.6, `${s.vx / s.cfg.maxSpeed} times its top speed ${radii} radii out`);
  }
});

test('the engine is stronger the deeper a ship is in the slingshot zone', () => {
  const zone = config.centralBody.slingshot!;
  assert.ok(zone.thrustMultiplier > 1, 'game.json turns it on');
  /** Speed gained in one step of thrust, next to what the ship's own engine gives. */
  const push = (radii: number) => {
    const w = new World(weightless, [byId('zealot_lantern')], { seed: 1 }), [s] = w.ships;
    Object.assign(s, { x: w.centralBody.r * radii, y: 0, vx: 0, vy: 0, angle: radians(0) });
    w.step([{ thrust: true }]);
    return s.vx / (s.cfg.thrust * w.dt);
  };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a}, not ${b}`);
  near(push(zone.radiusMultiplier + 0.1), 1);
  near(push((zone.radiusMultiplier + 1) / 2), (1 + zone.thrustMultiplier) / 2);
  const deep = 1.5; // clear of the surface
  near(push(deep), 1 + (zone.thrustMultiplier - 1) * (zone.radiusMultiplier - deep) / (zone.radiusMultiplier - 1));
});

test('a ship falls faster than plain gravity takes it in the slingshot zone, and climbs as usual', () => {
  const { radiusMultiplier: edge, fallMultiplier } = config.centralBody.slingshot!;
  assert.ok(fallMultiplier > 1, 'game.json turns it on');
  /** Speed gained toward the body in one step at this velocity, next to what plain gravity gives. */
  const pull = (radii: number, vx: number, vy: number, multiplier = fallMultiplier) => {
    const gained = (rules: typeof still) => {
      const w = new World(rules, [byId('zealot_lantern')], { seed: 1 }), [s] = w.ships;
      Object.assign(s, { x: w.centralBody.r * radii, y: 0, vx, vy });
      w.step([{}]);
      return vx - s.vx;
    };
    const slingshot = (fall: number) => ({ ...still, centralBody: { ...still.centralBody, slingshot: { ...still.centralBody.slingshot!, fallMultiplier: fall } } });
    return gained(slingshot(multiplier)) / gained(slingshot(1));
  };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a}, not ${b}`);
  near(pull(2, -100, 0), fallMultiplier);
  near(pull(edge - 0.1, -100, 0), fallMultiplier);
  near(pull(edge + 0.1, -100, 0), 1);
  near(pull(2, 100, 0), 1); // climbing
  near(pull(2, 0, 100), 1); // going round
  near(pull(2, -100, 100), 1 + (fallMultiplier - 1) * (Math.SQRT1_2 - 0.3) / 0.7); // at a slant
  near(pull(2, -25, 100), 1); // sinking no more than an uneven orbit does
  near(pull(2, -100, 0, 0.5), 0.5);
});

test('a ship that only coasts through a dive leaves faster than it came, and one that circles keeps circling', () => {
  /** Lets a ship coast from the zone's edge until it is back there or the time is up: its speed then, and how near and far it was, in body radii. */
  const coast = (x: number, y: number, vx: number, vy: number, seconds = 20) => {
    const w = new World(still, [byId('talon_interceptor')], { seed: 1 }), [s] = w.ships, { r } = w.centralBody, crew = s.crew;
    Object.assign(s, { x: x * r, y: y * r, vx, vy });
    let nearest = Infinity, furthest = 0;
    for (let t = 0; t < seconds && furthest < 4.6; t += w.dt) {
      w.step([{}]);
      const d = Math.hypot(s.x, s.y) / r;
      nearest = Math.min(nearest, d); furthest = Math.max(furthest, d);
    }
    assert.equal(s.crew, crew, 'it never touched the surface');
    return { speed: speedOf(s), nearest, furthest };
  };
  const dive = coast(-3.5, 2.9, 200, 0);
  assert.ok(dive.nearest < 3 && dive.speed > 215, `in at 200, out at ${dive.speed} after passing ${dive.nearest} radii out`);
  // An uneven orbit, too: it used to gain a little each time round, until the ship crashed or was flung out.
  for (const [radii, share] of [[2, 0.98], [2, 0.9], [3, 0.9], [3, 1.05], [4, 0.9]]) {
    const { nearest, furthest } = coast(0, radii, share * Math.sqrt(still.centralBody.mass / (radii * still.centralBody.radius)), 0, 60);
    const far = share ** 2 / (2 - share ** 2) * radii; // the other end of its orbit
    assert.ok(nearest > Math.min(radii, far) * 0.97 && furthest < Math.max(radii, far) * 1.03, `circling ${radii} radii out at ${share} took it from ${nearest} to ${furthest}`);
  }
});

test('an ordinary dive with the engine on throws every ship out at twice its top speed', () => {
  const slow: string[] = [];
  for (const cfg of ships) {
    let best = 0;
    // It comes in at 60% of top speed, and points where it is going as best it can.
    for (const aim of [300, 350, 400]) {
      const w = new World(still, [cfg], { seed: 1 }), [s] = w.ships, crew = s.crew;
      Object.assign(s, { x: -600, y: aim, vx: cfg.maxSpeed * 0.6, vy: 0, angle: radians(0) });
      let inside = false;
      for (let t = 0; t < 12 && s.crew === crew; t += w.dt) {
        const off = normAngle(courseOf(s) - s.angle);
        w.step([{ thrust: w.inSlingshotZone(s) && Math.abs(off) < 0.6, left: off > 0.05, right: off < -0.05 }]);
        inside ||= w.inSlingshotZone(s);
        if (inside && Math.hypot(s.x, s.y) > 800) { best = Math.max(best, speedOf(s) / cfg.maxSpeed); break; }
      }
    }
    if (best < 2) slow.push(`${cfg.id} ${best.toFixed(2)}`);
  }
  assert.deepEqual(slow, []);
});

test('every ship can climb out of the heaviest central body from a standstill', () => {
  // Zealot Lantern used to be stuck for good on a big central body: thrust stopped at
  // top speed, which is slower than the climb out needs. The densest kind (a black hole)
  // at the largest size is the hardest; its jets are left out, as they could only help or hinder by luck.
  // The highest hazard level lets the central body grow biggest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const hazardous = withHazardLevel(config, highest);
  const [, size] = hazardous.variety!.centralBodyRadiusMultiplier!;
  assert.ok(size > config.variety!.centralBodyRadiusMultiplier![1], 'more hazards, bigger bodies');
  const density = Math.max(...config.variety!.centralBodyTypes!.map((t) => t.densityMultiplier ?? 1));
  assert.ok(density > 1, 'stars and black holes are denser than planets');
  const theme = structuredClone(rollTheme(config, 1));
  theme.centralBody.kind = 'planet';
  theme.centralBody.radius = config.centralBody.radius * size;
  theme.centralBody.mass = config.centralBody.mass * size ** config.variety!.massExponent! * density;
  theme.asteroidCount = 0;
  const stuck: string[] = [];
  for (const cfg of ships) {
    const w = new World(config, [cfg], { seed: 1, theme });
    const s = w.ships[0];
    s.x = w.centralBody.x + w.centralBody.r + s.r + 1; s.y = w.centralBody.y; s.vx = s.vy = 0; s.angle = radians(0);
    let escaped = false;
    for (let i = 0; i < 30 / w.dt && !escaped; i++) {
      const dx = s.x - w.centralBody.x, dy = s.y - w.centralBody.y;
      escaped = Math.hypot(dx, dy) > 800;
      // Aim 60 degrees off straight out, toward the way we're circling, and burn.
      const want = Math.atan2(dy, dx) + (Math.PI / 3) * (dx * s.vy - dy * s.vx >= 0 ? 1 : -1);
      const d = Math.atan2(Math.sin(want - s.angle), Math.cos(want - s.angle));
      w.step([{ thrust: Math.abs(d) < Math.PI / 3, left: d > 0.03, right: d < -0.03 }]);
      s.crew = s.crewMax; // scraping the surface on the way out doesn't count here
    }
    if (!escaped) stuck.push(cfg.id);
  }
  assert.deepEqual(stuck, []);
});

/** Two Bastion Carriers, the first with its flak guns changed. */
const crowded = (patch: object, maxBodies?: number) =>
  new World(still, [withAbility('bastion_carrier', 'primary', { energyCost: 0, ...patch }), byId('bastion_carrier')], { seed: 2, maxBodies });

test('a world with a limit stops as soon as there are too many things in it, even within one step', () => {
  const huge: Record<string, () => World> = {
    'one volley': () => crowded({ count: 1e9 }, MAX_BODIES),
    'a volley from many muzzles in many directions': () => crowded({ count: 100, sides: Array(100).fill(0), muzzles: Array(100).fill({ x: 0, y: 0 }) }, MAX_BODIES),
  };
  for (const [what, make] of Object.entries(huge)) {
    const w = make();
    assert.throws(() => run(w, 2, [{ primary: true }]), /things in it/, what);
    assert.equal(w.bodies(), MAX_BODIES, what);
  }
  assert.throws(() => new World({ ...game, asteroids: { ...game.asteroids, count: [1e9, 1e9] } }, [byId('bastion_carrier'), byId('bastion_carrier')], { seed: 2, maxBodies: MAX_BODIES }), /things in it/);
});

test('a rock that breaks into endless pieces stays within the limit', () => {
  const w = new World({ ...still, asteroids: { ...still.asteroids, fragments: 1e9 } }, [byId('bastion_carrier'), byId('bastion_carrier')], { seed: 2, maxBodies: MAX_BODIES });
  const rock = w.spawnAsteroid({ x: 1000, y: 900, vx: 0, vy: 0, r: still.asteroids.splitMinRadius * 2 })!;
  assert.throws(() => destroyAsteroid(w, rock, true), /things in it/);
  assert.equal(w.bodies(), MAX_BODIES);
});

test('light walls hardly count towards the limit, so a trail that lasts minutes can be laid', () => {
  const w = crowded({}, MAX_BODIES);
  for (let i = 0; i < 7500; i++) w.add(w.walls, {} as never); // both ships, for five minutes
  assert.ok(w.bodies() < MAX_BODIES);
  assert.throws(() => { for (let i = 0; i < 7500; i++) w.add(w.walls, {} as never); }, /things in it/);
});

test('a world without a limit, as in every offline fight, takes whatever its config asks for', () => {
  const w = crowded({ count: 1500, spread: 360 });
  run(w, 0.2, [{ primary: true }]);
  assert.ok(w.bodies() > MAX_BODIES);
});

/** Every order of fields that the ships, rocks, shots and so on of these worlds have, by kind of thing. */
function fieldOrders(all: Iterable<World>): Record<string, string[]> {
  const orders: Record<string, Set<string>> = {};
  for (const w of all) for (const e of [...w.ships, ...w.asteroids, ...w.projectiles, ...w.drones, ...w.mines, ...w.platforms, ...w.powerUps]) (orders[e.kind] ??= new Set()).add(Object.keys(e).join());
  return Object.fromEntries(Object.entries(orders).map(([kind, found]) => [kind, [...found]]));
}
/** A fight between computer pilots, after each of its steps. */
function* fought(i: number, seconds: number) {
  const w = new World(game, [ships[i], ships[(i + 1) % ships.length]], { seed: i + 1 });
  const pilots = w.ships.map((s) => new AIPilot(w, s));
  for (let n = 0; n < seconds / w.dt; n++) { w.step(pilots.map((p) => p.update())); yield w; }
}

// Things of one kind that differ in which fields they have, or in their order, make every step much slower (EveryField, src/sim/entities.ts).
test('all things of a kind have the same fields in the same order, whatever happens in a fight', () => {
  const orders = fieldOrders((function* () { for (let i = 0; i < ships.length; i++) yield* fought(i, 15); })()); // (one test for all ships, as this takes a few seconds)
  for (const kind of ['ship', 'asteroid', 'projectile', 'drone']) assert.ok(orders[kind], `no ${kind}`);
  for (const [kind, found] of Object.entries(orders)) assert.equal(found.length, 1, `${kind}: ${found.join('\n')}`);
});

test('ships, rocks and shots keep all their fields when a saved world is loaded over their own', () => {
  let w!: World;
  for (w of fought(0, 5));
  const { ship, asteroid, projectile } = fieldOrders([w]);
  assert.ok(ship && asteroid && projectile);
  loadWorld(w, saveWorld(w));
  const after = fieldOrders([w]);
  assert.deepEqual([after.ship, after.asteroid, after.projectile], [ship, asteroid, projectile]);
});

test('a shot that a loaded world has where this one had a ship keeps nothing of the ship', () => {
  const { w, s } = duel('red_marlin', 'dominion_wedge'), state = saveWorld(w);
  w.useAbility(s, 'primary');
  const [shot] = saveWorld(w).projectiles;
  state.projectiles = [{ ...shot, id: s.id }];
  state.ships[0].id = w.nextId + 1;
  loadWorld(w, state);
  assert.ok(!('side' in w.projectiles[0]), Object.keys(w.projectiles[0]).join());
});
