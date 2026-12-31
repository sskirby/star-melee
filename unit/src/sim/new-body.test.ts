// A central body that changes into another whenever a ship is lost (src/sim/new-body.ts). How it looks: integration/render/new-body.test.ts. The switch: integration/melee/arena-panel.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, run, seated } from './arena.ts';
import { ability } from '../../support/helpers.ts';
import { World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { isChanging } from '../../../src/sim/new-body.ts';
import { structures } from '../../../src/sim/platforms.ts';
import { grown } from '../../../src/sim/launch.ts';
import { orbitVelocity, spawnPowerUp } from '../../../src/sim/power-ups.ts';
import { openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { courseOf, speedOf } from '../../../src/sim/motion.ts';
import type { Asteroid, Mine, Platform, Ship } from '../../../src/sim/entities.ts';
import type { CentralBodyKind, GameConfig, NonNegative } from '../../../src/config/types.ts';

const { delaySeconds, seconds } = config.centralBody.change, WHOLE = delaySeconds + seconds + 0.1;
const quiet: GameConfig = { ...config, asteroids: { ...config.asteroids, count: [0, 0] }, powerUps: { ...config.powerUps, enabled: false } };
const BELT: GameConfig = { ...config, asteroids: { ...config.asteroids, layout: 'belt', count: [12, 12] } };

/** These rules, with another pace of the change. */
const withChange = (pace: Partial<GameConfig['centralBody']['change']>): GameConfig => ({ ...quiet, centralBody: { ...quiet.centralBody, change: { ...quiet.centralBody.change, ...pace } } });
/** Two players with three ships each, far from each other and from the middle, where nothing hurts them. */
function melee({ rules = quiet, seed = 1, changes = true }: { rules?: GameConfig; seed?: number; changes?: boolean } = {}): World {
  const ship = byId('talon_interceptor'), w = new World(rules, seated([ship, ship], { reserves: [[ship, ship], [ship, ship]] }), { seed, bodyChanges: changes });
  for (const s of w.ships) s.invuln = 999;
  return w;
}
const lose = (w: World, player = 0) => { w.ships[player].invuln = 0; w.damageShip(w.ships[player], 9999); };
/** ...and the first ship is lost. */
function afterLoss(opts: Parameters<typeof melee>[0] = {}): World { const w = melee(opts); lose(w); return w; }
/** A fight that starts round a body of one kind and goes on to one of another. */
function fromTo(from: CentralBodyKind, to: CentralBodyKind, rules = quiet): World {
  for (let seed = 1; ; seed++) {
    const w = melee({ rules, seed });
    if (w.theme.centralBody.kind !== from) continue;
    lose(w);
    if (w.bodyChange!.to.kind === to) return w;
  }
}
/** Plays until this is so, for so many seconds at most. */
function until(w: World, so: () => boolean, most: number): void { for (let t = 0; !so(); t += w.dt) { assert.ok(t < most, 'it never came'); w.step(); } }
const typeOf = (w: World) => w.theme.centralBody.type;
const pull = (w: World) => w.game.physics.gravitationalConstant * w.theme.centralBody.mass;

test('the central body is one of another type after a ship is lost', () => {
  for (let seed = 1; seed < 30; seed++) {
    const w = melee({ seed }), before = typeOf(w);
    lose(w);
    run(w, WHOLE);
    assert.notEqual(typeOf(w), before, `seed ${seed}`);
  }
});

test('it stays the same if the players did not ask for changes', () => {
  const w = afterLoss({ changes: false }), before = w.theme.centralBody;
  run(w, WHOLE);
  assert.equal(w.theme.centralBody, before);
});

test('it changes again after the next loss', () => {
  const w = afterLoss();
  run(w, WHOLE);
  const second = w.theme.centralBody;
  lose(w, 1);
  run(w, WHOLE);
  assert.notEqual(w.theme.centralBody, second);
  assert.equal(w.bodiesSoFar, 3);
});

test('a second loss during a change starts no other', () => {
  const w = afterLoss();
  run(w, delaySeconds + seconds / 2);
  lose(w, 1);
  run(w, WHOLE);
  assert.equal(w.bodiesSoFar, 2);
});

test('it stays as it is after the loss that decides the fight', () => {
  const ship = byId('talon_interceptor'), w = new World(quiet, [ship, ship], { seed: 1, bodyChanges: true }), before = w.theme.centralBody;
  lose(w);
  while (!w.over) w.step();
  assert.equal(w.theme.centralBody, before);
});

test('it changes too if the rules have it start at once', () => {
  const w = afterLoss({ rules: withChange({ delaySeconds: 0 }) }), before = typeOf(w);
  run(w, WHOLE);
  assert.notEqual(typeOf(w), before);
  assert.ok(w.hazards.length <= 1);
});

test('its size and its pull go smoothly to those of the new body', () => {
  const w = afterLoss(), from = w.centralBody.r, { to } = w.bodyChange!, most = Math.abs(to.radius - from) * 0.02 + 1e-9;
  for (let was = from; w.bodyChange; was = w.centralBody.r) {
    w.step();
    assert.ok(Math.abs(w.centralBody.r - was) <= most, `from ${was} to ${w.centralBody.r} in a step`);
  }
  assert.deepEqual([w.centralBody.r, w.centralBody.mass, w.GM], [to.radius, to.mass, pull(w)]);
});

test('no ship jumps, stops or loses energy while the body changes', () => {
  const w = afterLoss(), s = w.ships[1], { energy, crew } = s;
  for (let was = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }; w.bodyChange; was = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }) {
    w.step();
    assert.ok(w.arena.distance(was, s) <= speedOf(s) * w.dt + 0.1);
    assert.ok(Math.hypot(s.vx - was.vx, s.vy - was.vy) < 5, 'only the pull changes its speed');
  }
  assert.deepEqual([s.energy, s.crew], [energy, crew]);
});

