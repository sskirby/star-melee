// The claw on a chain (src/sim/claw/claw.ts): out and back, and what it brings home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  duel,
  run,
  still,
  weightless,
  withAbility,
  seated,
  byId,
  until,
  put,
  crewLost,
  eventsOf,
  useAgain,
  destroy,
  stillShot,
  wallAt,
  sendWorld,
  stillAsteroid,
} from '../arena.ts';
import { ability, near } from '../../../support/helpers.ts';
import { courseOf, speedOf } from '../../../../src/sim/space/motion.ts';
import { degrees, FULL_TURN, normAngle, radians, toRadians } from '../../../../src/maths/angles.ts';
import { burstFlak } from '../../../../src/sim/projectile/payloads.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { clawsCatch } from '../../../../src/sim/claw/catching.ts';
import { orbitVelocity } from '../../../../src/sim/world/bodies.ts';
import { spawnPowerUp } from '../../../../src/sim/hazards/power-up.ts';
import { isPowered } from '../../../../src/sim/abilities/use.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Projectile } from '../../../../src/sim/world/entities.ts';
import { thrown } from './claw.set-up.ts';
import { OURS, sideNumber, THEIRS } from '../../../../src/sim/world/sides.ts';

const asteroidAhead = (w: Fight, s: Ship, x: number, y = 0, r = 14) => stillAsteroid(w, s.x + x, s.y + y, r);

/** What a kind of power-up gives, named by the field of its config. */
type Gift = 'crewShare' | 'shieldSeconds';
const kindGiving = (gift: Gift) => weightless.powerUps.kinds.find((k) => k[gift])!;
/** A power-up that gives crew, or a shield, somewhere in the arena. */
const powerUp = (w: Fight, gift: Gift = 'crewShare') => spawnPowerUp(w, kindGiving(gift))!;

/** Puts a ship in the way of the claw as soon as that has caught something, until it has hold of the ship too. */
function hook({ w, s, t, claw }: ReturnType<typeof thrown>): void {
  until(w, () => claw.returning);
  Object.assign(t, { x: claw.x + 20, y: claw.y });
  until(w, () => s.tether?.target === t, 0.1);
}

/** A seeker torpedo of `owner`'s, hanging still. */
function missileAt(w: Fight, owner: Ship, x: number, y: number) {
  const ab = ability(byId('talon_interceptor'), 'secondary', 'projectile');
  return spawnProjectile(w, owner, {
    x,
    y,
    angle: radians(0),
    speed: 0,
    ab: { ...ab, homing: undefined, lifetime: 60 },
    ability: ab,
  });
}
/** The drones that a ship lets go when it has, for the moment, another's secondary. */
function launched(w: Fight, t: Ship, id: string) {
  const { cfg } = t;
  t.cfg = { ...cfg, secondary: byId(id).secondary };
  t.crew = 30;
  assert.ok(useAgain(w, t, 'secondary', 99));
  t.cfg = cfg;
  return w.drones;
}

test('a claw that meets nothing goes out, comes home and can be thrown again only then', () => {
  const { w, s, claw } = thrown();
  let far = 0;
  until(w, () => {
    far = Math.max(far, w.arena.distance(s, claw));
    return claw.returning;
  });
  s.energy = 99;
  assert.equal(w.useAbility(s, 'secondary'), false, 'one claw, and it is out');
  until(w, () => !claw.alive);
  const { speed, lifetime } = ability(s.cfg, 'secondary', 'projectile');
  near(far - s.r, speed * lifetime, 20, 'how far it went');
  assert.ok(w.useAbility(s, 'secondary'));
});

test('a claw finds its ship again however fast that flies away', () => {
  const { w, s, claw } = thrown();
  s.vx = -900;
  until(w, () => claw.returning);
  const away = w.arena.distance(s, claw),
    began = w.time;
  until(w, () => !claw.alive);
  const { returnSpeed } = ability(s.cfg, 'secondary', 'projectile').tether!;
  assert.ok(
    w.time - began < away / returnSpeed! + 0.1,
    `${away} in ${w.time - began} s: it closes in as fast as on a ship at rest`,
  );
  assert.ok(s.alive);
});

