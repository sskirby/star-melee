// A ship to protect from asteroids (src/sim/missions/ward.ts): the asteroids that are sent at it and the forecast of them, what they do to it, and how the fight
// ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { framed, unseen } from '../../../../src/sim/world/framing.ts';
import { MOST_ASTEROIDS } from '../../../../src/sim/world/hazard-level.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { fromNow, LOOK_AHEAD } from '../../../../src/sim/asteroid/forecast.ts';
import { incoming, wardLost } from '../../../../src/sim/missions/ward.ts';
import { destroyAsteroid } from '../../../../src/sim/asteroid/breaking.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import type { Asteroid, Ward } from '../../../../src/sim/world/entities.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import { FULL_TURN, radians } from '../../../../src/maths/angles.ts';
import { config, destroy, put, until, sendWorld, stillAsteroid, steps } from '../arena.ts';
import { near, readJson } from '../../../support/helpers.ts';
import { shower, fight, asteroidAt } from './ward.set-up.ts';
import { NO_SIDE, OURS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.wards;
const NO_ASTEROIDS = { rocks: { ...spec.rocks, first: 999 } };
/** Keeps our ship over the one to protect, so that all look there. */
const hoverOver = (w: Fight, e: Ward) => put(w.ships[0], e.x, e.y, { invuln: 9 });

type Came = { t: number; away: number; hidden: boolean };
/** 59 seconds of asteroids at a ship that can't be destroyed, with nobody stopping them. */
function shelled(seed: number) {
  const w = fight({ seed, change: { hp: 1e6 } }),
    [e] = w.wards,
    at = { x: e.x, y: e.y },
    came: Came[] = [],
    known = new Set(w.asteroids.map((a) => a.id));
  let hits = 0,
    hp = e.hp;
  while (w.time < 59) {
    hoverOver(w, e);
    w.step();
    for (const a of w.asteroids)
      if (!known.has(a.id)) {
        known.add(a.id);
        came.push({ t: w.time, away: w.arena.distance(a, e), hidden: unseen(w, a) });
      }
    if (e.hp < hp) {
      hits++;
      hp = e.hp;
    }
  }
  return { at, end: { x: e.x, y: e.y }, came, hits };
}
/** Three such minutes, flown once: they take a while. */
let flownShowers: ReturnType<typeof shelled>[] | undefined;
const showers = () => (flownShowers ??= [1, 2, 3].map(shelled));

test('the ship to protect stays where it is', () => {
  for (const { at, end } of showers()) assert.deepEqual(end, at);
});

test('asteroids come faster and faster', () => {
  for (const { came } of showers()) {
    assert.ok(came.length >= 15 && came.length <= 26, `${came.length} came`);
    const early = came.filter(({ t }) => t < 20).length,
      late = came.filter(({ t }) => t > 39).length;
    assert.ok(late > early * 1.4, `${early} in the first 20 seconds, ${late} in the last`);
  }
});

test('asteroids come from far off, where nobody sees them appear', () => {
  for (const { came } of showers()) {
    assert.ok(came.length);
    assert.ok(
      came.every(({ away }) => away > 700),
      'none appears close by',
    );
    assert.ok(
      came.every(({ hidden }) => hidden),
      'and nobody sees one appear',
    );
  }
});

test('with nobody there to stop them, the asteroids hit', () => {
  for (const { came, hits } of showers()) {
    const due = came.filter(({ t }) => t < 50).length;
    assert.ok(due && hits >= due * 0.85, `${hits} hit, ${due} had the time to`); // (some knock into each other)
  }
});

/** An asteroid near by and one farther off fly at the ship, and one hangs where it hits nothing. */
function threeAsteroids() {
  const w = fight({ change: NO_ASTEROIDS }),
    [e] = w.wards;
  const close = asteroidAt(w, 500),
    far = asteroidAt(w, 1100, 180, 24);
  const past = w.spawnAsteroid({ ...w.arena.pointFrom(e, w.arena.bearing(e, close), 800), vx: 0, vy: 0, r: 20 });
  const [first, second, ...rest] = incoming(w);
  return { w, e, close, far, past, first, second, rest };
}

test('the forecast lists the asteroids that will hit, soonest first', () => {
  const { close, far, past, first, second, rest } = threeAsteroids();
  assert.deepEqual(
    [first.asteroid.id, second.asteroid.id, rest.length],
    [close.id, far.id, 0],
    `not ${past.id}, which goes nowhere near`,
  );
});

test('the forecast of an asteroid starts where it is, and looks only so far ahead', () => {
  const { first, second } = threeAsteroids();
  for (const one of [first, second]) {
    assert.deepEqual(one.path[0], { x: one.asteroid.x, y: one.asteroid.y });
    assert.ok(one.seconds < LOOK_AHEAD);
  }
});

test('an asteroid hits when and where the forecast said', () => {
  const { w, e, close, first } = threeAsteroids();
  until(w, () => !close.alive);
  near(w.time, first.seconds, 0.15, 'seconds to the hit');
  assert.ok(w.arena.distance(close, first.path.at(-1)!) < 25);
  assert.ok(e.hp < e.maxHp);
});

/** What takes an asteroid off the list of those that will hit. */
const OFF_COURSE: Record<string, (a: Asteroid) => void> = {
  'knocked off its course': (a) => Object.assign(a, { vx: a.vx - a.vy * 0.5, vy: a.vy + a.vx * 0.5 }),
  'on a claw': (a) => Object.assign(a, { carried: { side: OURS } }),
  shot: (a) => Object.assign(a, { alive: false }),
};

for (const [how, take] of Object.entries(OFF_COURSE))
  test(`an asteroid that is ${how} is not forecast to hit`, () => {
    const w = fight({ change: NO_ASTEROIDS }),
      a = asteroidAt(w, 600);
    assert.equal(incoming(w).length, 1);
    take(a);
    assert.equal(incoming(w).length, 0);
  });

test('an asteroid that the central body stops on its way is not forecast to hit', () => {
  const w = fight({ change: NO_ASTEROIDS }),
    [e] = w.wards,
    // From the far side, straight through the middle.
    out = w.arena.bearing(e, w.centralBody),
    at = w.arena.pointFrom(w.centralBody, out, 700);
  w.spawnAsteroid({ ...at, vx: -Math.cos(out) * 250, vy: -Math.sin(out) * 250, r: 20 });
  assert.equal(incoming(w).length, 0);
});

/** An asteroid of size 40 has hit the ship. `before`: how many asteroids there were as it flew. */
function asteroidHit() {
  const w = fight({ change: NO_ASTEROIDS }),
    [e] = w.wards,
    a = asteroidAt(w, 200, 200, 40),
    before = w.asteroids.length;
  until(w, () => !a.alive);
  return { w, e, before };
}

test('an asteroid does damage by its size to the ship that it hits', () => {
  const { e } = asteroidHit();
  assert.equal(e.hp, e.maxHp - 40 * spec.damagePerRadius);
});

test('an asteroid breaks up on the ship, in no pieces that could hit it again', () => {
  const { w, before } = asteroidHit();
  assert.ok(w.asteroids.length < before);
});

/** An asteroid has hit the ship to protect, and then ours has fired at it for half a second from the far side. */
function shotAt() {
  const { w, e } = asteroidHit(),
    [s] = w.ships,
    out = w.arena.bearing(w.centralBody, e),
    at = w.arena.pointFrom(e, out, 200);
  put(s, at.x, at.y, { angle: radians(out + FULL_TURN / 2), energy: 99 });
  for (let i = 0; i < 60; i++) w.step([{ primary: i % 20 === 0 }]);
  return { w, e, s };
}

test('shots do the ship to protect no damage', () => {
  const { w, e } = shotAt();
  w.step();
  assert.equal(e.hp, e.maxHp - 40);
});

test('flying into the ship to protect does it no damage and costs no crew', () => {
  const { w, e, s } = shotAt();
  Object.assign(s, { x: e.x, y: e.y });
  const { crew } = s;
  w.step();
  assert.deepEqual([e.hp, s.crew], [e.maxHp - 40, crew]);
});

test('with all of our ships lost it is lost too', () => {
  const w = fight({ change: NO_ASTEROIDS });
  destroy(w, w.ships[0]);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.decided], [NO_SIDE, false]);
});

