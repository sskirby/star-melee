// Area pulses, gravity wells and storms, and the status effects that shots and
// fields leave on a ship.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import {
  byId,
  duel,
  run,
  hold,
  until,
  put,
  crewLost,
  eventsOf,
  useAgain,
  weightless,
  stillAsteroid,
} from '../arena.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ability, Input, ShipConfig } from '../../../../src/config/types.ts';
import { ABILITIES } from '../../../../src/config/abilities/index.ts';
import { radians } from '../../../../src/maths/angles.ts';
import { fireProjectiles } from '../../../../src/sim/projectile/volley.ts';
import { shootDown } from '../../../../src/sim/projectile/hits.ts';

/** The first ship fires its singularity charge, and waits for the well, `seconds` at most. */
function fireSingularity(w: Fight, seconds: number) {
  w.step([{ secondary: true }]);
  until(w, () => w.wells.length > 0, seconds);
  return w.wells[0];
}

test('a singularity opens a gravity well that pulls ships in', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge');
  t.x = 2000;
  t.y = 900; // well out of the way
  s.angle = radians(Math.PI / 2);
  const well = fireSingularity(w, 1.2);
  assert.equal(w.wells.length, 1);
  put(t, well.x + 200, well.y);
  for (let i = 0; i < 30; i++) w.step([{}]);
  assert.ok(t.vx < -20, `vx ${t.vx}`);
  run(w, well.duration);
  assert.equal(w.wells.length, 0);
});

/** Plays on with this ship kept in its place but not at rest, so that what becomes of its speed shows. */
function keepInPlace(w: Fight, seconds: number, input: Partial<Input>[], ship: Ship) {
  const { x, y } = ship;
  for (let i = 0; i < seconds / w.dt; i++) {
    Object.assign(ship, { x, y });
    w.step(input);
  }
}

test("a stasis web bleeds off the target's speed", () => {
  const { w, t } = duel('stasis_warden', 'iron_swarm');
  t.vy = 300;
  keepInPlace(w, 0.5, [{ secondary: true }], t);
  assert.ok(Math.abs(t.vy) < 300 * 0.6, `vy ${t.vy}`);
});

test("the perspective ray swaps the target's left and right", () => {
  const { w, s, t } = duel('golden_improbability', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.invert > 0);
  const a0 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle < a0, 'pressing left turned it right');
  run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
  const a1 = t.angle;
  w.step([{}, { left: true }]);
  assert.ok(t.angle > a1, 'back to normal');
});

/** An enemy just caught in a shutdown field. */
function caughtInAField() {
  const { w, s, t } = duel('hex_bloom', 'talon_interceptor');
  w.step([{ secondary: true }, {}]);
  assert.ok(t.status.shutdown > 0);
  return { w, s, t };
}

test('a shutdown field leaves the enemy drifting with no controls', () => {
  const { w, t } = caughtInAField(),
    e = t.energy;
  w.step([{}, { thrust: true, left: true, primary: true }]);
  assert.ok(t.vx <= 0, 'no thrust (only the planet pulling)');
  assert.equal(t.angle, 0);
  assert.equal(w.projectiles.length, 0);
  assert.ok(t.energy >= e);
});

test("a shutdown ends, and the ship's systems come back up", () => {
  const { w, s, t } = caughtInAField();
  run(w, ability(s.cfg, 'secondary', 'area').status!.duration);
  const v0 = t.vx;
  w.step([{}, { thrust: true }]);
  assert.ok(t.vx > v0 + 1);
});

test('the subverter turns enemy missiles and drones on their owner', () => {
  const { w, s, t } = duel('polite_disagreement', 'talon_interceptor');
  t.x = 600;
  t.angle = radians(Math.PI);
  w.step([{}, { secondary: true }]);
  const torp = w.projectiles[0];
  until(w, () => w.arena.distance(torp, s) <= 150, 2);
  w.step([{ secondary: true }]);
  assert.equal(torp.owner, s);
  const crew = t.crew;
  until(w, () => !torp.alive, 4);
  assert.ok(t.crew < crew, 'its own torpedo came back for it');
  assert.equal(crewLost(s), 0);
});

