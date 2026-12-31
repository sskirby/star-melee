// The small black hole in the middle of a singularity's well: what crashes into it, and what it stops.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { byId, duel, run, weightless, withAbility } from './arena.ts';
import { jokes } from '../replay/jokes.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs, willTrip } from '../../../src/ai/projectile.ts';
import { untilBlast } from '../../../src/ai/threats.ts';
import { radians, fromDegrees } from '../../../src/maths/angles.ts';
import type { Part, Platform, ShotSpec } from '../../../src/sim/entities.ts';
import type * as THREE from 'three';
import type { World, Ship, Well } from '../../../src/sim/sim.ts';
import type { BeamAbility, ShipConfig } from '../../../src/config/types.ts';
import { foldSpot, jump } from '../../../src/sim/abilities.ts';
import { latchTo } from '../../../src/sim/drones.ts';
import { partReach } from '../../../src/sim/flagship.ts';
import { banks, layMine } from '../../../src/sim/gear.ts';
import { reachOf } from '../../../src/sim/platforms.ts';
import { wellView } from '../../../src/render/fx/fields.ts';
import { WellView } from '../../../src/render/views/fields.ts';
import type { ViewHost } from '../../../src/render/views/view.ts';
import { arcsOnTo, fireBeam } from '../../../src/sim/beams.ts';
import { fireProjectiles, openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { spawnPowerUp } from '../../../src/sim/power-ups.ts';

const FRIGATE = 'singularity_frigate';
const CHARGE = ability(byId(FRIGATE), 'secondary', 'projectile');
const CORE = CHARGE.well!.coreRadius!;

/** Opens a singularity of `s`'s here, which pulls at nothing unless told to. */
function open(w: World, s: Ship, x: number, y: number, pulls = false): Well {
  openWell(w, spawnProjectile(w, s, { x, y, angle: radians(0), speed: 0, ab: CHARGE }));
  w.projectiles.length = 0;
  const well = w.wells.at(-1)!;
  if (!pulls) well.GM = 0;
  return well;
}

/** Two ships without gravity, the second far off, and a singularity 300 to the right of the first. */
function scene(a = 'iron_swarm', opts: { aCfg?: ShipConfig; b?: string } = {}) {
  const d = duel(a, opts.b ?? 'dominion_wedge', { rules: weightless, aCfg: opts.aCfg });
  d.t.x = 2000; d.t.y = -900;
  return { ...d, well: open(d.w, d.t, 300, 400) };
}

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
    t.x = 400; t.y = 400;
    spawnProjectile(w, s, { x: 200, y: 400, angle: radians(0), ab: { ...CHARGE, well: undefined, speed: 400, damage: 1, lifetime: 3, radius: 3, ...patch } });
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
  const { w, s, well } = scene('teardrop_probe', { aCfg: withAbility('teardrop_probe', 'secondary', { type: 'blink', distance: 300, energyCost: 0, invulnerableTime: 0, pathDamage: 0, color: '#ffffff' }) });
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
  assert.equal(w.events.some((e) => e.type === 'dock' && e.id === t.id), true);
});

test('a fast fatal crash into one gets a joke, by a name of its own', () => {
  const { w, s, well } = scene();
  s.crew = 1;
  s.vx = s.cfg.maxSpeed * 0.9;
  Object.assign(s, { x: well.x - 80 });
  run(w, 0.5);
  assert.equal(s.crashedInto?.what, 'singularity');
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: ['{body} 1, {ship} 0.'] }), [`The singularity 1, ${s.cfg.name} 0.`]);
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: ['{ship} met {body}. {body} won.'] }), [`${s.cfg.name} met the singularity. The singularity won.`]);
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: [''] }), [''], 'an empty line of a mod\'s');
});

test('the computer pilot steers clear of one in its way, and of no other', () => {
  const steers = (y: number) => {
    const { w, s } = scene('dominion_wedge');
    w.ships[1].cloak = 99; // nobody to fight
    Object.assign(s, { x: 0, y, vx: 200, vy: 0, angle: radians(0) });
    const pilot = new AIPilot(w, s), hole = pilot.fallsInto();
    const { left, right } = pilot.think();
    return { hole: hole?.kind ?? null, turns: left || right };
  };
  assert.deepEqual(steers(400), { hole: 'well', turns: true });
  assert.equal(steers(800).hole, null);
});

test('the computer pilot sees that one will be gone before it gets there', () => {
  const { w, s, well } = scene('dominion_wedge');
  s.vx = 200;
  well.t = 0.3;
  assert.equal(new AIPilot(w, s).fallsInto(), null);
});

test('the computer pilot opens no singularity on an enemy so near that it would fall in too', () => {
  const throws = (distance: number) => {
    const { w, s, t } = duel(FRIGATE, 'dominion_wedge', { rules: weightless });
    t.x = distance;
    return new AIPilot(w, s).think().secondary;
  };
  assert.deepEqual([throws(200), throws(300)], [false, true]);
});

