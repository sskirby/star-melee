// The rules that only the ships' signatures use (`signature` in config/ships), in the fight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../../src/config/config.ts';
import { runOut, spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { ability, near, readJson } from '../../../support/helpers.ts';
import {
  byId,
  duel,
  run,
  hold,
  until,
  put,
  crewLost,
  useAgain,
  destroy,
  wallAt,
  decoyAt,
  weightless,
  withAbility,
  seated,
  sendWorld,
  stillAsteroid,
} from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { isPowered, useAbility } from '../../../../src/sim/abilities/use.ts';
import { fireBeam } from '../../../../src/sim/beam/beam.ts';
import { damageShip } from '../../../../src/sim/ship/hull.ts';
import { newTurns, settle } from '../../../../src/sim/world/turns.ts';
import { advanceDrone } from '../../../../src/sim/drone/drone.ts';
import { collideWalls } from '../../../../src/sim/field/wall.ts';
import { openWayBack, TEAR_CLOSES } from '../../../../src/sim/field/tear.ts';
import { paceOf } from '../../../../src/sim/world/bodies.ts';
import { onceAllHaveActed } from '../../../../src/sim/world/turns.ts';
import { flyOn } from '../../../../src/sim/ship/engine.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Input } from '../../../../src/config/types.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import { fromDegrees, radians, toDegrees } from '../../../../src/maths/angles.ts';
import { courseOf } from '../../../../src/sim/space/motion.ts';
import {
  signed,
  both,
  shot,
  guardian,
  torn,
  launched,
  besieged,
  boarded,
  teleported,
  knives,
} from './signatures.set-up.ts';

const shipped = loadConfig(readJson),
  { ships } = shipped;

/** A still asteroid of radius 40 with 50 health. */
function asteroidAt(w: Fight, x: number, y = 400) {
  const asteroid = stillAsteroid(w, x, y, 40);
  asteroid.hp = 50;
  return asteroid;
}

/** This ship with the Mine layer upgrade. */
const withMineLayer = (cfg: ReturnType<typeof signed>) =>
  ({ ...cfg, gear: { mineLayer: { damage: 3, triggerRadius: 60, lifetime: 9, every: 0.1 } } }) as typeof cfg;

/** A torpedo fired at an enemy past two asteroids: what each asteroid and the enemy lost, and the shots left. */
function drillPastTwoAsteroids(aCfg: ReturnType<typeof signed>) {
  const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 700;
  const asteroids = [150, 300].map((x) => asteroidAt(w, x));
  shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
  run(w, 2.5);
  return { asteroids: asteroids.map((r) => 50 - r.hp), hurt: crewLost(t), left: w.projectiles.length };
}

test('Rock drill: a torpedo flies through every asteroid in its way, and hits each once', () => {
  const [plain, drill] = both('talon_interceptor', drillPastTwoAsteroids);
  assert.deepEqual(
    [plain.asteroids, drill.asteroids],
    [
      [5, 0],
      [5, 5],
    ],
  );
});

test('Rock drill: a torpedo goes on through the asteroids to the enemy, and stops there', () => {
  const [plain, drill] = both('talon_interceptor', drillPastTwoAsteroids);
  assert.deepEqual([plain.hurt, plain.left, drill.hurt, drill.left], [0, 0, 5, 0]);
});

/** A drilling torpedo, changed by `patch`, fired at an asteroid: whether it flies on, whether it is past the asteroid, and the asteroid's health. */
function drillAnAsteroid(patch: object) {
  const plain = signed('talon_interceptor'),
    aCfg = {
      ...plain,
      secondary: { ...plain.secondary, ...patch } as typeof plain.secondary,
      ...('gear' in patch ? { gear: patch.gear as object } : {}),
    };
  const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 0;
  t.y = 1000;
  const asteroid = asteroidAt(w, 150);
  const p = shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
  if ('gear' in patch) p.banks = 1;
  run(w, 0.6);
  return [p.alive, p.x > 200, asteroid.hp];
}

for (const [what, patch] of [
  ['with Bank shot as well', { gear: { bankShot: { bounces: 1 } } }],
  ['that bounces', { bounces: 2 }],
  ['that comes back', { returns: { after: 5 } }],
  ['that blows up', { explode: { radius: 60, damage: 3 } }],
] as const)
  test(`Rock drill: a torpedo ${what} flies through asteroids too`, () => {
    assert.deepEqual(drillAnAsteroid(patch), [true, true, 45]);
  });

/** What hits a torpedo that hangs in the way, and the ship it comes from. */
type Hit = (w: Fight, t: Ship, p: Projectile) => unknown;
const bolt: Hit = (w, t, p) => shot(w, t, 'primary', { x: p.x + 60, y: 400, vx: -400, vy: 0 });
const beam: Hit = (w, t, p) => {
  t.x = p.x + 100;
  w.step([{}, { primary: true }]);
};
const bomb: Hit = (w, t, p) => shot(w, t, 'secondary', { x: p.x + 60, y: 400, vx: 0, vy: 0, lifetime: 0.05 });

/** Whether a Lantern's torpedo still flies after one such hit, and after a second. */
function fliesAfterTwo(aCfg: ReturnType<typeof signed>, enemy: string, hit: Hit): boolean[] {
  const { w, s, t } = duel('zealot_lantern', enemy, { aCfg, rules: weightless });
  t.x = 900;
  s.y = 900;
  t.angle = radians(Math.PI);
  const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 }),
    flies: boolean[] = [];
  for (let i = 0; i < 2; i++) {
    const there = p.alive;
    hit(w, t, p);
    run(w, 0.3);
    flies.push(p.alive);
    assert.ok(!there || w.projectiles.every((q) => q === p), 'whatever hit it is used up');
  }
  return flies;
}