/** Puts these right beside a ship, `ahead` of it. */
const beside = (things: (Point & { vx: number; vy: number })[], ship: Ship, ahead: number) => {
  for (const e of things) Object.assign(e, { x: ship.x + ahead, y: ship.y });
};

test('a turned shot or drone takes the colour of the subverter, in whichever slot it is', () => {
  const polite = byId('polite_disagreement');
  for (const [cfg, slot] of [
    [polite, 'secondary'],
    [{ ...polite, primary: polite.secondary, secondary: polite.primary }, 'primary'],
  ] as const) {
    const { w, s, t } = duel('polite_disagreement', 'bastion_carrier', { aCfg: cfg });
    w.useAbility(t, 'primary');
    w.useAbility(t, 'secondary');
    const things = [...w.projectiles, ...w.drones];
    beside(things, s, 60);
    w.useAbility(s, slot);
    assert.ok(w.drones.length && w.projectiles.length);
    for (const e of things) {
      assert.equal(e.owner, s);
      assert.equal(e.color, polite.secondary!.color, `${e.kind}, ${slot}`);
    }
  }
});

/** Player `i` holds the primary for two seconds, with a full battery all the while. */
function keepFiring(w: Fight, i: number) {
  const input: Partial<Input>[] = [{}, {}];
  input[i] = { primary: true };
  for (let k = 0; k < 2 / w.dt; k++) {
    w.ships[i].energy = w.ships[i].cfg.energy.max;
    w.step(input);
  }
}

/** The thief's subverter turns these shots or drones, all of them. */
function turnTo(w: Fight, thief: Ship, things: (Point & { vx: number; vy: number; owner: Ship })[]) {
  beside(things, thief, 50);
  useAgain(w, thief, 'secondary');
  assert.ok(
    things.every((e) => e.owner === thief),
    'all turned',
  );
}

/** How often a ship gets to use its primary in a row. Gives up after `most` + 1. */
function launchesLeft(w: Fight, ship: Ship, most: number) {
  let launched = 0;
  while (launched <= most && useAgain(w, ship, 'primary')) launched++;
  return launched;
}

/** Two ships of one kind, without gravity and far apart, the second with as much out as it is let. */
function twinWithItsLimitOut(cfg: ShipConfig) {
  const { w, s, t } = duel(cfg.id, cfg.id, { aCfg: cfg, bCfg: cfg, rules: weightless });
  const { maxActive } = cfg.primary as { maxActive: number };
  t.x = 2000;
  keepFiring(w, 1);
  const theirs = [...w.projectiles, ...w.drones].filter((e) => e.alive);
  assert.equal(theirs.length, maxActive);
  return { w, s, t, theirs, maxActive };
}

const KNIVES = byId('polite_disagreement');
const DRONES: ShipConfig = {
  ...KNIVES,
  primary: { ...ABILITIES.summon.defaults, name: 'Drones', type: 'summon', crewFromShip: false } as Ability,
};
for (const [what, cfg] of [
  ['shots', KNIVES],
  ['drones', DRONES],
] as const) {
  test(`a ship has its own limit of ${what}, whatever an enemy of its kind has out`, () => {
    const { w, s, maxActive } = twinWithItsLimitOut(cfg);
    assert.equal(launchesLeft(w, s, maxActive), maxActive);
  });

  test(`${what} that the subverter turned do not use up the limit of the ship that took them`, () => {
    const { w, s, theirs, maxActive } = twinWithItsLimitOut(cfg);
    turnTo(w, s, theirs);
    assert.equal(launchesLeft(w, s, maxActive), maxActive);
  });

  test(`${what} turned back to the ship that launched them use up its limit again`, () => {
    const { w, s, t, theirs, maxActive } = twinWithItsLimitOut(cfg);
    turnTo(w, s, theirs);
    turnTo(w, t, theirs);
    assert.equal(launchesLeft(w, t, maxActive), 0);
  });
}

/** Whether a Concord Explorer's pulse catches a big shot beside it, whose edge is `clear` units outside the pulse. */
function caughtByThePulse(clear: number) {
  const { w, s, t } = duel('concord_explorer', 'talon_interceptor');
  const reach = ability(s.cfg, 'secondary', 'area').radius;
  t.x = s.x + 1500;
  t.y = s.y; // out of the pulse itself
  w.step([{}, { primary: true }]);
  const shot = w.projectiles[0];
  shot.r = 20;
  Object.assign(shot, { x: s.x, y: s.y + reach + shot.r + clear, vx: s.vx, vy: s.vy });
  w.step([{ secondary: true }]);
  return !shot.alive;
}