/** A claw that has just taken hold of a big asteroid ahead, with another asteroid beside its way. */
function caught() {
  const one = thrown(),
    { w, s } = one;
  const asteroids = [asteroidAhead(w, s, 300, 12, 30)],
    beside = asteroidAhead(w, s, 220, 60);
  until(w, () => !!asteroids[0].carried);
  return { ...one, asteroids, beside };
}
/** The claw home with that and a second asteroid it met on the way, as it starts to whirl them. */
function whirling() {
  const one = caught(),
    { w, s, claw, asteroids } = one;
  asteroids.push(asteroidAhead(w, s, 150));
  until(w, () => !!claw.whirl);
  return one;
}
/** Steps through the spins, doing `each` at every step: how far round the claw went. */
function spins({ w, s, claw }: ReturnType<typeof whirling>, each = () => {}): number {
  let round = 0,
    at = w.arena.bearing(s, claw);
  until(w, () => {
    const now = w.arena.bearing(s, claw);
    round += normAngle(now - at);
    at = now;
    each();
    return !claw.whirl;
  });
  return round;
}
const tetherOf = (s: Ship) => ability(s.cfg, 'secondary', 'projectile').tether!;
/** How fast the claw goes round its ship, a second. */
const spinRate = (s: Ship) => toRadians(tetherOf(s).spin!.degPerSecond);
/** The same with the spins done, and then the claw all the way in, with little energy left to begin with. */
function crushed() {
  const one = whirling(),
    { w, s, claw } = one;
  spins(one);
  s.energy = 5;
  until(w, () => !claw.alive);
  return one;
}

test('a claw turns back as soon as it has an asteroid', () => {
  const { w, s, claw } = caught();
  assert.ok(claw.returning);
  const from = w.arena.distance(s, claw);
  asteroidAhead(w, s, 150);
  w.step([{}]);
  assert.ok(w.arena.distance(s, claw) < from);
});

test('a claw takes along what it meets on the way home, and not what is beside its way', () => {
  const { claw, asteroids, beside } = whirling();
  assert.deepEqual(
    asteroids.map((a) => a.carried?.by),
    [claw.id, claw.id],
  );
  assert.equal(beside.carried, undefined);
});

test('a claw whirls its asteroids three times round the ship', () => {
  const one = whirling(),
    { turns } = tetherOf(one.s).spin!;
  assert.equal(turns, 3);
  const round = spins(one);
  near(round, turns * FULL_TURN, 0.2, 'how far round');
});

/** Spins the claw's asteroids, doing `check` for each of them at every step once the first half second is over. */
function whileSpinning(one: ReturnType<typeof whirling>, check: (asteroid: (typeof one.asteroids)[number]) => void) {
  const { w, claw, asteroids } = one,
    began = w.time;
  spins(one, () => {
    if (claw.whirl && w.time > began + 0.5) for (const a of asteroids) check(a);
  });
}

test('whirling asteroids stay clear of the hull', () => {
  const one = whirling(),
    { w, s } = one;
  whileSpinning(one, (a) => assert.ok(!w.arena.touching(a, s)));
});

test("whirling asteroids go round at the claw's own pace", () => {
  const one = whirling(),
    { w, s } = one;
  whileSpinning(one, (a) => near(speedOf(a) / w.arena.distance(a, s), spinRate(s), 1e-6, 'its pace'));
});

test('whirled asteroids last until the spins are done', () => {
  const one = whirling();
  spins(one);
  assert.ok(one.asteroids.every((a) => a.alive));
});

test('a claw crushes its asteroids at the hull for energy', () => {
  const { s } = crushed(),
    { crushEnergy } = tetherOf(s);
  assert.ok(s.energy >= 5 + 2 * crushEnergy! && s.energy < 6.5 + 2 * crushEnergy!, `${s.energy}`);
});

test('the asteroids that a claw crushes leave no pieces', () => {
  const { w, asteroids, beside } = crushed();
  assert.deepEqual(
    [...asteroids, beside].map((a) => a.alive),
    [false, false, true],
  );
  assert.deepEqual(w.asteroids, [beside]);
});

test('crushing asteroids costs a ship no crew and does not move it', () => {
  const { s } = crushed();
  assert.equal(crewLost(s), 0);
  assert.deepEqual([s.vx, s.vy], [0, 0]);
});

test('a claw catches things on the way back too', () => {
  const { w, s, t, claw } = thrown();
  until(w, () => claw.returning);
  const asteroid = asteroidAhead(w, s, 250);
  until(w, () => !!asteroid.carried);
  Object.assign(t, { x: s.x + 150, y: s.y });
  until(w, () => s.tether?.target === t);
  until(w, () => !claw.alive);
  assert.deepEqual([asteroid.alive, s.tether], [false, null]);
});

const LEGS = {
  out: 'on its way out',
  home: 'on its way home',
  round: 'on its way round the ship',
  in: 'on its way in to the hull',
};
const legs = Object.keys(LEGS) as (keyof typeof LEGS)[];

/** A Crusher's claw brought to this leg of its way. */
function onLeg(leg: keyof typeof LEGS) {
  const fight = thrown('talon_interceptor'),
    { w, s, claw } = fight;
  if (leg === 'round' || leg === 'in') {
    asteroidAhead(w, s, 150);
    until(w, () => !!claw.whirl);
  }
  if (leg === 'home') claw.returning = true;
  if (leg === 'in') {
    until(w, () => !claw.whirl);
    assert.ok(claw.alive && claw.spun);
  }
  return fight;
}

