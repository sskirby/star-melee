// The beam platforms that guard the Dominion's planets in the campaign (src/sim/hazards/platform.ts): how they circle, aim and fire,
// what hurts them, and what they leave alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { degrees, radians, fromDegrees } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { isAimedAt, placePlatforms } from '../../../../src/sim/hazards/platform.ts';
import { trackedTarget } from '../../../../src/sim/beam/targets.ts';
import { goOff } from '../../../../src/sim/projectile/bomb.ts';
import { together } from '../../../../src/sim/world/turns.ts';
import {
  byId,
  crewLost,
  destroy,
  eventsOf,
  put,
  run,
  seated,
  until,
  wallAt,
  weightless,
  sendWorld,
  stillAsteroid,
  standStill,
} from '../arena.ts';
import { ability, near, readJson } from '../../../support/helpers.ts';
import type { Platform, Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import type { BeamAbility, ChannelAbility, Input, ShipConfig, Slot } from '../../../../src/config/types.ts';
import { guarded } from './platform.set-up.ts';
import { OURS, ownSide, type Side, THEIRS } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const shipped = campaign.platforms;
/** Puts a ship `away` to the right of the platform, turned towards it. */
function faceFrom(ship: Ship, p: Platform, away: number): void {
  ship.x = p.x + away;
  ship.y = p.y;
  ship.angle = radians(Math.PI);
}

/** Keeps every ship where it is while one fires with a battery that never runs down. `keys`: what is held at each step. */
function keepFiring(w: Fight, s: Ship, seconds: number, keys: (step: number) => Partial<Input>[], done = () => false) {
  for (let i = 0; i < seconds / w.dt && !done(); i++) {
    s.energy = s.cfg.energy.max;
    standStill(w, w.dt, keys(i));
  }
}

/** The slot of the ability that throws a claw. */
const clawSlot = (s: Ship): Slot =>
  (['primary', 'secondary'] as const).find((one) => (s.cfg[one] as { tether?: unknown }).tether)!;

test('platforms are spread round the planet and circle it at their height', () => {
  const w = new Fight(weightless, [byId('iron_swarm'), byId('chrome_raider')], {
      seed: 2,
      platforms: { side: THEIRS, count: 2, spec: { ...shipped, damage: 0 } },
    }),
    [p, q] = w.platforms;
  const from = p.orbit,
    out = w.centralBody.r + shipped.height;
  near(w.arena.distance(p, q), 2 * out, 1e-6, 'across from each other');
  run(w, 10);
  near(p.orbit - from, fromDegrees(shipped.orbitSpeed * 10), 0.01, 'sixty degrees in ten seconds');
  near(w.arena.distance(p, w.centralBody), out, 1e-6, 'its height');
});

/** So many platforms, the first drawn at the right of the planet, with asteroids this big where platforms would be at these angles. */
function amongAsteroids(count: number, asteroidsAt: number[], { r = 40, time = 0 } = {}) {
  const w = new Fight(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2 }),
    out = w.centralBody.r + shipped.height;
  for (const at of asteroidsAt) stillAsteroid(w, out * Math.cos(fromDegrees(at)), out * Math.sin(fromDegrees(at)), r);
  w.time = time;
  placePlatforms(w, { side: THEIRS, count, spec: shipped }, () => 0);
  return {
    w,
    touching: w.platforms.filter((p) => w.asteroids.some((a) => w.arena.touching(p, a))).length,
    first: w.platforms[0].orbit,
  };
}

test('a platform does not start inside an asteroid, but a little beside it', () => {
  const { touching, first } = amongAsteroids(1, [0]);
  assert.equal(touching, 0);
  assert.ok(first !== 0 && Math.abs(first) <= fromDegrees(15), `${first}`);
});

test('a platform turns the other way round where that is nearer', () => {
  const { touching, first } = amongAsteroids(1, [0, 8, 16]);
  assert.equal(touching, 0);
  assert.ok(first < 0, `${first}`);
});

test('a platform starts across the planet if asteroids fill the half where it was drawn', () => {
  const { touching, first } = amongAsteroids(
    1,
    Array.from({ length: 27 }, (_, i) => (i - 13) * 8),
  );
  assert.equal(touching, 0);
  assert.ok(Math.abs(first) > Math.PI / 2, `${first}`);
});

