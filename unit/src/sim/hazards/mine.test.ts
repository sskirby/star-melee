// Minefields (src/sim/hazards/mine.ts): when mines blow up, on whom, and what flies through them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { radians } from '../../../../src/maths/angles.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { Mine, Ship } from '../../../../src/sim/world/world.ts';
import { damage } from '../../../../src/sim/encounters/damage.ts';
import { advanceMines } from '../../../../src/sim/hazards/mine.ts';
import type { Count } from '../../../../src/config/types.ts';
import type { MineConfig } from '../../../../src/config/mission-types.ts';
import { byId, crewLost, put, run, weightless, sendWorld, stillAsteroid } from '../arena.ts';
import { ability, near, readJson } from '../../../support/helpers.ts';
import { field } from './mine.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.mines;

/** A field of sixteen mines that go round, and how high over the central body each is. */
function circling() {
  const w = field(16, { change: { orbitSpeed: spec.orbitSpeed } }),
    { centralBody: body, arena } = w;
  const heights = () => w.mines.map((m) => arena.distance(m, body) - body.r);
  return { w, arena, heights };
}

test('mines lie in a belt round the central body', () => {
  assert.ok(
    circling()
      .heights()
      .every((d) => d >= spec.height - 0.01 && d <= spec.height + spec.width + 0.01),
  );
});

test('mines are spread all round the central body', () => {
  const { w } = circling();
  for (const x of [-1, 1]) for (const y of [-1, 1]) assert.ok(w.mines.some((one) => one.x * x > 0 && one.y * y > 0));
});

test('mines circle the central body, each at its height', () => {
  const { w, arena, heights } = circling(),
    before = heights(),
    [m] = w.mines,
    was = { x: m.x, y: m.y };
  run(w, 5);
  assert.ok(arena.distance(m, was) > 50);
  heights().forEach((d, i) => near(d, before[i], 0.01, 'its height'));
  assert.equal(w.mines.length, 16);
});

// Pilots go by its speed to see where it will be.
test("a mine's speed says where it will be", () => {
  const { w } = circling(),
    [m] = w.mines;
  run(w, 5);
  const at = { x: m.x, y: m.y };
  run(w, w.dt);
  near((m.x - at.x) / w.dt, m.vx, 0.5, 'its speed across');
  near((m.y - at.y) / w.dt, m.vy, 0.5, 'its speed down');
});

/** A field of one mine, after half a second with this player's ship just out of its reach. */
function justOutOfReach(who: number) {
  const w = field(),
    [m] = w.mines,
    s = w.ships[who],
    other = w.ships[1 - who];
  w.arena.place(s, m.x + spec.trigger + s.r + 2, m.y);
  run(w, 0.5);
  return { w, m, s, other };
}

/** ...and then just within it, with the other ship in the blast, though it didn't set it off. */
function justWithinReach(who: number) {
  const one = justOutOfReach(who),
    { w, m, s, other } = one;
  w.arena.place(s, m.x + spec.trigger + s.r - 2, m.y);
  w.arena.place(other, m.x, m.y + spec.blast + other.r - 2);
  return one;
}

for (const who of [0, 1]) {
  const ship = `player ${who + 1}'s ship`;

  test(`${ship} does not set off a mine that it is just out of reach of`, () => {
    assert.equal(justOutOfReach(who).m.fuse, 0, 'not close enough');
  });

  test(`a mine that ${ship} comes within reach of goes off a moment later, not at once`, () => {
    const { w, s } = justWithinReach(who);
    run(w, spec.fuseSeconds - 0.05);
    assert.deepEqual([w.mines.length, crewLost(s)], [1, 0]);
    run(w, 0.1);
    assert.equal(w.mines.length, 0);
  });

  test(`a mine that ${ship} sets off hurts everybody near it`, () => {
    const { w, s, other } = justWithinReach(who);
    run(w, spec.fuseSeconds - 0.05);
    run(w, 0.1);
    assert.deepEqual([crewLost(s), crewLost(other)], [spec.damage, spec.damage]);
  });
}

/** Moves this mine round the orbit of another, `gap` further along it. */
function moveBeside(mine: Mine, other: Mine, gap: number): void {
  mine.out = other.out;
  mine.orbit = radians(other.orbit + gap / other.out);
}

/** Fires a straight beam of 500 from this ship to its right. */
function fireToTheRight(w: Fight, ship: Ship): void {
  const beam = { ...ability(byId('psion_arbiter'), 'primary', 'beam'), range: 500, chain: undefined };
  w.fireBeam(ship, beam, radians(0));
}

