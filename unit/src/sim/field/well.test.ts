// The small black hole in the middle of a singularity's well: what crashes into it, and what it stops.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import { byId, duel, run, put, crewLost, eventsOf, weightless, withAbility, stillAsteroid } from '../arena.ts';
import { radians } from '../../../../src/maths/angles.ts';
import type { Part, Platform, Ship, ProjectileSpec } from '../../../../src/sim/world/entities.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { BeamAbility, ShipConfig } from '../../../../src/config/types.ts';
import { spotBehind, teleport } from '../../../../src/sim/abilities/teleport.ts';
import { latchTo } from '../../../../src/sim/drone/boarding.ts';
import { partReach } from '../../../../src/sim/turn/flagship.ts';
import { banks } from '../../../../src/sim/projectile/bouncing.ts';
import { layMine } from '../../../../src/sim/abilities/gear.ts';
import { reachOf } from '../../../../src/sim/hazards/platform.ts';
import { arcsOnTo } from '../../../../src/sim/beam/targets.ts';
import { fireBeam } from '../../../../src/sim/beam/beam.ts';
import { fireProjectiles } from '../../../../src/sim/projectile/volley.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { spawnPowerUp } from '../../../../src/sim/hazards/power-up.ts';
import { open, scene } from './singularity.set-up.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');
const CORE = CHARGE.well!.coreRadius!;

/** Whether this ship has had a drone of its own dock. */
const docked = (w: Fight, ship: Ship) => eventsOf(w, 'dock').some((e) => e.id === ship.id);

test('a ship that flies into a singularity bounces off, as hurt as by the central body at that speed', () => {
  const hit = (into: 'well' | 'centralBody') => {
    const { w, s, well } = scene();
    const body = into === 'well' ? well : w.centralBody;
    put(s, body.x - body.r - s.r - 5, body.y, { vx: 250 });
    run(w, 0.1);
    return { lost: crewLost(s), vx: s.vx };
  };
  const { lost, vx } = hit('well');
  assert.ok(lost > 0 && vx < 0, `lost ${lost}, vx ${vx}`);
  assert.deepEqual({ lost, vx }, hit('centralBody'));
});

test('it hurts the ship that made it too', () => {
  const { w, s } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
  open(w, s, 60, 400);
  s.vx = 250;
  run(w, 0.2);
  assert.ok(crewLost(s) > 0);
  assert.ok(s.vx < 0);
});

test('its pull drags a ship at rest nearby into it', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
  t.x = 2000;
  open(w, t, 150, 400, true);
  run(w, 2);
  assert.ok(crewLost(s) > 0);
});

test('a shield stops the harm, not the bounce', () => {
  const { w, s } = scene();
  Object.assign(s, { x: 200, vx: 250, invuln: 5 });
  run(w, 0.5);
  assert.equal(crewLost(s), 0);
  assert.ok(s.vx < 0);
});

test('once it has collapsed there is nothing left to hit', () => {
  const { w, s, well } = scene();
  run(w, well.duration + 0.1);
  s.vx = 250;
  run(w, 2);
  assert.equal(crewLost(s), 0);
  assert.equal(s.vx, 250);
});

test('a well without a coreRadius lets everything through', () => {
  const { w, s, well } = scene();
  well.r = 0;
  s.vx = 250;
  run(w, 2);
  assert.equal(crewLost(s), 0);
  assert.equal(s.vx, 250);
});

test('asteroids, drones and power-ups that touch it are destroyed, and an asteroid leaves no pieces', () => {
  const { w, t, well } = scene('iron_swarm', { b: 'red_marlin' });
  w.spawnAsteroid({ x: well.x + CORE + 50, y: well.y, vx: -100, vy: 0, r: 40 });
  w.useAbility(t, 'secondary');
  put(w.drones[0], well.x, well.y + CORE + 5);
  const p = put(spawnPowerUp(w)!, well.x, well.y - CORE - 5, { presence: 1 });
  run(w, 0.3);
  assert.deepEqual([w.asteroids.length, w.drones.length, p.alive], [0, 0, false]);
});

/** A singularity with the enemy just beyond it. */
function enemyBehind() {
  const all = scene();
  Object.assign(all.t, { x: 400, y: 400 });
  return all;
}

/** A shot like the singularity charge without its well, fired at the singularity from 100 to the left, as it is half a second later. */
function shotAtIt(patch: object) {
  const { w, s, t } = enemyBehind();
  spawnProjectile(w, s, {
    x: 200,
    y: 400,
    angle: radians(0),
    ab: { ...CHARGE, well: undefined, speed: 400, damage: 1, lifetime: 3, radius: 3, ...patch },
  });
  const [shot] = w.projectiles;
  run(w, 0.5);
  return { w, t, shot };
}

