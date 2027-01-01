// When the computer pilot throws the bomb of a Nova Ascendant, and what it forecasts of where that goes off.
import { type DroneType, type ShipConfig } from '../../../src/config/types.ts';
import { SLOW_NOVA, both, checkRow, droneAt, enemyAt, rowName, scene, shotAhead, type Scene } from './ai.set-up.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { fromDegrees, radians } from '../../../src/maths/angles.ts';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, duel, hold, put, weightless, withAbility } from '../sim/arena.ts';
import { bombsUs, flightTime, willTrip } from '../../../src/ai/projectile.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ability } from '../../support/helpers.ts';
import { shieldStops } from '../../../src/ai/threats.ts';
import { test } from 'node:test';
import { NOVA_ROWS } from './nova.set-up.ts';

/** A Nova Ascendant about to throw at an enemy, by this seed: where both are and how they drift, and a shot or a rock that may be in the way. */
function randomThrow(nova: ShipConfig, seed: number): Scene {
  const at = scene(nova),
    { w, s, t } = at,
    rng = makeRng(seed);
  const between = (from: number, to: number) => from + rng() * (to - from);
  // From 330 to 900 off the central body, so that some bombs meet it and all of them fall.
  w.arena.placeFrom(s, w.centralBody, fromDegrees(between(0, 360)), w.centralBody.r + between(150, 700));
  Object.assign(s, { vx: between(-150, 150), vy: between(-150, 150), angle: fromDegrees(between(0, 360)) });
  w.arena.placeFrom(t, s, radians(s.angle + between(-0.2, 0.2)), between(370, 700));
  Object.assign(t, { vx: between(-150, 150), vy: between(-150, 150), angle: w.arena.bearing(s, t) });
  if (seed % 3 === 0) shotAhead(between(150, 500), between(300, 900))(at);
  if (seed % 3 === 1)
    w.spawnAsteroid({
      ...w.arena.pointFrom(s, s.angle, between(150, 500)),
      vx: between(-90, 90),
      vy: between(-90, 90),
      r: 25,
    });
  return at;
}

/** Throws the nova and plays on until it goes off: how far from us, how old, and did anything that drifts bump into something? */
function watchThrow({ w, s, t }: Scene): { wentOffAt: number; age: number; bumped: boolean } {
  s.energy = 99;
  assert.ok(w.useAbility(s, 'secondary'));
  const bomb = w.projectiles.find((p) => p.look === 'nova')!;
  let bumped = false;
  while (bomb.alive) {
    w.step([{}, {}]);
    const drifts = [s, t, ...w.asteroids];
    bumped ||= drifts.some((a) => [w.centralBody, ...drifts].some((b) => a !== b && w.arena.touching(a, b, 10)));
  }
  return { wentOffAt: w.arena.distance(bomb, s), age: bomb.age, bumped };
}

/** From now on, counts the bodies that this world moves. */
function countMoves(w: Fight): () => number {
  let moves = 0;
  const integrate = w.integrate.bind(w);
  w.integrate = (...args) => {
    moves++;
    integrate(...args);
  };
  return () => moves;
}

/** A nova thrown at an enemy this far ahead: when does it hurt it, and what do both pilots make of that? */
function thrownAt(distance: number, patch: object = {}) {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', {
    aCfg: withAbility('nova_ascendant', 'secondary', patch),
    rules: weightless,
  });
  t.x = s.x + distance;
  const expected = flightTime(new AIPilot(w, s), ability(s.cfg, 'secondary', 'projectile'), t);
  w.step([{ secondary: true }]);
  const bomb = w.projectiles[0],
    pilot = new AIPilot(w, t);
  hold(w, 0.3, [{}], s, t);
  const from = w.time,
    stops = (shield: number) => {
      t.shield = shield;
      const is = shieldStops(pilot, bomb);
      t.shield = 0;
      return is;
    };
  const [short, long] = [stops(0.3), stops(2)];
  while (t.crew === t.cfg.crew) hold(w, w.dt, [{}], s, t);
  return { expected, took: w.time, left: w.time - from, short, long };
}

/** A Nova Ascendant, its enemy, and whether its pilot forecasts that a nova (of its own, or `ab`) would trip on them. */
function tripping() {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', { rules: weightless });
  const nova = ability(s.cfg, 'secondary', 'projectile'),
    trips = (ab = nova) => willTrip(new AIPilot(w, s), ab, t);
  return { w, s, t, nova, trips };
}

for (const row of NOVA_ROWS) test(rowName(row), () => checkRow(row));