test('a platform that has yet to rise, in the middle of a fight, comes up where it was drawn', () =>
  assert.equal(amongAsteroids(1, [0], { time: 20 }).first, 0));

test('platforms stay evenly spread when one of them makes way for an asteroid', () => {
  const { w, touching } = amongAsteroids(2, [180]),
    [p, q] = w.platforms;
  assert.equal(touching, 0);
  near(w.arena.distance(p, q), 2 * p.out, 1e-6, 'across from each other');
});

test('a platform starts where it was drawn when no asteroid is there', () =>
  assert.equal(amongAsteroids(1, [90]).first, 0));

test('a platform starts where it was drawn when there are asteroids all round', () =>
  assert.equal(
    amongAsteroids(
      1,
      Array.from({ length: 36 }, (_, i) => i * 10),
    ).first,
    0,
  ));

/** A platform and the ship it aims at, the moment after it has fired. */
function justFired() {
  const one = guarded();
  standStill(one.w, shipped.aimSeconds + 0.1);
  return one;
}

test('a platform draws its line for a while before it fires', () => {
  const { w, s, p } = guarded();
  standStill(w, shipped.aimSeconds - 0.1);
  assert.ok(p.aim > 0);
  assert.equal(crewLost(s), 0, 'only a warning yet');
});

test('a platform fires once it has aimed', () => {
  const { w, s, p } = guarded();
  standStill(w, shipped.aimSeconds - 0.1);
  standStill(w, 0.2);
  assert.equal(crewLost(s), shipped.damage);
  assert.equal(p.aim, 0);
});

test('a platform rests after it has fired, and then aims again', () => {
  const { w, p } = justFired();
  standStill(w, shipped.restSeconds - 0.3);
  assert.equal(p.aim, 0, 'it rests');
  standStill(w, 0.5);
  assert.ok(p.aim > 0, 'and aims again');
});

/** The ship flies down out of the gun's line, for this long. */
function flyAside(w: Fight, s: Ship, seconds: number): void {
  for (let t = 0; t < seconds; t += w.dt) {
    s.y += 250 * w.dt;
    w.step([{}]);
  }
}

test('a ship that flies out of the line is missed, as the gun turns slowly while it aims', () => {
  const { w, s, p } = guarded();
  standStill(w, 0.1);
  assert.ok(p.aim > 0);
  flyAside(w, s, shipped.aimSeconds + 0.1);
  assert.equal(p.aim, 0);
  assert.ok(p.rest > 0, 'it fired');
  assert.equal(crewLost(s), 0);
});

/** Each way for the enemy to be out of the gun's sight. */
const UNSEEN: Record<string, () => ReturnType<typeof guarded>> = {
  'too far away': () => guarded({ spec: { range: 390 - 34 } }),
  cloaked: () => {
    const one = guarded();
    one.s.cloak = 100;
    return one;
  },
  'behind the planet': () => {
    const one = guarded();
    one.s.x = -one.p.x;
    return one;
  },
};

for (const [how, hidden] of Object.entries(UNSEEN))
  test(`a platform waits while its enemy is ${how}`, () => {
    const { w, s, p } = hidden();
    standStill(w, 2);
    assert.equal(p.aim, 0);
    assert.equal(crewLost(s), 0);
  });

test('its beam goes by the ships of its own side, and stops at the first thing it hits', () => {
  const { w, s, t, p } = guarded();
  t.x = p.x + 200;
  t.y = p.y;
  standStill(w, shipped.aimSeconds + 0.1);
  assert.deepEqual([crewLost(s), crewLost(t)], [shipped.damage, 0]);
});

for (const [what, id] of [
  ['shots', 'iron_swarm'],
  ['beams', 'concord_explorer'],
])
  test(`${what} wear a platform down until it blows up, which wins nothing`, () => {
    const { w, s, p } = guarded({ a: byId(id), spec: { hp: 3, damage: 0 } });
    faceFrom(s, p, 150);
    keepFiring(
      w,
      s,
      12,
      () => [{ primary: true }],
      () => !p.alive,
    );
    assert.equal(p.alive, false);
    assert.equal(w.platforms.length, 0);
    assert.equal(w.over, false);
  });

