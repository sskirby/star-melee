// A central body that changes into another whenever a ship is lost (src/sim/hazards/new-body.ts). How it looks: integration/render/new-body.test.ts. The switch: integration/melee/arena-panel.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, crewLost, hold, put, run, stillShot, until, sendWorld, stillAsteroid, lose } from '../arena.ts';
import { ability } from '../../../support/helpers.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { isChanging } from '../../../../src/sim/hazards/new-body.ts';
import { structures } from '../../../../src/sim/world/bodies.ts';
import { grown } from '../../../../src/sim/hazards/launch.ts';
import { orbitVelocity } from '../../../../src/sim/world/bodies.ts';
import { spawnPowerUp } from '../../../../src/sim/hazards/power-up.ts';
import { openWell } from '../../../../src/sim/projectile/payloads.ts';
import { normAngle, radians } from '../../../../src/maths/angles.ts';
import { courseOf, speedOf } from '../../../../src/sim/space/motion.ts';
import type { Asteroid, Mine, Platform, PowerUp, Ship } from '../../../../src/sim/world/entities.ts';
import type { CentralBodyKind, GameConfig, NonNegative } from '../../../../src/config/types.ts';
import { melee, afterLoss, quiet } from './new-body.set-up.ts';

const { delaySeconds, seconds } = config.centralBody.change,
  WHOLE = delaySeconds + seconds + 0.1;
const BELT: GameConfig = { ...config, asteroids: { ...config.asteroids, layout: 'belt', count: [12, 12] } };

/** These rules, with another pace of the change. */
const withChange = (pace: Partial<GameConfig['centralBody']['change']>): GameConfig => ({
  ...quiet,
  centralBody: { ...quiet.centralBody, change: { ...quiet.centralBody.change, ...pace } },
});
/** A fight that starts round a body of one kind and goes on to one of another. */
function fromTo(from: CentralBodyKind, to: CentralBodyKind, rules = quiet): Fight {
  for (let seed = 1; ; seed++) {
    const w = melee({ rules, seed });
    if (w.theme.centralBody.kind !== from) continue;
    lose(w, 0);
    if (w.bodyChange!.to.kind === to) return w;
  }
}
/** These rules, with only these kinds of central body to pick from. */
const withBodies = (rules: GameConfig, centralBodyTypes: GameConfig['variety']['centralBodyTypes']): GameConfig => ({
  ...rules,
  variety: { ...rules.variety, centralBodyTypes },
});
const typeOf = (w: Fight) => w.theme.centralBody.type;
const pull = (w: Fight) => w.game.physics.gravitationalConstant * w.theme.centralBody.mass;

test('the central body is one of another type after a ship is lost', () => {
  for (let seed = 1; seed < 30; seed++) {
    const w = melee({ seed }),
      before = typeOf(w);
    lose(w, 0);
    run(w, WHOLE);
    assert.notEqual(typeOf(w), before, `seed ${seed}`);
  }
});

test('it stays the same if the players did not ask for changes', () => {
  const w = afterLoss({ changes: false }),
    before = w.theme.centralBody;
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
  const ship = byId('talon_interceptor'),
    w = new Fight(quiet, [ship, ship], { seed: 1, bodyChanges: true }),
    before = w.theme.centralBody;
  lose(w, 0);
  until(w, () => w.over);
  assert.equal(w.theme.centralBody, before);
});

test('it changes too if the rules have it start at once', () => {
  const w = afterLoss({ rules: withChange({ delaySeconds: 0 }) }),
    before = typeOf(w);
  run(w, WHOLE);
  assert.notEqual(typeOf(w), before);
  assert.ok(w.hazards.length <= 1);
});

/** Plays the change out, and after each step hands `check` what `look` saw before it. */
function whileChanging<T>(w: Fight, look: () => T, check: (was: T) => void): void {
  while (w.bodyChange) {
    const was = look();
    w.step();
    check(was);
  }
}

test('its size and its pull go smoothly to those of the new body', () => {
  const w = afterLoss(),
    from = w.centralBody.r,
    { to } = w.bodyChange!,
    most = Math.abs(to.radius - from) * 0.02 + 1e-9;
  whileChanging(
    w,
    () => w.centralBody.r,
    (was) => assert.ok(Math.abs(w.centralBody.r - was) <= most, `from ${was} to ${w.centralBody.r} in a step`),
  );
  assert.deepEqual([w.centralBody.r, w.centralBody.mass, w.GM], [to.radius, to.mass, pull(w)]);
});

