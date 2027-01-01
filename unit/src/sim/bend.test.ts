// Asteroids that go over from a belt to a shower or back when the central body changes (src/sim/bend.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, seated } from './arena.ts';
import { World } from '../../../src/sim/sim.ts';
import { hypot } from '../../../src/maths/trig.ts';
import { courseOf, speedOf } from '../../../src/sim/motion.ts';
import { normAngle, radians, within } from '../../../src/maths/angles.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { bendTo, updateBend } from '../../../src/sim/bend.ts';
import { damageAsteroid } from '../../../src/sim/damage.ts';
import type { AsteroidLayout } from '../../../src/config/types.ts';

const { bend } = config.asteroids;

/** A ship is lost, and the body has just begun to change. The others can't be hurt. */
function lose(w: World): void {
  const s = w.ships.find((s) => s.alive)!;
  s.invuln = 0;
  w.damageShip(s, 9999);
  while (!w.bodyChange!.started) w.step();
  for (const s of w.ships) s.invuln = 999;
}
/** A fight whose rocks have just begun to go over from this layout to the other, or stay as they are. */
function changing(from: AsteroidLayout, to: AsteroidLayout, nth = 0, rules = config): World {
  const ship = byId('talon_interceptor');
  for (let seed = 1; ; seed++) {
    const w = new World(
      rules,
      seated([ship, ship], {
        reserves: [
          [ship, ship],
          [ship, ship],
        ],
      }),
      { seed, bodyChanges: true },
    );
    if (w.theme.asteroidField.layout !== from) continue;
    for (const s of w.ships) s.invuln = 999;
    lose(w);
    if (w.theme.asteroidField.layout === to && nth-- === 0) return w;
  }
}
const play = (w: World, seconds: number) => {
  for (let t = 0; t < seconds; t += w.dt) w.step();
};
/** How many rocks break up on the body in so many seconds. */
function fallen(w: World, seconds: number): number {
  let count = 0;
  for (let t = 0; t < seconds; t += w.dt) {
    w.events.length = 0;
    w.step();
    count += w.events.filter(
      (e) =>
        e.type === 'explosion' && e.what === 'asteroid' && w.arena.distance(e, w.centralBody) < w.centralBody.r + 60,
    ).length;
  }
  return count;
}
const fromBody = (w: World, a: World['asteroids'][number]) => w.arena.distance(w.centralBody, a);
/** The share of the rocks for which this is so. */
const share = (w: World, so: (a: World['asteroids'][number]) => boolean) =>
  w.asteroids.filter(so).length / w.asteroids.length;
function headingOf(w: World) {
  const f = w.theme.asteroidField;
  assert.equal(f.layout, 'shower');
  return f.layout === 'shower' ? f.heading : assert.fail();
}
/** How fast a rock goes round the body: above 0 counter-clockwise. */
const round = (w: World, a: World['asteroids'][number]) =>
  (w.arena.dx(w.centralBody, a) * a.vy - w.arena.dy(w.centralBody, a) * a.vx) / fromBody(w, a);
const turnOf = (w: World) => {
  const f = w.theme.asteroidField;
  return f.layout === 'belt' ? f.turn : assert.fail();
};
function radiusOf(w: World) {
  const f = w.theme.asteroidField;
  return f.layout === 'belt' ? f.radius : assert.fail();
}

test('a belt becomes a shower within half a minute', () => {
  const w = changing('belt', 'shower');
  play(w, 30);
  assert.ok(share(w, (a) => within(normAngle(courseOf(a) - headingOf(w)), 1)) > 0.8);
});

test('most of a shower is a belt within half a minute', () => {
  const near = [0, 1, 2, 3].map((nth) => {
    const w = changing('shower', 'belt', nth);
    play(w, 30);
    return share(w, (a) => Math.abs(fromBody(w, a) - radiusOf(w)) < config.asteroids.layouts.belt!.width);
  });
  assert.ok(near.reduce((sum, n) => sum + n) / near.length > 0.75, near.join());
});