test('a body that grows into a ship pushes it out unharmed', () => {
  const w = afterLoss(), s = w.ships[1];
  run(w, delaySeconds + 0.1);
  assert.ok(isChanging(w));
  s.invuln = 0;
  Object.assign(s, { x: w.centralBody.x + w.centralBody.r, y: w.centralBody.y, vx: -200, vy: 0 });
  w.step();
  assert.equal(s.crew, s.crewMax);
  assert.ok(w.arena.distance(s, w.centralBody) >= w.centralBody.r + s.r - 5);
});

test('a ship that hits the new body once it is whole is hurt', () => {
  const w = afterLoss(), s = w.ships[1];
  run(w, WHOLE);
  s.invuln = 0;
  Object.assign(s, { x: w.centralBody.x + w.centralBody.r, y: w.centralBody.y, vx: -200, vy: 0 });
  w.step();
  assert.ok(s.crew < s.crewMax);
});

test('a star takes its flares with it, and a black hole brings its jets', () => {
  const w = fromTo('star', 'blackHole'), hazards = () => w.hazards.map((h) => h.type).join();
  assert.equal(hazards(), 'flare');
  run(w, delaySeconds + 0.1);
  assert.equal(hazards(), '');
  run(w, seconds);
  assert.equal(hazards(), 'jets');
});

/** Every planet has mines and two platforms. */
const armed: GameConfig = { ...quiet, centralBody: { ...quiet.centralBody, minefield: { ...quiet.centralBody.minefield!, share: 1 }, defensePlatforms: { ...quiet.centralBody.defensePlatforms!, perPlanet: 2 } } };

const things = (w: World) => [...w.mines, ...w.platforms];
/** How far everything that circles the body is from its surface. */
const heights = (w: World) => things(w).map((m) => w.arena.distance(m, w.centralBody) - w.centralBody.r);
/** How squarely it flies away from the body: 1 straight up, 0 along its orbit, -1 straight down. */
const climb = (w: World, e: Mine | Platform) => (w.arena.dx(w.centralBody, e) * e.vx + w.arena.dy(w.centralBody, e) * e.vy) / (w.arena.distance(w.centralBody, e) * speedOf(e));
/** How squarely it flies along its orbit: 1 the way it circles, -1 against it. */
const along = (w: World, e: Mine | Platform) => (w.arena.dx(w.centralBody, e) * e.vy - w.arena.dy(w.centralBody, e) * e.vx) / (w.arena.distance(w.centralBody, e) * speedOf(e));
/** A planet with mines and platforms has begun to turn into a star. */
function diving(): World { const w = fromTo('planet', 'star', armed); run(w, delaySeconds + 0.1); return w; }
/** Halfway through a change to a planet with mines and platforms, which have just been launched. */
function rising(): World { const w = fromTo('star', 'planet', armed); run(w, delaySeconds + seconds / 2 + 0.05); return w; }
/** ...and are in their orbits now. */
function arrived(): World { const w = rising(); until(w, () => structures(w).length === things(w).length, 5); return w; }