test('a pulse catches a shot whose edge is inside it, as it does a ship', () => {
  assert.equal(caughtByThePulse(-5), true, 'edge 5 inside, centre 15 outside');
  assert.equal(caughtByThePulse(5), false, 'edge 5 outside');
});

test('a psychic storm lingers and burns whoever stays in it', () => {
  const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
  const zone = ability(s.cfg, 'secondary', 'projectile').zone!;
  t.x = 300;
  until(w, () => w.zones.length > 0, 1, [{ secondary: true }]); // (until it hits)
  assert.equal(w.zones.length, 1);
  const crew = t.crew;
  hold(w, 2, [{}], t);
  assert.ok(Math.abs(crew - t.crew - zone.damagePerSecond * 2) <= 1, `lost ${crew - t.crew}`);
  run(w, zone.duration);
  assert.equal(w.zones.length, 0);
});

test("the flash rifle locks the target's helm", () => {
  const { w, t } = duel('formic_breaker', 'dominion_wedge');
  w.step([{ primary: true }, {}]);
  assert.ok(t.status.freeze > 0);
  w.step([{}, { left: true, thrust: true }]);
  assert.equal(t.angle, 0);
  assert.ok(t.vx > 0, 'engines still work');
});

/** How the pulse of this ship is drawn. */
function pulseLook(cfg: ShipConfig) {
  const { w } = duel(cfg.id, 'talon_interceptor', { aCfg: cfg });
  w.drainEvents();
  w.step([{ secondary: true }, {}]);
  return eventsOf(w, 'pulse')[0]?.look;
}

test('each area pulse is drawn the way it works, unless its config picks a look', () => {
  assert.equal(pulseLook(byId('concord_explorer')), 'deflector');
  assert.equal(pulseLook(byId('hex_bloom')), 'emp');
  assert.equal(pulseLook(byId('polite_disagreement')), 'glyphs');
  const cfg = byId('concord_explorer');
  assert.equal(pulseLook({ ...cfg, secondary: { ...cfg.secondary, look: 'plain' } as Ability }), 'plain');
});

/** The Bastion Carrier fires its flak ring with the dominion wedge `at` this far to its right, and steps until the first shells burst. */
function flakVolley(at: number) {
  const d = duel('bastion_carrier', 'dominion_wedge');
  const { w, t } = d;
  t.x = at;
  w.step([{ primary: true }]);
  until(w, () => w.zones.length > 0, 1);
  return { ...d, flak: ability(d.s.cfg, 'primary', 'projectile').flak! };
}

test('a flak shell bursts at the end of its life into a cloud that hits each enemy once', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const shells = ability(s.cfg, 'primary', 'projectile');
  assert.equal(w.zones.length, shells.count, 'every shell of the ring burst');
  assert.ok(w.zones.every((z) => z.look === 'flak' && z.radius === flak.radius));
  near(w.time, shells.lifetime, 2 * w.dt, 'burst at');
  const cloud = w.zones[0];
  const crew = t.crew;
  t.x = cloud.x;
  t.y = cloud.y;
  hold(w, flak.duration / 2, [{}], t);
  assert.equal(crew - t.crew, flak.damage, 'hit once however long it stays');
  run(w, flak.duration);
  assert.equal(w.zones.length, 0, 'the clouds clear');
});

test('a flak shell that touches an enemy bursts there, without hitting it twice', () => {
  const { w, s, t, flak } = flakVolley(250);
  assert.ok(w.time < ability(s.cfg, 'primary', 'projectile').lifetime - 0.1, `burst at ${w.time}`);
  assert.equal(w.zones.length, 1);
  hold(w, flak.duration, [{}], t);
  assert.equal(crewLost(t), flak.damage);
});

