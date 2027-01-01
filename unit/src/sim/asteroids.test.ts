// Asteroids: breaking, bumping and hurting, the belt, meteor showers and respawning (src/sim/asteroids.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { speedOf } from '../../../src/sim/motion.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import {
  BELT_EDGE_MARGIN,
  beltReachAt,
  largestBeltRadius,
  rollTheme,
  smallestBeltRadius,
} from '../../../src/sim/theme.ts';
import { outOfSight } from '../../../src/sim/framing.ts';
import { config, ships, game, calm, weightless, byId, run } from './arena.ts';
import type { Asteroid } from '../../../src/sim/sim.ts';
import { toRadians } from '../../../src/maths/angles.ts';
import { field, watched, stepWatched, belted, showered } from './asteroids.set-up.ts';

test('with respawn off, asteroids can be shot to nothing and do not come back', () => {
  const w = new World(
    { ...game, asteroids: { ...game.asteroids, count: [1, 1] as [number, number], respawn: false } },
    [ships[0], ships[1]],
    { seed: 4 },
  );
  for (let i = 0; i < 20 && w.asteroids.length; i++) {
    for (const a of [...w.asteroids]) w.damageAsteroid(a, 99);
    w.step([]);
  }
  assert.equal(w.asteroids.length, 0);
  for (let i = 0; i < (game.asteroids.respawnDelay + 1) / w.dt; i++) w.step([]);
  assert.equal(w.asteroids.length, 0);
});

const AT = { x: 800, y: 800, vx: 200, vy: 100 },
  PIECES = 2; // two fly off in opposite directions
/** A weightless world with no rock in it yet but those the game put there. */
const rockWorld = () =>
  new World({ ...weightless, asteroids: { ...weightless.asteroids, fragments: PIECES } }, [ships[0], ships[1]], {
    seed: 1,
  });
/** A rock just big enough to split, a step after it was shot to bits. */
function shotApart() {
  const w = rockWorld(),
    big = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius });
  w.damageAsteroid(big, big.hp);
  w.step([]);
  return { w, big };
}

test('a shot rock breaks into smaller ones beside where it was', () => {
  const { w, big } = shotApart();
  assert.equal(w.asteroids.length, PIECES);
  for (const a of w.asteroids) {
    assert.ok(a.r < big.r && a.mass * PIECES < big.mass);
    assert.ok(w.arena.distance(a, big) < big.r * 2);
  }
});

test('a shot that goes through rocks leaves the pieces of the one it breaks alone in that step', () => {
  const w = rockWorld(),
    [s] = w.ships;
  const big = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius });
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles;
  Object.assign(shot, {
    x: AT.x,
    y: AT.y,
    r: big.r * 4,
    vx: AT.vx,
    vy: AT.vy,
    pierces: true,
    hits: new Set(),
    damage: 99,
  });
  w.step([]);
  assert.deepEqual([...shot.hits!], [big.id]);
  assert.equal(w.asteroids.length, PIECES);
});

test('the pieces of a shot rock carry on with its speed', () => {
  const { w } = shotApart(),
    mean = (k: 'vx' | 'vy') => w.asteroids.reduce((n, a) => n + a[k], 0) / w.asteroids.length;
  assert.ok(Math.abs(mean('vx') - AT.vx) < 30 && Math.abs(mean('vy') - AT.vy) < 30, `${mean('vx')}, ${mean('vy')}`);
});

test('the pieces of a shot rock fly apart, each at 40 or more', () => {
  const { w } = shotApart(),
    [a, b] = w.asteroids,
    apart = w.arena.distance(a, b);
  run(w, 0.2);
  assert.ok(w.arena.distance(a, b) > apart + 0.2 * 80 * 0.95);
});

test('a shot rock too small to split just breaks', () => {
  const w = rockWorld(),
    pebble = w.spawnAsteroid({ ...AT, r: game.asteroids.splitMinRadius - 1 });
  w.damageAsteroid(pebble, pebble.hp);
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('a rock that hits the central body just breaks', () => {
  const w = rockWorld();
  w.spawnAsteroid({ x: w.centralBody.r + 20, y: 0, vx: 0, vy: 0, r: 30 });
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('healthMultiplier scales the hit points of every rock, the pieces of a broken one included', () => {
  const pieces = (healthMultiplier: number) => {
    const w = new World(
      { ...weightless, asteroids: { ...weightless.asteroids, hpPerRadius: 0.5, healthMultiplier, fragments: 2 } },
      [ships[0], ships[1]],
      { seed: 1 },
    );
    const rock = w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 40 }),
      hp = rock.hp;
    assert.equal(rock.maxHp, hp);
    w.damageAsteroid(rock, hp);
    w.step([]);
    return [hp, ...w.asteroids.map((a) => a.hp)];
  };
  assert.deepEqual(pieces(1), [20, 13, 13]);
  assert.deepEqual(pieces(0.5), [10, 7, 7]);
  assert.deepEqual(pieces(2), [40, 26, 26]);
  assert.deepEqual(pieces(0), [1, 1, 1], 'at least 1');
});

test("a player's own hpPerRadius gives rocks just those hit points, not scaled by what the game ships", () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, hpPerRadius: 0.3 } }, [ships[0], ships[1]], {
    seed: 1,
  });
  assert.equal(w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 34 }).hp, 11);
});