for (const id of ['iron_swarm', 'chrome_raider', 'bastion_carrier', 'grid_lightjet', 'nova_ascendant'])
  test(`${id} cannot hurt a platform of its own side by firing beside it`, () => {
    const { w, t, p } = guarded({ b: byId(id), spec: { damage: 0 } });
    faceFrom(t, p, 150);
    keepFiring(w, t, 3, () => [{}, { primary: true }]);
    assert.equal(p.hp, p.maxHp);
  });

test('a blast of its own side right on a platform does not hurt it', () => {
  const { w, t, p } = guarded({ b: byId('chrome_raider') });
  w.useAbility(t, 'primary');
  const [shell] = w.projectiles;
  Object.assign(shell, { x: p.x, y: p.y });
  goOff(w, shell);
  assert.equal(p.hp, p.maxHp);
});

test('a claw of its own side does not hurt a platform', () => {
  const { w, t, p } = guarded({ b: byId('scrap_krusha') });
  w.useAbility(t, clawSlot(t));
  Object.assign(w.projectiles[0], { x: p.x, y: p.y });
  w.step([{}]);
  assert.equal(p.hp, p.maxHp);
});

test('a light wall of its own side does not hurt a platform', () => {
  const { w, t, p } = guarded({ b: byId('grid_lightjet') });
  wallAt(w, t, { x: p.x - 20, y: p.y }, { dx: 40, damage: 3, t: 5, duration: 5 });
  w.step([{}]);
  assert.equal(p.hp, p.maxHp);
});

/** A ship that has stood beside a platform for four seconds, firing as often as it can. */
function firedBeside(cfg: ShipConfig, slot: Slot, { away, facing }: { away: number; facing: number }) {
  const one = guarded({ a: cfg, spec: { damage: 0, hp: 1000 } }),
    { w, s, p } = one;
  s.x = p.x + p.r + s.r + away;
  s.angle = radians(facing);
  keepFiring(w, s, 4, (i) => [{ [slot]: i % 80 < 70 /* long enough to charge a beam */ }]);
  return one;
}
const STANDS = [
  { away: 30, facing: Math.PI },
  { away: 30, facing: 0 }, // (it burns what is behind it)
  { away: 250, facing: Math.PI },
];

// (One test for both: every ability of every ship is slow to fire.)
test('every ship has a weapon that wears a platform down, and no use of an ability beside one breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let hurt = 0;
    for (const slot of ['primary', 'secondary'] as const)
      for (const stand of STANDS) {
        const { s, p } = firedBeside(cfg, slot, stand);
        assert.ok(Number.isFinite(p.hp) && Number.isFinite(s.crew) && s.crew <= s.cfg.crew, `${cfg.id} ${slot}`);
        hurt += 1000 - p.hp;
      }
    if (!hurt) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it, as below');
});

for (const [what, id] of [
  ['an explosion', 'chrome_raider'],
  ['a disc that comes back', 'grid_lightjet'],
])
  test(`${what} hurts a platform once`, () => {
    const { w, s, p } = guarded({ a: byId(id), spec: { damage: 0 } }),
      ab = s.cfg.primary as { damage?: number; explode?: { damage: number } };
    faceFrom(s, p, 200);
    w.useAbility(s, 'primary');
    const shots = w.projectiles.length;
    standStill(w, 3);
    assert.equal(p.maxHp - p.hp, shots * (ab.explode?.damage ?? ab.damage!));
  });

/** A nova bomb that has flown by 150 from the hull of a platform of this side, and what that cost the platform. */
function bombPast(platformSide: Side) {
  const { w, s, p } = guarded({ a: byId('nova_ascendant'), spec: { damage: 0 } });
  p.side = platformSide;
  Object.assign(s, { x: p.x - 200, y: p.y + p.r + 150, angle: radians(0) });
  w.step([{ secondary: true }]);
  const bomb = w.projectiles.find((q) => q.look === 'nova')!;
  standStill(w, 1.6);
  return { bomb, hurt: p.maxHp - p.hp };
}

test('a nova bomb that passes near an enemy platform goes off and hurts it', () => {
  const { bomb, hurt } = bombPast(THEIRS);
  assert.deepEqual(
    [bomb.alive, hurt],
    [false, ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!.damage],
  );
});

test('a nova bomb flies on past a platform of its own side', () => {
  const { bomb, hurt } = bombPast(OURS);
  assert.deepEqual([bomb.alive, hurt], [true, 0]);
});