for (const [by, enemy, hit] of [
  ['shots', 'talon_interceptor', bolt],
  ['beams', 'golden_improbability', beam],
] as const)
  test(`Thick plasma: a torpedo takes two hits by ${by} to shoot down`, () => {
    assert.deepEqual(
      both('zealot_lantern', (cfg) => fliesAfterTwo(cfg, enemy, hit)),
      [
        [false, false],
        [true, false],
      ],
    );
  });

test('Thick plasma: a blast still takes a torpedo at once', () => {
  assert.deepEqual(
    both('zealot_lantern', (cfg) => fliesAfterTwo(cfg, 'nova_ascendant', bomb)),
    [
      [false, false],
      [false, false],
    ],
  );
});

/** A shot of the enemy's, not used up by what it meets, flies past the torpedo. */
function flyPast(w: Fight, t: Ship) {
  shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
  run(w, 0.3);
}

for (const enemy of ['grid_lightjet', 'torch_corvette', 'bastion_carrier'])
  test(`Thick plasma: a shot of ${enemy} that is not used up hits a torpedo only once, however long they touch`, () => {
    const { w, s, t } = duel('zealot_lantern', enemy, { aCfg: signed('zealot_lantern'), rules: weightless });
    s.y = 900;
    t.x = 900;
    const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 });
    flyPast(w, t);
    assert.deepEqual([p.alive, p.hitPoints], [true, 1]);
    flyPast(w, t);
    assert.equal(p.alive, false);
  });

/** An Improbability's gun hits a Talon, which then turns left with its gun's key down, and fires again once that wears off. */
function crossedWires(aCfg: ReturnType<typeof signed>) {
  const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg, rules: weightless });
  t.angle = radians(Math.PI / 2);
  w.step([{ primary: true }, {}]);
  const angle = t.angle;
  w.step([{}, { left: true, primary: true }]);
  const looks = w.projectiles.map((p) => p.look),
    turned = Math.sign(t.angle - angle);
  run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
  w.projectiles.length = 0;
  w.step([{}, { primary: true }]);
  return { looks, turned, after: w.projectiles.map((p) => p.look) };
}

test('Crossed wires: the gun swaps left and right, as it does without the signature', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.turned, crossed.turned], [-1, -1]);
});

test('Crossed wires: the gun swaps the two abilities as well', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.looks, crossed.looks], [['bolt'], ['missile']]);
});

test('Crossed wires: the keys are back to normal once it wears off', () => {
  const [plain, crossed] = both('golden_improbability', crossedWires);
  assert.deepEqual([plain.after, crossed.after], [['bolt'], ['bolt']]);
});

/** An Arbiter whose keys are scrambled while it holds its storm in flight, the key still down. */
function scrambledMidFlight() {
  const { w, s, t } = duel('psion_arbiter', 'golden_improbability', { rules: weightless });
  t.x = 900;
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  s.status.scramble = 5;
  run(w, 0.1, [{ secondary: true }]);
  return { w, s };
}

test('a shot held in flight is let go of when its key means something else', () => {
  assert.equal(scrambledMidFlight().w.projectiles.length, 0, 'it has opened');
});

test('the other key, down when it now means a held shot, fires one, not one after another', () => {
  const { w, s } = scrambledMidFlight();
  s.energy = s.cfg.energy.max;
  run(w, 1.5, [{ primary: true }]);
  assert.equal(w.projectiles.length, 1);
});

test('a key held from before a shutdown is not a new press after it, for one whose keys are swapped', () => {
  const { w, s } = duel('scrap_krusha', 'dominion_wedge', { rules: weightless });
  s.status.scramble = 9;
  w.step([{ primary: true }]);
  s.status.shutdown = 0.1;
  w.step([{ primary: true }]);
  assert.deepEqual(s.heldOver, { primary: false, secondary: true });
});

/** A beam held for half a second at a cloaked Raptor: whether it was hurt, and whether it is still cloaked. */
function beamAtACloakedRaptor(bCfg: ReturnType<typeof signed>, enemy: string, slot: 'primary' | 'secondary') {
  const { w, t } = duel(enemy, 'kharr_raptor', { bCfg, rules: weightless });
  t.cloak = 5;
  run(w, 0.5, [{ [slot]: true }]);
  return [crewLost(t) > 0, t.cloak > 0];
}

for (const [what, enemy, slot] of [
  ['beams', 'golden_improbability', 'primary'],
  ['held beams', 'zealot_lantern', 'secondary'],
] as const)
  test(`Deep cloak: ${what} go through the cloaked ship`, () => {
    assert.deepEqual(
      both('kharr_raptor', (cfg) => beamAtACloakedRaptor(cfg, enemy, slot)),
      [
        [true, false],
        [false, true],
      ],
    );
  });