test('rocks that bump into each other bounce, and say so for the sound', () => {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const a = w.spawnAsteroid({ x: 800, y: 800, vx: 100, vy: 0, r: 20 });
  const b = w.spawnAsteroid({ x: 838, y: 800, vx: -100, vy: 0, r: 20 });
  w.collide();
  assert.ok(a.vx < 0 && b.vx > 0);
  assert.deepEqual(
    w
      .drainEvents()
      .filter((e) => e.type === 'bump')
      .map((e) => [e.speed, e.rocks]),
    [[200, true]],
  );
});

/** Whether a rock is out of sight of both ships on every screen shape. */
const unseen = (w: World, a: Asteroid) => outOfSight(w.arena, w.sight, a);

test('the radius of the belt is rolled for each match', () => {
  assert.equal(new Set([1, 2, 3].map((seed) => belted(seed).f.radius)).size, 3);
});

test("the belt starts outside the biggest planet's slingshot ring", () => {
  const belt = config.asteroids.layouts.belt!,
    [, hi] = config.variety!.centralBodyRadiusMultiplier!;
  const inner = belt.radius[0] - belt.width / 2;
  assert.ok(
    inner > config.centralBody.radius * hi * config.centralBody.slingshot!.radiusMultiplier,
    `belt inner edge ${inner} inside the slingshot ring`,
  );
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
  const slingshot =
    config.centralBody.radius *
    config.variety!.centralBodyRadiusMultiplier![1] *
    config.centralBody.slingshot!.radiusMultiplier;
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
          f.radius - belt.width / 2 >= slingshot - 1e-6,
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
    const w = new World(showersOnly, [ships[0], ships[1]], { seed });
    w.step([]);
  }
});

test('a layout taken out of the config is never rolled, and with neither left the rocks still fly', () => {
  const only = (layouts: typeof config.asteroids.layouts) => ({
    ...config,
    asteroids: { ...config.asteroids, layouts },
  });
  const beltOnly = only({ belt: config.asteroids.layouts.belt });
  for (let seed = 1; seed <= 20; seed++) assert.equal(rollTheme(beltOnly, seed).asteroidField.layout, 'belt');
  const w = new World(only({}), [ships[0], ships[1]], { seed: 1 });
  assert.ok(w.asteroids.length && w.asteroids.every((a) => speedOf(a) >= 100 - 1e-9 && speedOf(a) <= 150 + 1e-9));
});