test('the computer pilot holds a beam that one would stop', () => {
  const fires = (hole: boolean) => {
    const { w, s, t } = duel('concord_explorer', 'dominion_wedge', { rules: weightless });
    if (hole) open(w, t, 125, 400);
    return new AIPilot(w, s).think().primary;
  };
  assert.deepEqual([fires(false), fires(true)], [true, false]);
});

test('the computer pilot flies an agile ship out of the pull, which would have it crash if it coasted', () => {
  const crashes = (flown: boolean) => {
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
    Object.assign(t, { x: 2300, y: -1300, cloak: 99 });
    const well = open(w, t, 0, 400, true), pilot = new AIPilot(w, s);
    Object.assign(s, { x: 300, y: 400, angle: radians(Math.PI), vx: -60 });
    for (let i = 0; i < well.duration / w.dt; i++) w.step([flown ? pilot.update() : {}]);
    return s.crew < s.cfg.crew;
  };
  assert.deepEqual([crashes(false), crashes(true)], [true, false]);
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
  const gun = { x: 0, y: 400, r: 10, angle: radians(0), spec: { range: 900 }, owner: { cfg: { flagship: { nose: { range: 900 } } } } };
  const reach = 300 - CORE - 10;
  assert.deepEqual([reachOf(w, gun as unknown as Platform), partReach(w, gun as unknown as Part)], [reach, reach]);
  w.wells.length = 0;
  assert.equal(reachOf(w, gun as unknown as Platform), 900);
});

test('lightning that strikes it arcs on from there, and the pilot knows', () => {
  const { w, s, t } = scene();
  Object.assign(t, { x: 200, y: 500 }); // (on the side that was struck)
  const beam: BeamAbility = { ...ability(byId('psion_arbiter'), 'primary', 'beam'), range: 600, chain: { jumps: 1, range: 400 }, damage: 2 };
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
  const { w, s, well } = scene('iron_swarm', { aCfg: { ...byId('iron_swarm'), gear: { mineLayer: { every: 1, damage: 1, lifetime: 9, triggerRadius: 50 } } } as ShipConfig });
  Object.assign(s, { x: well.x + s.r + 25, y: well.y });
  layMine(w, s);
  assert.equal(w.projectiles.length, 0);
  w.wells.length = 0;
  layMine(w, s);
  assert.equal(w.projectiles.length, 1);
  const shot = { ...w.projectiles[0], banks: 1, pierces: true };
  assert.deepEqual([banks(shot, well), banks(shot, w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 20 }))], [true, false]);
});

test('no jump lands on it: not behind an enemy, nor somewhere at random', () => {
  const { w, s, t, well } = scene('paradox_box');
  assert.equal(foldSpot(w, s, { x: well.x + 200, y: well.y }, radians(0), 200), null);
  // Where a random jump goes with these random numbers, it doesn't once a singularity is there.
  const land = () => { w.rng.state = 7; Object.assign(s, { x: 0, y: 400 }); jump(w, s, { destination: 'random', color: '#ffffff' }, ability(byId('fold_navigator'), 'secondary', 'teleport')); return { x: s.x, y: s.y }; };
  const at = land();
  Object.assign(well, at);
  assert.ok(w.arena.distance(land(), at) > CORE + s.r);
  assert.equal(t.alive, true);
});

