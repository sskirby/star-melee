// The small black hole in the middle of a singularity's well: what crashes into it, and what it stops.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { byId, duel, run, weightless, withAbility } from './arena.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { Part, Platform, ShotSpec } from '../../../src/sim/entities.ts';
import type { BeamAbility, ShipConfig } from '../../../src/config/types.ts';
import { foldSpot, jump } from '../../../src/sim/abilities.ts';
import { latchTo } from '../../../src/sim/drones.ts';
import { partReach } from '../../../src/sim/flagship.ts';
import { banks, layMine } from '../../../src/sim/gear.ts';
import { reachOf } from '../../../src/sim/platforms.ts';
import { arcsOnTo, fireBeam } from '../../../src/sim/beams.ts';
import { fireProjectiles, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { spawnPowerUp } from '../../../src/sim/power-ups.ts';
import { open, scene } from './singularity.set-up.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');
const CORE = CHARGE.well!.coreRadius!;

test('a ship that flies into a singularity bounces off, as hurt as by the central body at that speed', () => {
  const hit = (into: 'well' | 'centralBody') => {
    const { w, s, well } = scene();
    const body = into === 'well' ? well : w.centralBody;
    Object.assign(s, { x: body.x - body.r - s.r - 5, y: body.y, vx: 250, vy: 0 });
    run(w, 0.1);
    return { lost: s.cfg.crew - s.crew, vx: s.vx };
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
  assert.ok(s.crew < s.cfg.crew);
  assert.ok(s.vx < 0);
});

test('its pull drags a ship at rest nearby into it', () => {
  const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
  t.x = 2000;
  open(w, t, 150, 400, true);
  run(w, 2);
  assert.ok(s.crew < s.cfg.crew);
});

test('a shield stops the harm, not the bounce', () => {
  const { w, s } = scene();
  Object.assign(s, { x: 200, vx: 250, invuln: 5 });
  run(w, 0.5);
  assert.equal(s.crew, s.cfg.crew);
  assert.ok(s.vx < 0);
});

test('once it has collapsed there is nothing left to hit', () => {
  const { w, s, well } = scene();
  run(w, well.duration + 0.1);
  s.vx = 250;
  run(w, 2);
  assert.equal(s.crew, s.cfg.crew);
  assert.equal(s.vx, 250);
});

test('a well without a coreRadius lets everything through', () => {
  const { w, s, well } = scene();
  well.r = 0;
  s.vx = 250;
  run(w, 2);
  assert.equal(s.crew, s.cfg.crew);
  assert.equal(s.vx, 250);
});

test('rocks, drones and power-ups that touch it are destroyed, and a rock leaves no pieces', () => {
  const { w, t, well } = scene('iron_swarm', { b: 'red_marlin' });
  w.spawnAsteroid({ x: well.x + CORE + 50, y: well.y, vx: -100, vy: 0, r: 40 });
  w.useAbility(t, 'secondary');
  Object.assign(w.drones[0], { x: well.x, y: well.y + CORE + 5, vx: 0, vy: 0 });
  const p = spawnPowerUp(w)!;
  Object.assign(p, { x: well.x, y: well.y - CORE - 5, vx: 0, vy: 0, presence: 1 });
  run(w, 0.3);
  assert.deepEqual([w.asteroids.length, w.drones.length, p.alive], [0, 0, false]);
});

test('it stops shots, turns back those that bounce, and a bomb goes off on it', () => {
  const at = (patch: object) => {
    const { w, s, t } = scene();
    t.x = 400;
    t.y = 400;
    spawnProjectile(w, s, {
      x: 200,
      y: 400,
      angle: radians(0),
      ab: { ...CHARGE, well: undefined, speed: 400, damage: 1, lifetime: 3, radius: 3, ...patch },
    });
    const [shot] = w.projectiles;
    run(w, 0.5);
    return { w, t, shot };
  };
  const plain = at({});
  assert.deepEqual([plain.shot.alive, plain.t.crew], [false, plain.t.cfg.crew]);
  const bounced = at({ bounces: 1 });
  assert.ok(bounced.shot.alive && bounced.shot.vx < 0);
  const bomb = at({ explode: { radius: 200, damage: 3 } });
  assert.equal(bomb.t.crew, bomb.t.cfg.crew - 3);
});

test('it stops a beam, and lightning arcs round it to nobody behind', () => {
  const { w, s, t } = scene();
  Object.assign(t, { x: 400, y: 400 });
  const beam = { range: 600, damage: 2, color: '#ffffff' };
  const length = fireBeam(w, s, beam, radians(0));
  assert.ok(Math.abs(length - (300 - CORE - s.r)) < 1e-6, `${length}`);
  fireBeam(w, s, { ...beam, chain: { jumps: 1, range: 400 } }, radians(0));
  assert.equal(t.crew, t.cfg.crew);
  w.wells.length = 0;
  fireBeam(w, s, beam, radians(0));
  assert.equal(t.crew, t.cfg.crew - 2);
});

test('a claw that touches it goes home', () => {
  const { w, s } = scene('scrap_krusha');
  fireProjectiles(w, s, ability(s.cfg, 'secondary', 'projectile'));
  const [claw] = w.projectiles;
  Object.assign(claw, { x: 300 - CORE - claw.r - 2, y: 400 });
  run(w, 0.05);
  assert.equal(claw.returning, true);
});

test('a blink never lands in it, but beyond', () => {
  const { w, s, well } = scene('teardrop_probe', {
    aCfg: withAbility('teardrop_probe', 'secondary', {
      type: 'blink',
      distance: 300,
      energyCost: 0,
      invulnerableTime: 0,
      pathDamage: 0,
      color: '#ffffff',
    }),
  });
  w.useAbility(s, 'secondary');
  assert.ok(s.x > well.x + well.r + s.r, `landed at ${s.x}`);
});

test('a drone on its way home flies round it', () => {
  const { w, t, well } = scene('dominion_wedge', { b: 'bastion_carrier' });
  Object.assign(t, { x: 0, y: 400 });
  w.ships[0].x = -2000;
  w.useAbility(t, 'secondary');
  const [d] = w.drones;
  assert.ok(d, 'it launched one');
  Object.assign(d, { x: well.x + 250, y: 400, vx: -d.ab.speed, vy: 0, returning: true });
  run(w, 3);
  assert.equal(
    w.events.some((e) => e.type === 'dock' && e.id === t.id),
    true,
  );
});

test('a well that opens as its charge runs out pulls every shot from the next step, whichever was fired first', () => {
  const { w, s } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
  const rest = (x: number, ab: ShotSpec) => spawnProjectile(w, s, { x, y: 400, angle: radians(0), speed: 0, ab });
  const slug: ShotSpec = { ...CHARGE, well: undefined, gravity: true, mass: 1, lifetime: 9 };
  const before = rest(400, slug);
  rest(500, { ...CHARGE, lifetime: w.dt });
  const after = rest(600, slug);
  w.step([]);
  assert.deepEqual([w.wells.length, before.vx, after.vx], [1, 0, 0]);
  w.step([]);
  assert.ok(before.vx > 0 && after.vx < 0);
});

test('the beams of platforms and flagships reach no further', () => {
  const { w } = scene();
  const gun = {
    x: 0,
    y: 400,
    r: 10,
    angle: radians(0),
    spec: { range: 900 },
    owner: { cfg: { flagship: { nose: { range: 900 } } } },
  };
  const reach = 300 - CORE - 10;
  assert.deepEqual([reachOf(w, gun as unknown as Platform), partReach(w, gun as unknown as Part)], [reach, reach]);
  w.wells.length = 0;
  assert.equal(reachOf(w, gun as unknown as Platform), 900);
});

test('lightning that strikes it arcs on from there, and the pilot knows', () => {
  const { w, s, t } = scene();
  Object.assign(t, { x: 200, y: 500 }); // (on the side that was struck)
  const beam: BeamAbility = {
    ...ability(byId('psion_arbiter'), 'primary', 'beam'),
    range: 600,
    chain: { jumps: 1, range: 400 },
    damage: 2,
  };
  assert.equal(arcsOnTo(w, s, beam, radians(0), 3, t), true);
  // A sweep arcs on from it only once, also if it has been over the central body (-1) before.
  const hitSet = new Set([-1]);
  fireBeam(w, s, beam, radians(0), { hitSet });
  const crew = t.crew;
  assert.ok(crew < t.cfg.crew);
  t.id = 5000; // (or it would be passed over for having been hit)
  fireBeam(w, s, beam, radians(0), { hitSet });
  assert.equal(t.crew, crew);
});

test('no mine is laid on it, and a shot that goes through rocks banks off it', () => {
  const { w, s, well } = scene('iron_swarm', {
    aCfg: {
      ...byId('iron_swarm'),
      gear: { mineLayer: { every: 1, damage: 1, lifetime: 9, triggerRadius: 50 } },
    } as ShipConfig,
  });
  Object.assign(s, { x: well.x + s.r + 25, y: well.y });
  layMine(w, s);
  assert.equal(w.projectiles.length, 0);
  w.wells.length = 0;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
  const shot = { ...w.projectiles[0], banks: 1, pierces: true };
  assert.deepEqual(
    [banks(shot, well), banks(shot, w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 20 }))],
    [true, false],
  );
});

