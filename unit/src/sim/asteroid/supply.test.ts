// Asteroids: breaking, bumping and hurting, the belt, meteor showers and respawning (src/sim/asteroid/ and src/sim/encounters/bumps.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { speedOf } from '../../../../src/sim/space/motion.ts';
import type { GameConfig } from '../../../../src/config/types.ts';
import {
  BELT_EDGE_MARGIN,
  beltReachAt,
  largestBeltRadius,
  rollTheme,
  smallestBeltRadius,
} from '../../../../src/sim/world/theme.ts';
import {
  config,
  ships,
  game,
  calm,
  weightless,
  byId,
  run,
  put,
  crewLost,
  eventsOf,
  until,
  stillAsteroid,
} from '../arena.ts';
import { near } from '../../../support/helpers.ts';
import type { Asteroid, Projectile } from '../../../../src/sim/world/world.ts';
import { toRadians } from '../../../../src/maths/angles.ts';
import { field, watched, stepWatched, belted, showered, unseen } from './supply.set-up.ts';

/** Shoots every asteroid there is, and then what they break into, until none is left (for 20 steps at most). */
function shootAll(w: Fight): void {
  for (let i = 0; i < 20 && w.asteroids.length; i++) {
    for (const a of [...w.asteroids]) w.damageAsteroid(a, 99);
    w.step([]);
  }
}

/** How many asteroids are there to stay: all but those that are leaving. */
const whole = (w: Fight) => w.asteroids.filter((a) => !a.leaving).length;

test('with respawn off, asteroids can be shot to nothing and do not come back', () => {
  const w = new Fight(
    { ...game, asteroids: { ...game.asteroids, count: [1, 1] as [number, number], respawn: false } },
    [ships[0], ships[1]],
    { seed: 4 },
  );
  shootAll(w);
  assert.equal(w.asteroids.length, 0);
  run(w, game.asteroids.respawnDelay + 1);
  assert.equal(w.asteroids.length, 0);
});

const AT = { x: 800, y: 800, vx: 200, vy: 100 },
  PIECES = 2; // two fly off in opposite directions
/** A weightless world with no asteroid in it yet but those the game put there. */
const asteroidWorld = () =>
  new Fight({ ...weightless, asteroids: { ...weightless.asteroids, fragments: PIECES } }, [ships[0], ships[1]], {
    seed: 1,
  });
/** An asteroid just big enough to split, a step after it was shot to bits. */
function shotApart() {
  const w = asteroidWorld(),
    big = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius });
  w.damageAsteroid(big, big.hp);
  w.step([]);
  return { w, big };
}

/** A shot that the first ship has just fired, moved to `AT` and flying as the asteroids there do. */
function shotAtTheAsteroids(w: Fight): Projectile {
  w.useAbility(w.ships[0], 'primary');
  const [shot] = w.projectiles;
  return Object.assign(shot, AT);
}

test('a shot asteroid breaks into smaller ones beside where it was', () => {
  const { w, big } = shotApart();
  assert.equal(w.asteroids.length, PIECES);
  for (const a of w.asteroids) {
    assert.ok(a.r < big.r && a.mass * PIECES < big.mass);
    assert.ok(w.arena.distance(a, big) < big.r * 2);
  }
});

test('a shot that goes through asteroids leaves the pieces of the one it breaks alone in that step', () => {
  const w = asteroidWorld();
  const big = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius });
  const shot = shotAtTheAsteroids(w);
  // Big enough to be on every piece there could be, so that only the rule keeps it off them.
  Object.assign(shot, { r: big.r * 4, pierces: true, hits: new Set(), damage: 99 });
  w.step([]);
  assert.deepEqual([...shot.hits!], [big.id]);
  assert.equal(w.asteroids.length, PIECES);
});

test('the pieces of a shot asteroid carry on with its speed', () => {
  const { w } = shotApart(),
    mean = (k: 'vx' | 'vy') => w.asteroids.reduce((n, a) => n + a[k], 0) / w.asteroids.length;
  near(mean('vx'), AT.vx, 30, 'their speed across');
  near(mean('vy'), AT.vy, 30, 'their speed down');
});

test('the pieces of a shot asteroid fly apart, each at 40 or more', () => {
  const { w } = shotApart(),
    [a, b] = w.asteroids,
    apart = w.arena.distance(a, b);
  run(w, 0.2);
  assert.ok(w.arena.distance(a, b) > apart + 0.2 * 80 * 0.95);
});