test('no ship jumps, stops or loses energy while the body changes', () => {
  const w = afterLoss(),
    s = w.ships[1],
    { energy, crew } = s;
  whileChanging(
    w,
    () => ({ x: s.x, y: s.y, vx: s.vx, vy: s.vy }),
    (was) => {
      assert.ok(w.arena.distance(was, s) <= speedOf(s) * w.dt + 0.1);
      assert.ok(Math.hypot(s.vx - was.vx, s.vy - was.vy) < 5, 'only the pull changes its speed');
    },
  );
  assert.deepEqual([s.energy, s.crew], [energy, crew]);
});

/** Puts a ship that nothing protects on the surface of the central body, flying into it. */
function flyIntoTheBody(w: Fight, s: Ship): void {
  put(s, w.centralBody.x + w.centralBody.r, w.centralBody.y, { vx: -200, invuln: 0 });
}

test('a body that grows into a ship pushes it out unharmed', () => {
  const w = afterLoss(),
    s = w.ships[1];
  run(w, delaySeconds + 0.1);
  assert.ok(isChanging(w));
  flyIntoTheBody(w, s);
  w.step();
  assert.equal(crewLost(s), 0);
  assert.ok(w.arena.distance(s, w.centralBody) >= w.centralBody.r + s.r - 5);
});

test('a ship that hits the new body once it is whole is hurt', () => {
  const w = afterLoss(),
    s = w.ships[1];
  run(w, WHOLE);
  flyIntoTheBody(w, s);
  w.step();
  assert.ok(crewLost(s) > 0);
});

test('a star takes its flares with it, and a black hole brings its jets', () => {
  const w = fromTo('star', 'blackHole'),
    hazards = () => w.hazards.map((h) => h.type).join();
  assert.equal(hazards(), 'flare');
  run(w, delaySeconds + 0.1);
  assert.equal(hazards(), '');
  run(w, seconds);
  assert.equal(hazards(), 'jets');
});

/** Every planet has mines and two platforms. */
const armed: GameConfig = {
  ...quiet,
  centralBody: {
    ...quiet.centralBody,
    minefield: { ...quiet.centralBody.minefield!, share: 1 },
    defensePlatforms: { ...quiet.centralBody.defensePlatforms!, perPlanet: 2 },
  },
};

const things = (w: Fight) => [...w.mines, ...w.platforms];
/** How far everything that circles the body is from its surface. */
const heights = (w: Fight) => things(w).map((m) => w.arena.distance(m, w.centralBody) - w.centralBody.r);
/** How squarely it flies away from the body: 1 straight up, 0 along its orbit, -1 straight down. */
const climb = (w: Fight, e: Mine | Platform) =>
  (w.arena.dx(w.centralBody, e) * e.vx + w.arena.dy(w.centralBody, e) * e.vy) /
  (w.arena.distance(w.centralBody, e) * speedOf(e));
/** How squarely it flies along its orbit: 1 the way it circles, -1 against it. */
const along = (w: Fight, e: Mine | Platform) =>
  (w.arena.dx(w.centralBody, e) * e.vy - w.arena.dy(w.centralBody, e) * e.vx) /
  (w.arena.distance(w.centralBody, e) * speedOf(e));
/** A planet with mines and platforms has begun to turn into a star. */
function diving(): Fight {
  const w = fromTo('planet', 'star', armed);
  run(w, delaySeconds + 0.1);
  return w;
}
/** Halfway through a change to a planet with mines and platforms, which have just been launched. */
function rising(): Fight {
  const w = fromTo('star', 'planet', armed);
  run(w, delaySeconds + seconds / 2 + 0.05);
  return w;
}
/** ...and are in their orbits now. */
function arrived(): Fight {
  const w = rising();
  until(w, () => structures(w).length === things(w).length, 5);
  return w;
}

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
  const w = fromTo('planet', 'star', armed),
    [m] = w.mines;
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
  const w = rising(),
    high = () => things(w).every((e) => e.presence > 0.95);
  until(w, high, 5);
  for (const e of things(w)) assert.ok(Math.abs(climb(w, e)) < 0.3, `${climb(w, e)}`);
});

/** Plays on for a while, checking that none of these moves 10 or more in one step. */
function flyWithoutJumps(w: Fight, seconds: number, these: () => (Mine | Platform)[]): void {
  for (let i = 0; i < seconds / w.dt; i++) {
    const was = new Map(these().map((e) => [e.id, { x: e.x, y: e.y }]));
    w.step();
    for (const e of these()) {
      const before = was.get(e.id);
      if (before) assert.ok(w.arena.distance(before, e) < 10, `after ${i} steps`);
    }
  }
}

test('they come into their orbits without a jump', () => {
  const w = rising(),
    going = things(w);
  flyWithoutJumps(w, 4, () => going);
  assert.ok(going.length > 2 && going.every((e) => structures(w).includes(e)), 'all are there');
});