test('no jump lands on it: not behind an enemy, nor somewhere at random', () => {
  const { w, s, t, well } = scene('paradox_box');
  assert.equal(foldSpot(w, s, { x: well.x + 200, y: well.y }, radians(0), 200), null);
  // Where a random jump goes with these random numbers, it doesn't once a singularity is there.
  const land = () => {
    w.rng.state = 7;
    Object.assign(s, { x: 0, y: 400 });
    jump(w, s, { destination: 'random', color: '#ffffff' }, ability(byId('fold_navigator'), 'secondary', 'teleport'));
    return { x: s.x, y: s.y };
  };
  const at = land();
  Object.assign(well, at);
  assert.ok(w.arena.distance(land(), at) > CORE + s.r);
  assert.equal(t.alive, true);
});

test('no power-up arrives on it', () => {
  const { w, well } = scene();
  const arrives = () => {
    w.rng.state = 7;
    w.powerUps.length = 0;
    const { x, y } = spawnPowerUp(w)!;
    return { x, y };
  };
  Object.assign(well, arrives());
  assert.ok(w.clearOfBodies(arrives(), w.game.powerUps.radius));
});

test('a boarder let go between the central body and a singularity is put down clear of both, and gets home', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: w.centralBody.r + t.r + 60, y: 0 });
  Object.assign(s, { x: t.x, y: 700 });
  const well = open(w, t, t.x + t.r + 20, 0);
  well.t = 99;
  w.useAbility(s, 'secondary');
  const d = w.drones.find((one) => one.type === 'boarder')!;
  Object.assign(d, { attached: t, drain: 0, x: t.x + t.r, y: 0 });
  latchTo(w, d, t);
  w.step([]);
  assert.equal(d.attached, null);
  assert.ok(d.alive && w.clearOfBodies(d, d.r), `at ${d.x}, ${d.y}`);
  run(w, 9);
  assert.ok(w.events.some((e) => e.type === 'dock' && e.id === s.id));
});