test('Deep cloak: shots hit the cloaked ship, and end its cloak', () => {
  const { w, s, t } = duel('talon_interceptor', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  t.cloak = 5;
  shot(w, s, 'primary', { x: 200, y: 400, vx: 400, vy: 0 });
  run(w, 0.3);
  assert.deepEqual([crewLost(t), t.cloak], [1, 0]);
});

test('Deep cloak: beams hit the ship while it can be seen', () => {
  const { w, t } = duel('golden_improbability', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  run(w, 0.1, [{ primary: true }]);
  assert.ok(crewLost(t) > 0);
});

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
      seated([signed('iron_swarm'), byId('dominion_wedge'), byId('dominion_wedge')], { sides: [0, 1, 1] }),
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

/** A tear of the ship's, here. */
const tornAt = (w: Fight, s: Ship, at: { x: number; y: number }) => {
  const { x, y } = s;
  Object.assign(s, { x: at.x, y: at.y });
  useAbility(w, s, 'secondary');
  Object.assign(s, { x, y });
  return w.zones.pop()!;
};

/** A shot of each side and the enemy ship, flown for 0.2 s from where a Brawler has left a tear, and gone from. */
function flownThroughATear() {
  const { w, s, t } = torn(),
    at = { x: s.x, y: s.y };
  s.y = -500;
  assert.equal(w.zones.length, 1);
  const theirs = shot(w, t, 'primary', { ...at, vx: 200, vy: 0 }),
    ours = shot(w, s, 'primary', { ...at, x: at.x + 1, vx: 0, vy: 200 });
  Object.assign(t, { ...at, x: at.x - 30, vx: 0, vy: 100 });
  run(w, 0.2);
  return { t, at, theirs, ours };
}

test("Tears: an enemy's shot moves at 0.35 of its speed in one", () => {
  const { at, theirs } = flownThroughATear();
  near(theirs.x - at.x, 200 * 0.2 * 0.35, 2, 'how far it flew');
  assert.equal(theirs.vx, 200, 'as fast as before once it is out');
});

test('Tears: an enemy ship moves at 0.35 of its speed in one', () => {
  const { at, t } = flownThroughATear();
  near(t.y - at.y, 100 * 0.2 * 0.35, 2, 'how far it flew');
  assert.equal(t.vy, 100, 'as fast as before once it is out');
});

test("Tears: its own side's shots move at full speed in one", () => {
  const { at, ours } = flownThroughATear();
  near(ours.y - at.y, 200 * 0.2, 2, 'how far it flew');
});

test("Tears: an enemy's drone is slowed only inside one, and its own side's drone not at all", () => {
  const { w, s, t } = torn();
  assert.deepEqual(
    [paceOf(w, decoyAt(w, t, s)), paceOf(w, decoyAt(w, s, s)), paceOf(w, decoyAt(w, t, { x: s.x + 111, y: s.y }))],
    [0.35, 1, 1],
  );
});

/** A Brawler that has opened three more tears, half a second apart, and the ids of those open now. */
function fourthTear() {
  const { w, s } = torn();
  const ids = () => w.zones.map((z) => z.id),
    first = ids()[0];
  for (let i = 0; i < 3; i++) {
    run(w, 0.5);
    useAgain(w, s, 'secondary', 18);
  }
  return { w, ids, first };
}

test('Tears: with three open, the oldest takes a moment to close as another opens', () => {
  const { w, ids, first } = fourthTear();
  assert.deepEqual([ids().length, ids().includes(first), w.zones[0].t], [4, true, TEAR_CLOSES]);
  run(w, 0.2);
  assert.equal(ids().includes(first), true);
});

test('Tears: with three open, the oldest closes as another opens', () => {
  const { w, ids, first } = fourthTear();
  run(w, 0.2);
  run(w, 0.3);
  assert.deepEqual([ids().length, ids().includes(first)], [3, false]);
});

test('Tears: each closes after 8 seconds', () => {
  const { w, ids } = fourthTear();
  run(w, 0.2);
  run(w, 0.3);
  run(w, 8);
  assert.deepEqual(ids(), []);
});

/** A tear of the ship's, torn here, that reaches over the whole arena. */
const tearEverywhere = (w: Fight, s: Ship, at: Point) => w.zones.push({ ...tornAt(w, s, at), radius: 5000 });

/** How far an enemy's claw gets in a moment on its way out, and on its way home. */
function clawMoves(tear: boolean): number[] {
  const { w, s, t } = duel('starwing_brawler', 'scrap_krusha', {
    aCfg: signed('starwing_brawler'),
    rules: weightless,
  });
  s.y = -900;
  t.x = -400;
  t.angle = radians(0);
  useAbility(w, t, 'secondary');
  const [claw] = w.projectiles;
  run(w, 0.1);
  if (tear) tearEverywhere(w, s, claw);
  return [false, true].map((returning) => {
    claw.returning = returning;
    const x = claw.x;
    run(w, 0.05);
    return Math.abs(claw.x - x);
  });
}

test('Tears: an enemy claw is slowed on its way out and home', () => {
  const free = clawMoves(false),
    slowed = clawMoves(true);
  slowed.forEach((d, i) => near(d / free[i], 0.35, 0.03, `${slowed}, ${free}`));
});

/** The speed that an enemy ship close to the planet gains in a moment of falling. */
function gainedFalling(tear: boolean): number {
  const { w, s, t } = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler') }),
    { centralBody: body } = w;
  s.y = 1500;
  put(t, body.x + body.r + 60, body.y, { vx: -100 });
  if (tear) tearEverywhere(w, s, t);
  flyOn(w, t, { gravity: true, seconds: 0.01 });
  return -t.vx - 100;
}

test('Tears: a fall past the planet through one gains no more speed than gravity gives in that time', () => {
  near(gainedFalling(true) / gainedFalling(false), 0.35, 1e-6, 'the share of the speed gained');
});

test('Tears: a shot slowed in one meets only what lies on the way it came', () => {
  const { w, s, t } = torn();
  const theirs = shot(w, t, 'secondary', { x: s.x, y: s.y, vx: 900, vy: 0, r: 1, age: 1, damage: 0 }),
    behind = shot(w, s, 'primary', { x: s.x - 5.4, y: s.y, vx: 0, vy: 0, r: 1, age: 0.5 });
  s.y = -900;
  w.step();
  assert.deepEqual([theirs.alive, behind.alive], [true, true]);
});

/** The launch key of a Bastion with all its fighters out, on 5 energy: held, pressed, held and pressed again. */
function pressTheLaunchKey(cfg: ReturnType<typeof signed>) {
  const { w, s } = launched(cfg);
  s.energy = 5;
  const recalled = [false, true, false, true].map((pressed) => {
    useAbility(w, s, 'secondary', pressed);
    return !!s.recalled;
  });
  return { recalled, drones: w.drones.length, energy: s.energy, powered: isPowered(w, s, 'secondary') };
}

test('Fighter screen: with all its fighters out a press of the launch key calls them back, and the next sends them out again', () => {
  const [plain, screen] = both('bastion_carrier', (cfg) => pressTheLaunchKey(cfg).recalled);
  assert.deepEqual(
    [plain, screen],
    [
      [false, false, false, false],
      [false, true, true, false],
    ],
  );
});

test('Fighter screen: calling the fighters back costs no energy', () => {
  assert.deepEqual(
    both('bastion_carrier', (cfg) => {
      const { drones, energy } = pressTheLaunchKey(cfg);
      return [drones, energy];
    }),
    [
      [4, 5],
      [4, 5],
    ],
  );
});

test('Fighter screen: with all its fighters out the launch key needs no energy to be of use', () => {
  assert.deepEqual(
    both('bastion_carrier', (cfg) => pressTheLaunchKey(cfg).powered),
    [false, true],
  );
});

test('Fighter screen: with some of the called-back fighters lost, the key launches more', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  useAgain(w, s, 'secondary', 36);
  assert.deepEqual([w.drones.length, s.recalled], [4, true]);
});

test('Fighter screen: with too little crew left to launch more, the key sends the called-back fighters out', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  s.crew = 4;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

test('Fighter screen: fighters launched when all are lost go for the enemy, though the last were called back', () => {
  const { w, s } = launched();
  s.recalled = true;
  s.crew = 30;
  w.drones.length = 0;
  useAgain(w, s, 'secondary', 36);
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

/** A Bastion whose fighters have flown for 3 s, called back or not. */
function screened(recalled: boolean) {
  const at = launched();
  at.s.recalled = recalled;
  run(at.w, 3);
  return at;
}

/** How far the fighter that is furthest from the ship is. */
const furthestFighter = (w: Fight, s: Ship) => Math.max(...w.drones.map((d) => w.arena.distance(s, d)));

/** How many of six missiles, fired at the ship one after the other, take crew. */
function missileHits({ w, s, t }: ReturnType<typeof launched>): number {
  let hits = 0;
  for (let i = 0; i < 6; i++) {
    const p = shot(w, t, 'secondary', { x: s.x + 600, y: s.y, vx: -300, vy: 0 });
    const crew = s.crew;
    run(w, 2);
    if (s.crew < crew) hits++;
    p.alive = false;
  }
  return hits;
}

test('Fighter screen: fighters called back stay with their ship', () => {
  const guard = screened(true),
    away = screened(false);
  assert.ok(furthestFighter(guard.w, guard.s) < 300);
  assert.ok(furthestFighter(away.w, away.s) >= 300);
});

test('Fighter screen: fighters called back shoot down missiles that come for their ship', () => {
  const guard = missileHits(screened(true)),
    away = missileHits(screened(false));
  assert.ok(guard < away, `${guard} hits with them, ${away} without`);
});

/** A Bastion with 30 crew whose fighters are on their way home to dock. */
function dockingHome() {
  const at = launched();
  for (const d of at.w.drones) d.returning = true;
  at.s.crew = 30;
  return at;
}

test("Fighter screen: fighters on their way home to dock can't be called back", () => {
  const { w, s } = dockingHome();
  assert.deepEqual([useAbility(w, s, 'secondary'), !!s.recalled], [false, false]);
});

test('Fighter screen: fighters launched after those on their way home to dock go for the enemy', () => {
  const { w, s } = dockingHome();
  s.recalled = true;
  s.energy = 36;
  w.drones.splice(0, 2);
  useAbility(w, s, 'secondary');
  assert.equal(s.recalled, false);
});

test('Fighter screen: those called back from behind the central body go round it', () => {
  const { w, s } = launched(),
    { centralBody: body } = w;
  s.recalled = true;
  put(s, body.x, body.y + 500);
  w.drones.forEach((d, i) => put(d, body.x - 150 + i * 100, body.y - 450, { vy: 260, life: 15 }));
  run(w, 6);
  assert.equal(w.drones.length, 4);
  assert.ok(w.drones.every((d) => w.arena.distance(d, s) < 350));
});

/** A carrier this far from the central body, its guards round it. `wait` flies on with the carrier kept there. */
function guardingAt(away: number, angle: number) {
  const { w, s } = launched(),
    { centralBody: body } = w,
    x = body.x + Math.cos(angle) * away,
    y = body.y + Math.sin(angle) * away;
  s.recalled = true;
  w.drones.forEach((d, i) =>
    put(d, x + Math.cos(angle + i - 1.5) * 80, y + Math.sin(angle + i - 1.5) * 80, { life: 15 }),
  );
  put(s, x, y);
  const wait = (seconds: number) => hold(w, seconds, [], s);
  return { w, s, wait };
}

for (const [away, angle] of [
  [180, 0],
  [230, 2],
  [300, 4],
  ...[200, 220, 240, 260, 280].flatMap((r) => [0, 1, 3, 5].map((a) => [r, a])),
])
  test(`Fighter screen: guards circle a carrier ${away} from the central body (at ${angle} radians) clear of the body, and dock when their time is up`, () => {
    const { w, s, wait } = guardingAt(away, angle);
    wait(10);
    assert.equal(w.drones.length, 4);
    const { crew } = s;
    wait(12);
    assert.deepEqual([w.drones.length, s.crew], [0, crew + 8]);
  });

/** The first shot that a fighter called back fires at what is there, if any. */
const firstShot = (set: (at: ReturnType<typeof launched>) => void) => {
  const at = launched(),
    { w, s } = at;
  s.recalled = true;
  w.drones.length = 1;
  put(w.drones[0], s.x + 150, s.y, { fireCd: 0 });
  set(at);
  const before = new Set(w.projectiles);
  advanceDrone(w, w.drones[0]);
  return w.projectiles.find((p) => !before.has(p) && p.owner === s);
};

/** Set an enemy ship this far from 150 ahead of the carrier, where the guard is. */
const enemyAt =
  (x: number, y: number, more: Partial<Ship> = {}) =>
  ({ s, t }: ReturnType<typeof launched>) => {
    put(t, s.x + 150 + x, s.y + y, more);
  };
/** The direction that a shot flies, in degrees. */
const course = (p?: Projectile) => p && Math.round(toDegrees(courseOf(p)));

test('Fighter screen: a guard holds its fire with nothing in range', () => {
  assert.equal(
    firstShot(() => {}),
    undefined,
  );
});

test('Fighter screen: a guard never shoots at a cloaked ship', () => {
  assert.equal(firstShot(enemyAt(200, 0, { cloak: 3 })), undefined);
});

test('Fighter screen: a guard shoots at a ship in range', () => {
  assert.equal(course(firstShot(enemyAt(200, 0))), 0);
});

test('Fighter screen: a guard aims ahead of a ship that moves', () => {
  assert.ok(course(firstShot(enemyAt(200, 0, { vy: 200 })))! > 15);
});

test('Fighter screen: a guard shoots at a missile before a ship', () => {
  assert.equal(
    course(
      firstShot((at) => {
        enemyAt(200, 0)(at);
        shot(at.w, at.t, 'secondary', { x: at.s.x + 150, y: at.s.y + 250, vx: 0, vy: 0 });
      }),
    ),
    90,
  );
});

/** A fighter like the guard, but the enemy's, here. */
function enemyFighter({ w, t }: ReturnType<typeof launched>, { x, y }: Point) {
  w.drones.push({ ...w.drones[0], id: 999, owner: t, x, y, vx: 0, vy: 0 });
}

test('Fighter screen: a guard shoots at a drone before a ship', () => {
  assert.equal(
    course(
      firstShot((at) => {
        enemyAt(200, 0)(at);
        enemyFighter(at, { x: at.s.x + 150, y: at.s.y - 250 });
      }),
    ),
    -90,
  );
});

test('Fighter screen: guards keep up with a carrier that is faster than they are', () => {
  const { w, s } = launched();
  s.recalled = true;
  const start = s.x;
  run(w, 1);
  cruise(w, s, 330, 3);
  assert.ok(w.arena.dx({ x: start, y: 0 }, s) !== 0, 'it has moved');
  assert.ok(
    w.drones.every((d) => w.arena.distance(d, s) < 420),
    `${w.drones.map((d) => w.arena.distance(d, s))}`,
  );
});

/** Flies on with the ship kept at this speed along x. */
function cruise(w: Fight, s: Ship, speed: number, seconds: number) {
  for (let i = 0; i < seconds / w.dt; i++) {
    s.vx = speed;
    s.vy = 0;
    w.step();
  }
}

/** A world with a tear, a side shield that has taken a hit, and fighters called back. */
function marked() {
  const { w, s } = torn();
  s.sideShield = 2;
  s.recalled = true;
  return { w, s };
}

test('what these leave on a ship or in the world comes along in a snapshot', () => {
  const { w } = marked();
  const other = duel('starwing_brawler', 'talon_interceptor', {
    aCfg: signed('starwing_brawler'),
    rules: weightless,
  }).w;
  sendWorld(w, other);
  assert.deepEqual([other.ships[0].sideShield, other.ships[0].recalled, other.zones[0].pace], [2, true, 0.35]);
});

test('a side shield and fighters called back count in the fingerprint of the world', () => {
  const { w, s } = marked();
  const hash = hashWorld(w);
  s.sideShield = 1;
  assert.notEqual(hashWorld(w), hash);
  s.sideShield = 2;
  s.recalled = false;
  assert.notEqual(hashWorld(w), hash);
});

test('a setting of these that is left out changes nothing', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', {
    aCfg: withAbility('talon_interceptor', 'secondary', {}),
  });
  const p = shot(w, s, 'secondary', {});
  assert.deepEqual([p.piercesRocks, p.hitPoints, p.hits], [false, 1, null]);
});

test('Kidnappers: the crew that boarders kill join their ship as the drones dock', () => {
  const [plain, kidnap] = both('ravager_hulk', (aCfg) => {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg, rules: weightless });
    s.crew = 20;
    t.x = s.r + t.r + 40;
    run(w, 0.1, [{ secondary: true }]);
    assert.equal(s.crew, 14, 'six of its own are on the way');
    run(w, 11);
    assert.equal(w.drones.length, 0, 'they are home again');
    return [crewLost(t), s.crew];
  });
  assert.deepEqual(plain, [6, 20]);
  assert.deepEqual(kidnap, [6, 26]);
});

