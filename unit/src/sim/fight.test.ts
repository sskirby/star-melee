// The world: gravity and orbits, wraparound, the central body, collisions, whole matches, and the
// limit on how many things it may hold.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { MAX_BODIES } from '../../../src/sim/world.ts';
import { rollTheme } from '../../../src/sim/theme.ts';
import { damage, destroyAsteroid } from '../../../src/sim/damage.ts';
import { HAZARD_LEVELS, hazardMultiplier, withHazardLevel } from '../../../src/sim/hazard-level.ts';
import { normalizeShip } from '../../../src/config/config.ts';
import { ability, near } from '../../support/helpers.ts';
import {
  config,
  ships,
  game,
  calm,
  still,
  weightless,
  byId,
  duel,
  run,
  withAbility,
  put,
  crewLost,
  eventsOf,
  destroy,
  until,
  fieldAt,
  decoyAt,
  stillRock,
} from './arena.ts';
import type { Drone, Projectile, Ship } from '../../../src/sim/world.ts';
import type { GameConfig, Input, ShipConfig } from '../../../src/config/types.ts';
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
  const w = new Fight(calm, [ships[0], ships[1]], { seed: 1 });
  const r0 = w.arena.distance(w.ships[0], w.centralBody);
  run(w, 10, []);
  assert.ok(w.ships.every((s) => s.alive));
  near(w.arena.distance(w.ships[0], w.centralBody), r0, r0 * 0.05, 'from the middle of the central body');
});

test('a shot flies at the speed it is made for, and what its ship adds to that takes it no further than the top speed', () => {
  const flies = (speed: number, forward: number) => {
    const { w, s } = duel('red_marlin', 'dominion_wedge', {
      rules: weightless,
      aCfg: withAbility('red_marlin', 'primary', { speed, holdCharge: undefined }),
    });
    s.vx = forward; // (it faces right)
    w.useAbility(s, 'primary');
    w.step([{}, {}]);
    return Math.round(speedOf(w.projectiles[0]));
  };
  const top = config.physics.absoluteMaxSpeed;
  assert.deepEqual(
    [flies(700, 0), flies(700, 300), flies(top + 150, 0), flies(top + 150, 300)],
    [700, top, top + 150, top + 150],
  );
});

test('a ship by itself is a seat, whatever a mod has put in it', () => {
  const s = { ...ships[0], ship: 'a note' },
    w = new Fight(calm, [s, { ship: s, side: 7 }], { seed: 1 });
  assert.deepEqual(
    w.ships.map(({ cfg, side }) => [cfg, side]),
    [
      [s, 0],
      [s, 7],
    ],
  );
});

test('ships wrap across the arena edge', () => {
  const w = new Fight(still, [ships[0]], { seed: 1 });
  const s = w.ships[0];
  put(s, w.arena.width / 2 - 1, w.arena.height / 2 - 50, { vx: 300 });
  w.step([]);
  assert.ok(s.x < 0, `expected to wrap, got x=${s.x}`);
});

test('crew reaching zero destroys the ship and ends the match', () => {
  const w = new Fight(calm, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[1], 999);
  assert.equal(w.ships[1].alive, false);
  run(w, game.match.endDelay + 0.5, []);
  assert.equal(w.over, true);
  assert.equal(w.winner, 0);
});

/** Destroys player 1's ship at once and player 2's `later` seconds after (null = never), and steps until the match ends. */
function endOfMatch(later: number | null) {
  const w = new Fight(calm, [ships[0], ships[1]], { seed: 1 });
  const early: (number | null)[] = [];
  destroy(w, w.ships[0]);
  let took = 0;
  while (!w.over && took < 10) {
    if (later !== null && took >= later) destroy(w, w.ships[1]);
    w.step([]);
    took += w.dt;
    if (!w.over) early.push(w.winner);
  }
  run(w, 0.1);
  const announced = eventsOf(w, 'over').map((e) => e.winner);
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
    near(took, game.match.endDelay, 0.05, `${name}: seconds until it was over`);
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
function bothWays<T>(
  a: ShipConfig,
  b: ShipConfig,
  keys: [Partial<Input>, Partial<Input>],
  read: (s: Ship, w: Fight) => T,
  ready?: (a: Ship, b: Ship, w: Fight) => void,
): { a: T; b: T }[] {
  return [false, true].map((swapped) => {
    const { w } = duel(a.id, b.id, swapped ? { aCfg: b, bCfg: a } : { aCfg: a, bCfg: b });
    w.ships[1].angle = radians(Math.PI);
    const [one, two] = swapped ? [w.ships[1], w.ships[0]] : w.ships;
    ready?.(one, two, w);
    w.step(swapped ? [keys[1], keys[0]] : keys);
    return { a: read(one, w), b: read(two, w) };
  });
}
const FIRE = { primary: true },
  BOTH = { primary: true, secondary: true };
const oneCrewEach = (a: Ship, b: Ship) => {
  a.crew = b.crew = 1;
};
/** Puts `b` this far to the side of `a` that it is on. */
const setApart = (a: Ship, b: Ship, distance: number) => {
  b.x = a.x + (b.x > a.x ? distance : -distance);
};
/** The x halfway between two ships. */
const halfway = (a: Ship, b: Ship) => (a.x + b.x) / 2;
/** The explosions of one kind so far. */
const explosions = (w: Fight, what: 'ship' | 'blast') => eventsOf(w, 'explosion').filter((e) => e.what === what);
/** The age at which a shot's time is up in the next step. */
const lastMoment = (w: Fight, p: Projectile) => p.lifetime - w.dt / 2;
/** Leaves only the first shot of each of these ships in the world, in that order or `swapped`. Returns them in the order of the ships. */
function oneShotEach(w: Fight, ships: Ship[], swapped = false): Projectile[] {
  const shots = ships.map((ship) => w.projectiles.find((p) => p.owner === ship)!);
  w.projectiles = swapped ? shots.toReversed() : [...shots];
  return shots;
}
const crewOf = (s: Ship) => {
  assert.equal(s.alive, s.crew > 0);
  return s.crew;
};
/** The same, whichever player is first. */
const same = <T>(seen: T) => [seen, seen];

test('ships that destroy each other with beams in the same step both blow up, once each, and draw', () => {
  for (const [a, b] of [
    ['mire_leech', 'mire_leech'],
    ['tomb_scythe', 'mire_leech'],
  ]) {
    const worlds: Fight[] = [];
    const seen = bothWays(
      byId(a),
      byId(b),
      [FIRE, FIRE],
      (s, w) => {
        worlds.push(w);
        return crewOf(s);
      },
      (s, t) => {
        oneCrewEach(s, t);
        t.energy = ability(t.cfg, 'primary', 'beam').energyCost; // the Tomb Scythe's beam drains what the other needs to fire back
      },
    );
    assert.deepEqual(seen, same({ a: 0, b: 0 }), `${a} vs ${b}`);
    for (const w of new Set(worlds)) {
      assert.equal(explosions(w, 'ship').length, 2);
      run(w, w.game.match.endDelay + 0.1);
      assert.equal(w.winner, -1);
    }
  }
});

test("of two ships with one crew each, the one that doesn't fire loses, whichever player is first", () => {
  assert.deepEqual(
    bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, {}], crewOf, oneCrewEach),
    same({ a: 2, b: 0 }),
  );
});

