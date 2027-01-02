// Signatures of a ship's hull: Kamikaze, Guardian shield and Rock eater.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { ability } from '../../../support/helpers.ts';
import {
  byId,
  duel,
  run,
  put,
  crewLost,
  useAgain,
  destroy,
  wallAt,
  weightless,
  seated,
  stillAsteroid,
} from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { useAbility } from '../../../../src/sim/abilities/use.ts';
import { fireBeam } from '../../../../src/sim/beam/beam.ts';
import { damageShip } from '../../../../src/sim/ship/hull.ts';
import { collideWalls } from '../../../../src/sim/field/wall.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import { fromDegrees, radians } from '../../../../src/maths/angles.ts';
import { signed, both, shot, guardian } from './signatures.set-up.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

/** A ship with this much crew rams an enemy. Returns whether it lives, and the crew the enemy lost. */
function crash(aCfg: ReturnType<typeof signed>, crew: number, { shield = 0, side = 1 } = {}) {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg, rules: weightless });
  Object.assign(s, { crew, x: t.x - s.r - t.r - 5, vx: 400 });
  Object.assign(t, { shield, side });
  run(w, 0.1);
  return [s.alive, crewLost(t)];
}

test('Kamikaze: the enemy ship that it dies ramming takes 8 more', () => {
  const [plain, kamikaze] = both('iron_swarm', (cfg) => crash(cfg, 1));
  assert.deepEqual(
    [plain, kamikaze],
    [
      [false, 2],
      [false, 10],
    ],
  );
});

test('Kamikaze: nothing more if it lives through the ramming', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 8), [true, 2]);
});

test('Kamikaze: nothing gets through a shield', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 1, { shield: 5 }), [false, 0]);
});

test('Kamikaze: a friend that it rams takes nothing more', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 1, { side: 0 }), [false, 2]);
});

test('Kamikaze: it counts whichever of two buffs has it', () => {
  const swarm = signed('iron_swarm');
  const without = { ...ability(swarm, 'secondary', 'buff'), kamikaze: 0 };
  assert.deepEqual(crash({ ...swarm, primary: without }, 1), [false, 10]);
});

test('Kamikaze: nothing more if it dies otherwise', () => {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg: signed('iron_swarm'), rules: weightless });
  destroy(w, s);
  run(w, 0.1);
  assert.deepEqual([s.alive, crewLost(t)], [false, 0]);
});

test('Kamikaze: it works whoever is player 1', () => {
  const second = duel('dominion_wedge', 'iron_swarm', { bCfg: signed('iron_swarm'), rules: weightless });
  Object.assign(second.t, { crew: 1, x: second.s.r + second.t.r + 5, vx: -400 });
  run(second.w, 0.1);
  assert.deepEqual([second.t.alive, crewLost(second.s)], [false, 10]);
});

test('Kamikaze: only one of two ships that ram it takes it', () => {
  const w = new Fight(
      weightless,
      seated([signed('iron_swarm'), byId('dominion_wedge'), byId('dominion_wedge')], { sides: [OURS, THEIRS, THEIRS] }),
      { seed: 2 },
    ),
    [s, ...wedges] = w.ships;
  put(s, 0, 400, { crew: 1 });
  wedges.forEach((t, i) => put(t, (i ? -1 : 1) * (s.r + t.r - 2), 400, { vx: i ? 200 : -200 }));
  w.step([]);
  assert.equal(s.alive, false);
  assert.ok(wedges.reduce((sum, t) => sum + crewLost(t), 0) < 16, 'one of them takes it, not both');
});

/** What a bolt of the enemy's that comes in from this many degrees off the nose takes from a Kestrel changed to Guardian mode, bolt after bolt. */
const bolts = (
  aCfg: ReturnType<typeof signed>,
  from: number,
  damage: number[],
  between: (s: Ship) => void = () => {},
) => {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 900;
  s.angle = radians(1);
  useAbility(w, s, 'secondary');
  return damage.map((amount) => {
    const crew = s.crew,
      a = s.angle + fromDegrees(from);
    shot(w, t, 'primary', {
      x: s.x + Math.cos(a) * 45,
      y: s.y + Math.sin(a) * 45,
      vx: -Math.cos(a) * 400,
      vy: -Math.sin(a) * 400,
      damage: amount,
    });
    run(w, 0.15);
    between(s);
    return crew - s.crew;
  });
};

/** The crew lost to three bolts from each of these directions, without the signature and with it. */
const threeBolts = (...from: number[]) =>
  both('variable_kestrel', (cfg) => from.map((way) => bolts(cfg, way, [2, 2, 2])));

test('Guardian shield: it soaks up 3 damage from the left and the right, and lets the rest through', () => {
  const [plain, shielded] = threeBolts(60, 140, -40);
  assert.deepEqual(plain, Array(3).fill([2, 2, 2]));
  assert.deepEqual(shielded, Array(3).fill([0, 1, 2]));
});

