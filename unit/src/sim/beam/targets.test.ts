// Point-defense lasers: they aim themselves at enemy shots, asteroids and ships in range, every one at once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import { weightless, byId, duel, run, withAbility, put, crewLost, stillShot, stillAsteroid } from '../arena.ts';
import { mirageField, shotOf } from '../projectile/projectile.set-up.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Asteroid, Projectile } from '../../../../src/sim/world/entities.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ability } from '../../../../src/config/types.ts';
import { radians } from '../../../../src/maths/angles.ts';

/** Steps, holding the lasers' key whenever the shot is in their range, until it is gone or the time is up. */
function fireOnceInRange(w: Fight, s: Ship, shot: Projectile, seconds: number) {
  const { range } = ability(s.cfg, 'primary', 'beam');
  for (let i = 0; i < seconds / w.dt && shot.alive; i++) w.step([{ primary: w.arena.distance(s, shot) < range }]);
}

test('point-defense lasers shoot down an incoming missile before the ship', () => {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor');
  t.x = 500;
  t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // facing away: the lasers aim themselves
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  fireOnceInRange(w, s, torp, 2);
  assert.equal(torp.alive, false);
  assert.equal(crewLost(s), 0);
});

/** A Nova Ascendant and, at these places around it, enemy bolts that hang still. */
function underFire(places: Point[], lasers: Partial<Ability> = {}) {
  const { w, s, t } = duel('nova_ascendant', 'talon_interceptor', {
    aCfg: withAbility('nova_ascendant', 'primary', lasers),
    rules: weightless,
  });
  put(t, s.x - 1000, s.y);
  for (const { x, y } of places) stillShot(w, t, { x: s.x + x, y: s.y + y }, shotOf('talon_interceptor'));
  const bolts = [...w.projectiles];
  run(w, w.dt); // (a shot can't be hit in the step it was fired)
  w.drainEvents();
  const energy = s.energy;
  /** Presses the lasers' key for a step, and says how many fired. */
  const fire = () => {
    w.step([{ primary: true }]);
    return w.drainEvents().filter((e) => e.type === 'beam').length;
  };
  return { w, s, t, bolts, fire, spent: () => energy - s.energy };
}
const cost = ability(byId('nova_ascendant'), 'primary', 'beam').energyCost;
const standing = (bolts: Projectile[]) => bolts.map((b) => b.alive);

test('point-defense lasers shoot down every shot in range at once, one behind another too, for the price of one', () => {
  const { bolts, fire, spent } = underFire([
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 0, y: -150 },
    { x: -120, y: 120 },
    { x: 600, y: 0 },
  ]);
  assert.equal(fire(), 4);
  assert.deepEqual(standing(bolts), [false, false, false, false, true], 'the last is out of range');
  near(spent(), cost, 0.1, 'energy');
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
  assert.deepEqual(standing(bolts), [true, false]);
});

test('a point-defense laser is stopped by a ship in front of the shot it is for', () => {
  const { s, t, bolts, fire } = underFire([
    { x: 250, y: 0 },
    { x: 0, y: -150 },
  ]);
  put(t, s.x + 150, s.y);
  assert.equal(fire(), 2);
  assert.deepEqual(standing(bolts), [true, false]);
  assert.equal(crewLost(t), 1);
});

test('point-defense lasers hurt a ship in front of many shots only once a press', () => {
  const { s, t, fire } = underFire([200, 220, 240, 260, 280].map((x) => ({ x, y: 0 })));
  put(t, s.x + 120, s.y);
  assert.equal(fire(), 5);
  assert.equal(crewLost(t), 1);
});

test('a ship that dodges one point-defense laser is passed by the others of that press too', () => {
  const { s, t, bolts, fire } = underFire([200, 220, 240].map((x) => ({ x, y: 0 })));
  put(t, s.x + 120, s.y);
  mirageField(t, 1, 5);
  assert.equal(fire(), 3);
  assert.equal(crewLost(t), 0);
  assert.deepEqual(standing(bolts), [false, false, false]);
});

test('with no shots in range, point defense fires one laser, at a ship', () => {
  const { s, t, fire, spent } = underFire([]);
  assert.equal(fire(), 0);
  assert.ok(spent() <= 0, 'nothing in range costs nothing');
  put(t, s.x + 200, s.y);
  assert.equal(fire(), 1);
  assert.equal(crewLost(t), 1);
});