/** Puts a ship `out` beyond a place, as seen from `middle`, facing straight back in through it. */
function faceInThrough(ship: Ship, place: Point, middle: Point, out: number) {
  const far = Math.hypot(place.x - middle.x, place.y - middle.y);
  const ux = (place.x - middle.x) / far,
    uy = (place.y - middle.y) / far;
  put(ship, place.x + ux * out, place.y + uy * out, { angle: radians(Math.atan2(-uy, -ux)) });
}

test('a flak cloud shreds the enemy shots that fly into it and spares its own side', () => {
  const { w, s, t, flak } = flakVolley(1500);
  const [home, target] = w.zones;
  // The enemy fires from outside the ring straight in through one cloud...
  faceInThrough(t, target, { x: s.x, y: s.y }, flak.radius + 120);
  // ...while the carrier sits in another of its own.
  put(s, home.x, home.y);
  const crew = s.crew;
  w.step([{}, { primary: true }]);
  const incoming = w.projectiles.filter((p) => p.owner === t);
  assert.ok(incoming.length > 0);
  hold(w, 0.4, [{}], s);
  assert.ok(
    incoming.every((p) => !p.alive),
    'the enemy shots were shot down',
  );
  assert.ok(
    incoming.every((p) => Math.hypot(p.x - target.x, p.y - target.y) <= flak.radius + p.r + 20),
    'in the cloud',
  );
  assert.equal(s.crew, crew, 'the carrier is not hurt by its own flak');
});

test('a flak shell that is shot down bursts', () => {
  const { w, s } = duel('bastion_carrier', 'dominion_wedge');
  w.step([{ primary: true }]);
  const shell = w.projectiles.find((p) => p.owner === s)!;
  shootDown(w, shell);
  assert.equal(w.zones.length, 1);
  assert.equal(w.zones[0].look, 'flak');
  assert.equal(w.zones[0].x, shell.x);
});

test('a singularity charge that hits a drone opens its well there', () => {
  const { w, t } = duel('singularity_frigate', 'red_marlin');
  t.x = 300;
  w.useAbility(t, 'secondary');
  const decoy = put(w.drones[0], 150, 400);
  t.y = 1000; // only the decoy is in the way
  w.step([{ secondary: true }]);
  const charge = w.projectiles[0];
  until(w, () => !charge.alive, charge.lifetime + 1);
  assert.ok(charge.age < charge.lifetime, 'it hit something');
  assert.equal(w.wells.length, 1);
  assert.ok(w.arena.distance(w.wells[0], decoy) < decoy.r + charge.r + 10);
});

test('a gravity well pulls nothing beyond its radius', () => {
  const { w, s, t } = duel('singularity_frigate', 'dominion_wedge', { rules: weightless });
  t.x = 2000;
  t.y = 900;
  const well = fireSingularity(w, 2);
  for (const [gap, pulled] of [
    [-10, true],
    [10, false],
  ] as const) {
    put(t, well.x, well.y + well.radius + gap);
    put(s, well.x - 1000, s.y);
    w.step([{}]);
    assert.equal(t.vy < 0, pulled, `${gap} from its edge`);
  }
});

/** Shuts down a ship that has been holding its primary (or has used its secondary) for a moment. */
function shutDownWhile(cfg: ShipConfig, slot: 'primary' | 'secondary') {
  const d = duel('hex_bloom', cfg.id, { bCfg: cfg });
  run(d.w, 0.2, [{}, { [slot]: true }]);
  return {
    ...d,
    shutdown: () => {
      d.w.useAbility(d.s, 'secondary');
      assert.ok(d.t.status.shutdown > 0);
      d.w.drainEvents();
    },
  };
}