test('the mines and platforms of a planet that goes dive into it', () => {
  const w = diving();
  assert.ok(w.mines.length > 0 && w.platforms.length > 0);
  run(w, 1);
  for (const e of things(w)) assert.ok(climb(w, e) < -0.5);
  run(w, 0.5);
  assert.deepEqual(things(w), []);
});

test('they leave their orbits flying along them', () => {
  const w = diving();
  assert.ok(w.mines.length > 0 && w.platforms.length > 0);
  for (const e of things(w)) assert.ok(along(w, e) > 0.8, `${along(w, e)}`);
});

test('nothing can touch them while they dive', () => assert.deepEqual(structures(diving()), []));

test('nothing can touch them from the step that they begin to dive in', () => {
  const w = fromTo('planet', 'star', armed);
  until(w, () => things(w).some((e) => e.leaving), 1);
  assert.deepEqual(structures(w), []);
});

test('a mine that was about to go off is no longer once it dives', () => {
  const w = fromTo('planet', 'star', armed), [m] = w.mines;
  run(w, delaySeconds - 0.1);
  m.fuse = m.spec.fuseSeconds;
  until(w, () => !!m.leaving, 1);
  assert.equal(m.fuse, 0);
});

test('those of a new planet leave its surface straight up', () => {
  const w = rising();
  assert.ok(w.mines.length > 0 && w.platforms.length > 0);
  assert.ok(Math.max(...heights(w)) < 20);
  run(w, 0.25);
  for (const e of things(w)) assert.ok(climb(w, e) > 0.95, `${climb(w, e)}`);
});

test('they come into their orbits flying along them', () => {
  const w = rising(), high = () => things(w).every((e) => e.presence > 0.95);
  until(w, high, 5);
  for (const e of things(w)) assert.ok(Math.abs(climb(w, e)) < 0.3, `${climb(w, e)}`);
});

test('they come into their orbits without a jump', () => {
  const w = rising(), going = things(w);
  for (let t = 0; t < 4; t += w.dt) {
    const was = going.map(({ x, y }) => ({ x, y }));
    w.step();
    going.forEach((e, i) => assert.ok(w.arena.distance(was[i], e) < 10, `after ${t} s`));
  }
  assert.ok(going.length > 2 && going.every((e) => structures(w).includes(e)), 'all are there');
});

test('a platform\'s orbit is as high above the new body as the rules say', () => {
  const w = arrived();
  for (const p of w.platforms) assert.ok(Math.abs(w.arena.distance(p, w.centralBody) - w.centralBody.r - p.spec.height) < 1e-6);
});

test('nothing can touch them until they are in their orbits', () => {
  const w = rising();
  run(w, 2.8);
  assert.deepEqual(structures(w), []);
  run(w, 0.3);
  assert.equal(structures(w).length, things(w).length);
});

test('they are drawn full grown only once they are in their orbits', () => {
  const w = rising();
  run(w, 2);
  for (const e of things(w)) assert.ok(grown(e) < 0.9, `${grown(e)}`);
  assert.ok(things(arrived()).every((e) => grown(e) === 1));
});

/** Mines and platforms are halfway up when another ship is lost, and that change begins. */
function turnedBack(): World { const w = rising(); run(w, 1.2); lose(w, 1); until(w, () => isChanging(w), 1); return w; }

test('a loss while they rise sends them back to the ground', () => {
  const w = turnedBack(), going = things(w);
  assert.ok(going.length > 2);
  run(w, 0.3);
  for (const e of going) assert.ok(climb(w, e) < 0, `${climb(w, e)}`);
  run(w, 1.3);
  assert.ok(going.every((e) => !things(w).includes(e)));
});

test('they turn back without a jump', () => {
  const w = rising();
  run(w, 1.2);
  lose(w, 1);
  for (let steps = 0; steps < 1.8 / w.dt; steps++) {
    const was = new Map(things(w).map((e) => [e.id, { x: e.x, y: e.y }]));
    w.step();
    for (const e of things(w)) if (was.has(e.id)) assert.ok(w.arena.distance(was.get(e.id)!, e) < 10);
  }
});