test('a shield counts from the step it is raised in, whichever player is first', () => {
  const scythe = byId('tomb_scythe'),
    leech = byId('mire_leech');
  assert.deepEqual(
    bothWays(scythe, scythe, [BOTH, BOTH], crewOf, oneCrewEach),
    same({ a: 1, b: 1 }),
    'raised by both as they fire',
  );
  assert.deepEqual(bothWays(scythe, leech, [BOTH, FIRE], crewOf, oneCrewEach), same({ a: 1, b: 0 }), 'raised by one');
  const ending = (s: Ship, t: Ship, w: Fight) => {
    oneCrewEach(s, t);
    s.shield = t.shield = w.dt / 2;
  };
  assert.deepEqual(
    bothWays(leech, leech, [FIRE, FIRE], crewOf, ending),
    same({ a: 0, b: 0 }),
    'run out by the time they fire',
  );
});

/** Leaves b with energy for one shot of its beam and no more. */
const justEnough = (_: Ship, b: Ship) => {
  b.energy = ability(b.cfg, 'primary', 'beam').energyCost;
};
const leechDamage = ability(byId('mire_leech'), 'primary', 'beam').damage;

test('a hit that drains a ship leaves it its turn in that step, whichever player is first', () => {
  const lost = bothWays(byId('tomb_scythe'), byId('mire_leech'), [FIRE, FIRE], crewLost, justEnough);
  assert.deepEqual(
    lost.map((r) => r.a),
    [leechDamage, leechDamage],
  );
});

test('a pulse that shuts a ship down leaves it its turn in that step, whichever player is first', () => {
  const pulse = bothWays(
    byId('hex_bloom'),
    byId('mire_leech'),
    [{ secondary: true }, FIRE],
    (s) => [crewLost(s), s.status.shutdown],
    (a, b) => setApart(a, b, 150),
  );
  assert.deepEqual(
    pulse.map((r) => r.a),
    [
      [leechDamage, 0],
      [leechDamage, 0],
    ],
  );
  assert.ok(
    pulse.every((r) => r.b[1] > 0),
    'shut down all the same',
  );
});

test('a beam that shuts a ship down leaves it its turn in that step, whichever player is first', () => {
  const stunning = withAbility('tomb_scythe', 'primary', { status: { kind: 'shutdown', duration: 1 } });
  assert.deepEqual(
    bothWays(stunning, byId('mire_leech'), [FIRE, FIRE], crewLost).map((r) => r.a),
    [leechDamage, leechDamage],
  );
});

// Its first shot from the cloak hits harder, and the cloak is off afterwards.
test('a hit that uncloaks a ship leaves it its turn in that step, whichever player is first', () => {
  const shot =
    ability(byId('kharr_raptor'), 'primary', 'projectile').damage *
    ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier!;
  for (const crew of [1, 20]) {
    const raptor = bothWays(
      byId('mire_leech'),
      byId('kharr_raptor'),
      [FIRE, FIRE],
      (s, w) => ({ cloak: s.cloak, shot: w.projectiles[0].damage }),
      (_, t) => {
        t.crew = crew;
        t.cloak = 5;
      },
    );
    assert.deepEqual(
      raptor.map((r) => r.b),
      same({ cloak: 0, shot }),
      `with ${crew} crew`,
    );
  }
});

/** Has this ship let off its main gun, with the key still down. */
function holdingShot(w: Fight, s: Ship) {
  w.useAbility(s, 'primary');
  s.prev = FIRE;
  s.heldShot.primary = true;
}
/**
 * A Shard Lattice holding its shot, halfway to a foe that presses `key` in the step in which the Lattice lets go: how many shards
 * the Lattice's shot bursts into that are its own (`a`) and the foe's (`b`).
 */
const shards = (foe: string, key: Partial<Input>) =>
  bothWays(
    byId('shard_lattice'),
    byId(foe),
    [{}, key],
    (s, w) => w.projectiles.filter((p) => p.look === 'shard' && p.owner === s && p.lifetime < 1).length,
    (a, b, w) => {
      holdingShot(w, a);
      setApart(a, b, 160);
      w.projectiles[0].x = halfway(a, b);
    },
  );
const burstCount = ability(byId('shard_lattice'), 'primary', 'projectile').burst!.count;

test('a shot let go of bursts in the step it is shot down in, whichever player is first', () => {
  assert.deepEqual(
    shards('nova_ascendant', FIRE).map((r) => r.a),
    [burstCount, burstCount],
    'shot down by a laser',
  );
});

test('a pulse turns what a shot let go of bursts into in the same step, whichever player is first', () => {
  assert.deepEqual(
    shards('polite_disagreement', { secondary: true }).map((r) => r.b),
    [burstCount, burstCount],
    'turned by an effector',
  );
});

