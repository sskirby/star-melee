// The molecular disruptor: its blast sets off what it destroys, and that sets off the next.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import {
  weightless,
  byId,
  duel,
  run,
  put,
  crewLost,
  eventsOf,
  stillShot,
  fieldAt,
  decoyAt,
  stillAsteroid,
} from '../arena.ts';
import { shotOf } from './projectile.set-up.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Projectile } from '../../../../src/sim/world/entities.ts';
import type { Slot } from '../../../../src/config/types.ts';
import { radians } from '../../../../src/maths/angles.ts';

test('a molecular disruptor sets off a chain reaction through the asteroids', () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  t.x = 1800;
  t.y = -600;
  const asteroids = [200, 330, 460, 590].map((x) => stillAsteroid(w, x, 400, 30));
  const far = stillAsteroid(w, 900, 400, 30);
  w.step([{ secondary: true }]);
  run(w, 1);
  assert.ok(
    asteroids.every((a) => !a.alive),
    'the whole line went up',
  );
  assert.ok(far.alive);
});

const disrupting = shotOf('formic_breaker', 'secondary').explode!;
const blasts = (w: Fight) => eventsOf(w, 'explosion').filter((e) => e.what === 'blast').length;

/** Makes the shot's time run out in the next step. */
const fuseRunningOut = (w: Fight, p: Projectile) => {
  p.age = p.lifetime - w.dt / 2;
};

/** Puts something of the enemy's, `t`, at a place. */
type Put = (w: Fight, t: Ship) => (at: Point) => void;
const shotAt =
  (id: string, slot: Slot): Put =>
  (w, t) =>
  (at) => {
    stillShot(w, t, at, shotOf(id, slot));
  };
const droneWith =
  (crew: number): Put =>
  (w, t) =>
  (at) => {
    decoyAt(w, t, at, crew);
  };
const pebble: Put = (w) => (at) => {
  w.spawnAsteroid({ ...at, vx: 0, vy: 0, r: 10 });
};
const missileShot = shotAt('talon_interceptor', 'secondary'),
  slug = shotAt('torch_corvette', 'secondary');