test('a shot asteroid too small to split just breaks', () => {
  const w = asteroidWorld(),
    pebble = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius - 1 });
  w.damageAsteroid(pebble, pebble.hp);
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('an asteroid that hits the central body just breaks', () => {
  const w = asteroidWorld();
  stillAsteroid(w, w.centralBody.r + 20, 0, 30);
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('healthMultiplier scales the hit points of every asteroid, the pieces of a broken one included', () => {
  const pieces = (healthMultiplier: number) => {
    const w = new Fight(
      { ...weightless, asteroids: { ...weightless.asteroids, hpPerRadius: 0.5, healthMultiplier, fragments: 2 } },
      [ships[0], ships[1]],
      { seed: 1 },
    );
    const asteroid = stillAsteroid(w, 800, 800, 40),
      hp = asteroid.hp;
    assert.equal(asteroid.maxHp, hp);
    w.damageAsteroid(asteroid, hp);
    w.step([]);
    return [hp, ...w.asteroids.map((a) => a.hp)];
  };
  assert.deepEqual(pieces(1), [20, 13, 13]);
  assert.deepEqual(pieces(0.5), [10, 7, 7]);
  assert.deepEqual(pieces(2), [40, 26, 26]);
  assert.deepEqual(pieces(0), [1, 1, 1], 'at least 1');
});

test("a player's own hpPerRadius gives asteroids just those hit points, not scaled by what the game ships", () => {
  const w = new Fight({ ...game, asteroids: { ...game.asteroids, hpPerRadius: 0.3 } }, [ships[0], ships[1]], {
    seed: 1,
  });
  assert.equal(stillAsteroid(w, 800, 800, 34).hp, 11);
});

test('asteroids that bump into each other bounce, and say so for the sound', () => {
  const w = new Fight(weightless, [ships[0], ships[1]], { seed: 1 });
  const a = w.spawnAsteroid({ x: 800, y: 800, vx: 100, vy: 0, r: 20 });
  const b = w.spawnAsteroid({ x: 838, y: 800, vx: -100, vy: 0, r: 20 });
  w.collide();
  assert.ok(a.vx < 0 && b.vx > 0);
  assert.deepEqual(
    eventsOf(w, 'bump').map((e) => [e.speed, e.asteroids]),
    [[200, true]],
  );
});

test('the radius of the belt is rolled for each match', () => {
  assert.equal(new Set([1, 2, 3].map((seed) => belted(seed).f.radius)).size, 3);
});

/** How far out the slingshot ring of the biggest central body reaches. */
const SLINGSHOT_RING =
  config.centralBody.radius *
  config.variety!.centralBodyRadiusMultiplier![1] *
  config.centralBody.slingshot!.radiusMultiplier;

test("the belt starts outside the biggest planet's slingshot ring", () => {
  const belt = config.asteroids.layouts.belt!;
  const inner = belt.radius[0] - belt.width / 2;
  assert.ok(inner > SLINGSHOT_RING, `belt inner edge ${inner} inside the slingshot ring`);
});

/** The game's config with a belt of these radii in an arena of this size. */
function withBelt(arena: { width: number; height: number }, radius: [number, number]): GameConfig {
  const belt = config.asteroids.layouts.belt!;
  return {
    ...config,
    arena,
    asteroids: {
      ...config.asteroids,
      layout: 'belt' as const,
      layouts: { ...config.asteroids.layouts, belt: { ...belt, radius } },
    },
  };
}

test('the shipped range of belt radii is one that the shipped arena allows', () => {
  const { radius } = config.asteroids.layouts.belt!;
  assert.ok(radius[1] <= largestBeltRadius(config), 'it fits the arena');
  assert.ok(radius[0] >= smallestBeltRadius(config), 'it clears the biggest slingshot ring');
});

test('a belt asked for too big or too small is still rolled off the edges and outside the slingshot ring', () => {
  const belt = config.asteroids.layouts.belt!;
  for (const arena of [
    { width: 3840, height: 2160 },
    { width: 3000, height: 2400 },
    { width: 2400, height: 3000 },
  ]) {
    for (const radius of [
      [700, 5000],
      [10, 200],
      [10, 5000],
    ] as [number, number][]) {
      const tweaked = withBelt(arena, radius);
      for (let seed = 1; seed <= 30; seed++) {
        const f = rollTheme(tweaked, seed).asteroidField;
        assert.ok(f.layout === 'belt');
        const reach = beltReachAt(tweaked, f.radius);
        assert.ok(
          reach.outer + BELT_EDGE_MARGIN <= Math.min(arena.width, arena.height) / 2 + 1e-6,
          `${arena.width}x${arena.height}: belt at ${f.radius} too near the edge`,
        );
        assert.ok(
          f.radius - belt.width / 2 >= SLINGSHOT_RING - 1e-6,
          `${arena.width}x${arena.height}: belt at ${f.radius} starts inside the slingshot ring`,
        );
      }
    }
  }
});

test('an arena with no room for a belt between the slingshot ring and its edges gets showers', () => {
  const { radius } = config.asteroids.layouts.belt!;
  for (const arena of [
    { width: 2400, height: 1600 },
    { width: 600, height: 400 },
  ]) {
    for (let seed = 1; seed <= 10; seed++)
      assert.equal(rollTheme(withBelt(arena, radius), seed).asteroidField.layout, 'shower');
  }
});

test('with the belt taken out of the config, every match is a shower', () => {
  const showersOnly = {
    ...config,
    asteroids: { ...config.asteroids, layouts: { shower: config.asteroids.layouts.shower } },
  };
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(rollTheme(showersOnly, seed).asteroidField.layout, 'shower');
    const w = new Fight(showersOnly, [ships[0], ships[1]], { seed });
    w.step([]);
  }
});

test('a layout taken out of the config is never rolled, and with neither left the asteroids still fly', () => {
  const only = (layouts: typeof config.asteroids.layouts) => ({
    ...config,
    asteroids: { ...config.asteroids, layouts },
  });
  const beltOnly = only({ belt: config.asteroids.layouts.belt });
  for (let seed = 1; seed <= 20; seed++) assert.equal(rollTheme(beltOnly, seed).asteroidField.layout, 'belt');
  const w = new Fight(only({}), [ships[0], ships[1]], { seed: 1 });
  assert.ok(w.asteroids.length && w.asteroids.every((a) => speedOf(a) >= 100 - 1e-9 && speedOf(a) <= 150 + 1e-9));
});

test('a meteor shower comes one way, each asteroid at a speed of its own', () => {
  const shower = game.asteroids.layouts.shower!;
  for (const seed of [5, 6, 7, 8]) {
    const { w, offCourse } = showered(seed, { respawn: false });
    assert.equal(w.asteroids.length, 20);
    for (const a of w.asteroids) {
      assert.ok(offCourse(a) <= toRadians(shower.spread!) + 1e-9);
      const speed = speedOf(a);
      assert.ok(speed >= shower.speed[0] && speed <= shower.speed[1]);
    }
  }
});

/** Counts the asteroids that are destroyed from now on. */
function countingDestroyed(w: Fight): () => number {
  let destroyed = 0;
  w.onEvent = (e) => {
    if (e.type === 'explosion' && e.what === 'asteroid') destroyed++;
  };
  return () => destroyed;
}

/**
 * Watches a shower for a minute, checking at every step that an asteroid only starts to leave once it has wrapped and is out of
 * sight, and that the others are replaced. That is long enough for every asteroid to cross the arena and wrap: nearly all are
 * new ones by then. Asteroids that hit the planet stay gone (respawn is off here).
 * Returns of the asteroids: how many there were at first, started to leave, of the first are still there, are there at the end,
 * and of those fly about the shower's way.
 */
function flyShower(seed: number) {
  const shower = game.asteroids.layouts.shower!;
  const { w, offCourse } = showered(seed, { respawn: false });
  const first = new Set(w.asteroids.map((a) => a.id)),
    destroyed = countingDestroyed(w);
  let left = 0;
  for (let i = 0; i < 60 / w.dt; i++) {
    const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
    stepWatched(w);
    for (const a of w.asteroids) {
      if (!a.leaving || going.has(a.id)) continue;
      left++;
      assert.ok(a.lapped, `asteroid ${a.id} left before it wrapped round`);
      assert.ok(
        unseen(w, a),
        `asteroid ${a.id} started to leave at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}, in sight of the ships`,
      );
    }
    assert.equal(whole(w), w.theme.asteroidCount - destroyed());
  }
  return {
    atFirst: first.size,
    left,
    stayed: w.asteroids.filter((a) => first.has(a.id)).length,
    still: w.asteroids.length,
    onCourse: w.asteroids.filter((a) => offCourse(a) < toRadians(shower.spread!) + 0.5).length,
  };
}

// Kept as one test: flying the four showers takes about a second.
test("a shower's asteroids pass through, and leave only once they have wrapped and are out of sight", () => {
  const showers = [5, 6, 7, 8].map(flyShower);
  const inAll = (count: keyof (typeof showers)[number]) => showers.reduce((sum, s) => sum + s[count], 0);
  const atFirst = inAll('atFirst'),
    left = inAll('left'),
    stayed = inAll('stayed'),
    still = inAll('still'),
    onCourse = inAll('onCourse');
  assert.ok(left > atFirst, `only ${left} asteroids left`);
  // The planet's pull catches the odd slow one, which circles it until they meet.
  assert.ok(stayed <= atFirst * 0.1, `${stayed} of the first ${atFirst} asteroids have not passed through`);
  // Most are still flying roughly the shower's way (the planet bends some).
  assert.ok(onCourse >= still * 0.5, `only ${onCourse} of ${still} on course`);
});

/** A shower's only asteroid, just wrapped round an edge that the ships can see. */
function wrappedInSight() {
  // The ships watch from just inside the right edge, so the seam there is on screen.
  const w = watched(field('shower', 8, { count: [1, 1], respawn: false }), { x: game.arena.width / 2 - 300, y: 0 });
  const a = w.asteroids[0];
  // Just short of the right edge, beside the ships, heading out through it.
  put(a, w.arena.width / 2 - 1, 300, { vx: 250 });
  stepWatched(w);
  assert.ok(a.x < 0, 'wrapped to the left edge');
  assert.ok(!unseen(w, a), 'the test means it to be in sight');
  return { w, a };
}

test('a shower asteroid that wraps in sight of a ship keeps flying, whole', () => {
  const { w, a } = wrappedInSight();
  assert.ok(a.lapped && !a.leaving && a.presence === 1);
  assert.equal(w.solidAsteroids().length, 1);
});

/** Watches on until this asteroid is leaving, for 20 s at most. */
function watchTillLeaving(w: Fight, a: Asteroid): void {
  for (let i = 0; i < 20 / w.dt && !a.leaving; i++) stepWatched(w);
}

test('a shower asteroid that has wrapped leaves once out of sight, and a new one comes in for it', () => {
  const { w, a } = wrappedInSight();
  watchTillLeaving(w, a);
  assert.ok(a.leaving);
  assert.ok(unseen(w, a));
  assert.equal(whole(w), 1);
});

test('with no ships to frame, the camera shows the whole arena, so shower asteroids wrap and stay', () => {
  const w = field('shower', 5, { respawn: false }),
    destroyed = countingDestroyed(w);
  run(w, 20);
  assert.ok(
    w.asteroids.some((a) => a.lapped),
    'some asteroids wrapped',
  );
  assert.ok(w.asteroids.every((a) => !a.leaving));
  assert.equal(w.asteroids.length, w.theme.asteroidCount - destroyed());
});

test('game.json respawns asteroids', () => assert.equal(config.asteroids.respawn, true));

for (const layout of ['belt', 'shower'] as const) {
  /** An asteroid shot, and then time enough for another to have come in its place. */
  const respawned = () => {
    const w = field(layout, 7);
    w.damageAsteroid(w.asteroids[0], 999);
    w.step([]);
    const short = whole(w);
    run(w, game.asteroids.respawnDelay - 0.5);
    const early = whole(w);
    until(w, () => whole(w) === w.theme.asteroidCount, 1);
    const back: Asteroid = w.asteroids.at(-1)!; // the newest asteroid
    return { w, short, early, back };
  };

  test(`a destroyed asteroid of a ${layout} comes back after the delay, not before`, () => {
    const { w, short, early } = respawned(),
      count = w.theme.asteroidCount;
    assert.equal(short, count - 1, 'the shot asteroid is gone');
    assert.ok(early <= count - 1, 'back too soon');
    assert.equal(whole(w), count, 'not back after the delay');
  });

  test(`an asteroid that comes back in a ${layout} grows in, clear of the others`, () => {
    const { w, back } = respawned();
    assert.ok(back.presence < 0.1, 'popped up at full size');
    for (const a of w.asteroids)
      if (a !== back && a.alive) assert.ok(!w.arena.touching(back, a), 'came back on top of another asteroid');
  });
}

/** Puts an asteroid just short of the edge that it is heading for, flying level. */
function toTheEdgeAhead(w: Fight, a: Asteroid): void {
  w.arena.place(a, a.vx > 0 ? w.arena.width / 2 - 0.1 : -w.arena.width / 2 + 0.1, a.y);
  a.vy = 0;
}

test('a shower asteroid shot as it crosses the far edge is not counted as passing through', () => {
  const w = field('shower', 8, { respawn: false });
  const a = w.asteroids[0];
  toTheEdgeAhead(w, a);
  w.damageAsteroid(a, 999);
  w.step([]);
  assert.equal(whole(w), w.theme.asteroidCount - 1, 'no replacement for a shot asteroid with respawn off');
});

/** A ship about to fly at `speed` into a still asteroid of radius `r`, whose middle is `ahead` of the front of its hull. */
function flyingAtAnAsteroid(id: string, r: number, ahead: number, speed = 300) {
  const w = new Fight(calm, [byId(id), byId('talon_interceptor')], { seed: 1 });
  const s = put(w.ships[0], 600, 0, { vx: speed });
  const asteroid = stillAsteroid(w, 600 + s.r + ahead, 0, r);
  return { w, s, asteroid };
}

/** Crew lost when `id` flies at `speed` straight into a still asteroid of radius `r`. */
function crewLostInACrash(id: string, r: number, speed?: number): number {
  const { w, s } = flyingAtAnAsteroid(id, r, r - 1, speed);
  w.step([]);
  return crewLost(s);
}

test('an asteroid hurts by the force of the knock: light ships and small asteroids less', () => {
  const light = crewLostInACrash('iron_swarm', 34),
    heavy = crewLostInACrash('dominion_wedge', 34);
  assert.ok(light < heavy, `a light ship is hurt less (${light} vs ${heavy})`);
  assert.ok(crewLostInACrash('dominion_wedge', 12) < heavy, 'a small asteroid hurts less than a big one');
  assert.ok(crewLostInACrash('iron_swarm', 34, 500) >= 1, 'a light ship slamming into a boulder still loses crew');
  assert.equal(crewLostInACrash('iron_swarm', 12), 0, 'a light ship bounces off a pebble unhurt: no 1-crew minimum');
});

test('an asteroid growing in or shrinking away is drawn smaller, so nothing touches it until it is whole', () => {
  const { w, s, asteroid } = flyingAtAnAsteroid('dominion_wedge', 34, 30);
  asteroid.hp = 100; // enough to outlast the crash once it is whole
  asteroid.presence = 0.5;
  assert.ok(!w.solidAsteroids().includes(asteroid));
  const hp = asteroid.hp;
  w.step([]);
  assert.equal(crewLost(s), 0, 'flies through a fading asteroid unhurt');
  assert.equal(asteroid.hp, hp);
  near(s.vx, 300, 1, 'and keeps going');
  // Once whole it is solid again.
  until(w, () => asteroid.presence >= 1);
  assert.ok(w.solidAsteroids().includes(asteroid));
});

test('an asteroid that has grown in is all there, and no more than that', () => {
  const w = asteroidWorld(),
    asteroid = w.spawnAsteroid({ ...AT, r: 30 });
  asteroid.presence = 0;
  run(w, 1);
  assert.equal(asteroid.presence, 1);
});

test('a shot flies through an asteroid that is still growing in', () => {
  const w = asteroidWorld(),
    asteroid = w.spawnAsteroid({ ...AT, r: 30 });
  asteroid.presence = 0.5;
  const shot = shotAtTheAsteroids(w);
  w.step([]);
  assert.deepEqual([shot.alive, asteroid.hp], [true, asteroid.maxHp]);
});

test('a ramming ship does not hurt an asteroid that it does not touch, even where a knock at any speed hurts', () => {
  const w = new Fight(
    { ...calm, collisions: { ...calm.collisions, minDamageSpeed: 0 } },
    [byId('basilica_dreadnought'), byId('talon_interceptor')],
    { seed: 1 },
  );
  w.useAbility(w.ships[0], 'secondary');
  assert.ok(w.ships[0].buff);
  const asteroid = w.spawnAsteroid({ ...AT, r: 30 });
  w.step([]);
  assert.equal(asteroid.hp, asteroid.maxHp);
});

/**
 * Whether a shower's asteroid at (x, 1200) that has wrapped starts to leave, with `n` ships: one at (1500, 1000), the others
 * together far to the left, where the cameras still look as if all had just been there.
 */
function leavesAt(n: number, x: number): boolean {
  const w = new Fight(
    { ...game, asteroids: { ...game.asteroids, layout: 'shower', count: [1, 1], splitMinRadius: 999 } },
    ships.slice(0, n),
    { seed: 5 },
  );
  w.ships.forEach((s, i) => put(s, i ? i * 100 - 2300 : 1500, i ? 0 : 1000));
  w.sight = { wide: { x: -2200, y: 0, h: 400 }, square: { x: -2200, y: 0, h: 800 } }; // as after the others came together
  const [a] = w.asteroids;
  Object.assign(a, { x, y: 1200, lapped: true });
  w.step([]);
  return !!a.leaving;
}

test("a shower's asteroid does not leave near a ship that the view of everyone is still on its way to", () => {
  assert.deepEqual([leavesAt(2, 1500), leavesAt(4, 1500)], [false, false]);
  assert.deepEqual([leavesAt(2, 0), leavesAt(4, 0)], [true, true], 'but it does far from them all');
});