/** A boarder with captives aboard, on its way home over this distance. */
const homeward = (captives: number, away = 100) => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
  t.x = 1200;
  run(w, 0.02, [{ secondary: true }]);
  const [d, other] = w.drones;
  other.alive = false;
  Object.assign(d, { x: s.x + away, y: s.y, returning: true, captives, vx: -330, vy: 0 });
  return { w, s, t, d };
};

test('Kidnappers: captives fill only the room there is', () => {
  const { w, s } = homeward(3);
  s.crew = s.crewMax - 4;
  run(w, 1);
  assert.equal(s.crew, s.crewMax);
});

test('Kidnappers: captives are lost with their drone', () => {
  const { w, s, d } = homeward(3),
    crew = s.crew;
  w.damage(d, 9);
  run(w, 1);
  assert.equal(s.crew, crew);
});

test('Kidnappers: captives go to whoever turns their drone', () => {
  const { w, s, t, d } = homeward(3);
  Object.assign(d, { owner: t, launcher: s, x: t.x + 100 });
  t.crew = 10;
  run(w, 1);
  assert.equal(t.crew, 16);
});

/** The captives that two boarders take as they each kill their third, once the ship they are aboard is as `them` says. */
function captivesFrom(them: Partial<Ship>): number[] {
  const { w, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
  t.x = 600;
  run(w, 0.02, [{ secondary: true }]);
  for (const d of w.drones) put(d, t.x - t.r - 20, t.y, { vx: 330 });
  run(w, 0.5);
  assert.ok(
    w.drones.every((d) => d.attached === t),
    'both are aboard',
  );
  Object.assign(t, them);
  for (const d of w.drones) d.acc = 2.999;
  run(w, 0.05);
  return w.drones.map((d) => d.captives ?? 0);
}

test('Kidnappers: each boarder takes captive the crew it kills', () => {
  assert.deepEqual(captivesFrom({}), [3, 3]);
});

test('Kidnappers: nobody is taken from behind a shield', () => {
  assert.deepEqual(captivesFrom({ shield: 9 }), [0, 0]);
});

test("Kidnappers: nobody is taken who wasn't there", () => {
  assert.deepEqual(captivesFrom({ crew: 4 }), [3, 1]);
});

/** An Ark's charge set off with no enemy in range: what is still there, the energy it cost, and whether a shot was fired. */
function chargeAlone(aCfg: ReturnType<typeof signed>) {
  const { w, s, drone, near: close, far } = besieged(aCfg),
    before = s.energy;
  run(w, 0.02, [{ secondary: true }]);
  return {
    there: [drone.alive, close.alive, far.alive],
    spent: Math.round(before - s.energy),
    fired: w.projectiles.some((p) => p.owner === s),
  };
}

test('Flak charge: with no enemy in range it clears what is near', () => {
  assert.deepEqual(
    both('ragnarok_ark', (cfg) => chargeAlone(cfg).there),
    [
      [true, true, true],
      [false, false, true],
    ],
  );
});

test('Flak charge: with no enemy in range it goes off beside the Ark, at a cost in energy', () => {
  const [plain, flak] = both('ragnarok_ark', chargeAlone);
  assert.deepEqual([plain.spent, plain.fired, flak.spent, flak.fired], [0, false, 12, false]);
});

test('Flak charge: with an enemy in range it is beamed over as ever', () => {
  const close = besieged(signed('ragnarok_ark'), 500);
  run(close.w, 0.02, [{ secondary: true }]);
  assert.deepEqual([close.near.alive, close.w.projectiles.some((p) => p.owner === close.s)], [true, true]);
});

/** The secondary key is let go and pressed. */
function pressAgain(w: Fight) {
  run(w, 0.02);
  run(w, 0.02, [{ secondary: true }]);
}

/** A besieged Ark whose secondary key has been down since its enemy was in range. */
function keyStillDown() {
  const at = besieged(signed('ragnarok_ark'));
  at.s.prev = { secondary: true };
  run(at.w, 0.3, [{ secondary: true }]);
  return at;
}

test('Flak charge: a key held since the enemy was in range wastes nothing', () => {
  assert.ok(keyStillDown().near.alive);
});

test('Flak charge: a new press without the energy for it sets nothing off', () => {
  const { w, s, near: close } = keyStillDown();
  s.energy = 5;
  pressAgain(w);
  assert.ok(close.alive);
});

test('Flak charge: a new press sets it off', () => {
  const { w, s, near: close } = keyStillDown();
  s.energy = 32;
  pressAgain(w);
  assert.equal(close.alive, false);
});

test('Flak charge: the drones of its own side stay', () => {
  const { w, s, drone } = besieged(signed('ragnarok_ark'));
  drone.owner = s;
  run(w, 0.02, [{ secondary: true }]);
  assert.ok(drone.alive);
});

test('Flak charge: boarders on the hull stay', () => {
  const { w, near: close, boarder } = boarded(signed('ragnarok_ark'));
  run(w, 0.02, [{ secondary: true }]);
  assert.deepEqual([close.alive, boarder.alive], [false, true]);
});

/** A Navigator that has teleported, and presses again with little energy, as it drifts. */
function pressedAgain(aCfg: ReturnType<typeof signed>) {
  const { w, s, from } = teleported(aCfg);
  s.energy = 3;
  Object.assign(s, { vx: 30, vy: 0 });
  run(w, 0.05, [{ secondary: true }]);
  run(w, 0.7);
  return { home: w.arena.distance(s, from) < 10, vx: Math.round(s.vx), zones: w.zones.length, energy: s.energy };
}

test('Round trip: pressing again within three seconds teleports back to where it came from', () => {
  assert.deepEqual(
    both('fold_navigator', (cfg) => {
      const { home, vx, zones } = pressedAgain(cfg);
      return [home, vx, zones];
    }),
    [
      [false, 30, 0],
      [true, 30, 0],
    ],
  );
});

test('Round trip: the teleport back costs no energy', () => {
  assert.deepEqual(
    both('fold_navigator', (cfg) => pressedAgain(cfg).energy > 3),
    [true, true],
  );
});

/** The way back is open, and the key that took the ship there is still down after a second. */
function keyHeld() {
  const held = teleported();
  held.s.prev = { secondary: true };
  run(held.w, 1, [{ secondary: true }]);
  return held;
}

test('Round trip: a key that is still down does not take the way back', () => {
  const { w, s } = keyHeld();
  assert.equal(s.spool, null);
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back needs no energy', () => {
  const { w, s } = keyHeld();
  s.energy = 0;
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back closes after three seconds', () => {
  const late = teleported();
  run(late.w, 3.1);
  assert.equal(late.w.zones.length, 0);
  late.s.energy = 30;
  run(late.w, 0.05, [{ secondary: true }]);
  assert.deepEqual([!!late.s.spool, late.s.spool?.back], [true, undefined], 'by then it is a teleport of its own');
});

/** A Navigator that has taken its way back just before that closed. */
function backInTheNickOfTime() {
  const last = teleported();
  last.w.zones[0].t = 0.05;
  run(last.w, 0.03, [{ secondary: true }]);
  run(last.w, 0.7);
  return last;
}

test('Round trip: a way back begun in time gets there', () => {
  const { w, s, from } = backInTheNickOfTime();
  assert.ok(w.arena.distance(s, from) < 10);
});

test('Round trip: there is no way back from the way back', () => {
  const { w, s } = backInTheNickOfTime();
  s.energy = 30;
  run(w, 0.05, [{ secondary: true }]);
  assert.equal(s.spool?.back, undefined);
});

/** From now on there is a singularity of radius 40 beside this place, to whatever asks the world for its solid bodies. */
function singularityBeside(w: Fight, { x, y }: Point) {
  const well = { kind: 'well', x: x + 5, y, r: 40 } as unknown as ReturnType<typeof w.solidBodies>[number];
  w.solidBodies = () => [w.centralBody, { ...well }];
  return well;
}

test('Round trip: with a singularity on the way back by now, it comes out beside that', () => {
  const { w, s, from } = teleported();
  run(w, 0.05, [{ secondary: true }]);
  const well = singularityBeside(w, from);
  run(w, 0.58);
  assert.ok(w.arena.distance(s, well) >= 40 + s.r && w.arena.distance(s, well) < 40 + s.r + 40);
});

test('Round trip: a shutdown stops the drive on the way back', () => {
  const { w, s, from } = teleported();
  run(w, 0.05, [{ secondary: true }]);
  s.spool = null; // as a shutdown does
  run(w, 1);
  assert.ok(w.arena.distance(s, from) > 500);
});

test('Last word: the Effector sends every circling knife at the enemy at once, from out of their reach', () => {
  const [plain, word] = both('polite_disagreement', (aCfg) => {
    const { w, s, t, out } = knives(aCfg);
    run(w, 0.02, [{ secondary: true }]);
    const off = out.filter((p) => p.launched).length;
    run(w, 3);
    return [out.length, off, crewLost(t) > 0, s.alive];
  });
  assert.deepEqual(
    [plain, word],
    [
      [6, 0, false, true],
      [6, 6, true, true],
    ],
  );
});

test('Last word: the knives stay where they are if there is nobody to see', () => {
  const { w, t, out } = knives(signed('polite_disagreement'));
  t.cloak = 5;
  run(w, 0.02, [{ secondary: true }]);
  assert.equal(
    out.some((p) => p.launched),
    false,
  );
});

test('Last word: the knives go for a decoy', () => {
  const { w, s, t, out } = knives(signed('polite_disagreement'));
  decoyAt(w, t, { x: s.x, y: s.y + 700 }, 9);
  run(w, 0.02, [{ secondary: true }]);
  assert.ok(
    out.every((p) => p.launched && p.vy > 200),
    'up to the decoy',
  );
});

test('Long web: the web reaches twice as far', () => {
  const [plain, long] = both('stasis_warden', (cfg) => ability(cfg, 'secondary', 'channel').range);
  assert.equal(long, 2 * plain);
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

/** The speed of a Bloom's first missile and where it starts from the ship, with an enemy below it. */
function missileLeaves(aCfg: ReturnType<typeof signed>, them: Partial<Ship> = {}) {
  const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
  Object.assign(t, { x: s.x, y: s.y + 500, ...them });
  useAbility(w, s, 'primary');
  const [p] = w.projectiles;
  return [Math.round(p.vx), Math.round(p.vy), Math.round(p.x - s.x), Math.round(p.y - s.y)];
}

test('Seeker pods: the missiles leave toward the nearest enemy, whichever way the ship points', () => {
  assert.deepEqual(
    both('hex_bloom', (cfg) => missileLeaves(cfg)),
    [
      [320, 0, 36, 0],
      [0, 320, 0, 36],
    ],
  );
});

test('Seeker pods: the missiles leave ahead if there is no enemy to see', () => {
  assert.deepEqual(missileLeaves(signed('hex_bloom'), { cloak: 5 }), [320, 0, 36, 0]);
});

/** A Navigator that has just begun its way back. */
function onTheWayBack() {
  const at = teleported();
  run(at.w, 0.05, [{ secondary: true }]);
  return at;
}

test('the way back comes along in a snapshot', () => {
  const { w, s } = onTheWayBack();
  const other = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }).w;
  sendWorld(w, other);
  assert.deepEqual([other.zones[0].look, other.ships[0].spool?.back], ['wayBack', s.spool!.back]);
});

test('the way back counts in the fingerprint of the world', () => {
  const { w, s } = onTheWayBack();
  const hash = hashWorld(w);
  s.spool!.back = { x: 1, y: 2 };
  assert.notEqual(hashWorld(w), hash);
});

test('captives count in the fingerprint of the world', () => {
  const { w, d } = homeward(2),
    before = hashWorld(w);
  d.captives = 3;
  assert.notEqual(hashWorld(w), before);
});

test('every ship has a signature, one that fits it as the game ships it', () => {
  assert.deepEqual(
    ships.filter((s) => !s.signature).map((s) => s.id),
    [],
  );
});

/** A Navigator with its enemy far ahead. */
function enemyAhead() {
  const at = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless });
  at.t.x = 900;
  return at;
}