/** A claw on this leg of its way, with enemy shots and drones, its own ship's mine and a drone latched onto that ship all where it is, and what then touches. */
function touches(leg: keyof typeof LEGS) {
  const { w, s, t, claw } = onLeg(leg);
  const shot = (owner: Ship, id: string, slot: 'primary' | 'secondary') =>
    stillShot(w, owner, claw, ability(byId(id), slot, 'projectile'));
  const missile = shot(t, 'talon_interceptor', 'secondary'),
    mine = shot(t, 'mine_layer', 'secondary'),
    bolt = shot(t, 'talon_interceptor', 'primary');
  const shell = shot(t, 'basilica_dreadnought', 'primary'),
    bomb = shot(t, 'nova_ascendant', 'secondary'),
    knife = shot(t, 'polite_disagreement', 'primary');
  const ours = shot(s, 'mine_layer', 'secondary');
  const [drone, latched] = launched(w, t, 'bastion_carrier');
  for (const d of [drone, latched]) Object.assign(d, { x: claw.x, y: claw.y });
  Object.assign(latched, { attached: s, offX: 0, offY: 0 });
  const before = [s.energy, s.crew, t.crew];
  w.drainEvents();
  w.collide();
  return {
    w,
    s,
    t,
    claw,
    shot,
    sparks: eventsOf(w, 'impact').filter((e) => e.by?.look === 'claw').length,
    theirs: [missile, mine, bolt, shell, bomb, knife, drone],
    spared: [ours, latched],
    before,
  };
}

for (const leg of legs) {
  test(`a claw destroys every enemy shot and drone it touches ${LEGS[leg]}`, () => {
    const { sparks, theirs } = touches(leg);
    assert.equal(sparks, 6, 'each shot is seen and heard to go');
    assert.deepEqual(
      theirs.map((e) => e.alive),
      Array(7).fill(false),
    );
  });

  test(`a claw ${LEGS[leg]} spares its own ship's mine, and a drone latched onto that ship`, () => {
    assert.deepEqual(
      touches(leg).spared.map((e) => e.alive),
      [true, true],
    );
  });

  test(`a claw ${LEGS[leg]} flies on empty, its way not held up by what it destroys`, () => {
    const { claw } = touches(leg);
    assert.deepEqual([claw.alive, claw.returning, !!claw.whirl], [true, leg !== 'out', leg === 'round']);
  });

  test(`destroying what it touches ${LEGS[leg]} gives a claw no energy, hurts nobody and sets no bomb off`, () => {
    const { s, t, before } = touches(leg);
    assert.deepEqual([s.energy, s.crew, t.crew], before);
  });

  test(`two claws pass each other, one of them ${LEGS[leg]}`, () => {
    const { w, t, claw, shot } = touches(leg);
    const theirClaw = shot(t, 'scrap_crusher', 'secondary');
    w.collide();
    assert.deepEqual([claw.alive, theirClaw.alive], [true, true]);
  });
}

/** A Crusher that has just thrown its claw, beside a Bastion Carrier of the enemy's and a Talon of its own side. */
function claimedSides() {
  const w = new Fight(
      weightless,
      seated(['scrap_crusher', 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [OURS, THEIRS, OURS] }),
      { seed: 2 },
    ),
    [s, t, partner] = w.ships;
  put(s, 0, 900);
  Object.assign(t, { x: -900, y: -900 });
  Object.assign(partner, { x: 900, y: -900 });
  assert.ok(w.useAbility(s, 'secondary'));
  const [claw] = w.projectiles;
  return { w, s, t, partner, claw };
}
/** A drone and a missile of this ship's, both where the claw is. */
function droneAndMissileOn(w: Fight, owner: Ship, claw: Point) {
  const from = w.drones.length,
    drone = launched(w, owner, 'bastion_carrier')[from];
  return [Object.assign(drone, { x: claw.x, y: claw.y }), missileAt(w, owner, claw.x, claw.y)];
}

test('a claw leaves alone what belongs to its own side', () => {
  const { w, s, t, partner, claw } = claimedSides();
  const owned = [s, partner, t].map((o) => droneAndMissileOn(w, o, claw));
  // (Only the claw: the shots would meet each other.)
  clawsCatch(w, w.ships);
  assert.deepEqual(
    owned.map((pair) => pair.map((e) => e.alive)),
    [
      [true, true],
      [true, true],
      [false, false],
    ],
  );
});

test('a missile in the way does not save an asteroid behind it from the claw', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const missile = missileAt(w, t, s.x + 200, s.y),
    asteroid = asteroidAhead(w, s, 350);
  until(w, () => !missile.alive, 1);
  assert.equal(claw.returning, false);
  until(w, () => asteroid.carried?.by === claw.id, 1);
});