/** A ship of this kind pressing fire and its other ability in one step, in both orders: what it and its shot are like after. */
const fireAndUse = (id: string, ready?: (a: Ship, b: Ship, w: Fight) => void) =>
  bothWays(
    byId(id),
    byId('dominion_wedge'),
    [BOTH, {}],
    (s, w) => ({ s, w, shot: w.projectiles.find((p) => p.owner === s) }),
    ready,
  ).map((r) => r.a);

test('a ship that fires as it cloaks fires an ordinary shot first, and stays cloaked', () => {
  for (const { s, shot } of fireAndUse('kharr_raptor')) {
    assert.ok(s.cloak > 1, 'the cloak stays on');
    assert.equal(shot!.damage, ability(s.cfg, 'primary', 'projectile').damage);
  }
});

test('a ship that fires as it dives fires first, from where it was', () => {
  for (const { s, w, shot } of fireAndUse('teardrop_probe'))
    assert.ok(w.arena.distance(s, shot!) > ability(s.cfg, 'secondary', 'blink').distance / 2);
});

test('a ship that fires as it jumps fires, and starts its jump', () => {
  for (const { s, shot } of fireAndUse('chrome_raider')) assert.ok(shot && s.spool);
});

test('a ship with energy for its gun or its other ability alone fires the gun', () => {
  for (const { s, w } of fireAndUse('golden_improbability', (s) => {
    s.energy = ability(s.cfg, 'primary', 'beam').energyCost + 1;
  })) {
    assert.ok(eventsOf(w, 'beam').length && s.energy < 2);
  }
});

test('a ship that fires as it shields gets its shield up', () => {
  for (const { s } of fireAndUse('tomb_scythe')) assert.ok(s.shield > 0);
});

test('a ship that fires from its cloak puts on a new one', () => {
  for (const { s, w } of fireAndUse('kharr_raptor', (s) => {
    s.cloak = 3;
  })) {
    assert.ok(s.cloak > 3 && eventsOf(w, 'decloak').length);
  }
});

test('a ship destroyed as it fires does not get to its other ability, nor pay for it', () => {
  const raptor = bothWays(
    byId('kharr_raptor'),
    byId('mire_leech'),
    [BOTH, FIRE],
    (s, w) => ({
      alive: s.alive,
      spent: Math.round(s.cfg.energy.max - s.energy),
      cloaks: eventsOf(w, 'cloak').length,
    }),
    (a) => {
      a.crew = 1;
    },
  );
  assert.deepEqual(
    raptor.map((r) => r.a),
    same({ alive: false, spent: ability(byId('kharr_raptor'), 'primary', 'projectile').energyCost, cloaks: 0 }),
  );
});

test("a ship with energy for its gun alone is told once that it can't use the other", () => {
  const told = bothWays(
    byId('kharr_raptor'),
    byId('dominion_wedge'),
    [BOTH, {}],
    (_, w) => eventsOf(w, 'refused').length,
    (a) => {
      a.energy = ability(a.cfg, 'primary', 'projectile').energyCost + 1;
    },
  );
  assert.deepEqual(
    told.map((r) => r.a),
    [1, 1],
  );
});

test('a ship shut down as it fires does not start its jump', () => {
  const raider = bothWays(
    byId('chrome_raider'),
    byId('hex_bloom'),
    [BOTH, { secondary: true }],
    (s, w) => ({ stopped: s.status.shutdown > 0, spool: s.spool, shots: w.projectiles.length }),
    (a, b) => setApart(a, b, 150),
  );
  for (const { a } of raider) assert.ok(a.stopped && !a.spool && a.shots > 0, JSON.stringify(a));
});

const SHIELD = ability(byId('tomb_scythe'), 'secondary', 'shield');

test('of two abilities that rule each other out, a ship that uses both at once gets and pays for one', () => {
  const { w, s } = duel('tomb_scythe', 'dominion_wedge', { aCfg: { ...byId('tomb_scythe'), primary: SHIELD } });
  const before = s.energy;
  w.step([BOTH]);
  assert.ok(s.shield > 0 && s.energy > before - 1.5 * SHIELD.energyCost);
});

test("of two abilities that don't rule each other out, a ship that uses both at once gets both", () => {
  const transform = ability(byId('variable_kestrel'), 'secondary', 'transform');
  const { w, s } = duel('tomb_scythe', 'dominion_wedge', { aCfg: { ...byId('tomb_scythe'), primary: transform } });
  w.step([BOTH]);
  assert.deepEqual([s.mode, s.shield > 0], [1, true]);
});

/** Each ship has a bomb out that has flown past halfway and is armed. */
function crossedBombs(a: Ship, b: Ship, w: Fight) {
  const mid = halfway(a, b),
    out = Math.sign(b.x - a.x);
  a.x = mid - 250 * out;
  b.x = mid + 250 * out;
  for (const s of [a, b]) w.useAbility(s, 'secondary');
  for (const p of w.projectiles) put(p, mid + (p.owner === a ? 60 : -60) * out, a.y, { age: 1 });
}

test("ships that shoot down each other's bombs in the same step are both hurt by their own, whichever player is first", () => {
  const nova = byId('nova_ascendant');
  const lost = bothWays(nova, nova, [FIRE, FIRE], crewLost, crossedBombs);
  const { a } = lost[0];
  assert.ok(a > 0);
  assert.deepEqual(lost, same({ a, b: a }));
});

test("bombs and flak whose time is up in the same step all go off, each in the other's blast or not, and ships they destroy together draw", () => {
  for (const id of ['ragnarok_ark', 'bastion_carrier'] as const) {
    const slot = id === 'ragnarok_ark' ? 'secondary' : 'primary';
    const { w, s, t } = duel(id, id, { rules: weightless });
    oneCrewEach(s, t);
    t.x = s.x + s.r + t.r + 5;
    for (const ship of [s, t]) w.useAbility(ship, slot);
    for (const p of oneShotEach(w, [s, t])) put(p, halfway(s, t), s.y, { age: lastMoment(w, p) });
    w.step([]);
    assert.deepEqual([s.alive, t.alive], [false, false], id);
    run(w, w.game.match.endDelay + 0.1);
    assert.equal(w.winner, -1, id);
  }
});

/**
 * One step of two ships of a kind with five crew each, each with its special's bomb out, at rest and where `place` puts it. The
 * second was launched first if `swapped`. How many blasts there were, and which ships lived.
 */