test('Round trip: a key held through the landing pays for no other teleport', () => {
  const { w, s } = enemyAhead();
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual([w.zones.length, s.spool, s.energy > 18], [1, null, true]);
});

test('Round trip: a key held through the landing of the way back pays for no trip back to the enemy', () => {
  const { w, s } = enemyAhead();
  run(w, 2, [{ secondary: true }]);
  run(w, 0.02);
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual(
    [w.zones.length, s.spool, Math.round(s.x), s.energy > 20],
    [0, null, 0, true],
    'home, and still there',
  );
});

/** A Navigator whose key goes down again in the very step that its teleport lands. */
function pressedAsItLands() {
  const { w, s } = enemyAhead();
  run(w, 0.02, [{ secondary: true }]);
  until(w, () => s.spool!.t <= w.dt);
  w.step([{ secondary: true }]);
  return { w, s };
}

test('Round trip: a press in the very step that it lands is no teleport of its own', () => {
  const { w, s } = pressedAsItLands();
  assert.deepEqual([w.zones.length, s.spool], [1, null]);
});

test('Round trip: there is one way back at most', () => {
  const { w, s } = pressedAsItLands();
  openWayBack(w, s, { x: 5, y: 5 }, ability(s.cfg, 'secondary', 'teleport'));
  assert.deepEqual(
    w.zones.filter((z) => z.alive).map((z) => z.x),
    [5],
  );
});

