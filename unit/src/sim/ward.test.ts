// A ship to protect from rocks (src/sim/ward.ts): the rocks that are sent at it and the forecast of them, what they do to it, and how the battle
// ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { framed, unseen } from '../../../src/sim/framing.ts';
import { MOST_ASTEROIDS } from '../../../src/sim/hazard-level.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { fromNow, incoming, LOOK_AHEAD, wardLost } from '../../../src/sim/ward.ts';
import { destroyAsteroid } from '../../../src/sim/damage.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { config } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import { shower, battle, rockAt, until } from './ward.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.wards;
const NO_ROCKS = { rocks: { ...spec.rocks, first: 999 } };

type Came = { t: number; away: number; hidden: boolean };
/** 59 seconds of rocks at a ship that can't be destroyed, with nobody stopping them. */
function shelled(seed: number) {
  const w = battle({ seed, change: { hp: 1e6 } }),
    [e] = w.wards,
    at = { x: e.x, y: e.y },
    came: Came[] = [],
    known = new Set(w.asteroids.map((a) => a.id));
  let hits = 0,
    hp = e.hp;
  while (w.time < 59) {
    Object.assign(w.ships[0], { x: e.x, y: e.y, vx: 0, vy: 0, invuln: 9 }); // (over it, so that all look there)
    w.step();
    for (const a of w.asteroids)
      if (!known.has(a.id)) {
        known.add(a.id);
        came.push({ t: w.time, away: w.arena.distance(a, e), hidden: unseen(w, a) });
      }
    if (e.hp < hp) {
      hits++;
      hp = e.hp;
    }
  }
  return { at, end: { x: e.x, y: e.y }, came, hits };
}
/** Three such minutes, flown once: they take a while. */
let flownShowers: ReturnType<typeof shelled>[] | undefined;
const showers = () => (flownShowers ??= [1, 2, 3].map(shelled));

test('the ship to protect stays where it is', () => {
  for (const { at, end } of showers()) assert.deepEqual(end, at);
});

test('rocks come faster and faster', () => {
  for (const { came } of showers()) {
    assert.ok(came.length >= 15 && came.length <= 26, `${came.length} came`);
    const early = came.filter(({ t }) => t < 20).length,
      late = came.filter(({ t }) => t > 39).length;
    assert.ok(late > early * 1.4, `${early} in the first 20 seconds, ${late} in the last`);
  }
});

test('rocks come from far off, where nobody sees them appear', () => {
  for (const { came } of showers()) {
    assert.ok(came.length);
    assert.ok(
      came.every(({ away }) => away > 700),
      'none appears close by',
    );
    assert.ok(
      came.every(({ hidden }) => hidden),
      'and nobody sees one appear',
    );
  }
});

test('with nobody there to stop them, the rocks hit', () => {
  for (const { came, hits } of showers()) {
    const due = came.filter(({ t }) => t < 50).length;
    assert.ok(due && hits >= due * 0.85, `${hits} hit, ${due} had the time to`); // (some knock into each other)
  }
});

/** A rock near by and one farther off fly at the ship, and one hangs where it hits nothing. */
function threeRocks() {
  const w = battle({ change: NO_ROCKS }),
    [e] = w.wards;
  const near = rockAt(w, 500),
    far = rockAt(w, 1100, 180, 24);
  const past = w.spawnAsteroid({ ...w.arena.pointFrom(e, w.arena.bearing(e, near), 800), vx: 0, vy: 0, r: 20 });
  const [first, second, ...rest] = incoming(w);
  return { w, e, near, far, past, first, second, rest };
}

test('the forecast lists the rocks that will hit, soonest first', () => {
  const { near, far, past, first, second, rest } = threeRocks();
  assert.deepEqual(
    [first.rock.id, second.rock.id, rest.length],
    [near.id, far.id, 0],
    `not ${past.id}, which goes nowhere near`,
  );
});

test('the forecast of a rock starts where it is, and looks only so far ahead', () => {
  const { first, second } = threeRocks();
  for (const one of [first, second]) {
    assert.deepEqual(one.path[0], { x: one.rock.x, y: one.rock.y });
    assert.ok(one.seconds < LOOK_AHEAD);
  }
});