for (const layout of ['belt', 'shower'] as const)
  test(`the rocks of a ${layout} are left alone if the next body has one too`, () => {
    const w = changing(layout, layout);
    assert.ok(w.bendingSince === null && w.asteroids.every((a) => !a.bending));
  });

test('the change spreads out from the body: a rock flies on as it was until it gets there', () => {
  const w = changing('shower', 'belt'),
    far = w.asteroids.reduce((a, b) => (fromBody(w, a) > fromBody(w, b) ? a : b)),
    was = { x: far.vx, y: far.vy };
  far.x = w.centralBody.x + w.arena.width / 2;
  far.y = w.centralBody.y;
  w.asteroids = [far];
  w.GM = 0;
  w.bodyChange = null;
  play(w, (fromBody(w, far) / bend.waveSpeed) * 0.8);
  assert.deepEqual({ x: far.vx, y: far.vy }, was);
  play(w, 2);
  assert.notDeepEqual({ x: far.vx, y: far.vy }, was);
});

test('no rock is steered harder than the rules say', () => {
  const w = changing('shower', 'belt');
  // (One rock, and nothing that pulls at it or that it bumps into.)
  w.asteroids.length = 1;
  w.bodyChange = null;
  w.game = { ...w.game, asteroids: { ...w.game.asteroids, respawn: false } };
  const [a] = w.asteroids;
  let most = 0;
  for (let i = 0; i < 1200; i++) {
    const { vx, vy } = a,
      d = fromBody(w, a),
      pull = w.GM / (d * d);
    w.step();
    most = Math.max(most, hypot(a.vx - vx, a.vy - vy) / w.dt - pull);
  }
  assert.ok(most > bend.acceleration * 0.5 && most < bend.acceleration * 1.1, `${most}`);
});

test('a rock that has yet to pass the body stays in its orbit until it flies about the new way', () => {
  const w = changing('belt', 'shower'),
    heading = headingOf(w),
    [a] = w.asteroids,
    d = 700,
    v = Math.sqrt(w.GM / d);
  w.asteroids = [a];
  w.bodyChange = null;
  w.bendingSince = w.time - 9;
  // Upwind of the body, flying across the wind.
  w.arena.placeFrom(
    a,
    w.centralBody,
    w.arena.bearing({ x: 0, y: 0 }, { x: -Math.cos(heading), y: -Math.sin(heading) }),
    d,
  );
  a.vx = -Math.sin(heading) * v;
  a.vy = Math.cos(heading) * v;
  play(w, 1);
  assert.ok(
    Math.abs(speedOf(a) - v) < 2 && Math.abs(fromBody(w, a) - d) < 10,
    `${speedOf(a)} of ${v}, ${fromBody(w, a)} of ${d}`,
  );
});

test('few rocks of a belt fall onto the body as they leave it', () => {
  let rocks = 0,
    lost = 0;
  for (let n = 0; n < 8; n++) {
    const w = changing('belt', 'shower', n);
    rocks += w.asteroids.length;
    lost += fallen(w, 10);
  }
  assert.ok(lost < rocks / 3, `${lost} of ${rocks}`);
});

test('a rock that has crossed the edge of a shower stays when it becomes a belt', () => {
  const w = changing('shower', 'belt');
  assert.ok(w.asteroids.every((a) => !a.lapped));
});

test('the pieces of a rock on its way go the same way', () => {
  const w = changing('belt', 'shower'),
    a = w.asteroids[0],
    before = w.asteroids.length;
  a.r = config.asteroids.maxRadius;
  damageAsteroid(w, a, 9999);
  const pieces = w.asteroids.slice(before);
  assert.ok(pieces.length > 0 && pieces.every((p) => p.bending));
});

test('a rock that comes later is placed the new way at once', () => {
  const w = changing('belt', 'shower'),
    a = w.spawnAsteroid();
  assert.ok(!a.bending && within(normAngle(courseOf(a) - headingOf(w)), 0.35));
});