/** Sets a disruptor off at (0, 900), with these 65 apart in a line from there: only a chain of them reaches the ship at the end. */
function disrupt(...line: Put[]) {
  const { w, s, t } = duel('formic_breaker', 'dominion_wedge', { rules: weightless });
  Object.assign(w, { projectiles: [], drones: [], asteroids: [], events: [] });
  const bomb = stillShot(w, s, { x: 0, y: 900 }, ability(s.cfg, 'secondary', 'projectile'));
  fuseRunningOut(w, bomb);
  line.forEach((place, i) => place(w, t)({ x: (i + 1) * 65, y: 900 }));
  put(t, (line.length + 1) * 65 + t.r, 900);
  w.step([]);
  const sizes = eventsOf(w, 'explosion').flatMap((e) => (e.what === 'blast' ? [e.size] : []));
  return { lost: crewLost(t), sizes };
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
  'a small asteroid': pebble,
};
for (const [what, thing] of Object.entries(GOES_OFF)) {
  test(`${what} that a molecular disruptor destroys goes off with the same blast`, () => {
    assert.deepEqual(disrupt(thing), { lost: disrupting.damage, sizes: [disrupting.radius, disrupting.radius] });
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
for (const [name, thing] of Object.entries(STAYS)) {
  test(name, () => assert.deepEqual(disrupt(thing), { lost: 0, sizes: [disrupting.radius] }));
}

/** Three ships, each on its own side, the first two of them Formic Breakers whose disruptors are about to go off at (0, 900). */
function twoDisruptors(third: string) {
  const w = new Fight(weightless, ['formic_breaker', 'formic_breaker', third].map(byId), { seed: 2 });
  w.ships.forEach((s, i) => put(s, -900 + 300 * i, -900));
  for (const s of w.ships.slice(0, 2)) w.useAbility(s, 'secondary');
  for (const p of w.projectiles) fuseRunningOut(w, put(p, 0, 900));
  return w;
}
/** Puts both Formic Breakers out of reach of each other's shot, but not of what that sets off. */
const formicsBeside = (w: Fight) => {
  for (const s of w.ships.slice(0, 2)) put(s, 100 + w.ships[0].r, 900);
};
/** The crew each of the two Formic Breakers has lost. */
const formicsLost = (w: Fight) => w.ships.slice(0, 2).map(crewLost);

for (const [what, crew, lost] of [
  ["a ship that lives through a molecular disruptor's blast does not go off", 11, 0],
  ['a ship that a molecular disruptor destroys goes off too, and reaches the one behind it', 10, 10],
] as const) {
  test(what, () => {
    const w = twoDisruptors('dominion_wedge'),
      [, hit, behind] = w.ships;
    w.projectiles = w.projectiles.slice(0, 1);
    put(hit, 60, 900, { crew });
    put(behind, 110 + behind.r, 900);
    w.step([]);
    assert.deepEqual([hit.alive, crewLost(behind)], [lost === 0, lost]);
  });
}

for (const caught of ['missile', 'drone']) {
  test(`a ${caught} that two molecular disruptors catch in the same step goes off in the chain of both, whoever is first`, () => {
    const w = twoDisruptors('talon_interceptor'),
      owner = w.ships[2];
    if (caught === 'missile') stillShot(w, owner, { x: 50, y: 900 }, ability(owner.cfg, 'secondary', 'projectile'));
    else decoyAt(w, owner, { x: 50, y: 900 });
    formicsBeside(w);
    w.step([]);
    assert.equal(blasts(w), 4);
    assert.deepEqual(formicsLost(w), [10, 10]);
  });
}

test("a missile that a claw destroys in a molecular disruptor's blast goes off in its chain", () => {
  const w = twoDisruptors('scrap_krusha'),
    [, hit, krusha] = w.ships;
  w.projectiles = w.projectiles.slice(0, 1);
  w.projectiles[0].age = 0.1;
  put(hit, hit.r, 900);
  stillShot(w, hit, { x: -50, y: 900 }, shotOf('talon_interceptor', 'secondary'));
  stillShot(w, krusha, { x: -50, y: 900 }, ability(krusha.cfg, 'secondary', 'projectile'));
  w.collide();
  assert.equal(blasts(w), 3, 'the bomb, the missile and the claw, which the blast destroys');
});

test('a missile that a molecular disruptor hits head-on goes off as well', () => {
  const { w, s, t } = duel('formic_breaker', 'talon_interceptor', { rules: weightless });
  stillShot(w, s, { x: 0, y: 900 }, ability(s.cfg, 'secondary', 'projectile'));
  stillShot(w, t, { x: 8, y: 900 }, ability(t.cfg, 'secondary', 'projectile'));
  w.step([]);
  assert.equal(blasts(w), 2);
});

test('a ship that takes two molecular disruptors to destroy goes off in the chain of both, whoever is first', () => {
  const w = twoDisruptors('talon_interceptor'),
    third = w.ships[2];
  put(third, 60, 900, { crew: 15 });
  formicsBeside(w);
  w.step([]);
  assert.equal(third.alive, false);
  assert.deepEqual(formicsLost(w), [10, 10]);
});

/** A disruptor and a flak shell about to go off, and a missile where they meet, from three ships far off. */
function flakMeetsDisruptor(flakFirst: boolean) {
  const w = new Fight(weightless, ['formic_breaker', 'bastion_carrier', 'talon_interceptor'].map(byId), { seed: 2 });
  w.ships.forEach((s, i) => put(s, -900 + 300 * i, -900));
  const [formic, bastion, talon] = w.ships;
  const about = (owner: Ship, slot: Slot, at: Point) =>
    fuseRunningOut(w, stillShot(w, owner, at, ability(owner.cfg, slot, 'projectile')));
  const flak = () => about(bastion, 'primary', { x: 10, y: 890 });
  if (flakFirst) flak();
  about(formic, 'secondary', { x: 0, y: 850 });
  if (!flakFirst) flak();
  stillShot(w, talon, { x: 0, y: 900 }, ability(talon.cfg, 'secondary', 'projectile'));
  return w;
}

test('a missile that flak shoots down in the step in which a disruptor reaches it goes off, whichever is first', () => {
  for (const flakFirst of [true, false]) {
    const w = flakMeetsDisruptor(flakFirst);
    w.step([]);
    assert.equal(blasts(w), 2, `flak first: ${flakFirst}`);
  }
});

test('two disruptors that a flak cloud shreds both go off', () => {
  const w = twoDisruptors('bastion_carrier');
  for (const p of w.projectiles) p.age = 0; // no fuse runs out: only the cloud sets them off
  fieldAt(w, w.ships[2], { x: 0, y: 900 }, 'flak', { damage: 1, shredsProjectiles: true, t: 1, duration: 1 });
  w.step([]);
  assert.equal(blasts(w), 2);
});

test('a molecular disruptor shot down beside a ship destroys it before the teleport it makes after its own shot', () => {
  const w = new Fight(weightless, ['formic_breaker', 'nova_ascendant', 'umbral_weaver'].map(byId), { seed: 2 });
  const [formic, nova, weaver] = w.ships;
  put(formic, 150, 900);
  put(nova, -20, 1130);
  put(weaver, 0, 900, { crew: 10 });
  stillShot(w, formic, { x: 0, y: 965 }, ability(formic.cfg, 'secondary', 'projectile'));
  w.step([{}, { primary: true }, { primary: true, secondary: true }]);
  assert.equal(weaver.alive, false);
});

test('a ship at the end of a long chain reaction is gone before the dive it makes after its own shot', () => {
  const w = new Fight(
    weightless,
    ['formic_breaker', 'nova_ascendant', 'teardrop_probe', 'talon_interceptor'].map(byId),
    { seed: 2 },
  );
  const [formic, nova, probe, talon] = w.ships;
  put(formic, -1500, 900);
  put(nova, -20, 800);
  put(probe, 0, 1240, { crew: 5 });
  put(talon, 100, 1240);
  for (const s of w.ships) s.angle = radians(0);
  const rest = (owner: Ship, y: number) =>
    stillShot(w, owner, { x: 0, y }, ability(owner.cfg, 'secondary', 'projectile'));
  rest(formic, 965);
  for (const y of [1030, 1095, 1160]) rest(talon, y);
  w.step([{}, { primary: true }, { primary: true, secondary: true }]);
  assert.equal(probe.alive, false);
  assert.equal(eventsOf(w, 'teleport').length, 0);
});
