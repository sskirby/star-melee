// Asteroids that go over from a belt to a shower or back when the central body changes (src/sim/asteroid/bend.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, config, destroy, eventsOf, seated, sendWorld } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { hypot } from '../../../../src/maths/trig.ts';
import { courseOf, speedOf } from '../../../../src/sim/space/motion.ts';
import { normAngle, radians, within } from '../../../../src/maths/angles.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { bendTo, bendRocks } from '../../../../src/sim/asteroid/bend.ts';
import { damageAsteroid } from '../../../../src/sim/asteroid/breaking.ts';
import type { AsteroidLayout } from '../../../../src/config/types.ts';
import type { Asteroid } from '../../../../src/sim/world/entities.ts';
import { near } from '../../../support/helpers.ts';

const { bend } = config.asteroids;

/** A ship is lost, and the body has just begun to change. The others can't be hurt. */
function lose(w: Fight): void {
  destroy(w, w.ships.find((s) => s.alive)!);
  while (!w.bodyChange!.started) w.step();
  for (const s of w.ships) s.invuln = 999;
}
/** A fight whose rocks have just begun to go over from this layout to the other, or stay as they are. */
function changing(from: AsteroidLayout, to: AsteroidLayout, nth = 0, rules = config): Fight {
  const ship = byId('talon_interceptor');
  for (let seed = 1; ; seed++) {
    const w = new Fight(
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
const play = (w: Fight, seconds: number) => {
  for (let t = 0; t < seconds; t += w.dt) w.step();
};
/** How many rocks break up on the body in so many seconds. */
function fallen(w: Fight, seconds: number): number {
  let count = 0;
  for (let t = 0; t < seconds; t += w.dt) {
    w.drainEvents();
    w.step();
    count += eventsOf(w, 'explosion').filter(
      (e) => e.what === 'asteroid' && w.arena.distance(e, w.centralBody) < w.centralBody.r + 60,
    ).length;
  }
  return count;
}
const fromBody = (w: Fight, a: Asteroid) => w.arena.distance(w.centralBody, a);
const velocityOf = ({ vx, vy }: Asteroid) => ({ vx, vy });
/** The share of the rocks for which this is so. */
const share = (w: Fight, so: (a: Asteroid) => boolean) => w.asteroids.filter(so).length / w.asteroids.length;
/** Leaves only this rock, and the body changes no further. */
function alone(w: Fight, rock: Asteroid) {
  w.asteroids = [rock];
  w.bodyChange = null;
}
function headingOf(w: Fight) {
  const f = w.theme.asteroidField;
  assert.equal(f.layout, 'shower');
  return f.layout === 'shower' ? f.heading : assert.fail();
}
/** How fast a rock goes round the body: above 0 counter-clockwise. */
const round = (w: Fight, a: Asteroid) =>
  (w.arena.dx(w.centralBody, a) * a.vy - w.arena.dy(w.centralBody, a) * a.vx) / fromBody(w, a);
/** How many more rocks go round the body counter-clockwise than the other way. */
const netTurn = (w: Fight) => w.asteroids.reduce((sum, a) => sum + Math.sign(round(w, a)), 0);
const turnOf = (w: Fight) => {
  const f = w.theme.asteroidField;
  return f.layout === 'belt' ? f.turn : assert.fail();
};
function radiusOf(w: Fight) {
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
    was = velocityOf(far);
  far.x = w.centralBody.x + w.arena.width / 2;
  far.y = w.centralBody.y;
  alone(w, far);
  w.GM = 0;
  play(w, (fromBody(w, far) / bend.waveSpeed) * 0.8);
  assert.deepEqual(velocityOf(far), was);
  play(w, 2);
  assert.notDeepEqual(velocityOf(far), was);
});

/** The most that the rock was accelerated in any of this many steps, over what the body's pull did. */
function hardestSteer(w: Fight, a: Asteroid, steps: number): number {
  let most = 0;
  for (let i = 0; i < steps; i++) {
    const { vx, vy } = a,
      d = fromBody(w, a),
      pull = w.GM / (d * d);
    w.step();
    most = Math.max(most, hypot(a.vx - vx, a.vy - vy) / w.dt - pull);
  }
  return most;
}

test('no rock is steered harder than the rules say', () => {
  const w = changing('shower', 'belt'),
    [a] = w.asteroids;
  alone(w, a); // (nothing that it bumps into)
  w.game = { ...w.game, asteroids: { ...w.game.asteroids, respawn: false } };
  const most = hardestSteer(w, a, 1200);
  assert.ok(most > bend.acceleration * 0.5 && most < bend.acceleration * 1.1, `${most}`);
});

/** Puts the rock `d` upwind of the body, in orbit across the wind of the coming shower: how fast it flies. */
function orbitUpwind(w: Fight, a: Asteroid, d: number): number {
  const heading = headingOf(w),
    v = Math.sqrt(w.GM / d);
  const upwind = w.arena.bearing({ x: 0, y: 0 }, { x: -Math.cos(heading), y: -Math.sin(heading) });
  w.arena.placeFrom(a, w.centralBody, upwind, d);
  a.vx = -Math.sin(heading) * v;
  a.vy = Math.cos(heading) * v;
  return v;
}

test('a rock that has yet to pass the body stays in its orbit until it flies about the new way', () => {
  const w = changing('belt', 'shower'),
    [a] = w.asteroids;
  alone(w, a);
  w.bendingSince = w.time - 9;
  const v = orbitUpwind(w, a, 700);
  play(w, 1);
  near(speedOf(a), v, 2, 'its speed');
  near(fromBody(w, a), 700, 10, 'how far from the body');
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
  sendWorld(w, copy);
  play(w, 5);
  play(copy, 5);
  assert.equal(hashWorld(copy), hashWorld(w));
});

/** Puts the rock past the body already, flying the shower's way at this speed, with nothing that pulls at it. */
function flyingTheNewWay(w: Fight, a: Asteroid, speed: number) {
  const heading = headingOf(w);
  alone(w, a);
  w.GM = 0;
  w.arena.placeFrom(a, w.centralBody, heading, 600);
  a.vx = Math.cos(heading) * speed;
  a.vy = Math.sin(heading) * speed;
}
/** Only steers the rock, until that lets it go. */
function steerUntilLetGo(w: Fight, a: Asteroid) {
  for (let t = 0; a.bending; t += w.dt) {
    assert.ok(t < 20, 'it is never let go');
    bendRocks(w);
    w.time += w.dt;
  }
}

test('a rock that has joined a shower flies no faster or slower than its others', () => {
  const [least, most] = config.asteroids.layouts.shower!.speed;
  for (const speed of [20, 400]) {
    const w = changing('belt', 'shower'),
      [a] = w.asteroids;
    flyingTheNewWay(w, a, speed);
    steerUntilLetGo(w, a);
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
      before = netTurn(w);
    bendTo(w, { layout: 'belt', turn: before > 0 ? -1 : 1, radius: 700 });
    assert.equal(turnOf(w), Math.sign(before));
  }
});

test('a rock is let go once it flies the new way, and after that nothing steers it', () => {
  const w = changing('shower', 'belt');
  play(w, 60);
  assert.ok(share(w, (a) => !a.bending) > 0.9);
  const a = w.asteroids.find((a) => !a.bending)!,
    was = velocityOf(a);
  w.GM = 0;
  w.asteroids = [a];
  w.time++; // (whatever the wave still does, it has long passed)
  bendRocks(w);
  assert.deepEqual(velocityOf(a), was);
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
  bendRocks(w);
  assert.equal(a.bending, undefined);
});

/** A belt going over to a shower while the body gets more than half as heavy again. */
function changingToMuchHeavier(nth = 0): Fight {
  const w = changing('belt', 'shower', nth),
    { from, to } = w.bodyChange!;
  return to.mass > from.mass * 1.5 ? w : changingToMuchHeavier(nth + 1);
}

test('a rock that only passes the body is not sped up as its pull grows', () => {
  const w = changingToMuchHeavier(),
    [a] = w.asteroids;
  // Far out, and flying away.
  w.asteroids = [a];
  w.arena.placeFrom(a, w.centralBody, radians(0), 1200);
  a.vx = 120;
  a.vy = 0;
  play(w, config.centralBody.change.seconds);
  assert.ok(speedOf(a) < 130, `${speedOf(a)}`);
});

/** This many fights whose belt was about to become a shower when another ship was lost, and so stays a belt. */
function keptBelts(count: number): Fight[] {
  const kept: Fight[] = [];
  for (let nth = 0; kept.length < count; nth++) {
    const w = changing('belt', 'shower', nth);
    play(w, 4);
    lose(w);
    if (w.theme.asteroidField.layout === 'belt') kept.push(w);
  }
  return kept;
}

test('hardly a rock of a belt falls in if the ships are lost so fast that it never becomes a shower', () => {
  let rocks = 0,
    lost = 0;
  for (const w of keptBelts(5)) {
    rocks += w.asteroids.length;
    lost += fallen(w, 15);
  }
  assert.ok(lost < rocks / 5, `${lost} of ${rocks}`);
});