test('a world saved while its rocks go over goes on as the one it was saved from', () => {
  const w = changing('belt', 'shower'),
    copy = changing('belt', 'shower');
  play(w, 3);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))) as WorldState);
  play(w, 5);
  play(copy, 5);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('a rock that has joined a shower flies no faster or slower than its others', () => {
  const [least, most] = config.asteroids.layouts.shower!.speed;
  for (const speed of [20, 400]) {
    const w = changing('belt', 'shower'),
      [a] = w.asteroids,
      heading = headingOf(w);
    // Past the body already, flying the new way, with nothing that pulls at it.
    w.asteroids = [a];
    w.bodyChange = null;
    w.GM = 0;
    w.arena.placeFrom(a, w.centralBody, heading, 600);
    a.vx = Math.cos(heading) * speed;
    a.vy = Math.sin(heading) * speed;
    for (let t = 0; a.bending; t += w.dt) {
      assert.ok(t < 20, 'it is never let go');
      updateBend(w);
      w.time += w.dt;
    }
    assert.ok(speedOf(a) > least - 5 && speedOf(a) < most + 5, `${speed} became ${speedOf(a)}`);
  }
});

test('rocks that have joined a belt all go round the same way', () => {
  const w = changing('shower', 'belt');
  play(w, 40);
  assert.ok(share(w, (a) => round(w, a) * turnOf(w) > 0) > 0.95);
});

test('a belt turns the way most of the rocks already go round the body', () => {
  for (let nth = 0; nth < 6; nth++) {
    const w = changing('belt', 'shower', nth),
      before = w.asteroids.reduce((sum, a) => sum + Math.sign(round(w, a)), 0);
    bendTo(w, { layout: 'belt', turn: before > 0 ? -1 : 1, radius: 700 });
    assert.equal(turnOf(w), Math.sign(before));
  }
});

test('a rock is let go once it flies the new way, and after that nothing steers it', () => {
  const w = changing('shower', 'belt');
  play(w, 60);
  assert.ok(share(w, (a) => !a.bending) > 0.9);
  const a = w.asteroids.find((a) => !a.bending)!,
    was = { vx: a.vx, vy: a.vy };
  w.GM = 0;
  w.asteroids = [a];
  w.time++; // (whatever the wave still does, it has long passed)
  updateBend(w);
  assert.deepEqual({ vx: a.vx, vy: a.vy }, was);
});

test('it is over once every rock has been let go', () => {
  const w = changing('belt', 'shower');
  play(w, 10);
  for (const a of w.asteroids) a.bending = undefined;
  w.step();
  assert.equal(w.bendingSince, null);
});

test('there is nothing to bend without asteroids', () => {
  const w = changing('belt', 'shower', 0, { ...config, asteroids: { ...config.asteroids, count: [0, 0] } });
  assert.equal(w.bendingSince, null);
});

test('a rock that a claw has caught is steered no more, so that it flies where it is thrown', () => {
  const w = changing('belt', 'shower'),
    [a] = w.asteroids;
  a.held = { by: -1, side: 0, x: 0, y: 0 };
  updateBend(w);
  assert.equal(a.bending, undefined);
});

test('a rock that only passes the body is not sped up as its pull grows', () => {
  const heavier = (nth: number): World => {
    const w = changing('belt', 'shower', nth),
      { from, to } = w.bodyChange!;
    return to.mass > from.mass * 1.5 ? w : heavier(nth + 1);
  };
  const w = heavier(0),
    [a] = w.asteroids;
  // Far out, and flying away.
  w.asteroids = [a];
  w.arena.placeFrom(a, w.centralBody, radians(0), 1200);
  a.vx = 120;
  a.vy = 0;
  play(w, config.centralBody.change.seconds);
  assert.ok(speedOf(a) < 130, `${speedOf(a)}`);
});

test('hardly a rock of a belt falls in if the ships are lost so fast that it never becomes a shower', () => {
  let rocks = 0,
    lost = 0;
  for (let nth = 0, fights = 0; fights < 5; nth++) {
    const w = changing('belt', 'shower', nth);
    play(w, 4);
    lose(w);
    if (w.theme.asteroidField.layout !== 'belt') continue;
    fights++;
    rocks += w.asteroids.length;
    lost += fallen(w, 15);
  }
  assert.ok(lost < rocks / 5, `${lost} of ${rocks}`);
});