test('Round trip: the way back goes with the ship', () => {
  const { w, s } = teleported();
  destroy(w, s);
  run(w, 0.02);
  assert.equal(w.zones.length, 0);
});

/** A Navigator with the Mine layer that takes its way back in the middle of a salvo, and how many mines it had laid before. */
function backMidSalvo() {
  const { w, s } = teleported(withMineLayer(signed('fold_navigator')));
  const mines = () => w.projectiles.filter((p) => p.look === 'mine').length,
    laid = mines();
  s.salvo.primary = {
    ab: ability(byId('talon_interceptor'), 'primary', 'projectile'),
    left: 3,
    t: 9,
    mult: 1,
    size: 1,
    lifetime: 1,
  };
  w.zones[0].t = 0.05;
  run(w, 0.03, [{ secondary: true }]);
  return { w, s, newMines: () => mines() - laid };
}

test('Round trip: the way back ends a salvo', () => {
  assert.equal(backMidSalvo().s.salvo.primary, null);
});

test('Round trip: with the Mine layer the way back leaves a mine', () => {
  assert.equal(backMidSalvo().newMines(), 1);
});

test('Round trip: the way back is marked until the ship lands', () => {
  const { w } = backMidSalvo();
  run(w, 0.5);
  assert.equal(w.zones.length, 1);
});