const heavyShower = () => fight({ theme: shower(config, 'high', 4, 3) });

test('the camera keeps the ship to protect in view', () => {
  const w = heavyShower(),
    [e] = w.wards;
  assert.ok(framed(w).some((f) => f.id === e.id));
});

test('no asteroid starts beside the ship to protect', () => {
  const w = heavyShower(),
    [e] = w.wards;
  assert.ok(w.asteroids.length > 15 && w.asteroids.every((a) => w.arena.distance(a, e) > a.r + e.r + 100));
});

test('a saved world has the ship to protect', () => {
  const w = heavyShower();
  steps(w, 200);
  const v = fight();
  sendWorld(w, v);
  assert.deepEqual(v.wards, w.wards);
});

test("an asteroid that is on its way there is not taken out of the shower as it crosses the arena's edge", () => {
  const w = fight({ change: NO_ASTEROIDS }),
    [e] = w.wards,
    edge = w.arena.width / 2;
  // It comes over the edge out of sight, as everyone is at the ship. So does one that goes nowhere near.
  Object.assign(e, { x: edge - 1300, y: 0 });
  const a = w.spawnAsteroid({ x: 200 - edge, y: 0, vx: -250, vy: 0, r: 30 }),
    b = w.spawnAsteroid({ x: 200 - edge, y: 900, vx: -250, vy: 0, r: 30 });
  assert.deepEqual(
    incoming(w).map((one) => one.asteroid.id),
    [a.id],
  );
  let left = false;
  until(
    w,
    () => {
      hoverOver(w, e);
      left ||= !!b.leaving;
      return !a.alive;
    },
    12,
  );
  assert.ok(e.hp < e.maxHp, 'it got there');
  assert.ok(left, 'and the other one leaves as ever');
});