test('a rock hits when and where the forecast said', () => {
  const { w, e, near, first } = threeRocks();
  until(w, () => !near.alive);
  assert.ok(Math.abs(w.time - first.seconds) < 0.15, `${w.time} s, forecast ${first.seconds}`);
  assert.ok(w.arena.distance(near, first.path.at(-1)!) < 25);
  assert.ok(e.hp < e.maxHp);
});

test('a rock that is knocked off its course, shot, on a claw, or stopped by the central body is not forecast to hit', () => {
  const w = battle({ change: NO_ROCKS }),
    [e] = w.wards,
    a = rockAt(w, 600),
    marked = () => incoming(w).length;
  assert.equal(marked(), 1);
  const { vx, vy } = a;
  Object.assign(a, { vx: vx - vy * 0.5, vy: vy + vx * 0.5 });
  assert.equal(marked(), 0);
  Object.assign(a, { vx, vy, held: { side: 0 } });
  assert.equal(marked(), 0);
  delete a.held;
  a.alive = false;
  assert.equal(marked(), 0);
  // From the far side, straight through the middle.
  const out = w.arena.bearing(e, w.centralBody),
    b = w.arena.pointFrom(w.centralBody, out, 700);
  w.spawnAsteroid({ ...b, vx: -Math.cos(out) * 250, vy: -Math.sin(out) * 250, r: 20 });
  assert.equal(marked(), 0);
});

/** A rock of size 40 has hit the ship. `before`: how many rocks there were as it flew. */
function rockHit() {
  const w = battle({ change: NO_ROCKS }),
    [e] = w.wards,
    a = rockAt(w, 200, 200, 40),
    before = w.asteroids.length;
  until(w, () => !a.alive);
  return { w, e, before };
}

test('a rock does damage by its size to the ship that it hits', () => {
  const { e } = rockHit();
  assert.equal(e.hp, e.maxHp - 40 * spec.damagePerRadius);
});

test('a rock breaks up on the ship, in no pieces that could hit it again', () => {
  const { w, before } = rockHit();
  assert.ok(w.asteroids.length < before);
});

test('shots and ships do the ship to protect no damage, and flying into it costs no crew', () => {
  const { w, e } = rockHit(),
    [s] = w.ships;
  Object.assign(s, {
    ...w.arena.pointFrom(e, w.arena.bearing(w.centralBody, e), 200),
    vx: 0,
    vy: 0,
    angle: w.arena.bearing(w.centralBody, e) + Math.PI,
    energy: 99,
  });
  for (let i = 0; i < 60; i++) w.step([{ primary: i % 20 === 0 }]);
  Object.assign(s, { x: e.x, y: e.y });
  const { crew } = s;
  w.step();
  assert.deepEqual([e.hp, s.crew], [e.maxHp - 40, crew]);
});

test('with all of our ships lost it is lost too', () => {
  const w = battle({ change: NO_ROCKS });
  w.damageShip(w.ships[0], 999);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.held], [-1, false]);
});

