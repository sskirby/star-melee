// A central body that changes into another whenever a ship is lost (src/sim/new-body.ts). How it looks: test/scene.test.ts. The switch: test/arena-panel.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, run, seated } from './arena.ts';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../src/netstate.ts';
import { isChanging } from '../src/sim/new-body.ts';
import { structures } from '../src/sim/platforms.ts';
import { speedOf } from '../src/motion.ts';
import type { CentralBodyKind, GameConfig } from '../src/types.ts';

const { delaySeconds, seconds } = config.centralBody.change, WHOLE = delaySeconds + seconds + 0.1;
const quiet: GameConfig = { ...config, asteroids: { ...config.asteroids, count: [0, 0] }, powerUps: { ...config.powerUps, enabled: false } };
const BELT: GameConfig = { ...config, asteroids: { ...config.asteroids, layout: 'belt', count: [12, 12] } };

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

test('it stays as it is once the last ship is lost', () => {
  const ship = byId('talon_interceptor'), w = new World(quiet, [ship, ship], { seed: 1, bodyChanges: true });
  const before = w.theme.centralBody;
  w.checkEnd();
  w.endTimer = 2;
  lose(w);
  run(w, 1);
  assert.equal(w.theme.centralBody, before);
});

test('its size and its pull go smoothly to those of the new body', () => {
  const w = afterLoss(), from = w.centralBody.r, { to } = w.bodyChange!, most = Math.abs(to.radius - from) * 0.02 + 1e-9;
  for (let was = from; w.bodyChange; was = w.centralBody.r) {
    w.step();
    assert.ok(Math.abs(w.centralBody.r - was) <= most, `from ${was} to ${w.centralBody.r} in a step`);
  }
  assert.deepEqual([w.centralBody.r, w.centralBody.mass, w.GM], [to.radius, to.mass, pull(w)]);
});

test('ships keep their places, speeds and batteries', () => {
  const [w, same] = [true, false].map((changes) => afterLoss({ changes }));
  for (const one of [w, same]) one.ships[1].energy = 5;
  run(w, delaySeconds);
  run(same, delaySeconds);
  const state = ({ ships: [, s] }: World) => [s.x, s.y, s.vx, s.vy, s.energy];
  assert.deepEqual(state(w), state(same));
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

/** How far everything that circles the body is from its surface. */
const heights = (w: World) => [...w.mines, ...w.platforms].map((m) => w.arena.distance(m, w.centralBody) - w.centralBody.r);

test('mines and platforms fall into a planet that goes, and nothing can touch them then', () => {
  const w = fromTo('planet', 'star', armed), high = Math.max(...heights(w));
  assert.ok(structures(w).length > 2);
  run(w, delaySeconds + 0.6);
  assert.equal(structures(w).length, 0);
  assert.ok(w.mines.length > 0 && Math.max(...heights(w)) < high / 2);
  run(w, 0.5);
  assert.deepEqual([w.mines.length, w.platforms.length], [0, 0]);
});

/** Halfway through a change to a planet with mines and platforms, which have just begun to rise. */
function rising(): World { const w = fromTo('star', 'planet', armed); run(w, delaySeconds + seconds / 2 + 0.05); return w; }

test('those of a new planet rise from its surface, and nothing can touch them until they are up', () => {
  const w = rising();
  assert.ok(w.mines.length > 0 && w.platforms.length > 0);
  assert.ok(Math.max(...heights(w)) < 20);
  run(w, 1.4);
  assert.equal(structures(w).length, 0);
  run(w, 0.2);
  assert.equal(structures(w).length, w.mines.length + w.platforms.length);
  assert.ok(Math.min(...heights(w)) > 300);
});

test('a platform that is up is not there yet while a ship is in its place', () => {
  const w = rising(), s = w.ships[1], [p] = w.platforms, there = () => structures(w).includes(p);
  const stay = (time: number) => { for (let t = 0; t < time; t += w.dt) { Object.assign(s, { x: p.x, y: p.y, vx: 0, vy: 0 }); w.step(); } };
  stay(2);
  assert.equal(there(), false);
  s.x = p.x + 400;
  w.step();
  assert.equal(there(), true);
});

test('the rocks of a belt stay in their orbits, whatever the new body weighs', () => {
  for (let seed = 1; seed < 12; seed++) {
    const w = melee({ rules: BELT, seed }), v = () => w.asteroids.map((a) => speedOf(a) / Math.sqrt(w.GM / w.arena.distance(a, w.centralBody)));
    lose(w);
    run(w, WHOLE);
    for (const share of v()) assert.ok(share > 0.6 && share < 1.4, `seed ${seed}: ${share} of the speed of a circle`);
  }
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

test('the computer keeps clear of the body that is coming, before it has grown', () => {
  const w = afterLoss(), pilot = new AIPilot(w, w.ships[1]);
  run(w, delaySeconds + 0.1);
  w.theme.centralBody.radius = 200;
  assert.ok(pilot.safeDistance(w.centralBody) > 200);
});