test('a missile in the way does not save a ship behind it from the claw', () => {
  const { w, s, t, claw } = thrown('zealot_lantern');
  const missile = missileAt(w, t, s.x + 200, s.y);
  Object.assign(t, { x: s.x + 350, y: s.y });
  until(w, () => !missile.alive, 1);
  assert.equal(claw.returning, false);
  until(w, () => claw.grip === t, 1);
});

test("a claw brings home a power-up, which is then the ship's", () => {
  const { w, s, claw } = thrown();
  const p = put(powerUp(w), s.x + 300, s.y, { presence: 1 });
  s.crew = 10;
  let whirled = false;
  w.drainEvents();
  until(w, () => !!p.carried);
  until(w, () => {
    whirled ||= !!claw.whirl;
    return !claw.alive;
  });
  assert.deepEqual([eventsOf(w, 'impact').length, whirled], [0, false], 'nothing struck, and nothing to whirl');
  assert.equal(p.alive, false);
  assert.ok(s.crew > 10);
});

test("a power-up on the chain is nobody else's, does not run out, and is given once", () => {
  const d = thrown('zealot_lantern'),
    { w, s, claw } = d;
  const p = put(powerUp(w), s.x + 200, s.y, { presence: 1, t: 0.6 });
  s.crew = 20;
  w.drainEvents();
  hook(d);
  assert.equal(p.carried?.by, claw.id);
  until(w, () => !claw.alive, 10);
  run(w, 0.5);
  const taken = eventsOf(w, 'powerUp').filter((e) => e.phase === 'taken');
  assert.deepEqual(
    taken.map((e) => e.id),
    [s.id],
  );
});

/** Shoots the ship down, and steps until its claw has noticed. */
function lose(w: Fight, s: Ship) {
  destroy(w, s);
  w.step([{}]);
  w.step([{}]);
}

test('a power-up on a claw that is lost circles on, and does not fly off as fast as the claw', () => {
  const { w, s, claw } = thrown('red_marlin', still);
  const p = put(powerUp(w), s.x + 200, s.y, { presence: 1 });
  until(w, () => !!p.carried);
  lose(w, s);
  assert.deepEqual([claw.alive, p.alive, p.carried], [false, true, undefined]);
  const orbit = orbitVelocity(w, p);
  assert.ok(speedOf(orbit) > 0 && Math.hypot(p.vx - orbit.vx, p.vy - orbit.vy) < 5, `${p.vx}, ${p.vy}`);
});

/** An armed mine of `owner`'s, hanging just below `s`. */
function mineBeside(w: Fight, owner: Ship, s: Ship): Projectile {
  const ab = ability(byId('mine_layer'), 'secondary', 'projectile');
  const mine = spawnProjectile(w, owner, {
    x: s.x,
    y: s.y - 60,
    angle: radians(0),
    speed: 0,
    ab: { ...ab, drift: undefined },
    ability: ab,
  });
  mine.age = 5;
  return mine;
}

/** A claw about to give its ship, with this much crew, the power-up it has brought home, as a mine goes off beside the ship: after the step. */
function mineAsItArrives(crew: number, mineFirst: boolean, gift: Gift) {
  const { w, s, t, claw } = thrown('mine_layer');
  const p = put(powerUp(w, gift), s.x + 300, s.y, { presence: 1 });
  until(w, () => !!p.carried);
  s.crew = crew;
  const { radius } = tetherOf(s).spin!;
  until(w, () => w.arena.distance(s, claw) <= radius); // the next step gives it
  assert.ok(p.alive);
  const mine = mineBeside(w, t, s);
  if (mineFirst) w.projectiles.reverse();
  w.step([{}]);
  return { s, p, mine, what: kindGiving(gift) };
}
for (const [crew, left] of [
  [4, 0],
  [20, 14],
]) {
  for (const mineFirst of [true, false]) {
    for (const kind of ['crewShare', 'shieldSeconds'] as const) {
      const gift = kind === 'crewShare' ? 'crew' : 'a shield';
      test(`a mine hits before a claw hands over ${gift}: ${crew} crew, mine launched ${mineFirst ? 'first' : 'second'}`, () => {
        const { s, p, mine, what } = mineAsItArrives(crew, mineFirst, kind);
        const has = left && kind === 'crewShare' ? left + Math.round(s.cfg.crew * what.crewShare!) : left;
        // A lost ship gets nothing: the power-up stays.
        assert.deepEqual([mine.alive, s.alive, p.alive, s.crew], [false, left > 0, left === 0, has]);
      });
    }
  }
}