/** Three mines, two within a blast of each other, and the first of those shot from 400 away. */
function oneOfThreeShot() {
  const w = field(3),
    [a, b, c] = w.mines,
    [me] = w.ships,
    { x, y } = a;
  moveBeside(b, a, spec.blast * 0.9);
  moveBeside(c, a, 2 * a.out);
  run(w, w.dt);
  w.arena.place(me, x - 400, y);
  fireToTheRight(w, me);
  return { w, a, b, c, me };
}

test('shooting a mine sets it off at once, from too far to be hurt', () => {
  const { a, me } = oneOfThreeShot();
  assert.equal(a.alive, false);
  assert.equal(crewLost(me), 0);
});

test('a mine that blows up sets off the one beside it, a fuse later', () => {
  const { w, b, c } = oneOfThreeShot();
  assert.deepEqual([b.alive, b.fuse], [true, spec.fuseSeconds]);
  run(w, spec.fuseSeconds + 0.05);
  assert.deepEqual(
    w.mines.map((m) => m.id),
    [c.id],
  );
});

test('a fuse that burns already is not lit again by a neighbour', () => {
  const w = field(2, { change: { fuseSeconds: 1 as MineConfig['fuseSeconds'] } }),
    [a, b] = w.mines;
  moveBeside(b, a, 50);
  a.fuse = 0.2;
  b.fuse = 0.4;
  run(w, 0.5);
  assert.equal(w.mines.length, 0);
});

/** A field of one mine, and a drone that the first ship, a `carrier`, has just launched. */
function launched(carrier: string) {
  const w = field(1, { a: byId(carrier) }),
    [m] = w.mines,
    [me, enemy] = w.ships,
    slot = me.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  run(w, 0.1, [{ [slot]: true }]);
  const [d] = w.drones;
  assert.ok(d);
  return { w, m, enemy, d };
}

/** Lets this mine's fuse run out in one step. */
function blowUp(w: Fight, mine: Mine): void {
  mine.fuse = w.dt / 2;
  run(w, w.dt);
}

test('a drone does not set a mine off by touching it', () => {
  const { w, m, d } = launched('hive_kraken');
  w.arena.place(d, m.x + m.r + 5, m.y);
  Object.assign(d, { vx: -60, vy: 0 });
  run(w, w.dt);
  assert.ok(d.vx < 0 && m.alive && m.fuse === 0, 'flies through it');
});

test('a drone in the blast of a mine is hurt', () => {
  const { w, m, d } = launched('hive_kraken');
  w.arena.place(d, m.x + 20, m.y);
  blowUp(w, m);
  assert.equal(d.alive, false);
});

test('a drone that has latched on to a hull is not hurt in the blast', () => {
  const { w, m, enemy, d } = launched('ravager_hulk');
  w.arena.place(enemy, m.x, m.y + spec.blast);
  Object.assign(d, { attached: enemy, offX: 0, offY: -20, drain: 9 });
  blowUp(w, m);
  assert.deepEqual([m.alive, d.alive], [false, true]);
});

/** An asteroid flying at a mine, not yet there, with one ship within reach of its blast. */
function asteroidComing() {
  const w = field(),
    [m] = w.mines,
    [me, enemy] = w.ships;
  w.arena.place(me, m.x, m.y + spec.blast + me.r - 2);
  me.vx = me.vy = 0;
  const asteroid = w.spawnAsteroid({ r: 40, x: m.x - m.r - 40 - 20, y: m.y, vx: 200, vy: 0 }),
    hp = (asteroid.hp = 50);
  m.fuse = 9; // (even with its fuse burning already)
  return { w, me, enemy, asteroid, hp };
}

test('an asteroid that hits a mine sets it off at once, and not before it touches', () => {
  const { w } = asteroidComing();
  run(w, 0.05);
  assert.equal(w.mines.length, 1, 'only close');
  run(w, 0.1);
  assert.equal(w.mines.length, 0);
});

test('the blast of a mine hurts the asteroid that hit it and the ships near it', () => {
  const { w, me, enemy, asteroid, hp } = asteroidComing();
  run(w, 0.05);
  assert.equal(asteroid.hp, hp, 'only close');
  run(w, 0.1);
  assert.equal(asteroid.hp, hp - spec.damage);
  assert.deepEqual([crewLost(me), crewLost(enemy)], [spec.damage, 0]);
});