test('Guardian shield: it leaves the nose and the tail open', () => {
  const [plain, shielded] = threeBolts(-20, 160);
  assert.deepEqual(plain, Array(2).fill([2, 2, 2]));
  assert.deepEqual(shielded, Array(2).fill([2, 2, 2]));
});

/** A Kestrel in Fighter mode: `hit` takes two damage at its side and returns the crew lost, `change` changes its mode. */
function hitFromTheSide() {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', { aCfg: signed('variable_kestrel'), rules: weightless });
  const hit = () => {
    const crew = s.crew;
    damageShip(w, s, 2, { at: { x: s.x, y: s.y + 10 } });
    return crew - s.crew;
  };
  const change = () => useAgain(w, s, 'secondary', 20);
  s.angle = radians(0);
  return { hit, change };
}

test('Guardian shield: it is gone in Fighter mode', () => {
  const { hit, change } = hitFromTheSide();
  const before = hit();
  change();
  hit();
  hit();
  change();
  assert.deepEqual([before, hit()], [2, 2]);
});

test('Guardian shield: it is whole again after a change to Fighter and back', () => {
  const { hit, change } = hitFromTheSide();
  change();
  const first = [hit(), hit()];
  change();
  hit();
  change();
  assert.deepEqual(
    [first, [hit(), hit()]],
    [
      [0, 1],
      [0, 1],
    ],
  );
});

test('Guardian shield: a blast gets past it', () => {
  const { w, s } = guardian('mire_leech');
  damageShip(w, s, 2);
  assert.deepEqual([crewLost(s), s.sideShield], [2, 3]);
});

/** A Leech with 5 crew just below a Guardian, and `siphon` to let it drain from there. */
function leechBelow() {
  const { w, s, t } = guardian('mire_leech');
  Object.assign(t, { x: s.x, y: s.y + 60, angle: -Math.PI / 2, crew: 5 });
  const siphon = (patch: object = {}) => fireBeam(w, t, { ...ability(t.cfg, 'primary', 'beam'), ...patch }, t.angle);
  return { s, t, siphon };
}

test('Guardian shield: a siphon takes nothing through it', () => {
  const { s, t, siphon } = leechBelow();
  siphon();
  assert.deepEqual([crewLost(s), t.crew, s.sideShield! < 3], [0, 5, true]);
});

test('Guardian shield: a siphon that breaks it takes what is left', () => {
  const { s, t, siphon } = leechBelow();
  s.sideShield = 1;
  siphon({ damage: 2 });
  assert.deepEqual([crewLost(s), t.crew, s.sideShield], [1, 6, 0]);
});

test('Guardian shield: boarders who come aboard on its side fight on inside', () => {
  const { w, s, t } = guardian('ravager_hulk');
  Object.assign(t, { x: s.x, y: s.y + 400, angle: -Math.PI / 2 });
  useAbility(w, t, 'secondary');
  run(w, 5);
  assert.ok(crewLost(s) >= 4, `${s.crew}`);
  assert.equal(s.sideShield, 3);
});

/**
 * The crew that a Guardian loses to a stretch of light wall along its hull, touching it this many degrees off the nose.
 * `way` is 1 for a stretch that starts at the nearest point, and -1 for one that ends there.
 */
function lostToAWallAt(degreesOff: number, way: 1 | -1): number {
  const { w, s, t } = guardian('grid_lightjet'),
    a = fromDegrees(degreesOff),
    x = s.x + Math.cos(a) * (s.r - 1),
    y = s.y + Math.sin(a) * (s.r - 1);
  const start = way > 0 ? { x, y } : { x: x + Math.sin(a) * 14, y: y - Math.cos(a) * 14 };
  wallAt(w, t, start, { dx: -Math.sin(a) * 14, dy: Math.cos(a) * 14, damage: 3, t: 5, duration: 5 });
  collideWalls(w);
  return crewLost(s);
}

for (const [degreesOff, way, lost] of [
  [35, 1, 0],
  [35, -1, 0],
  [25, 1, 3],
  [25, -1, 3],
] as const) {
  const laid = way > 0 ? 'starts' : 'ends';
  const outcome = lost ? 'gets past it' : 'is soaked up';
  test(`Guardian shield: a light wall that ${laid} at the hull ${degreesOff} degrees off the nose ${outcome}`, () => {
    assert.equal(lostToAWallAt(degreesOff, way), lost);
  });
}

/** A mine of `owner`'s here that is ready to go off. */
function ripeMine(w: Fight, owner: Ship, at: Point, damage: number) {
  const ab = ability(owner.cfg, 'secondary', 'projectile');
  put(spawnProjectile(w, owner, { ...at, angle: owner.angle, ab }), at.x, at.y, { age: 9, damage });
}