test('no mine comes up inside a platform', () => {
  for (let seed = 1; seed < 60; seed++) {
    const w = afterLoss({ rules: armed, seed });
    run(w, 5);
    for (const m of w.mines) assert.ok(!w.platforms.some((p) => w.arena.touching(m, p)), `seed ${seed}`);
  }
});

/** The first of a new planet's platforms or mines, just before it is in its orbit. */
function nearlyUp(kind: 'platform' | 'mine') { const w = rising(); run(w, 2.9); return { w, thing: things(w).find((e) => e.kind === kind)! }; }
/** Plays until it is up, with this right beside it all the while, overlapping it by 5. */
function comesUpBeside({ w, thing }: ReturnType<typeof nearlyUp>, other: Ship | Asteroid): void {
  until(w, () => {
    w.arena.placeFrom(other, thing, radians(0), thing.r + other.r - 5);
    Object.assign(other, { vx: 0, vy: 0 });
    return thing.presence === 1;
  }, 1);
}

test('a ship in the place of a platform that comes up bounces off it', () => {
  const up = nearlyUp('platform'), { w, thing } = up, s = w.ships[1];
  comesUpBeside(up, s);
  w.step();
  assert.ok(!w.arena.touching(s, thing, -0.01));
  assert.ok(s.vx > 0, `${s.vx}`);
});

test('a rock in the place of a platform that comes up bounces off it', () => {
  const up = nearlyUp('platform'), { w, thing } = up, rock = w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 30 });
  comesUpBeside(up, rock);
  w.step();
  assert.ok(rock.alive && !w.arena.touching(rock, thing, -0.01));
  assert.ok(rock.vx > 0, `${rock.vx}`);
});

test('a mine that comes up where a rock is goes off', () => {
  const up = nearlyUp('mine');
  comesUpBeside(up, up.w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 30 }));
  up.w.step();
  assert.equal(up.thing.alive, false);
});

test('a mine that comes up beside a ship gives it as long to get away as any other', () => {
  const up = nearlyUp('mine'), { w, thing } = up;
  comesUpBeside(up, w.ships[1]);
  w.step();
  assert.ok(thing.alive && thing.kind === 'mine');
  assert.equal(thing.fuse, thing.spec.fuseSeconds);
});

test('no mine goes off at a ship while it rises', () => {
  const w = rising(), s = w.ships[1], [m] = w.mines;
  run(w, 1);
  Object.assign(s, { x: m.x, y: m.y });
  w.step();
  assert.equal(m.fuse, 0);
});

test('a blast sets off no mine that is still rising', () => {
  const w = rising(), [m, other] = w.mines;
  run(w, 1);
  m.presence = 1;
  Object.assign(other, { orbit: m.orbit, out: m.out });
  w.damage(m, 9999);
  assert.deepEqual([m.alive, other.fuse], [false, 0]);
});

test('no platform aims while it rises', () => {
  const w = rising(), [p] = w.platforms, s = w.ships[1];
  for (let t = 0; t < 2.5; t += w.dt) {
    p.rest = 0;
    Object.assign(s, w.arena.pointFrom(p, p.angle, 200), { vx: 0, vy: 0 }); // (right in front of its gun)
    w.step();
    assert.equal(p.aim, 0);
  }
});

test('a platform leaves nose first, and leans over with its way', () => {
  const w = rising();
  for (const time of [0.5, 1, 1]) {
    run(w, time);
    for (const p of w.platforms) assert.ok(Math.abs(normAngle(p.angle - courseOf(p))) < 0.3, `${p.presence}`);
  }
});

test('a power-up close to the ground is lifted clear of a body that grows', () => {
  let grew = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = afterLoss({ seed }), { from, to } = w.bodyChange!;
    if (to.radius < from.radius + 15) continue;
    grew++;
    const p = spawnPowerUp(w)!;
    Object.assign(p, w.arena.pointFrom(w.centralBody, radians(1), from.radius + p.r + 3));
    Object.assign(p, orbitVelocity(w, p));
    run(w, WHOLE);
    assert.ok(p.alive, `seed ${seed}`);
  }
  assert.ok(grew > 5);
});

test('a power-up circles on round a heavier body', () => {
  let heavier = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = melee({ seed }), p = spawnPowerUp(w)!;
    for (const s of w.ships) Object.assign(s, { x: 2300, y: 1300 });
    run(w, 1);
    lose(w);
    if (w.bodyChange!.to.mass < w.theme.centralBody.mass * 1.5) continue;
    heavier++;
    for (let t = 0; t < 9; t += w.dt) { Object.assign(w.ships[1], { x: 2300, y: 1300, vx: 0, vy: 0 }); w.step(); }
    assert.ok(p.alive, `seed ${seed}`);
  }
  assert.ok(heavier > 5);
});