test('a claw with an asteroid and a power-up gives its ship the power-up at once, and then whirls the asteroid', () => {
  const { w, s, claw } = thrown(),
    asteroid = asteroidAhead(w, s, 300);
  until(w, () => !!asteroid.carried);
  const p = put(powerUp(w), s.x + 180, s.y, { presence: 1 });
  until(w, () => !!p.carried);
  until(w, () => !!claw.whirl);
  assert.deepEqual([p.alive, asteroid.carried?.by], [false, claw.id]);
});

/** A claw that has had an enemy on its hook for a moment, and had an asteroid in it already. */
function hooked() {
  const d = thrown('zealot_lantern'),
    asteroid = asteroidAhead(d.w, d.s, 250);
  hook(d);
  run(d.w, 0.3);
  return { ...d, asteroid };
}
/** The claw then all the way home. */
function home() {
  const d = hooked();
  until(d.w, () => !d.claw.alive);
  return d;
}

test('a claw holds a ship by the hull, on the near side', () => {
  const { w, t, claw } = hooked();
  assert.equal(claw.grip, t);
  near(w.arena.distance(claw, t), t.r, 1, 'from its middle');
  assert.ok(claw.x < t.x);
});

test('a claw that catches a ship keeps what it already carries', () => {
  const { claw, asteroid } = hooked();
  assert.deepEqual([asteroid.alive, asteroid.carried?.by], [true, claw.id]);
});

test('a claw lets go of a ship when its time is up, and then goes home', () => {
  const { w, s, claw } = hooked();
  until(w, () => !s.tether, 5);
  assert.ok(claw.alive);
  until(w, () => !claw.alive);
});

test('a claw does not catch the same ship again on its way home', () => assert.equal(home().s.tether, null));

test('what a claw carried while it held a ship is crushed when it gets home', () =>
  assert.equal(home().asteroid.alive, false));

test('a claw that is lost lets go of what it carries', () => {
  const { w, s, claw } = thrown();
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!asteroid.carried);
  lose(w, s);
  assert.deepEqual([claw.alive, asteroid.alive, asteroid.carried], [false, true, undefined]);
  assert.ok(asteroid.vx > 100, 'it flies on');
});

test('a claw that a light wall destroys lets go of its asteroid', () => {
  const { w, s, t, claw } = thrown();
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!asteroid.carried);
  wallAt(w, t, claw);
  run(w, 0.05);
  assert.deepEqual([claw.alive, asteroid.carried], [false, undefined]);
});

test('a claw turns back at the central body', () => {
  const { w, s } = duel('scrap_crusher', 'red_marlin', { rules: weightless });
  Object.assign(s, { x: -(w.centralBody.r + 200), y: 0 });
  w.step([{ secondary: true }]);
  const [claw] = w.projectiles;
  until(w, () => claw.returning, 0.5);
  until(w, () => !claw.alive);
});

test("a subverter cannot turn a claw round: it is on its ship's chain", () => {
  const { w, s, t, claw } = thrown('polite_disagreement');
  Object.assign(t, { x: s.x + 200, y: s.y + 100, energy: 99 });
  assert.ok(w.useAbility(t, 'secondary'));
  run(w, 0.1);
  assert.equal(claw.owner, s);
});

/** Flak bursts all over the claw, from a shell of `owner`'s like this shot. */
function flakOver(w: Fight, claw: Point, shot: Projectile, owner: Ship) {
  burstFlak(w, {
    ...shot,
    id: 0,
    owner,
    x: claw.x,
    y: claw.y,
    mult: 1,
    flak: { radius: 300, damage: 0, duration: 0.2 },
  });
}

test('nothing touches a claw that holds a ship, and it destroys nothing', () => {
  const d = thrown('zealot_lantern'),
    { w, s, t, claw } = d;
  hook(d);
  const missile = missileAt(w, t, claw.x, claw.y);
  w.collide();
  assert.ok(missile.alive);
  for (const owner of [s, t]) flakOver(w, claw, missile, owner); // from both sides
  run(w, 0.1);
  assert.deepEqual([claw.alive, claw.grip], [true, t]);
});

/** An asteroid that was whirling round a ship, just let go with the key, with where it was heading and the ship's energy before that. */
function flung() {
  const one = thrown('zealot_lantern'),
    { w, s, claw } = one;
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!claw.whirl);
  run(w, 0.7);
  assert.ok(asteroid.carried);
  const energy = s.energy,
    id = asteroid.id,
    was = courseOf(asteroid);
  w.step([{ secondary: true }]);
  return { ...one, asteroid, energy, id, was };
}

test('pressing the key again during the spins lets the asteroids go', () =>
  assert.equal(flung().asteroid.carried, undefined));

test('asteroids let go by a claw fly off along the circle, as fast as anything may go', () => {
  const { w, asteroid, was } = flung(),
    top = w.game.physics.absoluteMaxSpeed;
  assert.ok(Math.abs(normAngle(courseOf(asteroid) - was)) < toRadians(degrees(15)));
  near(speedOf(asteroid), top, 20, 'its speed');
});