test('a boarder let go between the central body and a singularity goes where there is room, though its ship is beyond the singularity', () => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: w.centralBody.r + t.r + 60, y: 0 });
  Object.assign(s, { x: t.x + 700, y: 0 });
  open(w, t, t.x + t.r + 20, 0).t = 99;
  w.useAbility(s, 'secondary');
  const d = w.drones.find((one) => one.type === 'boarder')!;
  Object.assign(d, { attached: t, drain: 0, x: t.x + t.r, y: 0 });
  latchTo(w, d, t);
  w.step([]);
  assert.ok(d.alive && w.clearOfBodies(d, d.r), `at ${d.x}, ${d.y}`);
});

test("a fighter on its way home round the central body doesn't dodge that into a singularity", () => {
  for (const [dx, dy] of [
    [-250, 30],
    [-300, 30],
    [-200, 40],
    [-150, 50],
    [25, 125],
    [-100, 100],
  ]) {
    const { w, s, t } = duel('bastion_carrier', 'dominion_wedge', { rules: weightless });
    Object.assign(t, { x: 2000, y: -1200 });
    Object.assign(s, { x: 600, y: 0 });
    open(w, t, dx, dy).t = 99;
    w.useAbility(s, 'secondary');
    const [d] = w.drones;
    Object.assign(d, { x: -500, y: 2, vx: d.ab.speed, vy: 0, returning: true });
    run(w, 8);
    assert.ok(
      w.events.some((e) => e.type === 'dock' && e.id === s.id),
      `${dx}, ${dy}`,
    );
  }
});