test('Guardian shield: a mine gets past it', () => {
  const { w, s, t } = guardian('mine_layer', byId('mine_layer'));
  ripeMine(w, t, { x: s.x + 5, y: s.y + 40 }, 3); // (at its side, where the shield is)
  run(w, 0.1);
  assert.deepEqual([crewLost(s), s.sideShield], [3, 3]);
});

test('Guardian shield: a last ramming gets past it', () => {
  const { w, s, t } = guardian('iron_swarm', signed('iron_swarm'));
  Object.assign(t, { x: s.x + s.r + t.r - 1, y: s.y + 3, vx: -300, vy: 0, crew: 1 });
  run(w, 0.05);
  assert.deepEqual([t.alive, s.sideShield], [false, 3]);
  assert.ok(crewLost(s) >= 8);
});

/** The wounds that go on after an acid bolt hits a Guardian with this much left of its side shield. */
function acidThrough(shield: number): number {
  const { w, s, t } = guardian('hex_bloom');
  s.sideShield = shield;
  shot(w, t, 'primary', {
    x: s.x + 3,
    y: s.y + 40,
    vx: 0,
    vy: -400,
    damage: 2,
    corrode: { damage: 1, ticks: 3, interval: 1 },
  });
  run(w, 0.15);
  return s.dots.length;
}

/** How long a Guardian is frozen by a freezing beam with this much left of its side shield. */
function freezeThrough(shield: number): number {
  const { w, s, t } = guardian('formic_breaker');
  s.sideShield = shield;
  Object.assign(t, { x: s.x, y: s.y - 100, angle: Math.PI / 2 });
  const freezer = {
    ...ability(t.cfg, 'primary', 'beam'),
    damage: 2,
    status: { kind: 'freeze' as const, duration: 2 },
  };
  fireBeam(w, t, freezer, t.angle);
  return s.status.freeze;
}

test('Guardian shield: a hit that it soaks up whole does nothing else either', () => {
  assert.deepEqual([acidThrough(3), freezeThrough(3)], [0, 0]);
});

test('Guardian shield: a hit that breaks through it does what else it does', () => {
  assert.deepEqual([acidThrough(1), freezeThrough(1)], [1, 2]);
});

/** A Kraken flying at an asteroid, which is this many radians off its nose. */
const feeding = (aCfg: ReturnType<typeof signed>, off = 0, set: { crew?: number; hp?: number } = {}) => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 1200;
  Object.assign(s, { crew: set.crew ?? 10, angle: -off, vx: 250, vy: 0 });
  const asteroid = stillAsteroid(w, s.x + s.r + 45, s.y, 34);
  asteroid.hp = set.hp ?? asteroid.hp;
  run(w, 0.3);
  return { w, s, asteroid };
};

test('Rock eater: an asteroid that touches its nose is eaten whole', () => {
  const eaten = both('hive_kraken', (cfg) => {
    const { w, asteroid } = feeding(cfg);
    return [asteroid.alive, w.asteroids.some((a) => a.alive && a.r < 34)];
  });
  assert.deepEqual(eaten, [
    [true, false],
    [false, false],
  ]);
});

test("Rock eater: eating an asteroid doesn't slow it", () => {
  assert.deepEqual(
    both('hive_kraken', (cfg) => feeding(cfg).s.vx === 250),
    [false, true],
  );
});

test('Rock eater: it gains a crew for each health the asteroid had', () => {
  assert.deepEqual(
    both('hive_kraken', (cfg) => feeding(cfg).s.crew > 10),
    [false, true],
  );
  assert.equal(feeding(signed('hive_kraken')).s.crew, 13);
  assert.equal(feeding(signed('hive_kraken'), 0, { hp: 1 }).s.crew, 11);
});

test('Rock eater: it gains no more crew than it has room for', () => {
  const full = feeding(signed('hive_kraken'), 0, { crew: 27 });
  assert.deepEqual([full.asteroid.alive, full.s.crew], [false, 28]);
});

test('Rock eater: an asteroid at its side is not eaten, and the knock hurts as ever', () => {
  const side = feeding(signed('hive_kraken'), Math.PI / 2);
  assert.deepEqual([side.asteroid.alive, side.s.crew], [true, 8]);
});

test('Rock eater: its mouth reaches 60 degrees to either side of the nose', () => {
  assert.deepEqual(
    [feeding(signed('hive_kraken'), 0.9).asteroid.alive, feeding(signed('hive_kraken'), 1.2).asteroid.alive],
    [false, true],
  );
});

test('Rock eater: two that bite one asteroid in the same step both do', () => {
  const w = new Fight(weightless, [signed('hive_kraken'), signed('hive_kraken')], { seed: 2 }),
    [a, b] = w.ships,
    asteroid = stillAsteroid(w, 0, 400, 34);
  put(a, -80, 400, { vx: 100, angle: radians(0), crew: 10 });
  put(b, 80, 400, { vx: -100, angle: radians(Math.PI), crew: 10 });
  run(w, 0.2);
  assert.deepEqual([asteroid.alive, a.crew, b.crew], [false, 13, 13]);
});