const CUT_SHORT = [
  ['veiled_crescent', 'primary', 'charging', 'a charge'],
  ['umbral_weaver', 'primary', 'sweep', 'a sweep'],
  ['chrome_raider', 'secondary', 'spool', 'a teleport spooling up'],
  ['dominion_wedge', 'secondary', 'channel', 'a held ability'],
  ['red_marlin', 'primary', 'holdCharge', 'a held charge'],
] as const;
for (const [id, slot, what, doing] of CUT_SHORT) {
  /** A ship shut down as it was using its ability, and what it then finishes. */
  const shutDown = () => {
    const { w, s, t, shutdown } = shutDownWhile(byId(id), slot);
    assert.ok(t[what], `${id} is using it`);
    shutdown();
    const finished = () => eventsOf(w, 'beam').length + eventsOf(w, 'teleport').length + eventsOf(w, 'ability').length;
    return { w, s, t, finished };
  };

  test(`a shutdown cuts short ${doing}`, () => {
    const { w, t } = shutDown();
    if (what !== 'holdCharge') assert.equal(t[what], null, 'at once'); // a held charge drains away on the next step
    assert.equal(t.tractorTarget, null);
    w.step([{}, {}]);
    assert.equal(t[what], null);
  });

  test(`${doing} cut short by a shutdown is not finished afterwards`, () => {
    const { w, s, finished } = shutDown();
    w.step([{}, {}]);
    run(w, ability(s.cfg, 'secondary', 'area').status!.duration + 1);
    assert.equal(finished(), 0);
    assert.equal(w.projectiles.length, 0);
  });
}

/** A pulse just set off among an enemy ship, both sides' drones and shots, an asteroid in reach and one out of it. */
function pulsed() {
  const carrier = { ...byId('concord_explorer'), primary: byId('hive_kraken').secondary }; // with drones of its own
  const { w, s, t } = duel('concord_explorer', 'bastion_carrier', { aCfg: carrier, rules: weightless });
  const ab = ability(s.cfg, 'secondary', 'area');
  t.x = s.x + 150;
  w.useAbility(t, 'secondary');
  const enemyDrone = w.drones[0];
  w.useAbility(s, 'primary');
  const ownDrone = w.drones.find((d) => d.owner === s)!;
  const shot = (owner: typeof s, x: number, gravity: boolean) => {
    fireProjectiles(w, owner, ability(byId('talon_interceptor'), 'primary', 'projectile'));
    return Object.assign(w.projectiles[w.projectiles.length - 1], { x: s.x + x, y: s.y, vx: 0, vy: 0, gravity });
  };
  const kinetic = shot(t, -100, true),
    energy = shot(t, -100, false),
    own = shot(s, -100, true),
    ownEnergy = shot(s, -100, false);
  put(enemyDrone, s.x, s.y + 120);
  put(ownDrone, s.x, s.y + 120);
  const asteroid = stillAsteroid(w, s.x, s.y - 120, 20);
  const farAsteroid = stillAsteroid(w, s.x, s.y - ab.radius - 25, 20);
  assert.ok(w.useAbility(s, 'secondary'));
  return { ab, t, enemyDrone, ownDrone, kinetic, energy, own, ownEnergy, asteroid, farAsteroid };
}
const velocity = (e: { vx: number; vy: number }) => [Math.round(e.vx) + 0, Math.round(e.vy) + 0];

test('a pulse pushes enemy ships and drones away', () => {
  const { ab, t, enemyDrone } = pulsed();
  assert.deepEqual(velocity(t), [ab.push, 0]);
  assert.deepEqual(velocity(enemyDrone), [0, ab.push]);
});

test('a pulse pushes asteroids away, half as hard', () => {
  const { ab, asteroid } = pulsed();
  assert.deepEqual(velocity(asteroid), [0, -ab.push / 2]);
});

test('a pulse pushes kinetic shots away', () => {
  const { ab, kinetic } = pulsed();
  assert.deepEqual(velocity(kinetic), [-ab.push, 0]);
  assert.ok(kinetic.alive);
});

test('a pulse wipes out energy shots', () => assert.equal(pulsed().energy.alive, false));

test("a pulse spares its own side's drones and shots", () => {
  const { ownDrone, own, ownEnergy } = pulsed();
  assert.deepEqual([velocity(ownDrone), velocity(own), ownEnergy.alive], [[0, 0], [0, 0], true]);
});

test('a pulse does not reach an asteroid beyond its radius', () =>
  assert.deepEqual(velocity(pulsed().farAsteroid), [0, 0]));

test('a flak cloud hits an asteroid once however long it stays', () => {
  const { w, flak } = flakVolley(1500);
  const asteroid = stillAsteroid(w, w.zones[0].x, w.zones[0].y, 30);
  const hp = asteroid.hp;
  assert.ok(hp > flak.damage * 2);
  hold(w, flak.duration / 2, [{}], asteroid);
  assert.equal(asteroid.hp, hp - flak.damage);
});