/**
 * An Ark's charge set off by a Mine layer, in the same step as a crystal beside it bursts, with the near shot made a claw.
 */
function chargeInACrowdedStep() {
  const { w, s, t, near: claw } = besieged(withMineLayer(signed('ragnarok_ark')));
  Object.assign(claw, { tether: { range: 1 } });
  const crystal = Object.assign(shot(w, t, 'primary', { x: s.x + 100, y: s.y, vx: 0, vy: 0 }), {
    lifetime: 99,
    burst: { count: 4, speed: 1, damage: 1, radius: 3, lifetime: 5 },
  });
  w.turns = newTurns(w);
  useAbility(w, s, 'secondary');
  onceAllHaveActed(w, () => runOut(w, crystal)); // (its key is let go in the same step)
  settle(w.turns);
  w.turns = null;
  return { w, s, t, claw };
}

test('Flak charge: it leaves a claw alone', () => {
  assert.ok(chargeInACrowdedStep().claw.alive);
});

test('Flak charge: it takes what bursts in the same step', () => {
  const { w, s, t, claw } = chargeInACrowdedStep();
  const shards = w.projectiles.filter((p) => p.alive && p.owner === t && w.arena.distance(p, s) < 150 && p !== claw);
  assert.equal(shards.length, 0);
});