test('a meteor shower comes one way, each rock at a speed of its own', () => {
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

// Kept as one test: flying the four showers takes about a second.
test("a shower's rocks pass through, and leave only once they have wrapped and are out of sight", () => {
  const shower = game.asteroids.layouts.shower!;
  let rocks = 0,
    left = 0,
    stayed = 0,
    still = 0,
    onCourse = 0;
  for (const seed of [5, 6, 7, 8]) {
    const { w, offCourse } = showered(seed, { respawn: false });
    const first = new Set(w.asteroids.map((a) => a.id));
    // Long enough for every rock to cross the arena and wrap: nearly all are new ones by then.
    // Rocks that hit the planet stay gone (respawn is off here); the rest are replaced as they leave.
    let destroyed = 0;
    w.onEvent = (e) => {
      if (e.type === 'explosion' && e.what === 'asteroid') destroyed++;
    };
    for (let i = 0; i < 60 / w.dt; i++) {
      const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
      stepWatched(w);
      for (const a of w.asteroids) {
        if (!a.leaving || going.has(a.id)) continue;
        left++;
        assert.ok(a.lapped, `rock ${a.id} left before it wrapped round`);
        assert.ok(
          unseen(w, a),
          `rock ${a.id} started to leave at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}, in sight of the ships`,
        );
      }
      assert.equal(w.asteroids.filter((a) => !a.leaving).length, w.theme.asteroidCount - destroyed);
    }
    rocks += first.size;
    stayed += w.asteroids.filter((a) => first.has(a.id)).length;
    still += w.asteroids.length;
    onCourse += w.asteroids.filter((a) => offCourse(a) < toRadians(shower.spread!) + 0.5).length;
  }
  assert.ok(left > rocks, `only ${left} rocks left`);
  // The planet's pull catches the odd slow one, which circles it until they meet.
  assert.ok(stayed <= rocks * 0.1, `${stayed} of the first ${rocks} rocks have not passed through`);
  // Most are still flying roughly the shower's way (the planet bends some).
  assert.ok(onCourse >= still * 0.5, `only ${onCourse} of ${still} on course`);
});

/** A shower's only rock, just wrapped round an edge that the ships can see. */
function wrappedInSight() {
  // The ships watch from just inside the right edge, so the seam there is on screen.
  const w = watched(field('shower', 8, { count: [1, 1], respawn: false }), { x: game.arena.width / 2 - 300, y: 0 });
  const a = w.asteroids[0];
  // Just short of the right edge, beside the ships, heading out through it.
  w.arena.place(a, w.arena.width / 2 - 1, 300);
  a.vx = 250;
  a.vy = 0;
  stepWatched(w);
  assert.ok(a.x < 0, 'wrapped to the left edge');
  assert.ok(!unseen(w, a), 'the test means it to be in sight');
  return { w, a };
}

test('a shower rock that wraps in sight of a ship keeps flying, whole', () => {
  const { w, a } = wrappedInSight();
  assert.ok(a.lapped && !a.leaving && a.presence === 1);
  assert.equal(w.solidAsteroids().length, 1);
});

test('a shower rock that has wrapped leaves once out of sight, and a new one comes in for it', () => {
  const { w, a } = wrappedInSight();
  let steps = 0;
  while (!a.leaving && steps++ < 20 / w.dt) stepWatched(w);
  assert.ok(a.leaving);
  assert.ok(unseen(w, a));
  assert.equal(w.asteroids.filter((r) => !r.leaving).length, 1);
});

test('with no ships to frame, the camera shows the whole arena, so shower rocks wrap and stay', () => {
  const w = field('shower', 5, { respawn: false });
  let destroyed = 0;
  w.onEvent = (e) => {
    if (e.type === 'explosion' && e.what === 'asteroid') destroyed++;
  };
  run(w, 20);
  assert.ok(
    w.asteroids.some((a) => a.lapped),
    'some rocks wrapped',
  );
  assert.ok(w.asteroids.every((a) => !a.leaving));
  assert.equal(w.asteroids.length, w.theme.asteroidCount - destroyed);
});

test('game.json respawns asteroids', () => assert.equal(config.asteroids.respawn, true));

for (const layout of ['belt', 'shower'] as const) {
  const whole = (w: World) => w.asteroids.filter((a) => !a.leaving).length;
  /** A rock shot, and then time enough for another to have come in its place. */
  const respawned = () => {
    const w = field(layout, 7);
    w.damageAsteroid(w.asteroids[0], 999);
    w.step([]);
    const short = whole(w);
    run(w, game.asteroids.respawnDelay - 0.5);
    const early = whole(w);
    for (let i = 0; i < 1 / w.dt && whole(w) !== w.theme.asteroidCount; i++) w.step([]);
    const back: Asteroid = w.asteroids.at(-1)!; // the newest rock
    return { w, short, early, back };
  };

  test(`a destroyed rock of a ${layout} comes back after the delay, not before`, () => {
    const { w, short, early } = respawned(),
      count = w.theme.asteroidCount;
    assert.equal(short, count - 1, 'the shot rock is gone');
    assert.ok(early <= count - 1, 'back too soon');
    assert.equal(whole(w), count, 'not back after the delay');
  });

  test(`a rock that comes back in a ${layout} grows in, clear of the others`, () => {
    const { w, back } = respawned();
    assert.ok(back.presence < 0.1, 'popped up at full size');
    for (const a of w.asteroids)
      if (a !== back && a.alive) assert.ok(!w.arena.touching(back, a), 'came back on top of another rock');
  });
}

test('a shower rock shot as it crosses the far edge is not counted as passing through', () => {
  const w = field('shower', 8, { respawn: false });
  const a = w.asteroids[0];
  // Just short of the edge it is heading for, then shot.
  w.arena.place(a, a.vx > 0 ? w.arena.width / 2 - 0.1 : -w.arena.width / 2 + 0.1, a.y);
  a.vy = 0;
  w.damageAsteroid(a, 999);
  w.step([]);
  assert.equal(
    w.asteroids.filter((r) => !r.leaving).length,
    w.theme.asteroidCount - 1,
    'no replacement for a shot rock with respawn off',
  );
});

test('an asteroid hurts by the force of the knock: light ships and small rocks less', () => {
  /** Crew lost when `id` flies at `speed` straight into a still rock of radius `r`. */
  const crash = (id: string, r: number, speed = 300) => {
    const w = new World(calm, [byId(id), byId('talon_interceptor')], { seed: 1 });
    const s = w.ships[0];
    s.x = 600;
    s.y = 0;
    s.vx = speed;
    s.vy = 0;
    w.spawnAsteroid({ x: 600 + s.r + r - 1, y: 0, vx: 0, vy: 0, r });
    const before = s.crew;
    w.step([]);
    return before - s.crew;
  };
  const light = crash('iron_swarm', 34),
    heavy = crash('dominion_wedge', 34);
  assert.ok(light < heavy, `a light ship is hurt less (${light} vs ${heavy})`);
  assert.ok(crash('dominion_wedge', 12) < heavy, 'a small rock hurts less than a big one');
  assert.ok(crash('iron_swarm', 34, 500) >= 1, 'a light ship slamming into a boulder still loses crew');
  assert.equal(crash('iron_swarm', 12), 0, 'a light ship bounces off a pebble unhurt: no 1-crew minimum');
});

test('a rock growing in or shrinking away is drawn smaller, so nothing touches it until it is whole', () => {
  const w = new World(calm, [byId('dominion_wedge'), byId('talon_interceptor')], { seed: 1 });
  const s = w.ships[0];
  s.x = 600;
  s.y = 0;
  s.vx = 300;
  s.vy = 0;
  const rock = w.spawnAsteroid({ x: 600 + s.r + 30, y: 0, vx: 0, vy: 0, r: 34 });
  rock.hp = 100; // enough to outlast the crash once it is whole
  rock.presence = 0.5;
  assert.ok(!w.solidAsteroids().includes(rock));
  const crew = s.crew,
    hp = rock.hp;
  w.step([]);
  assert.equal(s.crew, crew, 'flies through a fading rock unhurt');
  assert.equal(rock.hp, hp);
  assert.ok(Math.abs(s.vx - 300) < 1, 'and keeps going');
  // Once whole it is solid again.
  while (rock.presence < 1) w.step([]);
  assert.ok(w.solidAsteroids().includes(rock));
});

test('a rock that has grown in is all there, and no more than that', () => {
  const w = rockWorld(),
    rock = w.spawnAsteroid({ ...AT, r: 30 });
  rock.presence = 0;
  run(w, 1);
  assert.equal(rock.presence, 1);
});

test('a shot flies through a rock that is still growing in', () => {
  const w = rockWorld(),
    [s] = w.ships,
    rock = w.spawnAsteroid({ ...AT, r: 30 });
  rock.presence = 0.5;
  w.useAbility(s, 'primary');
  const [shot] = w.projectiles;
  Object.assign(shot, { x: AT.x, y: AT.y, vx: AT.vx, vy: AT.vy });
  w.step([]);
  assert.deepEqual([shot.alive, rock.hp], [true, rock.maxHp]);
});

test('a ramming ship does not hurt a rock that it does not touch, even where a knock at any speed hurts', () => {
  const w = new World(
    { ...calm, collisions: { ...calm.collisions, minDamageSpeed: 0 } },
    [byId('basilica_dreadnought'), byId('talon_interceptor')],
    { seed: 1 },
  );
  w.useAbility(w.ships[0], 'secondary');
  assert.ok(w.ships[0].buff);
  const rock = w.spawnAsteroid({ ...AT, r: 30 });
  w.step([]);
  assert.equal(rock.hp, rock.maxHp);
});

test("a shower's rock does not leave near a ship that the view of everyone is still on its way to", () => {
  const leaves = (n: number, x: number) => {
    const w = new World(
      { ...game, asteroids: { ...game.asteroids, layout: 'shower', count: [1, 1], splitMinRadius: 999 } },
      ships.slice(0, n),
      { seed: 5 },
    );
    w.ships.forEach((s, i) => Object.assign(s, { x: i ? i * 100 - 2300 : 1500, y: i ? 0 : 1000, vx: 0, vy: 0 }));
    w.sight = { wide: { x: -2200, y: 0, h: 400 }, square: { x: -2200, y: 0, h: 800 } }; // as after the others came together
    const [a] = w.asteroids;
    Object.assign(a, { x, y: 1200, lapped: true });
    w.step([]);
    return !!a.leaving;
  };
  assert.deepEqual([leaves(2, 1500), leaves(4, 1500)], [false, false]);
  assert.deepEqual([leaves(2, 0), leaves(4, 0)], [true, true], 'but it does far from them all');
});