test('a disc that touches a ship and a platform at once hurts each of them once', () => {
  const { w, s, t, p } = guarded({ a: byId('grid_lightjet'), spec: { damage: 0 } });
  Object.assign(t, { x: p.x, y: p.y + p.r + t.r + 1 });
  Object.assign(s, { x: p.x + 200, y: p.y + p.r, angle: radians(Math.PI) });
  w.useAbility(s, 'primary');
  const { damage: once } = s.cfg.primary as { damage: number };
  standStill(w, 3);
  assert.deepEqual([crewLost(t), p.maxHp - p.hp], [once, once]);
});

/** The crew that a ship on the far side of a platform with `hp` loses to a bomb that goes off on the near side. */
function lostBeyond(hp: number): number {
  const { w, s, t, p } = guarded({
    a: byId('formic_breaker'),
    b: byId('basilica_dreadnought'),
    spec: { damage: 0, hp },
  });
  w.useAbility(s, 'secondary');
  const [bomb] = w.projectiles,
    { radius } = bomb.explode!;
  put(bomb, p.x - radius - p.r + 5, p.y);
  Object.assign(t, { x: p.x + radius, y: p.y });
  together(w, () => goOff(w, bomb));
  return crewLost(t);
}

test('a chain reaction goes on from a platform that it destroys', () => {
  assert.ok(lostBeyond(1) > 0, 'the platform blew up too');
  assert.equal(lostBeyond(1000), 0, 'too far for the bomb itself');
});

test('point defense fires at a platform only when nothing else is in reach', () => {
  const { w, s, t, p } = guarded({ a: byId('nova_ascendant') }),
    ab = s.cfg.primary as BeamAbility;
  s.x = p.x + 100;
  assert.deepEqual(w.autoTargets(s, ab), [p]);
  t.x = s.x + 200;
  t.y = s.y;
  assert.deepEqual(w.autoTargets(s, ab), [t]);
});

/** Keeps the ships still until this shot is gone: how near to the platform's middle it came, from the right of it. */
function followShot(w: Fight, shot: Projectile, p: Platform): number {
  let least = Infinity;
  for (let i = 0; i < 2 / w.dt && shot.alive; i++) {
    standStill(w, w.dt);
    least = Math.min(least, shot.x - p.x);
  }
  return least;
}

test('a claw hits a platform and comes back', () => {
  const { w, s, p } = guarded({ a: byId('scrap_krusha'), spec: { damage: 0 } });
  faceFrom(s, p, 150);
  w.useAbility(s, clawSlot(s));
  const least = followShot(w, w.projectiles[0], p);
  assert.ok(p.hp < p.maxHp);
  assert.ok(least > 0, 'not through it');
});

/** The ship flies on past the platform as it lays a light wall, until that has hurt it or two seconds are up. */
function layWallPast(w: Fight, s: Ship, p: Platform): void {
  Object.assign(s, { x: p.x + 20, y: p.y - 60, angle: radians(Math.PI / 2) });
  for (let i = 0; i < 2 / w.dt && p.hp === p.maxHp; i++) {
    s.energy = s.cfg.energy.max;
    s.y = p.y + 60 + i * 2;
    s.x = p.x + 20;
    w.step([{ secondary: true }]);
    for (const one of w.walls) one.y -= 1;
  }
}

test('a light wall hurts a platform', () => {
  const { w, s, p } = guarded({ a: byId('grid_lightjet'), spec: { damage: 0 } });
  layWallPast(w, s, p);
  assert.ok(p.hp < p.maxHp);
});

test('a fight is won while platforms are left, and they stand down', () => {
  const { w, s, t, p } = guarded();
  destroy(w, t);
  standStill(w, 0.1);
  assert.equal(p.aim, 0);
  run(w, 5);
  assert.deepEqual([w.over, w.winner, w.platforms.length], [true, ownSide(shipNumber(0)), 1]);
  assert.equal(crewLost(s), 0);
});

/** A ship flown into a platform that does no damage of its own, and the platform and where that was. */
function flownInto(id: string, seat: number) {
  const { w, p } = guarded({ a: byId(id), b: byId(id), spec: { damage: 0 } }),
    s = w.ships[seat],
    { x, y } = p,
    keys = id === 'chrome_raider' ? {} : { primary: true, secondary: true };
  put(s, p.x + 100, p.y, { vx: -300, angle: radians(Math.PI), energy: s.cfg.energy.max });
  w.ships[1 - seat].x = -1500;
  run(w, 0.6, seat ? [{}, keys] : [keys]);
  return { w, s, p, was: [x, y] };
}
const RAMS = [
  ['an enemy that only bumps it', 'chrome_raider', 0, false],
  ["an enemy's ram", 'basilica_dreadnought', 0, true],
  ['a ram of its own side', 'basilica_dreadnought', 1, false],
] as const;