test('it stops shots', () => {
  const { shot, t } = shotAtIt({});
  assert.deepEqual([shot.alive, crewLost(t)], [false, 0]);
});

test('it turns back the shots that bounce', () => {
  const { shot } = shotAtIt({ bounces: 1 });
  assert.ok(shot.alive && shot.vx < 0);
});

test('a bomb goes off on it', () => {
  const { t } = shotAtIt({ explode: { radius: 200, damage: 3 } });
  assert.equal(crewLost(t), 3);
});

const BEAM = { range: 600, damage: 2, color: '#ffffff' };

test('it stops a beam', () => {
  const { w, s, t } = enemyBehind();
  const length = fireBeam(w, s, BEAM, radians(0));
  near(length, 300 - CORE - s.r, 1e-6, 'length');
  assert.equal(crewLost(t), 0);
  w.wells.length = 0;
  fireBeam(w, s, BEAM, radians(0));
  assert.equal(crewLost(t), 2);
});

test('lightning arcs round it to nobody behind', () => {
  const { w, s, t } = enemyBehind();
  fireBeam(w, s, { ...BEAM, chain: { jumps: 1, range: 400 } }, radians(0));
  assert.equal(crewLost(t), 0);
});

test('a claw that touches it goes home', () => {
  const { w, s } = scene('scrap_crusher');
  fireProjectiles(w, s, ability(s.cfg, 'secondary', 'projectile'));
  const [claw] = w.projectiles;
  Object.assign(claw, { x: 300 - CORE - claw.r - 2, y: 400 });
  run(w, 0.05);
  assert.equal(claw.returning, true);
});

const BLINKS = withAbility('teardrop_probe', 'secondary', {
  type: 'blink',
  distance: 300,
  energyCost: 0,
  invulnerableTime: 0,
  pathDamage: 0,
  color: '#ffffff',
});

test('a blink never lands in it, but beyond', () => {
  const { w, s, well } = scene('teardrop_probe', { aCfg: BLINKS });
  w.useAbility(s, 'secondary');
  assert.ok(s.x > well.x + well.r + s.r, `landed at ${s.x}`);
});

test('a drone on its way home flies round it', () => {
  const { w, s, t, well } = scene('dominion_wedge', { b: 'bastion_carrier' });
  Object.assign(t, { x: 0, y: 400 });
  s.x = -2000;
  w.useAbility(t, 'secondary');
  const [d] = w.drones;
  assert.ok(d, 'it launched one');
  put(d, well.x + 250, 400, { vx: -d.ab.speed, returning: true });
  run(w, 3);
  assert.equal(docked(w, t), true);
});

test('a well that opens as its charge runs out pulls every shot from the next step, whichever was fired first', () => {
  const { w, s } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
  const rest = (x: number, ab: ProjectileSpec) => spawnProjectile(w, s, { x, y: 400, angle: radians(0), speed: 0, ab });
  const slug: ProjectileSpec = { ...CHARGE, well: undefined, gravity: true, mass: 1, lifetime: 9 };
  const before = rest(400, slug);
  rest(500, { ...CHARGE, lifetime: w.dt });
  const after = rest(600, slug);
  w.step([]);
  assert.deepEqual([w.wells.length, before.vx, after.vx], [1, 0, 0]);
  w.step([]);
  assert.ok(before.vx > 0 && after.vx < 0);
});

/** As much of a platform, or of a flagship's part, with a long beam as its reach is read from. */
const LONG_GUN = {
  x: 0,
  y: 400,
  r: 10,
  angle: radians(0),
  spec: { range: 900 },
  owner: { cfg: { flagship: { nose: { range: 900 } } } },
};

test('the beams of platforms and flagships reach no further', () => {
  const { w } = scene();
  const platform = LONG_GUN as unknown as Platform,
    part = LONG_GUN as unknown as Part;
  const reach = 300 - CORE - 10;
  assert.deepEqual([reachOf(w, platform), partReach(w, part)], [reach, reach]);
  w.wells.length = 0;
  assert.equal(reachOf(w, platform), 900);
});

test('lightning that strikes it arcs on from there, and the pilot knows', () => {
  const { w, s, t } = scene();
  Object.assign(t, { x: 200, y: 500 }); // (on the side that was struck)
  const beam: BeamAbility = {
    ...ability(byId('storm_herald'), 'primary', 'beam'),
    range: 600,
    chain: { jumps: 1, range: 400 },
    damage: 2,
  };
  assert.equal(arcsOnTo(w, s, t, beam, radians(0)), true);
  // A sweep arcs on from it only once, also if it has been over the central body (-1) before.
  const hitSet = new Set([-1]);
  fireBeam(w, s, beam, radians(0), { hitSet });
  const crew = t.crew;
  assert.ok(crewLost(t) > 0);
  t.id = 5000; // (or it would be passed over for having been hit)
  fireBeam(w, s, beam, radians(0), { hitSet });
  assert.equal(t.crew, crew);
});