test('the rocks of a belt stay in their orbits, whatever the new body weighs', () => {
  for (let seed = 1; seed < 12; seed++) {
    const w = melee({ rules: BELT, seed }), v = () => w.asteroids.map((a) => speedOf(a) / Math.sqrt(w.GM / w.arena.distance(a, w.centralBody)));
    lose(w);
    run(w, WHOLE);
    for (const share of v()) assert.ok(share > 0.6 && share < 1.4, `seed ${seed}: ${share} of the speed of a circle`);
  }
});

test('the rocks of a shower gain no speed as the pull grows', () => {
  const rules: GameConfig = { ...BELT, asteroids: { ...BELT.asteroids, layout: 'shower' } };
  let heavier = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = afterLoss({ rules, seed }), { from, to } = w.bodyChange!, [rock] = w.asteroids;
    if (to.mass < from.mass * 2) continue;
    heavier++;
    w.asteroids = [Object.assign(rock, w.arena.pointFrom(w.centralBody, radians(0), 1100), { vx: 0, vy: 60 })];
    run(w, WHOLE);
    assert.ok(speedOf(rock) < 80, `seed ${seed}: 60 became ${speedOf(rock)}`);
  }
  assert.ok(heavier > 5);
});

test('its rocks fly on if the new body has no pull', () => {
  const types = BELT.variety.centralBodyTypes, star = types.find((t) => t.kind === 'star')!, hollow = { ...types.find((t) => t.kind === 'blackHole')!, densityMultiplier: 0 as NonNegative };
  const w = fromTo('star', 'blackHole', { ...BELT, variety: { ...BELT.variety, centralBodyTypes: [star, hollow] } });
  assert.equal(w.bodyChange!.to.mass, 0);
  run(w, WHOLE);
  assert.ok(w.asteroids.every((a) => speedOf(a) > 1), w.asteroids.map(speedOf).join());
});

test('a ship that crashes into a singularity while the body changes is hurt', () => {
  const w = afterLoss(), s = w.ships[1], frigate = byId('singularity_frigate');
  run(w, delaySeconds + 0.1);
  openWell(w, spawnProjectile(w, w.ships[0], { x: 1500, y: 900, angle: radians(0), speed: 0, ab: ability(frigate, 'secondary', 'projectile') }));
  s.invuln = 0;
  Object.assign(s, { x: 1500 + w.wells[0].r + s.r, y: 900, vx: -300, vy: 0 });
  w.step();
  assert.ok(s.crew < s.crewMax);
});

test('a melee picks bodies only among those the players allow', () => {
  const star = { ...quiet, variety: { ...quiet.variety, centralBodyTypes: quiet.variety.centralBodyTypes.filter((t) => t.kind === 'star') } }, w = afterLoss({ rules: star });
  run(w, WHOLE);
  assert.equal(w.theme.centralBody.kind, 'star');
});

test('a world saved during a change goes on as the one it was saved from', () => {
  const w = afterLoss({ rules: config }), copy = melee({ rules: config });
  run(w, delaySeconds + seconds / 2);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))) as WorldState);
  assert.equal(hashWorld(copy), hashWorld(w));
  run(w, 3);
  run(copy, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('two worlds whose bodies differ have different hashes', () => {
  const w = afterLoss(), other = afterLoss();
  run(w, 1);
  run(other, 1);
  assert.equal(hashWorld(w), hashWorld(other));
  other.centralBody.r += 0.001;
  assert.notEqual(hashWorld(w), hashWorld(other));
});

test('nor do two whose mines are not as far up', () => {
  const w = rising(), other = rising();
  assert.equal(hashWorld(w), hashWorld(other));
  other.mines[0].presence += 0.001;
  assert.notEqual(hashWorld(w), hashWorld(other));
});

test('the computer keeps clear of the body that is coming, before it has grown', () => {
  const w = afterLoss(), pilot = new AIPilot(w, w.ships[1]);
  run(w, delaySeconds + 0.1);
  w.theme.centralBody.radius = 200;
  assert.ok(pilot.safeDistance(w.centralBody) > 200);
});