test("letting a claw's asteroids go is free", () => {
  const { s, energy } = flung();
  assert.ok(s.energy >= energy, `${s.energy} of ${energy}`);
});

test('asteroids let go by a claw fly far off, whole', () => {
  const { w, s, asteroid, id } = flung();
  run(w, 0.5);
  assert.ok(w.arena.distance(s, asteroid) > 250 && asteroid.id === id && asteroid.alive);
});

test('a claw that has let its asteroids go comes home', () => {
  const { w, claw } = flung();
  until(w, () => !claw.alive);
});

test('the claw goes round the ship as fast as it was reeled in', () => {
  const { w, s, claw } = thrown();
  asteroidAhead(w, s, 250);
  until(w, () => claw.returning);
  w.step([{}]);
  const reeled = speedOf(claw);
  until(w, () => !!claw.whirl);
  run(w, 0.5);
  near(speedOf(claw), reeled, reeled * 0.02, 'as fast as it was reeled in');
});

test('a key that is still down from the throw does not let the asteroids fly', () => {
  const { w, s, claw } = thrown();
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!claw.whirl, 8, [{ secondary: true }]);
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(asteroid.carried?.by, claw.id);
});

/** A claw whirling one asteroid, and a way for either ship to put a deadly shot on the asteroid. */
function oneWhirling() {
  const one = thrown(),
    { w, s, claw } = one;
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!claw.whirl);
  run(w, 0.5);
  const shoot = (owner: Ship) => {
    const from = w.projectiles.length;
    assert.ok(useAgain(w, owner, 'primary', 99));
    const [p, ...rest] = w.projectiles.slice(from);
    for (const q of rest) q.alive = false;
    put(p, asteroid.x, asteroid.y, { damage: 99 });
    w.collide();
  };
  return { ...one, asteroid, shoot };
}

test("a claw's own ship cannot shoot the asteroid it whirls", () => {
  const { s, asteroid, shoot } = oneWhirling();
  shoot(s);
  assert.equal(asteroid.alive, true);
});

test('the enemy can shoot a whirling asteroid', () => {
  const { t, asteroid, shoot } = oneWhirling();
  shoot(t);
  assert.equal(asteroid.alive, false);
});

test('a claw with nothing left to whirl goes home', () => {
  const { w, t, claw, shoot } = oneWhirling();
  shoot(t);
  w.step([{}]);
  assert.equal(claw.whirl, null);
  until(w, () => !claw.alive, 1);
});

/** Steps for a while: the furthest the thing moved in any one step. */
function furthestStep(w: Fight, thing: Point, seconds: number): number {
  let last = { x: thing.x, y: thing.y },
    most = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([{}]);
    most = Math.max(most, w.arena.distance(last, thing));
    last = { x: thing.x, y: thing.y };
  }
  return most;
}

test('a claw that catches a ship from behind slides round its hull, without a jump', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  until(w, () => claw.returning);
  Object.assign(t, { x: s.x + 250, y: s.y });
  const most = furthestStep(w, claw, 2);
  assert.equal(claw.grip, t);
  assert.ok(most < 20, `${most}`);
});

test('of two claws that touch an asteroid at once, the nearer has it, whoever threw first', () => {
  for (const first of [0, 1]) {
    const { w, s, t } = duel('scrap_crusher', 'scrap_crusher', { rules: weightless });
    for (const o of first ? [t, s] : [s, t]) assert.ok(w.useAbility(o, 'secondary'));
    const of = (o: Ship) => w.projectiles.find((p) => p.owner === o)!;
    const asteroid = asteroidAhead(w, s, 120);
    Object.assign(of(s), { x: asteroid.x - 15, y: asteroid.y });
    Object.assign(of(t), { x: asteroid.x + 12, y: asteroid.y });
    w.collide();
    assert.equal(asteroid.carried?.by, of(t).id);
  }
});

test('a claw passes a mirage field by its chance', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 9 };
  Object.assign(t, { x: claw.x, y: claw.y });
  w.collide();
  assert.deepEqual([s.tether, claw.returning], [null, false]);
});

test('a claw leaves alone what is still arriving', () => {
  const { w, s, claw } = thrown('basilica_dreadnought');
  const early = asteroidAhead(w, s, 60);
  Object.assign(early, { presence: 0.5, x: claw.x, y: claw.y });
  w.collide();
  assert.deepEqual([early.carried, claw.returning], [undefined, false]);
});

test('without a returnSpeed a claw comes back as fast as it went out', () => {
  const tether = { duration: 1 };
  const d = duel('scrap_crusher', 'red_marlin', {
    rules: weightless,
    aCfg: withAbility('scrap_crusher', 'secondary', { tether }),
  });
  d.t.y = -900;
  d.w.step([{ secondary: true }]);
  const [claw] = d.w.projectiles;
  until(d.w, () => claw.returning);
  d.w.step([{}]);
  near(speedOf(claw), claw.speed, 1e-6, 'its speed');
});