test('the forecast of where a nova goes off agrees with the simulation, whatever drifts past', () => {
  // (No proximity trigger: a bomb that trips waits until it can't catch us, so it is not forecast.)
  const { proximity: _, ...explode } = ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!;
  const nova = withAbility('nova_ascendant', 'secondary', { inheritFraction: 0.5, explode }),
    ab = ability(nova, 'secondary', 'projectile');
  const reach = ab.explode!.radius + nova.radius + 60; // how near it may go off: OWN_BLAST_ROOM in src/ai/projectile.ts
  const seen = { holds: 0, throws: 0 };
  for (let seed = 1; seed <= 900; seed++) {
    const at = randomThrow(nova, seed),
      holds = bombsUs(new AIPilot(at.w, at.s), ab, at.t);
    const { wentOffAt, age, bumped } = watchThrow(at);
    if (bumped) continue; // the forecast doesn't bounce things off each other
    if (Math.abs(wentOffAt - reach) < 25) continue; // too near the line to call
    if (holds && seed % 3 === 0) continue; // it holds for a shot that only just misses the bomb, too
    assert.equal(
      holds,
      wentOffAt < reach,
      `seed ${seed}: went off ${wentOffAt.toFixed(0)} away after ${age.toFixed(2)} s`,
    );
    seen[holds ? 'holds' : 'throws']++;
  }
  assert.ok(seen.holds > 20 && seen.throws > 200, JSON.stringify(seen));
});

test('the forecast of where a nova goes off has decoys fall, but not other drones, which fly', () => {
  // Near the central body the nova drops as it goes: a drone that hangs beside its path stays clear of it, one that falls along is hit.
  const held = (type: DroneType) => {
    const at = scene(SLOW_NOVA),
      { w, s, t } = at;
    s.y = 300;
    both(enemyAt(420), droneAt(250, type))(at);
    put(w.drones[0], s.x + 250, s.y - 5, { r: 15 });
    return bombsUs(new AIPilot(w, s), ability(s.cfg, 'secondary', 'projectile'), t);
  };
  assert.deepEqual([held('fighter'), held('decoy')], [false, true]);
});

test('the forecast of where a bomb goes off stays short, however long the bomb lasts', () => {
  const lasting = withAbility('nova_ascendant', 'secondary', { lifetime: 1e6, fuse: true, gravity: false });
  const { w, s, t } = scene(lasting),
    moved = countMoves(w);
  bombsUs(new AIPilot(w, s), ability(lasting, 'secondary', 'projectile'), t);
  assert.ok(moved() > 0 && moved() < 2000, String(moved()));
});

test('the computer pilot knows when a nova that waits for its owner to get clear goes off', () => {
  for (const distance of [380, 450, 600]) {
    const { expected, took, left, short, long } = thrownAt(distance);
    assert.ok(Math.abs(expected - took) < 0.1, `${distance} away: expected after ${expected}, went off after ${took}`);
    assert.ok(left > 0.3);
    assert.deepEqual([short, long], [false, true], `${distance} away: only the shield that is still up then stops it`);
  }
});

test('the computer pilot knows that a nova with no wait goes off as soon as the enemy is near enough', () => {
  const { hurtsOwner: _, ...harmless } = ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!;
  const { expected, took } = thrownAt(450, { explode: harmless });
  assert.ok(Math.abs(expected - took) < 0.1 && took < 0.9, `expected after ${expected}, went off after ${took}`);
});

test('the computer pilot knows that a nova on a timer goes off only at its end', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', { rules: weightless });
  const nova = ability(s.cfg, 'secondary', 'projectile');
  t.x = 600;
  assert.ok(
    flightTime(new AIPilot(w, s), { ...nova, fuse: true }, t) > flightTime(new AIPilot(w, s), nova, t) + 0.5,
    'a timer takes no notice of the trigger',
  );
});

test('the forecast that a nova will trip on the enemy knows the central body', () => {
  const { w, s, t, trips } = tripping(),
    { r } = w.centralBody;
  /** We are to the left of the central body, this high, and the enemy is beyond it, 150 higher. */
  const across = (y: number) => {
    Object.assign(s, { x: -r - 150, y });
    Object.assign(t, { x: s.x + 450, y: y + 150 });
  };
  across(r + 60);
  assert.equal(trips(), true, 'over the central body');
  across(0);
  assert.equal(trips(), false, 'into it');
});

test('the forecast that a nova will trip on the enemy knows the time it takes to arm', () => {
  const { s, t, nova, trips } = tripping();
  // One that need not wait for us, and ends before or after it is armed.
  const { hurtsOwner: _, ...explode } = nova.explode!,
    quick = { ...nova, lifetime: 0.24, explode };
  Object.assign(s, { x: 0, y: 1000 });
  Object.assign(t, { x: 200, y: 1000 });
  assert.equal(trips(quick), false, 'gone before it is armed');
  assert.equal(trips({ ...quick, lifetime: 0.5 }), true);
});