test('no power-up arrives on it', () => {
  const { w, well } = scene();
  const arrives = () => { w.rng.state = 7; w.powerUps.length = 0; const { x, y } = spawnPowerUp(w)!; return { x, y }; };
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

test('a fighter on its way home round the central body doesn\'t dodge that into a singularity', () => {
  for (const [dx, dy] of [[-250, 30], [-300, 30], [-200, 40], [-150, 50], [25, 125], [-100, 100]]) {
    const { w, s, t } = duel('bastion_carrier', 'dominion_wedge', { rules: weightless });
    Object.assign(t, { x: 2000, y: -1200 });
    Object.assign(s, { x: 600, y: 0 });
    open(w, t, dx, dy).t = 99;
    w.useAbility(s, 'secondary');
    const [d] = w.drones;
    Object.assign(d, { x: -500, y: 2, vx: d.ab.speed, vy: 0, returning: true });
    run(w, 8);
    assert.ok(w.events.some((e) => e.type === 'dock' && e.id === s.id), `${dx}, ${dy}`);
  }
});

/** A computer pilot whose ship falls toward a singularity at 150, 60 off its surface, its nose this many degrees off the way in. */
function falling(id: string, noseOff: number) {
  const { w, s, t } = duel(id, 'dominion_wedge', { rules: weightless });
  Object.assign(t, { x: 2300, y: -1300 });
  const well = open(w, t, 0, 400, true);
  Object.assign(s, { x: well.r + s.r + 60, y: 400, vx: -150, angle: radians(Math.PI - fromDegrees(noseOff)), energy: s.cfg.energy.max });
  return new AIPilot(w, s).think();
}

test('computer pilots use what gets them out of a fall into the central body to get out of one into a singularity', () => {
  for (const [id, noseOff] of [['veiled_crescent', 0], ['paradox_box', 0], ['umbral_weaver', 180], ['teardrop_probe', 180]] as const) {
    assert.equal(falling(id, noseOff).secondary, true, id);
  }
  assert.equal(falling('umbral_weaver', 0).secondary, false, 'not a blink straight at it');
});

test('a computer pilot that rams breaks off for a singularity in between', () => {
  const lost = (hole: boolean) => {
    const { w, s, t } = duel('basilica_dreadnought', 'dominion_wedge', { rules: weightless });
    t.x = 700;
    if (hole) open(w, t, 220, 400).t = 99;
    const pilot = new AIPilot(w, s);
    w.useAbility(s, 'secondary');
    let crashed = false;
    for (let i = 0; i < 3 / w.dt; i++) { const crew = s.crew; w.step([pilot.update()]); crashed ||= s.crew < crew && w.wells.some((h) => w.arena.distance(s, h) < 90); }
    return crashed;
  };
  assert.equal(lost(true), false);
});

test('the pilot\'s forecasts of a bomb stop at a singularity, but not at one that has collapsed by then', () => {
  const forecast = (left: number) => {
    const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', { rules: weightless });
    const pilot = new AIPilot(w, s), nova = ability(s.cfg, 'secondary', 'projectile');
    t.x = 600;
    if (left) open(w, t, 200, 400).t = left;
    const timed = spawnProjectile(w, t, { x: 0, y: 400, angle: radians(0), speed: 100, ab: { ...CHARGE, well: undefined, lifetime: 4, fuse: true } });
    const until = untilBlast(pilot, timed);
    w.projectiles.length = 0;
    return { trips: willTrip(pilot, nova, t), until: Math.round(until * 10) / 10, bombsUs: bombsUs(pilot, { ...nova, explode: { ...nova.explode!, proximity: 0 } }, t) };
  };
  const free = forecast(0), stopped = forecast(99);
  assert.deepEqual([free.trips, free.until, free.bombsUs], [true, 4, false]);
  assert.deepEqual([stopped.trips, stopped.until < 2, stopped.bombsUs], [false, true, true]);
  assert.deepEqual(forecast(0.05), free);
});

test('the pilot holds on to a charge that opens on release when an enemy comes near', () => {
  const { w, s, t } = duel(FRIGATE, 'dominion_wedge', { rules: weightless, aCfg: withAbility(FRIGATE, 'secondary', { burstOnRelease: true }) });
  t.x = 400;
  w.step([{ secondary: true }]);
  t.x = 200;
  assert.equal(new AIPilot(w, s).think().secondary, true);
});

test('the hole is drawn as big as it is, also while it opens and collapses', () => {
  const core = 40, view = wellView('#8a5cff', 420, core), [, disc] = view.obj.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  for (const life of [0.01, 0.5, 0.99]) {
    view.update(1, life);
    assert.ok(Math.abs(disc.material.uniforms.horizon.value * view.obj.scale.x - core) < 1e-9, `${life}`);
  }
});

test('the view draws a mod\'s singularity at its own size', () => {
  const well = { ...open(scene().w, scene().t, 0, 0), r: 40 };
  const view = new WellView({ root: { add() {} } } as unknown as ViewHost, well);
  view.field.update(1, 0.5);
  const [, disc] = view.obj.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
  assert.ok(Math.abs(disc.material.uniforms.horizon.value * view.obj.scale.x - 40) < 1e-9);
});

test('the pilot blinks after an enemy far ahead, but not to right beside a singularity', () => {
  const blinks = (hole: boolean) => {
    const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', { rules: weightless });
    const { distance } = ability(s.cfg, 'secondary', 'blink');
    Object.assign(s, { y: 900, energy: s.cfg.energy.max });
    Object.assign(t, { x: distance + 700, y: 900 });
    if (hole) open(w, t, distance, 900 + CORE + s.r + 60);
    return new AIPilot(w, s).think().secondary;
  };
  assert.deepEqual([blinks(false), blinks(true)], [true, false]);
});

test('the pilot keeps as far from a singularity whatever the central body is', () => {
  const { w, s, well } = scene(), pilot = new AIPilot(w, s), before = pilot.safeDistance(well);
  w.theme = { ...w.theme, centralBody: { ...w.theme.centralBody, densityMultiplier: 2 } };
  assert.equal(pilot.safeDistance(well), before);
});