/** A claw that has an enemy ship on its hook, with an asteroid and a power-up on it too. */
function laden() {
  const d = thrown('zealot_lantern'),
    { w, s } = d;
  const asteroid = asteroidAhead(w, s, 250);
  const p = powerUp(w);
  until(w, () => !!asteroid.carried);
  Object.assign(p, { presence: 1, x: d.claw.x, y: d.claw.y });
  w.collide();
  hook(d);
  assert.ok(asteroid.carried && p.carried);
  return { ...d, asteroid, p };
}

test('a saved world keeps the claw, its ship and its cargo', () => {
  const { w, p } = laden();
  const { w: copy } = thrown('zealot_lantern');
  sendWorld(w, copy);
  assert.equal(copy.projectiles[0].grip, copy.ships[1]);
  assert.deepEqual(copy.powerUps[0].carried, p.carried);
  run(w, 5);
  run(copy, 5);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('light walls leave alone the claw that holds a ship', () => {
  const d = thrown('zealot_lantern'),
    { w, s, t, claw } = d;
  hook(d);
  wallAt(w, { ...t, side: sideNumber(8) } as Ship, claw);
  s.alive = t.alive = false; // no ship to run into it instead
  w.collide();
  assert.deepEqual([claw.alive, w.walls[0].alive], [true, true]);
});

/** A claw that has whirled three asteroids of one size for a second, and how close the closest two of them are. */
function threeWhirling() {
  const one = thrown(),
    { w, s, claw } = one;
  until(w, () => claw.returning);
  const asteroids = [asteroidAhead(w, s, 250, 18), asteroidAhead(w, s, 250, -18), asteroidAhead(w, s, 200, 5)];
  until(w, () => !!claw.whirl);
  run(w, 1);
  const apart = () =>
    Math.min(
      ...[
        [0, 1],
        [0, 2],
        [1, 2],
      ].map(([i, j]) => w.arena.distance(asteroids[i], asteroids[j])),
    );
  return { ...one, asteroids, apart };
}

test('asteroids of one size hang side by side', () => {
  const { asteroids, apart } = threeWhirling();
  assert.ok(asteroids.every((a) => a.carried));
  near(apart(), 28, 1, 'the closest two');
});

test('asteroids of one size fly apart when let go', () => {
  const { w, asteroids, apart } = threeWhirling();
  w.step([{ secondary: true }]);
  run(w, 0.25); // before one meets the central body
  assert.ok(asteroids.every((a) => a.alive && !a.carried) && apart() > 30, `${apart()}`);
});

test('asteroids of one size are crushed at the hull', () => {
  const { w, s, claw } = threeWhirling(),
    gaps: number[] = [];
  w.onEvent = (e) => {
    if (e.type === 'explosion') gaps.push(w.arena.distance(s, e) - s.r);
  };
  until(w, () => !claw.alive);
  assert.ok(gaps.length === 3 && Math.max(...gaps) < 40, `${gaps}`);
});

test("asteroids of different sizes on one claw don't bump into each other when let go", () => {
  for (let after = 0; after < 0.6; after += 0.05) {
    const { w, s, claw } = thrown();
    const asteroids = [asteroidAhead(w, s, 300, 0, 12)];
    until(w, () => claw.returning);
    asteroids.push(asteroidAhead(w, s, 200, 10, 30));
    until(w, () => !!claw.whirl);
    run(w, 0.5 + after);
    assert.ok(asteroids.every((a) => a.carried));
    w.drainEvents();
    w.step([{ secondary: true }]);
    run(w, 0.15);
    assert.deepEqual(eventsOf(w, 'bump'), [], `${after}`);
  }
});

/** Steps with the ship held hard by the arena's edge, doing `check` after every step. */
function byTheEdge(w: Fight, s: Ship, seconds: number, check: () => void) {
  for (let i = 0; i < seconds / w.dt; i++) {
    s.x = w.arena.wrapX(w.game.arena.width / 2 - 1);
    w.step([{}]);
    check();
  }
}

test("an asteroid let go across the arena's edge from the ship flies as fast as any other", () => {
  const { w, s, claw } = thrown();
  const asteroid = asteroidAhead(w, s, 150);
  until(w, () => !!claw.whirl);
  let across = 0;
  byTheEdge(w, s, 1.5, () => {
    if (Math.abs(asteroid.x - s.x) < 1000) return; // on the same side of the edge
    across++;
    near(speedOf(asteroid) / w.arena.distance(asteroid, s), spinRate(s), 0.5, 'its pace');
  });
  assert.ok(across > 10);
});

test('a claw that touches two ships at once takes the nearer', () => {
  for (const nearer of [1, 2]) {
    const w = new Fight(weightless, ['scrap_crusher', 'red_marlin', 'red_marlin'].map(byId), { seed: 2 }),
      [s] = w.ships;
    put(s, 0, 900);
    assert.ok(w.useAbility(s, 'secondary'));
    const [claw] = w.projectiles;
    Object.assign(claw, { x: 400, y: 900 });
    w.ships.slice(1).forEach((t, i) => Object.assign(t, { x: 400, y: i + 1 === nearer ? 910 : 885 }));
    w.collide();
    assert.equal(claw.grip, w.ships[nearer]);
  }
});

test('the key stays lit without energy while there is an asteroid to let fly', () => {
  const { w, s, claw } = thrown();
  asteroidAhead(w, s, 150);
  s.energy = 0;
  assert.equal(isPowered(w, s, 'secondary'), false);
  until(w, () => !!claw.whirl);
  s.energy = 0;
  assert.equal(isPowered(w, s, 'secondary'), true);
});

test('what the jaws shut on keeps its place in them', () => {
  const { w, s, claw } = thrown();
  const asteroid = asteroidAhead(w, s, 300, 9);
  until(w, () => !!asteroid.carried);
  const inJaws = () => {
    const at = w.arena.bearing(claw, asteroid);
    return [normAngle(at - claw.angle), w.arena.distance(claw, asteroid)];
  };
  const before = inJaws();
  s.vy = 250; // the chain swings round
  let last = claw.angle,
    most = 0;
  until(w, () => {
    inJaws().forEach((x, i) => near(x, before[i], 1e-6, `${i}`));
    most = Math.max(most, Math.abs(normAngle(claw.angle - last)));
    last = claw.angle;
    return !!claw.whirl && claw.whirl.turned > 6;
  });
  assert.ok(most < 0.2, `no jump of the claw itself: ${most}`);
});

/** Steps until the spins are done, the ship flying at `vx` if given: how far round it the claw went at each step. */
function spinSteps(
  { w, s, claw }: ReturnType<typeof thrown>,
  { vx, check }: { vx?: number; check?: () => void } = {},
): number[] {
  const steps: number[] = [];
  let at = w.arena.bearing(s, claw);
  while (claw.whirl) {
    if (vx !== undefined) s.vx = vx;
    w.step([{}]);
    const now = w.arena.bearing(s, claw);
    steps.push(normAngle(now - at));
    at = now;
    check?.();
  }
  return steps;
}

test('a claw comes into line with its chain by and by when that is suddenly elsewhere, but keeps up with it in the whirl', () => {
  const fight = thrown(),
    { w, s, claw } = fight;
  asteroidAhead(w, s, 400);
  until(w, () => claw.returning);
  s.y += 300;
  const off = () => Math.abs(normAngle(w.arena.bearing(s, claw) - claw.angle)),
    was = claw.angle;
  w.step([{}]);
  assert.ok(off() > 0.3 && Math.abs(normAngle(claw.angle - was)) < 0.12, `${off()}`);
  until(w, () => !!claw.whirl);
  run(w, 0.3);
  spinSteps(fight, { check: () => assert.ok(off() < 1e-6, `${off()}`) });
});

test('the claw goes round evenly however fast its ship flies', () => {
  for (const vx of [0, 260, 600]) {
    const fight = thrown(),
      { w, s, claw } = fight;
    asteroidAhead(w, s, 250);
    until(w, () => !!claw.whirl);
    w.step([{}]);
    const steps = spinSteps(fight, { vx });
    // (The last step ends the whirl.)
    for (const step of steps.slice(0, -1)) near(step, spinRate(s) * w.dt, 1e-6, `a step at ${vx}`);
    near(
      steps.reduce((sum, step) => sum + step, 0),
      3 * FULL_TURN,
      0.2,
      'how far round',
    );
  }
});

test('a claw flies as fast and as far from a ship that flies after it as from one at rest', () => {
  const reach = (vx: number) => {
    const { w, s, claw } = thrown();
    s.vx = claw.vx = vx;
    claw.vx += claw.speed;
    let far = 0;
    until(w, () => {
      s.vx = vx;
      far = Math.max(far, w.arena.distance(s, claw));
      return claw.returning;
    });
    return far;
  };
  near(reach(260), reach(0), 5, 'how far it gets from a ship that flies after it');
});

test('what comes after the first asteroid hangs beside it', () => {
  const { w, s, claw } = thrown(),
    first = asteroidAhead(w, s, 300, 5, 20);
  until(w, () => claw.returning);
  const later = asteroidAhead(w, s, 150, 2, 20);
  until(w, () => !!claw.whirl);
  run(w, 1);
  assert.ok(later.carried && w.arena.distance(first, later) > 39, `${w.arena.distance(first, later)}`);
});