/** Asteroids at rest at these places from the ship, each given as x, y and a radius (12 if left out). */
const asteroidsAt = (w: Fight, s: Ship, places: number[][]) =>
  places.map(([x, y, r = 12]) => stillAsteroid(w, s.x + x, s.y + y, r));

/** Point defense among two asteroids in range and one beyond it, with a shot, a ship or nothing else there. */
function amongAsteroids(enemy: 'shot' | 'ship' | 'nothing') {
  const one = underFire(enemy === 'shot' ? [{ x: 0, y: -150 }] : []),
    { w, s, t, fire } = one;
  if (enemy === 'ship') put(t, s.x, s.y - 200);
  const asteroids = asteroidsAt(w, s, [
    [150, 0],
    [0, 200],
    [600, 0],
  ]);
  return { ...one, asteroids, lasers: fire() };
}
const BESIDES = [
  ['shot', 'a shot', 3],
  ['ship', 'a ship', 3],
  ['nothing', 'nothing else', 2],
] as const;
for (const [enemy, what, count] of BESIDES) {
  test(`point-defense lasers fire at every asteroid in range, with ${what} there`, () => {
    const { t, asteroids, lasers } = amongAsteroids(enemy);
    assert.equal(lasers, count);
    assert.deepEqual(
      asteroids.map((a) => a.alive),
      [false, false, true],
    );
    assert.equal(crewLost(t), enemy === 'ship' ? 1 : 0);
  });
}

test('point-defense lasers that fire at asteroids still shoot down a shot', () => {
  assert.deepEqual(standing(amongAsteroids('shot').bolts), [false]);
});

test('all the point-defense lasers of one press cost the price of one', () => {
  for (const [enemy] of BESIDES) near(amongAsteroids(enemy).spent(), cost, 0.1, `${enemy}: energy`);
});

test('a big asteroid takes several presses of point defense, however many lasers it stops', () => {
  const { w, s, fire } = underFire([{ x: 250, y: 0 }]),
    [big] = asteroidsAt(w, s, [[150, 0, 34]]);
  assert.equal(fire(), 2);
  assert.equal(big.hp, big.maxHp - 1);
});

test('point-defense lasers without the setting for it fire at no asteroid', () => {
  const plain = underFire([], { everyAsteroid: false });
  asteroidsAt(plain.w, plain.s, [[150, 0]]);
  assert.equal(plain.fire(), 0);
});

test("point-defense lasers don't fire at an asteroid that nothing can hit yet", () => {
  const { w, s, fire, spent } = underFire([]),
    [asteroid] = asteroidsAt(w, s, [[150, 0]]);
  asteroid.presence = 0.1;
  assert.equal(fire(), 0);
  assert.ok(spent() <= 0);
});

test("point-defense lasers don't take an asteroid whose middle the central body hides", () => {
  const { w, s } = underFire([]),
    body = w.centralBody;
  const [asteroid] = asteroidsAt(w, s, [[150, 0]]);
  /** The asteroids that lasers of a long range would take. */
  const asteroids = () =>
    w.autoTargets(s, { ...ability(s.cfg, 'primary', 'beam'), range: 1000 }).filter((t) => t.kind === 'asteroid');
  w.arena.place(s, body.x - body.r - s.r - 10, body.y);
  w.arena.place(asteroid, body.x + body.r + 13, body.y);
  assert.deepEqual(asteroids(), []);
  // One that shows past its edge, but whose middle, where the laser goes, does not.
  w.arena.place(asteroid, body.x, body.y + body.r + 5);
  w.arena.place(s, body.x - body.r - s.r - 60, body.y);
  assert.deepEqual(asteroids(), []);
  w.arena.place(asteroid, s.x - 150, s.y);
  assert.deepEqual(asteroids(), [asteroid]);
});

for (const [what, mine] of [
  ['leave alone an asteroid on a claw of their own side', true],
  ["fire at an asteroid on an enemy's claw", false],
] as const) {
  test(`point-defense lasers ${what}`, () => {
    const { w, s, t } = underFire([]);
    const [asteroid] = asteroidsAt(w, s, [[150, 0]]);
    asteroid.carried = { side: (mine ? s : t).side } as Asteroid['carried'];
    assert.deepEqual(w.autoTargets(s, ability(s.cfg, 'primary', 'beam')), mine ? [] : [asteroid]);
  });
}