function bombStep(id: string, swapped: boolean, place: (w: Fight, shots: Projectile[], s: Ship, t: Ship) => void) {
  const { w, s, t } = duel(id, id, { rules: weightless });
  for (const ship of [s, t]) {
    w.useAbility(ship, 'secondary');
    ship.crew = 5;
  }
  const shots = oneShotEach(w, [s, t], swapped);
  for (const p of shots) put(p, p.x, s.y);
  place(w, shots, s, t);
  w.step([]);
  return { blasts: explosions(w, 'blast').length, alive: [s.alive, t.alive] };
}

test("bombs that hit hulls in the same step, each in the other's blast, all go off, and so do both ships", () => {
  for (const swapped of [false, true]) {
    const onHulls = bombStep('formic_breaker', swapped, (_, [mine, theirs], s, t) => {
      t.x = s.x + s.r + t.r + 20;
      mine.x = t.x - t.r;
      theirs.x = s.x + s.r;
    });
    assert.deepEqual(onHulls, { blasts: 4, alive: [false, false] }, `swapped: ${swapped}`);
  }
});

test('bombs that hit each other in the same step, too far off to hurt, both go off', () => {
  for (const swapped of [false, true]) {
    const halfwayMet = bombStep('nova_ascendant', swapped, (_, shots, s, t) => {
      t.x = s.x + 1200;
      for (const p of shots) p.x = s.x + 600;
    });
    assert.deepEqual(halfwayMet, { blasts: 2, alive: [true, true] }, `swapped: ${swapped}`);
  }
});

// Its own blast is the one that reaches the ships, which then go off.
test('a rock between two bombs that set rocks off, their time up in the same step, blows for both', () => {
  for (const swapped of [false, true]) {
    const rock = bombStep('formic_breaker', swapped, (w, [mine, theirs], s, t) => {
      t.x = s.x + 300;
      stillRock(w, s.x + 150, s.y, 40);
      mine.x = s.x + 90;
      theirs.x = t.x - 90;
      for (const p of [mine, theirs]) p.age = lastMoment(w, p);
    });
    assert.deepEqual(rock, { blasts: 6, alive: [false, false] }, `swapped: ${swapped}`);
  }
});

test('a rock that a shot breaks in the step in which a bomb sets it off goes off all the same', () => {
  for (const r of [40, 15]) {
    const { w, s, t } = duel('formic_breaker', 'red_marlin', { rules: weightless });
    w.useAbility(s, 'secondary');
    w.useAbility(t, 'primary');
    const [bomb, bolt] = oneShotEach(w, [s, t]);
    stillRock(w, 0, 900, r).hp = 0.5;
    put(bomb, -r, 900);
    put(bolt, r, 900);
    w.collide();
    const pieces = w.asteroids.slice(1);
    assert.equal(pieces.length > 0, r === 40);
    const { explode } = ability(s.cfg, 'secondary', 'projectile');
    assert.deepEqual(
      explosions(w, 'blast').map((e) => e.size),
      [explode!.radius, r, ...pieces.map((a) => a.r)].map((size, i) =>
        i ? size * explode!.chain!.radiusPerSize : size,
      ),
    );
    assert.equal(w.asteroids.filter((a) => a.alive).length, 0, 'nor is anything left of it');
  }
});