test('an asteroid that would arrive only once the ship has jumped is not marked', () => {
  const w = fight({ change: NO_ASTEROIDS });
  asteroidAt(w, 800);
  const [{ seconds }] = incoming(w);
  w.time = 60 - seconds + 0.5;
  assert.deepEqual(incoming(w), []);
  w.time -= 1;
  assert.equal(incoming(w).length, 1);
});

test('an asteroid that is on its way out is not marked', () => {
  const w = fight({ change: NO_ASTEROIDS }),
    a = asteroidAt(w, 800);
  assert.equal(incoming(w).length, 1);
  a.leaving = true;
  assert.deepEqual(incoming(w), []);
});

test('destroyed in the very step that the time is up, it is lost', () => {
  const w = fight({ change: { ...NO_ASTEROIDS, hp: 10 } });
  asteroidAt(w, spec.radius + 25);
  w.time = 60 - w.dt / 2;
  w.step();
  assert.deepEqual([w.wards.length, w.decided, wardLost(w)], [0, false, true]);
});

/** Eight steps in which an asteroid has been sent at the ship at each. */
function sending() {
  const w = fight({
    change: { hp: 1e9, rocks: { ...spec.rocks, first: 0, every: [0.001, 0.001] } },
    theme: shower(config, 'low', 4),
  });
  steps(w, 8);
  return w;
}
/** Takes three of the arena's own asteroids out of the world, and lets a step pass. */
function loseThreeAsteroids(w: Fight): void {
  for (const a of w.asteroids.filter((one) => !one.sent).slice(0, 3)) a.alive = false;
  w.step();
}
/** As many asteroids as there may be. */
function crowded() {
  const w = sending();
  loseThreeAsteroids(w);
  while (w.asteroids.length < MOST_ASTEROIDS) stillAsteroid(w, 0, 1500, 1).sent = true;
  return w;
}

test("the asteroids sent come besides the arena's own", () => {
  assert.equal(sending().asteroids.filter((a) => a.sent).length, 8);
});

test("the arena's own asteroids that are lost come back while asteroids are being sent", () => {
  const w = sending();
  loseThreeAsteroids(w);
  assert.equal(w.asteroidRespawnTimers.length, 3);
});

test('no more asteroids are sent than there may be', () => {
  const w = crowded(),
    { nextId } = w;
  w.step();
  assert.ok(!w.asteroids.some((a) => a.id >= nextId && a.sent));
});

test("the pieces of an asteroid that was sent don't count as the arena's own", () => {
  const w = crowded(),
    { nextId } = w,
    big = w.asteroids.find((a) => a.sent)!;
  w.step();
  destroyAsteroid(w, Object.assign(big, { r: 50 }), { canSplit: true });
  const pieces = w.asteroids.filter((a) => a.id >= nextId);
  assert.ok(pieces.length > 1 && pieces.every((a) => a.sent));
});

test('no asteroid is sent once it is over', () => {
  const w = fight({ change: { rocks: { ...spec.rocks, first: 0.5 } } });
  destroy(w, w.ships[0]);
  until(w, () => w.over);
  assert.ok(!w.asteroids.some((a) => a.sent));
});

/** An asteroid on its way to the ship, and the forecast of it. */
function forecast() {
  const w = fight({ change: NO_ASTEROIDS });
  asteroidAt(w, 800);
  const [one] = incoming(w);
  return { w, one };
}

test('every pilot and the screen share one forecast', () => {
  const { w, one } = forecast();
  assert.equal(incoming(w)[0], one);
});

test('the forecast is made anew after a step', () => {
  const { w, one } = forecast();
  w.step();
  assert.notEqual(incoming(w)[0], one);
});

test('an old forecast brought up to date agrees with a new one', () => {
  const { w, one } = forecast();
  w.step();
  const [next] = incoming(w),
    later = fromNow(w, one, w.dt);
  near(later.seconds, next.seconds, 0.05, 'seconds to the hit');
  assert.deepEqual(later.path[0], next.path[0], 'it starts where the asteroid is by now');
});

/** The ship to protect was destroyed by an asteroid, and had this id and this place. */
function wreckedShip() {
  const w = fight({ change: { ...NO_ASTEROIDS, hp: 10 } }),
    [{ id, x, y }] = w.wards;
  asteroidAt(w, 200);
  until(w, () => !w.wards.length);
  /** What the camera has of it now. */
  const there = () => framed(w).find((f) => f.id === id);
  return { w, x, y, there };
}

test('the camera stays on the place where it was destroyed', () => {
  const { x, y, there } = wreckedShip();
  assert.deepEqual([there()?.x, there()?.y, there()?.alive], [x, y, false]);
});

test('a saved world has the place where it was destroyed', () => {
  const { w } = wreckedShip(),
    v = fight();
  sendWorld(w, v);
  assert.deepEqual(v.wardGone, w.wardGone);
});

test('once the result is there, the camera leaves the place where it was destroyed', () => {
  const { w, there } = wreckedShip();
  until(w, () => w.over);
  assert.equal(there(), undefined);
});

test('two copies of a fight differ if the ship to protect does', () => {
  const a = fight(),
    b = fight();
  assert.equal(hashWorld(a), hashWorld(b));
  b.wards[0].hp--;
  assert.notEqual(hashWorld(a), hashWorld(b));
});