test('the camera keeps it in view, no rock starts beside it, and a saved world has it', () => {
  const w = battle({ theme: shower(config, 'high', 4, 3) }),
    [e] = w.wards;
  assert.ok(framed(w).some((f) => f.id === e.id));
  assert.ok(w.asteroids.length > 15 && w.asteroids.every((a) => w.arena.distance(a, e) > a.r + e.r + 100));
  for (let i = 0; i < 200; i++) w.step();
  const v = battle();
  loadWorld(v, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual(v.wards, w.wards);
});

test("a rock that is on its way there is not taken out of the shower as it crosses the arena's edge", () => {
  const w = battle({ change: NO_ROCKS }),
    [e] = w.wards,
    [s] = w.ships,
    edge = w.arena.width / 2;
  // It comes over the edge out of sight, as everyone is at the ship. So does one that goes nowhere near.
  Object.assign(e, { x: edge - 1300, y: 0 });
  const a = w.spawnAsteroid({ x: 200 - edge, y: 0, vx: -250, vy: 0, r: 30 }),
    b = w.spawnAsteroid({ x: 200 - edge, y: 900, vx: -250, vy: 0, r: 30 });
  assert.deepEqual(
    incoming(w).map((one) => one.rock.id),
    [a.id],
  );
  let left = false;
  until(
    w,
    () => {
      Object.assign(s, { x: e.x, y: e.y, vx: 0, vy: 0, invuln: 9 });
      left ||= !!b.leaving;
      return !a.alive;
    },
    12,
  );
  assert.ok(e.hp < e.maxHp, 'it got there');
  assert.ok(left, 'and the other one leaves as ever');
});

test('a rock that would arrive only once the ship has jumped is not marked', () => {
  const w = battle({ change: NO_ROCKS }),
    a = rockAt(w, 800),
    [{ seconds }] = incoming(w);
  w.time = 60 - seconds + 0.5;
  assert.deepEqual(incoming(w), []);
  w.time -= 1;
  assert.equal(incoming(w).length, 1);
  a.leaving = true;
  assert.deepEqual(incoming(w), [], 'nor one that is on its way out');
});

test('destroyed in the very step that the time is up, it is lost', () => {
  const w = battle({ change: { ...NO_ROCKS, hp: 10 } });
  rockAt(w, spec.radius + 25);
  w.time = 60 - w.dt / 2;
  w.step();
  assert.deepEqual([w.wards.length, w.held, wardLost(w)], [0, false, true]);
});

test("the rocks sent come besides the arena's own, there are never too many, and none comes once it is over", () => {
  const w = battle({
    change: { hp: 1e9, rocks: { ...spec.rocks, first: 0, every: [0.001, 0.001] } },
    theme: shower(config, 'low', 4),
  });
  for (let i = 0; i < 8; i++) w.step();
  assert.equal(w.asteroids.filter((a) => a.sent).length, 8);
  for (const a of w.asteroids.filter((one) => !one.sent).slice(0, 3)) a.alive = false;
  w.step();
  assert.equal(w.asteroidRespawnTimers.length, 3, 'those that are lost come back');
  while (w.asteroids.length < MOST_ASTEROIDS) w.spawnAsteroid({ x: 0, y: 1500, vx: 0, vy: 0, r: 1 }).sent = true;
  const { nextId } = w,
    big = w.asteroids.find((a) => a.sent)!;
  w.step();
  assert.ok(!w.asteroids.some((a) => a.id >= nextId && a.sent), 'no more than there may be');
  destroyAsteroid(w, Object.assign(big, { r: 50 }), true);
  const pieces = w.asteroids.filter((a) => a.id >= nextId);
  assert.ok(pieces.length > 1 && pieces.every((a) => a.sent), "nor do their pieces count as the arena's own");
  const v = battle({ change: { rocks: { ...spec.rocks, first: 0.5 } } });
  v.damageShip(v.ships[0], 999);
  until(v, () => v.over);
  assert.ok(!v.asteroids.some((a) => a.sent));
});

test('every pilot and the screen share one forecast, and a singularity bends it', () => {
  const w = battle({ change: NO_ROCKS });
  rockAt(w, 800);
  const [one] = incoming(w);
  assert.equal(incoming(w)[0], one);
  w.step();
  const [next] = incoming(w),
    later = fromNow(w, one, w.dt);
  assert.notEqual(next, one);
  assert.ok(Math.abs(later.seconds - next.seconds) < 0.05);
  assert.deepEqual(later.path[0], next.path[0], 'it starts where the rock is by now');
});

test('the camera stays on the place where it was destroyed until the result', () => {
  const w = battle({ change: { ...NO_ROCKS, hp: 10 } }),
    [e] = w.wards,
    { id, x, y } = e;
  rockAt(w, 200);
  until(w, () => !w.wards.length);
  const there = () => framed(w).find((f) => f.id === id);
  assert.deepEqual([there()?.x, there()?.y, there()?.alive], [x, y, false]);
  const v = battle();
  loadWorld(v, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual(v.wardGone, w.wardGone);
  until(w, () => w.over);
  assert.equal(there(), undefined);
});

test('two copies of a battle differ if the ship to protect does', () => {
  const a = battle(),
    b = battle();
  assert.equal(hashWorld(a), hashWorld(b));
  b.wards[0].hp--;
  assert.notEqual(hashWorld(a), hashWorld(b));
});