test('flak whose time is up in the same step as a storm or a well beside it leaves it to open, whichever was launched first', () => {
  for (const [foe, list] of [
    ['psion_arbiter', 'zones'],
    ['singularity_frigate', 'wells'],
  ] as const) {
    for (const swapped of [false, true]) {
      const { w, s, t } = duel('bastion_carrier', foe, { rules: weightless });
      w.useAbility(s, 'primary');
      w.useAbility(t, 'secondary');
      for (const p of oneShotEach(w, [s, t], swapped)) put(p, 0, 900, { age: lastMoment(w, p) });
      w.step([]);
      assert.equal(w[list].filter((z) => z.owner === t).length, 1, `${foe} ${swapped}`);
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
  const board = (d: Drone) =>
    Object.assign(d, {
      attached: w.ships[1 - d.owner.player],
      offX: 0,
      offY: 30,
      acc: 1 - (d.ab.crewPerSecond * w.dt) / 2,
      drain: 1,
    });
  return { w, parties: first ? parties.reverse() : parties, board };
}

test('boarding parties that destroy both ships in the same step make a draw, whichever was launched first', () => {
  for (const first of [0, 1] as const) {
    const { w, parties, board } = boardings(first);
    parties.forEach(board);
    w.step([]);
    assert.deepEqual(
      w.ships.map((s) => s.alive),
      [false, false],
    );
    run(w, w.game.match.endDelay + 0.1);
    assert.equal(w.winner, -1);
  }
});

test('a boarding party that comes home as its ship falls to boarders is too late to save it, whichever was launched first', () => {
  for (const first of [0, 1] as const) {
    const {
        w,
        parties: [mine, theirs],
        board,
      } = boardings(first),
      [s] = w.ships;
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
    setApart(a, b, 200);
    w.useAbility(a, 'secondary');
    put(w.projectiles[0], halfway(a, b), a.y);
  }).map((r) => r.a);
  assert.deepEqual(crew, same(0));
});

const drive = (kind: 'swap' | 'spin' | 'whale') =>
  withAbility('golden_improbability', 'secondary', { effects: [{ kind, weight: 1 }] });
const SECOND = { secondary: true };

test('a drive that swaps and one that spins or whales do the same whichever player is first', () => {
  for (const kind of ['spin', 'whale'] as const) {
    const [one, two] = bothWays(
      drive('swap'),
      drive(kind),
      [SECOND, SECOND],
      (s, w) => ({ vy: Math.round(s.vy), rocks: w.asteroids.map((r) => Math.round(w.arena.distance(r, s))) }),
      (a, b) => {
        Object.assign(a, { x: -300, vx: 0, vy: 70, angle: radians(0) });
        Object.assign(b, { x: 300, vx: -40, vy: 0, angle: radians(Math.PI) });
      },
    );
    assert.deepEqual(one, two, `swap and ${kind}`);
  }
});

// The ring goes off where the ship was, so that is where it pushes.
test('a pulse pushes from where its ship was before a drive swapped it in the same step, whichever player is first', () => {
  const pushed = bothWays(
    byId('concord_explorer'),
    drive('swap'),
    [SECOND, SECOND],
    (_, w) => w.asteroids.map((r) => speedOf(r) > 1),
    (a, b, w) => {
      for (const s of [a, b]) stillRock(w, s.x + 10, s.y + 100, 10);
    },
  );
  assert.deepEqual(
    pushed.map((r) => r.a),
    [
      [true, false],
      [true, false],
    ],
  );
});

test('a drive whose ship is destroyed in the same step does nothing, whichever player is first', () => {
  const dead = bothWays(
    drive('swap'),
    byId('mire_leech'),
    [SECOND, FIRE],
    (s, w) => ({ alive: s.alive, swapped: eventsOf(w, 'improbable').length > 0 }),
    (a) => {
      a.crew = 1;
    },
  );
  assert.deepEqual(
    dead.map((r) => r.a),
    same({ alive: false, swapped: false }),
  );
});

test("two effectors turn each other's shots, pushed or not, whichever player is first", () => {
  for (const push of [0, 400]) {
    const ship = withAbility('polite_disagreement', 'secondary', { push });
    const turned = bothWays(
      ship,
      ship,
      [{ secondary: true }, { secondary: true }],
      (s, w) => w.projectiles.filter((p) => p.owner === s).map((p) => [Math.round(Math.abs(p.vx)), Math.round(p.vy)]),
      (a, b, w) => {
        setApart(a, b, 200);
        for (const s of [a, b]) w.useAbility(s, 'primary');
        for (const p of w.projectiles) p.y += 80;
      },
    );
    assert.ok(turned[0].a.length > 0);
    assert.deepEqual(turned[0].a, turned[0].b, 'both alike');
    assert.deepEqual(turned[0], turned[1], `push ${push}`);
  }
});

test('beams and arcs pass by a shot launched in the same step, whichever player is first', () => {
  for (const foe of ['mire_leech', 'psion_arbiter']) {
    const seen = bothWays(
      byId('hex_bloom'),
      byId(foe),
      [FIRE, FIRE],
      (s, w) => [s.crew, w.projectiles.filter((p) => p.owner === s).length],
      (a, b) => setApart(a, b, 150),
    );
    assert.ok(seen[0].a[1] > 0, foe);
    assert.deepEqual(seen[0].a, seen[1].a, foe);
  }
});

test('a charge beamed next to a ship drifts as the ship did before the recoil of its own gun, whichever player is first', () => {
  const gun = byId('ravager_hulk');
  const drift = bothWays(byId('ragnarok_ark'), gun, [{ secondary: true }, FIRE], (s, w) =>
    Math.abs(w.projectiles.find((p) => p.owner === s)!.vx),
  ).map((r) => r.a);
  assert.ok(
    drift.every((v) => v < 0.5),
    `${drift}`,
  );
});

test('a jump behind an enemy that cloaks in the step it finishes still finds it, whichever player is first', () => {
  const behind = bothWays(
    byId('fold_navigator'),
    byId('kharr_raptor'),
    [{}, { secondary: true }],
    (s, w) => Math.round(w.arena.distance(s, w.ships[1 - s.player])),
    (a, _, w) => {
      const ab = ability(a.cfg, 'secondary', 'teleport');
      a.spool = { ab, t: w.dt / 2 }; // it finishes in this step
    },
  ).map((r) => r.a);
  assert.deepEqual(behind, same(ability(byId('fold_navigator'), 'secondary', 'teleport').behindDistance));
});

test('a drone is destroyed once, however much hits it at the same time', () => {
  const { w, s } = duel('formic_breaker', 'dominion_wedge');
  const drone = decoyAt(w, s, { x: 300, y: 600 });
  for (let i = 0; i < 2; i++) damage(w, drone, 1);
  assert.equal(eventsOf(w, 'explosion').length, 1);
});

/** Whether each of these keeps a Kharr Raptor, which puts its cloak on in that step, hidden from its foe. */
const cloaks = (foe: string, ready?: (a: Ship, b: Ship, w: Fight) => void) =>
  bothWays(
    byId('kharr_raptor'),
    byId(foe),
    [{ secondary: true }, foe === 'iron_swarm' ? {} : FIRE],
    (s) => s.cloak > 0,
    ready,
  ).map((r) => r.a);
/** The first ship has corrosion on it that bites in this step. */
const corrosionDue = (s: Ship, _: Ship, w: Fight) => {
  s.dots.push({ damage: 1, left: 1, interval: 1, next: w.dt / 2, color: '#fff' });
};

test('a cloak put on hides the ship from a laser that aims itself in the same step, whichever player is first', () => {
  assert.deepEqual(cloaks('nova_ascendant'), [true, true]);
});

test('corrosion does not take off a cloak put on in the same step, whichever player is first', () => {
  assert.deepEqual(cloaks('iron_swarm', corrosionDue), [true, true]);
});

test('a ship that a storm destroys at the start of a step does not get a turn in it, nor lose crew to a beam', () => {
  const seen = bothWays(byId('mire_leech'), byId('mire_leech'), [FIRE, FIRE], crewOf, (a, b, w) => {
    oneCrewEach(a, b);
    fieldAt(w, a, b, 'storm', { dps: 5 / w.dt, t: 1, duration: 1 });
  });
  assert.deepEqual(seen, same({ a: 1, b: 0 }));
});

test('a ship that dies after the match is over does not change who won', () => {
  const w = new Fight(calm, [ships[0], ships[1]], { seed: 1 });
  destroy(w, w.ships[0]);
  run(w, game.match.endDelay + 0.1);
  destroy(w, w.ships[1]);
  run(w, game.match.endDelay + 0.1);
  assert.equal(w.winner, 1);
});

/** A shot flying right above the planet, with only what the physics step reads. */
const driftingShot = (w: Fight, gravity: boolean) =>
  ({
    id: 0,
    kind: 'projectile',
    owner: w.ships[0],
    x: 0,
    y: 200,
    vx: 100,
    vy: 0,
    r: 2,
    age: 0,
    lifetime: 9,
    gravity,
    alive: true,
  }) as unknown as Projectile;

test('kinetic shots fall toward the planet, energy shots fly straight', () => {
  const w = new Fight(calm, [ships[0]], { seed: 1 });
  const kin = driftingShot(w, true),
    en = driftingShot(w, false);
  w.projectiles.push(kin, en);
  for (let i = 0; i < 30; i++) w.step([]);
  assert.ok(kin.y < 199);
  assert.equal(en.y, 200);
});

test('a ramming prow deals its ram damage and takes none', () => {
  const { w, s, t } = duel('basilica_dreadnought', 'tomb_scythe');
  t.x = s.r + t.r + 40;
  w.step([{ secondary: true }]);
  assert.ok(s.buff?.ab.ramDamage);
  s.vx = 300;
  until(w, () => !s.buff, 0.49);
  assert.equal(s.buff, null);
  assert.equal(crewLost(s), 0);
  assert.ok(crewLost(t) >= ability(s.cfg, 'secondary', 'buff').ramDamage);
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
    [s, t].forEach((ship, i) => {
      if (rams[i]) w.useAbility(ship, 'secondary');
    });
    run(w, 0.2);
    for (const ship of [s, t]) assert.equal(ship.buff, null, 'the ram is spent');
    return [s, t].map(crewLost);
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
    assert.deepEqual(
      w.drainEvents().flatMap((e) => (e.type === 'ram' ? [e.id] : [])),
      [w.ships[rams].id],
    );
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
    return [s, t].map(crewLost);
  };
  assert.deepEqual(lost(minDamageSpeed + 1), [1, 1]);
  assert.deepEqual(lost(minDamageSpeed - 1), [0, 0]);
});

test("hitting the central body hurts by the speed, with a moment's grace before it can hurt again", () => {
  const minDamage = 3; // more than a slow crash comes to by itself
  const { w, s } = duel('iron_swarm', 'dominion_wedge', {
    rules: { ...weightless, centralBody: { ...weightless.centralBody, minDamage } },
  });
  const { damagePerSpeed } = game.centralBody;
  const crash = (speed: number) => {
    const before = s.crew;
    put(s, w.centralBody.r + s.r - 1, 0, { vx: -speed });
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

test('game.json turns the slingshot on', () => assert.ok(zone.radiusMultiplier > 0 && zone.maxSpeedMultiplier > 1));

/** The fastest a Zealot Lantern goes in three seconds of burning, far from the central body. */
function topSpeedFarOut() {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  put(s, w.centralBody.x + 1000, w.centralBody.y, { angle: radians(Math.PI / 2) });
  let top = 0;
  for (let i = 0; i < 3 / w.dt; i++) {
    w.step([{ thrust: true }]);
    top = Math.max(top, speedOf(s));
  }
  return { s, top };
}

/** A Zealot Lantern in the slingshot zone, about to burn straight across it past the planet. */
function aboutToCross() {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  const x = w.centralBody.r + s.r + 10,
    edge = w.centralBody.r * zone.radiusMultiplier;
  put(s, w.centralBody.x - x, w.centralBody.y - Math.sqrt(edge * edge - x * x) * 0.95, { angle: radians(Math.PI / 2) });
  return { w, s };
}

/** Burns until the ship is past the planet and out of the zone again: the fastest it went inside. */
function burnAcross(w: Fight, s: Ship) {
  let top = 0;
  while (w.inSlingshotZone(s) || s.y < w.centralBody.y) {
    w.step([{ thrust: true }]);
    if (w.inSlingshotZone(s)) top = Math.max(top, speedOf(s));
  }
  return top;
}

test('outside the slingshot zone, thrust stops at top speed', () => {
  const { s, top } = topSpeedFarOut();
  assert.ok(top <= s.cfg.maxSpeed + 1e-6, `outside: ${top} > ${s.cfg.maxSpeed}`);
});

test("inside the slingshot zone, thrust passes top speed, up to the zone's cap", () => {
  const { w, s } = aboutToCross();
  assert.ok(w.inSlingshotZone(s));
  const top = burnAcross(w, s);
  assert.ok(top > s.cfg.maxSpeed * 1.2, `inside the zone thrust reached only ${top}`);
  assert.ok(top <= s.cfg.maxSpeed * zone.maxSpeedMultiplier + 1e-6);
});

test("the slingshot's cap on speed rises in a straight line from the zone's edge to the surface", () => {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 });
  const at = (radii: number) => w.slingshotMultiplier('maxSpeedMultiplier', w.centralBody.r * radii);
  assert.deepEqual([at(zone.radiusMultiplier), at(zone.radiusMultiplier + 1)], [1, 1], 'none from the edge out');
  near(at(1), zone.maxSpeedMultiplier, 1e-9, 'at the surface');
  near(at((zone.radiusMultiplier + 1) / 2), (1 + zone.maxSpeedMultiplier) / 2, 1e-9, 'halfway down');
});

test('thrust never takes away speed a ship has from a dive', () => {
  const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  for (const radii of [3, 8]) {
    put(s, w.centralBody.r * radii, 0, { vx: s.cfg.maxSpeed * 3.5, angle: radians(0) });
    w.step([{ thrust: true }]);
    assert.ok(
      s.vx >= s.cfg.maxSpeed * 3.5 - 1e-6 && s.vx < s.cfg.maxSpeed * 3.6,
      `${s.vx / s.cfg.maxSpeed} times its top speed ${radii} radii out`,
    );
  }
});

test('the engine is stronger the deeper a ship is in the slingshot zone', () => {
  assert.ok(zone.thrustMultiplier > 1, 'game.json turns it on');
  /** Speed gained in one step of thrust, next to what the ship's own engine gives. */
  const push = (radii: number) => {
    const w = new Fight(weightless, [byId('zealot_lantern')], { seed: 1 }),
      [s] = w.ships;
    put(s, w.centralBody.r * radii, 0, { angle: radians(0) });
    w.step([{ thrust: true }]);
    return s.vx / (s.cfg.thrust * w.dt);
  };
  near(push(zone.radiusMultiplier + 0.1), 1, 1e-6, 'outside');
  near(push((zone.radiusMultiplier + 1) / 2), (1 + zone.thrustMultiplier) / 2, 1e-6, 'halfway down');
  const deep = 1.5; // clear of the surface
  const deepPush = 1 + ((zone.thrustMultiplier - 1) * (zone.radiusMultiplier - deep)) / (zone.radiusMultiplier - 1);
  near(push(deep), deepPush, 1e-6, 'deep');
});

const { radiusMultiplier: edge, fallMultiplier } = zone;
/** `still`, with falling in the slingshot zone this many times as fast. */
const fallingAt = (fall: number): GameConfig => ({
  ...still,
  centralBody: { ...still.centralBody, slingshot: { ...still.centralBody.slingshot!, fallMultiplier: fall } },
});
/** Speed gained toward the central body in one step, at this velocity this many radii out. */
function gained(rules: GameConfig, radii: number, vx: number, vy: number) {
  const w = new Fight(rules, [byId('zealot_lantern')], { seed: 1 }),
    [s] = w.ships;
  put(s, w.centralBody.r * radii, 0, { vx, vy });
  w.step([{}]);
  return vx - s.vx;
}
/** How many times as fast as plain gravity takes it a ship gains speed toward the body. */
const pull = (radii: number, vx: number, vy: number, multiplier = fallMultiplier) =>
  gained(fallingAt(multiplier), radii, vx, vy) / gained(fallingAt(1), radii, vx, vy);

test('game.json makes ships fall faster in the slingshot zone', () => assert.ok(fallMultiplier > 1));

/** Where a ship is (in body radii) and how it moves (vx below 0 is toward the body), and how hard it is pulled. */
const PULLS: [string, number, number, number, number][] = [
  ['a ship that dives in the slingshot zone falls faster than plain gravity takes it', 2, -100, 0, fallMultiplier],
  ['a ship that dives just inside the zone falls faster too', edge - 0.1, -100, 0, fallMultiplier],
  ['a ship that dives just outside the slingshot zone falls as usual', edge + 0.1, -100, 0, 1],
  ['a ship that climbs in the slingshot zone is pulled as usual', 2, 100, 0, 1],
  ['a ship that goes round in the slingshot zone is pulled as usual', 2, 0, 100, 1],
  [
    'a ship that dives at a slant falls part of the way faster',
    2,
    -100,
    100,
    1 + ((fallMultiplier - 1) * (Math.SQRT1_2 - 0.3)) / 0.7,
  ],
  ['a ship that sinks no more than an uneven orbit does is pulled as usual', 2, -25, 100, 1],
];
for (const [name, radii, vx, vy, times] of PULLS)
  test(name, () => near(pull(radii, vx, vy), times, 1e-3, 'times plain gravity'));

test('a fallMultiplier below 1 slows a dive', () => near(pull(2, -100, 0, 0.5), 0.5, 1e-3, 'times plain gravity'));

/**
 * Lets a Talon Interceptor coast, from this place and at this velocity (the place in body radii), until it is back out at the
 * zone's edge or the time is up: its speed then, and how near and far it was, in radii.
 */
function coast([x, y]: [number, number], [vx, vy]: [number, number], seconds = 20) {
  const w = new Fight(still, [byId('talon_interceptor')], { seed: 1 }),
    [s] = w.ships,
    { r } = w.centralBody;
  put(s, x * r, y * r, { vx, vy });
  let nearest = Infinity,
    furthest = 0;
  for (let t = 0; t < seconds && furthest < 4.6; t += w.dt) {
    w.step([{}]);
    const d = Math.hypot(s.x, s.y) / r;
    nearest = Math.min(nearest, d);
    furthest = Math.max(furthest, d);
  }
  assert.equal(crewLost(s), 0, 'it never touched the surface');
  return { speed: speedOf(s), nearest, furthest };
}

test('a ship that only coasts through a dive leaves faster than it came', () => {
  const dive = coast([-3.5, 2.9], [200, 0]);
  assert.ok(
    dive.nearest < 3 && dive.speed > 215,
    `in at 200, out at ${dive.speed} after passing ${dive.nearest} radii out`,
  );
});

/** The speed of a round orbit this many body radii out. */
const roundSpeed = (radii: number) => Math.sqrt(still.centralBody.mass / (radii * still.centralBody.radius));

// An uneven orbit, too: it used to gain a little each time round, until the ship crashed or was flung out.
for (const [radii, share] of [
  [2, 0.98],
  [2, 0.9],
  [3, 0.9],
  [3, 1.05],
  [4, 0.9],
])
  test(`a ship that starts ${radii} radii out at ${share} of the speed of a round orbit keeps circling`, () => {
    const { nearest, furthest } = coast([0, radii], [share * roundSpeed(radii), 0], 60);
    const far = (share ** 2 / (2 - share ** 2)) * radii; // the other end of its orbit
    assert.ok(
      nearest > Math.min(radii, far) * 0.97 && furthest < Math.max(radii, far) * 1.03,
      `it went from ${nearest} to ${furthest} radii out`,
    );
  });

/**
 * A ship comes in past the planet at 60% of its top speed, this high up, points where it is going as best it can and burns in
 * the slingshot zone: how fast it leaves, as a share of its top speed, or 0 if it was hurt on the way or never got out.
 */
function thrownOut(cfg: ShipConfig, height: number): number {
  const w = new Fight(still, [cfg], { seed: 1 }),
    [s] = w.ships,
    crew = s.crew;
  put(s, -600, height, { vx: cfg.maxSpeed * 0.6, angle: radians(0) });
  let inside = false;
  for (let t = 0; t < 12 && s.crew === crew; t += w.dt) {
    const off = normAngle(courseOf(s) - s.angle);
    w.step([{ thrust: w.inSlingshotZone(s) && Math.abs(off) < 0.6, left: off > 0.05, right: off < -0.05 }]);
    inside ||= w.inSlingshotZone(s);
    if (inside && Math.hypot(s.x, s.y) > 800) return speedOf(s) / cfg.maxSpeed;
  }
  return 0;
}

test('an ordinary dive with the engine on throws every ship out at twice its top speed', () => {
  const slow: string[] = [];
  for (const cfg of ships) {
    const best = Math.max(...[300, 350, 400].map((height) => thrownOut(cfg, height)));
    if (best < 2) slow.push(`${cfg.id} ${best.toFixed(2)}`);
  }
  assert.deepEqual(slow, []);
});

/** The densest kind of central body (a black hole) at the largest size there is, without its jets and with no rocks. */
function heaviestBody() {
  // The highest hazard level lets the central body grow biggest.
  const highest = HAZARD_LEVELS.reduce((a, b) => (hazardMultiplier(config, b) > hazardMultiplier(config, a) ? b : a));
  const hazardous = withHazardLevel(config, highest);
  const [, size] = hazardous.variety!.centralBodyRadiusMultiplier!;
  assert.ok(size > config.variety!.centralBodyRadiusMultiplier![1], 'more hazards, bigger bodies');
  const density = Math.max(...config.variety!.centralBodyTypes!.map((t) => t.densityMultiplier ?? 1));
  assert.ok(density > 1, 'stars and black holes are denser than planets');
  const theme = structuredClone(rollTheme(config, 1));
  theme.centralBody.kind = 'planet'; // (the jets are left out, as they could only help or hinder by luck)
  theme.centralBody.radius = config.centralBody.radius * size;
  theme.centralBody.mass = config.centralBody.mass * size ** config.variety!.massExponent! * density;
  theme.asteroidCount = 0;
  return theme;
}

/** Whether a ship that starts at rest on the surface gets well away within 30 seconds, burning 60 degrees off straight out. */
function burnsClear(cfg: ShipConfig, theme: ReturnType<typeof rollTheme>): boolean {
  const w = new Fight(config, [cfg], { seed: 1, theme });
  const s = w.ships[0];
  put(s, w.centralBody.x + w.centralBody.r + s.r + 1, w.centralBody.y, { angle: radians(0) });
  let escaped = false;
  for (let i = 0; i < 30 / w.dt && !escaped; i++) {
    const dx = s.x - w.centralBody.x,
      dy = s.y - w.centralBody.y;
    escaped = Math.hypot(dx, dy) > 800;
    // Toward the way we're circling.
    const want = Math.atan2(dy, dx) + (Math.PI / 3) * (dx * s.vy - dy * s.vx >= 0 ? 1 : -1);
    const d = Math.atan2(Math.sin(want - s.angle), Math.cos(want - s.angle));
    w.step([{ thrust: Math.abs(d) < Math.PI / 3, left: d > 0.03, right: d < -0.03 }]);
    s.crew = s.crewMax; // scraping the surface on the way out doesn't count here
  }
  return escaped;
}

test('every ship can climb out of the heaviest central body from a standstill', () => {
  // Zealot Lantern used to be stuck for good on a big central body: thrust stopped at
  // top speed, which is slower than the climb out needs.
  const theme = heaviestBody();
  const stuck = ships.filter((cfg) => !burnsClear(cfg, theme)).map((cfg) => cfg.id);
  assert.deepEqual(stuck, []);
});

/** Two Bastion Carriers, the first with its flak guns changed. */
const crowded = (patch: object, maxBodies?: number) =>
  new Fight(still, [withAbility('bastion_carrier', 'primary', { energyCost: 0, ...patch }), byId('bastion_carrier')], {
    seed: 2,
    maxBodies,
  });

test('a world with a limit stops as soon as there are too many things in it, even within one step', () => {
  const huge: Record<string, () => Fight> = {
    'one volley': () => crowded({ count: 1e9 }, MAX_BODIES),
    'a volley from many muzzles in many directions': () =>
      crowded({ count: 100, sides: Array(100).fill(0), muzzles: Array(100).fill({ x: 0, y: 0 }) }, MAX_BODIES),
  };
  for (const [what, make] of Object.entries(huge)) {
    const w = make();
    assert.throws(() => run(w, 2, [{ primary: true }]), /things in it/, what);
    assert.equal(w.bodies(), MAX_BODIES, what);
  }
  assert.throws(
    () =>
      new Fight(
        { ...game, asteroids: { ...game.asteroids, count: [1e9, 1e9] } },
        [byId('bastion_carrier'), byId('bastion_carrier')],
        { seed: 2, maxBodies: MAX_BODIES },
      ),
    /things in it/,
  );
});

test('a rock that breaks into endless pieces stays within the limit', () => {
  const w = new Fight(
    { ...still, asteroids: { ...still.asteroids, fragments: 1e9 } },
    [byId('bastion_carrier'), byId('bastion_carrier')],
    { seed: 2, maxBodies: MAX_BODIES },
  );
  const rock = stillRock(w, 1000, 900, still.asteroids.splitMinRadius * 2);
  assert.throws(() => destroyAsteroid(w, rock, true), /things in it/);
  assert.equal(w.bodies(), MAX_BODIES);
});

/** Adds this many pieces of light wall, of which only their number matters. */
const addWalls = (w: Fight, count: number) => {
  for (let i = 0; i < count; i++) w.add(w.walls, {} as never);
};

test('light walls hardly count towards the limit, so a trail that lasts minutes can be laid', () => {
  const w = crowded({}, MAX_BODIES);
  addWalls(w, 7500); // both ships, for five minutes
  assert.ok(w.bodies() < MAX_BODIES);
  assert.throws(() => addWalls(w, 7500), /things in it/);
});

test('a world without a limit, as in every offline fight, takes whatever its config asks for', () => {
  const w = crowded({ count: 1500, spread: 360 });
  run(w, 0.2, [{ primary: true }]);
  assert.ok(w.bodies() > MAX_BODIES);
});

test('a shot that a loaded world has where this one had a ship keeps nothing of the ship', () => {
  const { w, s } = duel('red_marlin', 'dominion_wedge'),
    state = saveWorld(w);
  w.useAbility(s, 'primary');
  const [shot] = saveWorld(w).projectiles;
  state.projectiles = [{ ...shot, id: s.id }];
  state.ships[0].id = w.nextId + 1;
  loadWorld(w, state);
  assert.ok(!('side' in w.projectiles[0]), Object.keys(w.projectiles[0]).join());
});