test("a platform's orbit is as high above the new body as the rules say", () => {
  const w = arrived();
  for (const p of w.platforms)
    assert.ok(Math.abs(w.arena.distance(p, w.centralBody) - w.centralBody.r - p.spec.height) < 1e-6);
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
function turnedBack(): Fight {
  const w = rising();
  run(w, 1.2);
  lose(w, 1);
  until(w, () => isChanging(w), 1);
  return w;
}

test('a loss while they rise sends them back to the ground', () => {
  const w = turnedBack(),
    going = things(w);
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
  flyWithoutJumps(w, 1.8, () => things(w));
});

test('no mine comes up inside a platform', () => {
  for (let seed = 1; seed < 60; seed++) {
    const w = afterLoss({ rules: armed, seed });
    run(w, 5);
    for (const m of w.mines) assert.ok(!w.platforms.some((p) => w.arena.touching(m, p)), `seed ${seed}`);
  }
});

/** The first of a new planet's platforms or mines, just before it is in its orbit. */
function nearlyUp(kind: 'platform' | 'mine') {
  const w = rising();
  run(w, 2.9);
  return { w, thing: things(w).find((e) => e.kind === kind)! };
}
/** An asteroid of radius 30, at rest in the middle of nowhere until it is put somewhere. */
const boulder = (w: Fight): Asteroid => stillAsteroid(w, 0, 0, 30);
/** Plays until it is up, with this right beside it all the while, overlapping it by 5. */
function comesUpBeside({ w, thing }: ReturnType<typeof nearlyUp>, other: Ship | Asteroid): void {
  until(
    w,
    () => {
      w.arena.placeFrom(other, thing, radians(0), thing.r + other.r - 5);
      Object.assign(other, { vx: 0, vy: 0 });
      return thing.presence === 1;
    },
    1,
  );
}

test('a ship in the place of a platform that comes up bounces off it', () => {
  const up = nearlyUp('platform'),
    { w, thing } = up,
    s = w.ships[1];
  comesUpBeside(up, s);
  w.step();
  assert.ok(!w.arena.touching(s, thing, -0.01));
  assert.ok(s.vx > 0, `${s.vx}`);
});

test('an asteroid in the place of a platform that comes up bounces off it', () => {
  const up = nearlyUp('platform'),
    { w, thing } = up,
    asteroid = boulder(w);
  comesUpBeside(up, asteroid);
  w.step();
  assert.ok(asteroid.alive && !w.arena.touching(asteroid, thing, -0.01));
  assert.ok(asteroid.vx > 0, `${asteroid.vx}`);
});

test('a mine that comes up where an asteroid is goes off', () => {
  const up = nearlyUp('mine');
  comesUpBeside(up, boulder(up.w));
  up.w.step();
  assert.equal(up.thing.alive, false);
});

test('a mine that comes up beside a ship gives it as long to get away as any other', () => {
  const up = nearlyUp('mine'),
    { w, thing } = up;
  comesUpBeside(up, w.ships[1]);
  w.step();
  assert.ok(thing.alive && thing.kind === 'mine');
  assert.equal(thing.fuse, thing.spec.fuseSeconds);
});

test('no mine goes off at a ship while it rises', () => {
  const w = rising(),
    s = w.ships[1],
    [m] = w.mines;
  run(w, 1);
  Object.assign(s, { x: m.x, y: m.y });
  w.step();
  assert.equal(m.fuse, 0);
});

test('a blast sets off no mine that is still rising', () => {
  const w = rising(),
    [m, other] = w.mines;
  run(w, 1);
  m.presence = 1;
  Object.assign(other, { orbit: m.orbit, out: m.out });
  w.damage(m, 9999);
  assert.deepEqual([m.alive, other.fuse], [false, 0]);
});

/** Puts a ship right in front of the gun of a platform that is ready to fire. */
function offerTarget(w: Fight, p: Platform, s: Ship): void {
  p.rest = 0;
  const { x, y } = w.arena.pointFrom(p, p.angle, 200);
  put(s, x, y);
}

test('no platform aims while it rises', () => {
  const w = rising(),
    [p] = w.platforms,
    s = w.ships[1];
  for (let t = 0; t < 2.5; t += w.dt) {
    offerTarget(w, p, s);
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

/** Puts a power-up in orbit, just clear of a surface of this radius. */
function orbitJustOver(w: Fight, p: PowerUp, radius: number): void {
  Object.assign(p, w.arena.pointFrom(w.centralBody, radians(1), radius + p.r + 3));
  Object.assign(p, orbitVelocity(w, p));
}

test('a power-up close to the ground is lifted clear of a body that grows', () => {
  let grew = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = afterLoss({ seed }),
      { from, to } = w.bodyChange!;
    if (to.radius < from.radius + 15) continue;
    grew++;
    const p = spawnPowerUp(w)!;
    orbitJustOver(w, p, from.radius);
    run(w, WHOLE);
    assert.ok(p.alive, `seed ${seed}`);
  }
  assert.ok(grew > 5);
});

test('a power-up circles on round a heavier body', () => {
  let heavier = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = melee({ seed }),
      p = spawnPowerUp(w)!;
    for (const s of w.ships) Object.assign(s, { x: 2300, y: 1300 });
    run(w, 1);
    lose(w, 0);
    if (w.bodyChange!.to.mass < w.theme.centralBody.mass * 1.5) continue;
    heavier++;
    put(w.ships[1], 2300, 1300);
    hold(w, 9, [], w.ships[1]);
    assert.ok(p.alive, `seed ${seed}`);
  }
  assert.ok(heavier > 5);
});

/** The speed of each asteroid, as a share of what it takes to circle where it is. */
const sharesOfCircleSpeed = (w: Fight) =>
  w.asteroids.map((a) => speedOf(a) / Math.sqrt(w.GM / w.arena.distance(a, w.centralBody)));

test('the asteroids of a belt stay in their orbits, whatever the new body weighs', () => {
  for (let seed = 1; seed < 12; seed++) {
    const w = melee({ rules: BELT, seed });
    lose(w, 0);
    run(w, WHOLE);
    for (const share of sharesOfCircleSpeed(w))
      assert.ok(share > 0.6 && share < 1.4, `seed ${seed}: ${share} of the speed of a circle`);
  }
});

test('the asteroids of a shower gain no speed as the pull grows', () => {
  const rules: GameConfig = { ...BELT, asteroids: { ...BELT.asteroids, layout: 'shower' } };
  let heavier = 0;
  for (let seed = 1; seed < 80; seed++) {
    const w = afterLoss({ rules, seed }),
      { from, to } = w.bodyChange!,
      [asteroid] = w.asteroids;
    if (to.mass < from.mass * 2) continue;
    heavier++;
    w.asteroids = [Object.assign(asteroid, w.arena.pointFrom(w.centralBody, radians(0), 1100), { vx: 0, vy: 60 })];
    run(w, WHOLE);
    assert.ok(speedOf(asteroid) < 80, `seed ${seed}: 60 became ${speedOf(asteroid)}`);
  }
  assert.ok(heavier > 5);
});

test('its asteroids fly on if the new body has no pull', () => {
  const types = BELT.variety.centralBodyTypes,
    star = types.find((t) => t.kind === 'star')!,
    hollow = { ...types.find((t) => t.kind === 'blackHole')!, densityMultiplier: 0 as NonNegative };
  const w = fromTo('star', 'blackHole', withBodies(BELT, [star, hollow]));
  assert.equal(w.bodyChange!.to.mass, 0);
  run(w, WHOLE);
  assert.ok(
    w.asteroids.every((a) => speedOf(a) > 1),
    w.asteroids.map(speedOf).join(),
  );
});

test('a ship that crashes into a singularity while the body changes is hurt', () => {
  const w = afterLoss(),
    s = w.ships[1],
    bomb = ability(byId('singularity_frigate'), 'secondary', 'projectile');
  run(w, delaySeconds + 0.1);
  openWell(w, stillShot(w, w.ships[0], { x: 1500, y: 900 }, bomb));
  put(s, 1500 + w.wells[0].r + s.r, 900, { vx: -300, invuln: 0 });
  w.step();
  assert.ok(crewLost(s) > 0);
});

test('a melee picks bodies only among those the players allow', () => {
  const stars = quiet.variety.centralBodyTypes.filter((t) => t.kind === 'star'),
    w = afterLoss({ rules: withBodies(quiet, stars) });
  run(w, WHOLE);
  assert.equal(w.theme.centralBody.kind, 'star');
});

test('a world saved during a change goes on as the one it was saved from', () => {
  const w = afterLoss({ rules: config }),
    copy = melee({ rules: config });
  run(w, delaySeconds + seconds / 2);
  sendWorld(w, copy);
  assert.equal(hashWorld(copy), hashWorld(w));
  run(w, 3);
  run(copy, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('two worlds whose bodies differ have different hashes', () => {
  const w = afterLoss(),
    other = afterLoss();
  run(w, 1);
  run(other, 1);
  assert.equal(hashWorld(w), hashWorld(other));
  other.centralBody.r += 0.001;
  assert.notEqual(hashWorld(w), hashWorld(other));
});

test('nor do two whose mines are not as far up', () => {
  const w = rising(),
    other = rising();
  assert.equal(hashWorld(w), hashWorld(other));
  other.mines[0].presence += 0.001;
  assert.notEqual(hashWorld(w), hashWorld(other));
});