for (const [what, id, side, hurts] of RAMS) {
  test(`a ship bounces off a platform, which stays on its way, after ${what}`, () => {
    const { w, s, p, was } = flownInto(id, side);
    assert.ok(w.arena.distance(s, p) >= s.r + p.r - 1, 'it is not inside it');
    assert.deepEqual([p.x, p.y], was);
  });

  test(`${what} ${hurts ? 'hurts' : 'does not hurt'} a platform`, () => {
    const { p } = flownInto(id, side);
    assert.equal(p.hp < p.maxHp, hurts);
  });
}

test('a ramming buff is spent on the platform it hits', () => {
  const { w, p } = guarded({ a: byId('basilica_dreadnought'), spec: { damage: 0 } }),
    [s] = w.ships;
  run(w, 0.1, [{ secondary: true }]);
  assert.ok(s.buff);
  put(s, p.x + 100, p.y, { vx: -300 });
  run(w, 0.5);
  assert.ok(p.hp < p.maxHp);
  assert.equal(s.buff, null);
});

/** A ship of this seat flown hard into a platform that does no damage of its own. */
function bumpedHard(seat: number) {
  const { w, p } = guarded({ a: byId('basilica_dreadnought'), b: byId('basilica_dreadnought'), spec: { damage: 0 } }),
    s = w.ships[seat];
  put(s, p.x + 100, p.y, { vx: -600 });
  run(w, 0.3);
  return { s, p };
}
/** A platform that does no damage, with one asteroid in the world. */
function platformAndAsteroid() {
  const w = new Fight(
      { ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } },
      [byId('red_marlin'), byId('chrome_raider')],
      { seed: 2, platforms: { side: THEIRS, count: 1, spec: { ...shipped, orbitSpeed: degrees(0), damage: 0 } } },
    ),
    [p] = w.platforms,
    [asteroid] = w.asteroids;
  return { w, p, asteroid };
}
/** The first drone that a ship sends out. */
function launchDrone(w: Fight, s: Ship) {
  w.useAbility(s, (['primary', 'secondary'] as const).find((slot) => s.cfg[slot]!.type === 'summon')!);
  const [drone] = w.drones;
  assert.ok(drone);
  return drone;
}

for (const seat of [0, 1])
  test(`a hard bump against a platform costs the ship of seat ${seat} crew, but not the platform`, () => {
    const { s, p } = bumpedHard(seat);
    assert.ok(crewLost(s) > 0);
    assert.equal(p.hp, p.maxHp);
  });

test('an asteroid bounces off a platform', () => {
  const { w, p, asteroid } = platformAndAsteroid();
  put(asteroid, p.x + 150, p.y, { vx: -200 });
  run(w, 1);
  assert.ok(asteroid.vx > 0);
});

test('a drone bounces off a platform, and does it no harm', () => {
  const { w, p, asteroid } = platformAndAsteroid(),
    drone = launchDrone(w, w.ships[0]);
  asteroid.x = -2000;
  put(drone, p.x + 60, p.y, { vx: -200 });
  w.step([{}]);
  assert.ok(w.arena.distance(drone, p) >= drone.r + p.r - 1 && drone.vx > 0);
  assert.equal(p.hp, p.maxHp);
});

/** Two circling platforms after half a second, and a second world that has loaded what theirs saved. */
function copied() {
  const { w, p } = guarded({ count: 2, spec: { orbitSpeed: shipped.orbitSpeed } });
  standStill(w, 0.5);
  const copy = new Fight(weightless, [byId('iron_swarm'), byId('chrome_raider')], { seed: 2 });
  sendWorld(w, copy);
  return { w, p, copy };
}

test('platforms go along in a snapshot', () => {
  const { w, copy } = copied();
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const world of [w, copy]) run(world, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
});