/** An asteroid touching two mines that lie side by side, which the next hit would break. */
function asteroidBetweenTwo() {
  const w = field(2),
    [a, b] = w.mines,
    r = spec.radius + 10;
  moveBeside(b, a, spec.radius * 2 + 4);
  run(w, w.dt);
  const asteroid = stillAsteroid(w, (a.x + b.x) / 2, (a.y + b.y) / 2, r);
  asteroid.hp = 1;
  return { w, a, b, asteroid };
}

test('an asteroid that is still growing in sets no mine off', () => {
  const { w, a, b, asteroid } = asteroidBetweenTwo();
  asteroid.presence = 0.5;
  advanceMines(w);
  assert.deepEqual([a.alive, b.alive], [true, true], 'growing in');
});

test('an asteroid that has broken on one mine sets off no second one', () => {
  const { w, a, b } = asteroidBetweenTwo();
  advanceMines(w);
  assert.deepEqual([a.alive, b.alive, b.fuse], [false, true, spec.fuseSeconds - w.dt], 'the second only by the blast');
});

test('none is laid on an asteroid', () => {
  const rocky = { ...weightless, asteroids: { ...weightless.asteroids, count: [60, 60] as [Count, Count] } };
  let laid = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const w = new Fight(rocky, [byId('chrome_raider'), byId('dominion_wedge')], { seed, mines: { count: 16, spec } });
    assert.ok(w.asteroids.length > 40);
    assert.ok(
      w.mines.every((m) => !w.asteroids.some((a) => w.arena.touching(m, a))),
      `${seed}`,
    );
    laid += w.mines.length;
  }
  assert.ok(laid > 100, `${laid}`);
});

test('nothing is set off once the fight is decided', () => {
  const w = field(),
    [m] = w.mines;
  w.ships[1].alive = false;
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.ships[0], m.x, m.y);
  stillAsteroid(w, m.x, m.y, 20);
  run(w, 1);
  assert.equal(w.mines.length, 1);
});

test('a mine that blows up once the fight is decided sets off no other', () => {
  const w = field(2),
    [m, next] = w.mines,
    [, loser] = w.ships;
  Object.assign(next, { orbit: m.orbit, out: m.out + spec.blast - 10 });
  m.fuse = 0.1;
  damage(w, loser, 1000);
  run(w, 1);
  assert.deepEqual([w.mines.length, w.mines[0].fuse], [1, 0]);
});

test('a bomb with a proximity trigger is not set off by a mine', () => {
  const w = field(1, { a: byId('nova_ascendant'), change: { trigger: 1 as MineConfig['trigger'] } }),
    [m] = w.mines,
    [me] = w.ships;
  w.useAbility(me, 'secondary');
  run(w, 0.05);
  const [bomb] = w.projectiles;
  put(bomb, m.x + m.r + bomb.r + 15, m.y, { age: 1 });
  run(w, 0.3);
  assert.equal(bomb.alive, true);
});

test('nor is the mine that a ship lays', () => {
  const w = field(1, { a: byId('mine_layer'), change: { trigger: 1 as MineConfig['trigger'] } }),
    [m] = w.mines,
    [me, enemy] = w.ships;
  w.useAbility(me, 'secondary');
  const [laid] = w.projectiles;
  assert.ok(laid.triggerRadius);
  put(laid, m.x + m.r + laid.r + 15, m.y);
  run(w, 1.5);
  assert.deepEqual([laid.alive, m.alive], [true, true]);
  w.arena.place(enemy, laid.x + laid.triggerRadius! + enemy.r - 5, laid.y);
  run(w, w.dt);
  assert.equal(laid.alive, false);
});

/** A field that goes round, one of its mines set off and its fuse burning. */
function fusing() {
  const w = field(12, { change: { orbitSpeed: spec.orbitSpeed } }),
    [m] = w.mines;
  w.arena.place(w.ships[0], m.x, m.y);
  run(w, 0.1);
  assert.ok(m.fuse > 0);
  return w;
}

test('a saved world has its mines, and plays on the same', () => {
  const w = fusing(),
    other = field(12);
  sendWorld(w, other);
  assert.equal(hashWorld(other), hashWorld(w));
  run(w, 3);
  run(other, 3);
  assert.equal(hashWorld(other), hashWorld(w));
});

test("where a mine is, its hit points and its fuse are in a world's fingerprint", () => {
  const w = fusing(),
    now = hashWorld(w);
  for (const k of ['x', 'hp', 'fuse'] as const) {
    const one = w.mines[0],
      old = one[k];
    one[k] = old + 1;
    assert.notEqual(hashWorld(w), now, k);
    one[k] = old;
  }
});