test('Flak charge: with the Mine layer it leaves a mine', () => {
  const { w, s } = chargeInACrowdedStep();
  assert.equal(w.projectiles.filter((p) => p.alive && p.owner === s && p.look === 'mine').length, 1);
});

test("Last word: only the ship's own knives go", () => {
  const { w, s, t, out } = knives(signed('polite_disagreement'), 2),
    theirs = Object.assign(
      spawnProjectile(w, t, { x: t.x, y: t.y, angle: t.angle, ab: ability(s.cfg, 'primary', 'projectile') }),
      { lifetime: 99 },
    );
  useAbility(w, s, 'secondary');
  assert.deepEqual([out.every((p) => p.launched), theirs.launched], [true, false]);
});

/**
 * A ship in this seat uses its ability as a Red Marlin, off to its right, launches a decoy, with a Wedge to its left:
 * which of its shots head left.
 */
function shotsAsADecoyLaunches(id: string, slot: 'primary' | 'secondary', seat: 0 | 2): boolean[] {
  const others = [byId('red_marlin'), byId('dominion_wedge')],
    cfgs = seat ? [...others, signed(id)] : [signed(id), ...others],
    w = new Fight(weightless, seated(cfgs, { sides: [0, 1, 2] }), { seed: 2 });
  const s = w.ships[seat],
    marlin = w.ships.find((x) => x.cfg.id === 'red_marlin')!,
    wedge = w.ships.find((x) => x.cfg.id === 'dominion_wedge')!;
  put(s, 0, 400, { angle: radians(0) });
  put(marlin, 700, 400);
  put(wedge, -550, 400);
  if (slot === 'secondary') {
    useAbility(w, s, 'primary');
    s.energy = 32;
  }
  const keys = new Map<Ship, Partial<Input>>([
    [marlin, { secondary: true }],
    [s, { [slot]: true }],
  ]);
  w.step(w.ships.map((x) => keys.get(x) ?? {}));
  assert.ok(w.drones.length, 'there is a decoy');
  return w.projectiles.filter((p) => p.owner === s).map((p) => p.vx < -100);
}

for (const [what, id, slot] of [
  ['missile', 'hex_bloom', 'primary'],
  ['knife', 'polite_disagreement', 'secondary'],
] as const)
  test(`a decoy launched in the same step draws no ${what}, whoever is player 1`, () => {
    assert.deepEqual([shotsAsADecoyLaunches(id, slot, 0), shotsAsADecoyLaunches(id, slot, 2)], [[true], [true]]);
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