for (const field of ['hp', 'aim', 'rest'] as const)
  test(`a platform's ${field} is part of what two games compare`, () => {
    const { w, p, copy } = copied();
    for (const world of [w, copy]) run(world, 3);
    assert.equal(hashWorld(copy), hashWorld(w));
    p[field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w));
  });

test('a computer pilot behind the planet flies on, whatever line is drawn at it, and none aims through it', () => {
  const { w, s, p } = guarded();
  s.x = -p.x;
  s.y = p.y;
  p.angle = radians(Math.PI);
  p.aim = 0.5;
  assert.equal(isAimedAt(w, p, s, 30), false);
  s.x = p.x - 100;
  assert.equal(isAimedAt(w, p, s, 30), true);
});

/** A gun that was a quarter turn away from its target half a second ago. */
function swinging() {
  const one = guarded();
  one.p.angle = radians(Math.PI / 2);
  standStill(one.w, 0.5);
  return one;
}

test('the gun swings round to its target at its full turn rate', () => {
  const { p } = swinging();
  near(p.angle, Math.PI / 2 - fromDegrees(shipped.turnRate * 0.5), 0.05, 'half a second round');
});

test('a platform aims only once its gun points at the target', () => {
  const { w, p } = swinging();
  assert.equal(p.aim, 0, 'not there yet');
  standStill(w, 0.6);
  assert.ok(p.aim > 0);
});

test('while it aims, the gun follows its target more slowly', () => {
  const { w, s, p } = swinging();
  standStill(w, 0.6);
  assert.ok(p.aim > 0);
  put(s, p.x, p.y + 400);
  const from = p.angle;
  standStill(w, 0.3);
  near(p.angle - from, fromDegrees(shipped.aimTurnRate * 0.3), 0.02, 'turned');
});

for (const above of [5, 200])
  test(`a platform fires at a ship between it and the planet, ${above} above the surface`, () => {
    const { w, s, p } = guarded();
    s.x = w.centralBody.r + s.r + above;
    p.angle = radians(Math.PI);
    standStill(w, shipped.aimSeconds + 0.1);
    assert.equal(crewLost(s), shipped.damage);
  });

/** The ability whose beam follows a target. */
const followingBeam = (s: Ship) =>
  (['primary', 'secondary'] as const)
    .map((slot) => s.cfg[slot])
    .find((one) => one?.type === 'channel' && one.trackArc > 0) as ChannelAbility;

test('a beam that follows a target stays on a ship, though a platform is nearer', () => {
  const { w, s, t, p } = guarded({ a: byId('concord_explorer') }),
    ab = followingBeam(s);
  Object.assign(s, { x: p.x + p.r + 60, y: p.y + p.r + 20, angle: radians(Math.PI) });
  Object.assign(t, { x: s.x - 150, y: s.y + 12 });
  assert.equal(trackedTarget(w, s, ab)?.target, t);
  t.x = -1500;
  assert.equal(trackedTarget(w, s, ab)?.target, p);
});

test('its beam starts at the gun, with a flash, wherever the ships are', () => {
  const { w, p } = guarded();
  standStill(w, shipped.aimSeconds + 0.1);
  const beams = eventsOf(w, 'beam');
  assert.equal(beams.length, 1);
  const [e] = beams;
  near(e.x, p.x + p.r, 1, 'from the muzzle');
  near(e.y, p.y, 1, 'level with the gun');
  assert.deepEqual([e.arc, e.flash], [true, true]);
});

/** Whether the gate that the next ship of a beaten one comes through opens on a platform, in a sky full of them. */
function gateOnPlatform(seed: number): boolean {
  const spec = { ...shipped, orbitSpeed: degrees(0), radius: 100, height: 700 },
    w = new Fight(weightless, seated([byId('iron_swarm'), byId('chrome_raider')], { sides: [OURS, THEIRS] }), {
      seed,
      teamFleets: [[byId('iron_swarm'), byId('iron_swarm')], [byId('chrome_raider')]],
      platforms: { side: THEIRS, count: 30, spec },
    });
  destroy(w, w.ships[0]);
  until(w, () => w.gates.length > 0, 5);
  return w.gates.some((g) => w.platforms.some((p) => w.arena.distance(g, p) < p.r + 30));
}

test('no gate opens on a platform', () => {
  const seeds = Array.from({ length: 40 }, (_, seed) => seed);
  assert.deepEqual(seeds.filter(gateOnPlatform), []);
});