/** A ship that lays mines, right beside the singularity, where one would land on it. */
function mineLayerByIt() {
  const all = scene('iron_swarm', {
    aCfg: {
      ...byId('iron_swarm'),
      gear: { mineLayer: { every: 1, damage: 1, lifetime: 9, triggerRadius: 50 } },
    } as ShipConfig,
  });
  Object.assign(all.s, { x: all.well.x + all.s.r + 25, y: all.well.y });
  return all;
}

test('no mine is laid on it', () => {
  const { w, s } = mineLayerByIt();
  layMine(w, s);
  assert.equal(w.projectiles.length, 0);
  w.wells.length = 0;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
});

test('a shot that goes through asteroids banks off it', () => {
  const { w, s, well } = mineLayerByIt();
  w.wells.length = 0;
  layMine(w, s);
  const shot = { ...w.projectiles[0], banks: 1, pierces: true };
  assert.deepEqual([banks(shot, well), banks(shot, stillAsteroid(w, 0, 0, 20))], [true, false]);
});

test('no teleport lands on it behind an enemy', () => {
  const { w, s, well } = scene('paradox_box');
  assert.equal(spotBehind(w, s, { x: well.x + 200, y: well.y }, radians(0), 200), null);
});

/** Where the ship's teleport to somewhere at random takes it from (0, 400), with the same random numbers each time. */
function randomTeleport(w: Fight, s: Ship) {
  w.rng.state = 7;
  Object.assign(s, { x: 0, y: 400 });
  teleport(w, s, { destination: 'random', color: '#ffffff' }, ability(byId('fold_navigator'), 'secondary', 'teleport'));
  return { x: s.x, y: s.y };
}

test('a teleport to somewhere at random does not land on it', () => {
  const { w, s, t, well } = scene('paradox_box');
  // Where the teleport goes, it doesn't once a singularity is there.
  const at = randomTeleport(w, s);
  Object.assign(well, at);
  assert.ok(w.arena.distance(randomTeleport(w, s), at) > CORE + s.r);
  assert.equal(t.alive, true);
});

/** Where the next power-up arrives, with the same random numbers each time. */
function powerUpArrival(w: Fight) {
  w.rng.state = 7;
  w.powerUps.length = 0;
  const { x, y } = spawnPowerUp(w)!;
  return { x, y };
}

test('no power-up arrives on it', () => {
  const { w, well } = scene();
  Object.assign(well, powerUpArrival(w));
  assert.ok(w.clearOfSolidBodies(powerUpArrival(w), w.game.powerUps.radius));
});

/**
 * A boarder latched on to an enemy between the central body and a singularity, with nothing left to drain. Its ship is
 * this far from the enemy along x, and at height `y`.
 */
function boardedBetween(along: number, y: number) {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: w.centralBody.r + t.r + 60, y: 0 });
  Object.assign(s, { x: t.x + along, y });
  open(w, t, t.x + t.r + 20, 0).t = 99;
  w.useAbility(s, 'secondary');
  const d = w.drones.find((one) => one.type === 'boarder')!;
  Object.assign(d, { attached: t, drain: 0, x: t.x + t.r, y: 0 });
  latchTo(w, d, t);
  return { w, s, d };
}

test('a boarder let go between the central body and a singularity is put down clear of both, and gets home', () => {
  const { w, s, d } = boardedBetween(0, 700);
  w.step([]);
  assert.equal(d.attached, null);
  assert.ok(d.alive && w.clearOfSolidBodies(d, d.r), `at ${d.x}, ${d.y}`);
  run(w, 9);
  assert.ok(docked(w, s));
});

test('a boarder let go between the central body and a singularity goes where there is room, though its ship is beyond the singularity', () => {
  const { w, d } = boardedBetween(700, 0);
  w.step([]);
  assert.ok(d.alive && w.clearOfSolidBodies(d, d.r), `at ${d.x}, ${d.y}`);
});

for (const [dx, dy] of [
  [-250, 30],
  [-300, 30],
  [-200, 40],
  [-150, 50],
  [25, 125],
  [-100, 100],
])
  test(`a fighter on its way home round the central body doesn't dodge that into a singularity at ${dx}, ${dy}`, () => {
    const { w, s, t } = duel('bastion_carrier', 'dominion_wedge', { rules: weightless });
    Object.assign(t, { x: 2000, y: -1200 });
    Object.assign(s, { x: 600, y: 0 });
    open(w, t, dx, dy).t = 99;
    w.useAbility(s, 'secondary');
    const [d] = w.drones;
    put(d, -500, 2, { vx: d.ab.speed, returning: true });
    run(w, 8);
    assert.ok(docked(w, s));
  });
