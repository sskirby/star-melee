// Asteroids: breaking, bumping and hurting, the belt, meteor showers and respawning (src/sim/asteroids.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { speedOf } from '../src/motion.ts';
import type { GameConfig, StormConfig } from '../src/types.ts';
import type { HazardLevel } from '../src/hazard-level.ts';
import { battleTheme } from '../src/terrain.ts';
import { BELT_EDGE_MARGIN, beltReachAt, largestBeltRadius, rollTheme, smallestBeltRadius } from '../src/theme.ts';
import { beltReach } from '../src/sim/asteroids.ts';
import { newSight, outOfSight } from '../src/framing.ts';
import { config, ships, game, calm, weightless, byId, run } from './arena.ts';
import type { Asteroid } from '../src/sim.ts';
import { angleOf, normAngle, radians, toRadians, type Radians } from '../src/angles.ts';
import { playerCameras } from './cameras.ts';

test('with respawn off, asteroids can be shot to nothing and do not come back', () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, count: [1, 1] as [number, number], respawn: false } }, [ships[0], ships[1]], { seed: 4 });
  for (let i = 0; i < 20 && w.asteroids.length; i++) {
    for (const a of [...w.asteroids]) w.damageAsteroid(a, 99);
    w.step([]);
  }
  assert.equal(w.asteroids.length, 0);
  for (let i = 0; i < (game.asteroids.respawnDelay + 1) / w.dt; i++) w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('a shot rock breaks into smaller ones flying apart, a pebble and one that hits the central body just break', () => {
  const { splitMinRadius } = game.asteroids, fragments = 2; // two fly off in opposite directions
  const w = new World({ ...weightless, asteroids: { ...weightless.asteroids, fragments } }, [ships[0], ships[1]], { seed: 1 });
  const at = { x: 800, y: 800, vx: 200, vy: 100 };
  const big = w.spawnAsteroid({ ...at, r: splitMinRadius });
  w.damageAsteroid(big, big.hp);
  w.step([]);
  assert.equal(w.asteroids.length, fragments);
  for (const a of w.asteroids) {
    assert.ok(a.r < big.r && a.mass * fragments < big.mass);
    assert.ok(w.arena.distance(a, big) < big.r * 2);
  }
  const mean = (k: 'vx' | 'vy') => w.asteroids.reduce((n, a) => n + a[k], 0) / fragments;
  assert.ok(Math.abs(mean('vx') - at.vx) < 30 && Math.abs(mean('vy') - at.vy) < 30, 'carried on by the rock\'s own speed');
  const [a, b] = w.asteroids, apart = w.arena.distance(a, b);
  run(w, 0.2);
  assert.ok(w.arena.distance(a, b) > apart + 0.2 * 80 * 0.95, 'flying apart, each at 40 or more');

  w.asteroids = [];
  const pebble = w.spawnAsteroid({ ...at, r: splitMinRadius - 1 });
  w.damageAsteroid(pebble, pebble.hp);
  w.spawnAsteroid({ x: w.centralBody.r + 20, y: 0, vx: 0, vy: 0, r: 30 });
  w.step([]);
  assert.equal(w.asteroids.length, 0);
});

test('healthMultiplier scales the hit points of every rock, the pieces of a broken one included', () => {
  const pieces = (healthMultiplier: number) => {
    const w = new World({ ...weightless, asteroids: { ...weightless.asteroids, hpPerRadius: 0.5, healthMultiplier, fragments: 2 } }, [ships[0], ships[1]], { seed: 1 });
    const rock = w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 40 }), hp = rock.hp;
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

test('a player\'s own hpPerRadius gives rocks just those hit points, not scaled by what the game ships', () => {
  const w = new World({ ...game, asteroids: { ...game.asteroids, hpPerRadius: 0.3 } }, [ships[0], ships[1]], { seed: 1 });
  assert.equal(w.spawnAsteroid({ x: 800, y: 800, vx: 0, vy: 0, r: 34 }).hp, 11);
});

test('rocks that bump into each other bounce, and say so for the sound', () => {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const a = w.spawnAsteroid({ x: 800, y: 800, vx: 100, vy: 0, r: 20 });
  const b = w.spawnAsteroid({ x: 838, y: 800, vx: -100, vy: 0, r: 20 });
  w.collide();
  assert.ok(a.vx < 0 && b.vx > 0);
  assert.deepEqual(w.drainEvents().filter((e) => e.type === 'bump').map((e) => [e.speed, e.rocks]), [[200, true]]);
});

/** A world with the given asteroid layout and nothing else going on. */
function field(layout: 'belt' | 'shower', seed: number, { count = [20, 20] as [number, number], respawn = true } = {}) {
  const w = new World({ ...game, asteroids: { ...game.asteroids, layout, count, respawn, splitMinRadius: 999 } }, [ships[0], ships[1]], { seed });
  for (const s of w.ships) { s.alive = false; s.x = 5000; }
  return w;
}

/** Both ships back in the field side by side at `at`, as players watching it: the camera frames them, so some of the arena is out of sight. */
const WATCH_SPOT = { x: -1100, y: 500 };

function watched(w: World, at = WATCH_SPOT): World {
  w.ships.forEach((s, i) => { s.alive = true; s.x = at.x + i * 150; s.y = at.y; s.vx = s.vy = 0; });
  w.sight = newSight(w.arena, w.ships, w.camera); // the cameras start on them, as at a match's start
  return w;
}

/** Step, keeping the watching ships where they are and unharmed. */
function stepWatched(w: World): void {
  const at = w.ships.map((s) => [s.x, s.y] as const);
  w.step([]);
  w.ships.forEach((s, i) => { [s.x, s.y] = at[i]; s.vx = s.vy = 0; s.crew = s.crewMax; s.alive = true; });
}

/** Whether a rock is out of sight of both ships on every screen shape. */
const unseen = (w: World, a: Asteroid) => outOfSight(w.arena, w.sight, a);

/** Rocks that started to leave in sight of a player this step, with the window shape that saw each go. */
function seenLeaving(w: World, step: () => void, cameras: ReturnType<typeof playerCameras>): string[] {
  const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
  step();
  cameras.follow();
  return w.asteroids.filter((a) => a.leaving && !going.has(a.id) && cameras.seeing(a) !== undefined)
    .map((a) => `rock ${a.id} at ${a.x.toFixed(0)}, ${a.y.toFixed(0)} (seen on a ${cameras.seeing(a)!.toFixed(2)} window)`);
}

test('an asteroid belt is a ring round the planet, all orbiting the same way, and stays one', () => {
  const belt = game.asteroids.layouts.belt!;
  const radii = new Set<number>();
  for (const seed of [1, 2, 3]) {
    const w = field('belt', seed);
    const f = w.theme.asteroidField;
    assert.equal(f.layout, 'belt');
    if (f.layout !== 'belt') continue;
    assert.ok(f.radius >= belt.radius[0] && f.radius <= belt.radius[1], `seed ${seed}: belt radius ${f.radius}`);
    radii.add(f.radius);
    const check = (slack: number) => {
      for (const a of w.asteroids) {
        const d = w.arena.distance(a, w.centralBody);
        assert.ok(Math.abs(d - f.radius) <= belt.width / 2 + slack, `seed ${seed}: rock ${d} from the planet`);
        // Which way round it goes: the sign of the cross product of position and velocity.
        const turn = Math.sign(w.arena.dx(w.centralBody, a) * a.vy - w.arena.dy(w.centralBody, a) * a.vx);
        assert.equal(turn, f.turn, `seed ${seed}: a rock going the wrong way round`);
      }
    };
    check(0);
    run(w, 20);
    assert.ok(w.asteroids.length >= 15, `seed ${seed}: only ${w.asteroids.length} rocks left`);
    check(120); // collisions nudge a few, but the ring holds
  }
  assert.equal(radii.size, 3, 'the belt radius is rolled per match');
});

test('the belt stays off the arena edges and out of the slingshot ring, and ships start clear of it', () => {
  const belt = config.asteroids.layouts.belt!;
  const [, hi] = config.variety!.centralBodyRadiusMultiplier!;
  const radii = Array.from({ length: 13 }, (_, i) => belt.radius[0] + ((belt.radius[1] - belt.radius[0]) * i) / 12);
  // Big and small hulls together, on small and big planets.
  for (const [radius, pair, seed] of radii.flatMap((r) => [[r, ['basilica_dreadnought', 'iron_swarm'], 1], [r, ['iron_swarm', 'dominion_wedge'], 2], [r, ['iron_swarm', 'iron_swarm'], 3]] as const)) {
    const theme = structuredClone(rollTheme(config, seed));
    theme.asteroidField = { layout: 'belt', turn: 1, radius };
    const w = new World(config, [...pair, ...pair].map(byId), { seed, theme });
    const reach = beltReach(w)!;
    assert.ok(reach.outer > radius + belt.width / 2 && reach.inner < radius - belt.width / 2);
    // A real margin to the edges, so a bump doesn't send a rock over the seam.
    assert.ok(reach.outer + 100 < Math.min(config.arena.width, config.arena.height) / 2, `a belt at ${radius} comes near the arena edge (${reach.outer})`);
    config.match.startPositions.forEach((p, i) => {
      const s = w.ships[i];
      const d = w.arena.distance(w.centralBody, s);
      assert.ok(d - s.r > reach.outer || d + s.r < reach.inner, `belt at ${radius}: ship ${i} starts ${d} from the planet, in the belt's reach ${reach.inner}-${reach.outer}`);
      assert.ok(d > w.centralBody.r * 3, `belt at ${radius}: ship ${i} starts ${d} from the planet, too close`);
      // On the same line from the planet as its configured spot.
      assert.ok(Math.abs(normAngle(w.arena.bearing(w.centralBody, s) - w.arena.bearing(w.centralBody, p))) < 1e-9);
      // The ship isn't moved when the belt leaves its configured spot clear (by the biggest hull's size).
      const pd = Math.hypot(p.x, p.y), big = Math.max(...w.ships.map((x) => x.r));
      if (pd - big >= reach.outer + 100 || pd + big <= reach.inner - 100) assert.ok(Math.abs(s.x - p.x) < 1e-9 && Math.abs(s.y - p.y) < 1e-9);
    });
    // Both on the same side of the belt, nearer each other through the middle than round the arena's edges.
    const [a, b] = w.ships;
    assert.equal(w.arena.distance(w.centralBody, a) < reach.inner, w.arena.distance(w.centralBody, b) < reach.inner, `belt at ${radius}: ships start on opposite sides of it`);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= w.arena.distance(a, b) + 1e-6, `belt at ${radius}: ships start nearer round the edges`);
  }
  // The ring itself starts outside the biggest planet's slingshot ring.
  const inner = belt.radius[0] - belt.width / 2;
  assert.ok(inner > config.centralBody.radius * hi * config.centralBody.slingshot!.radiusMultiplier, `belt inner edge ${inner} inside the slingshot ring`);
});

test('the belt radius is held to what the arena allows', () => {
  const belt = config.asteroids.layouts.belt!;
  assert.ok(belt.radius[1] <= largestBeltRadius(config), 'the shipped range fits the shipped arena');
  assert.ok(belt.radius[0] >= smallestBeltRadius(config), 'the shipped range clears the biggest slingshot ring');
  const slingshot = config.centralBody.radius * config.variety!.centralBodyRadiusMultiplier![1] * config.centralBody.slingshot!.radiusMultiplier;
  const withBelt = (arena: { width: number; height: number }, radius: [number, number]) =>
    ({ ...config, arena, asteroids: { ...config.asteroids, layout: 'belt' as const, layouts: { ...config.asteroids.layouts, belt: { ...belt, radius } } } });
  // Ask for far too big, or far too small, a belt: every roll still keeps its reach off the edges and the ring outside the slingshot ring.
  for (const arena of [{ width: 3840, height: 2160 }, { width: 3000, height: 2400 }, { width: 2400, height: 3000 }]) {
    for (const radius of [[700, 5000], [10, 200], [10, 5000]] as [number, number][]) {
      const tweaked = withBelt(arena, radius);
      for (let seed = 1; seed <= 30; seed++) {
        const f = rollTheme(tweaked, seed).asteroidField;
        assert.equal(f.layout, 'belt');
        if (f.layout !== 'belt') continue;
        const reach = beltReachAt(tweaked, f.radius);
        assert.ok(reach.outer + BELT_EDGE_MARGIN <= Math.min(arena.width, arena.height) / 2 + 1e-6, `${arena.width}x${arena.height}: belt at ${f.radius} too near the edge`);
        assert.ok(f.radius - belt.width / 2 >= slingshot - 1e-6, `${arena.width}x${arena.height}: belt at ${f.radius} starts inside the slingshot ring`);
      }
    }
  }
  // An arena with no room for a belt between the slingshot ring and its edges gets showers.
  for (const arena of [{ width: 2400, height: 1600 }, { width: 600, height: 400 }]) {
    for (let seed = 1; seed <= 10; seed++) assert.equal(rollTheme(withBelt(arena, belt.radius), seed).asteroidField.layout, 'shower');
  }
});

test('with the belt taken out of the config, every match is a shower', () => {
  const showersOnly = { ...config, asteroids: { ...config.asteroids, layouts: { shower: config.asteroids.layouts.shower } } };
  for (let seed = 1; seed <= 20; seed++) {
    assert.equal(rollTheme(showersOnly, seed).asteroidField.layout, 'shower');
    const w = new World(showersOnly, [ships[0], ships[1]], { seed });
    w.step([]);
  }
});

test('a layout taken out of the config is never rolled, and with neither left the rocks still fly', () => {
  const only = (layouts: typeof config.asteroids.layouts) => ({ ...config, asteroids: { ...config.asteroids, layouts } });
  const beltOnly = only({ belt: config.asteroids.layouts.belt });
  for (let seed = 1; seed <= 20; seed++) assert.equal(rollTheme(beltOnly, seed).asteroidField.layout, 'belt');
  const w = new World(only({}), [ships[0], ships[1]], { seed: 1 });
  assert.ok(w.asteroids.length && w.asteroids.every((a) => speedOf(a) >= 100 - 1e-9 && speedOf(a) <= 150 + 1e-9));
});

test('a meteor shower comes one way, and its rocks leave only once they have wrapped and are out of sight', () => {
  const shower = game.asteroids.layouts.shower!;
  let rocks = 0, left = 0, stayed = 0, still = 0, onCourse = 0;
  for (const seed of [5, 6, 7, 8]) {
    const w = watched(field('shower', seed, { respawn: false }));
    const f = w.theme.asteroidField;
    assert.equal(f.layout, 'shower');
    const heading = f.layout === 'shower' ? f.heading : radians(0);
    const offCourse = (a: { vx: number; vy: number }) => Math.abs(normAngle(angleOf(a.vx, a.vy) - heading));
    for (const a of w.asteroids) {
      assert.ok(offCourse(a) <= toRadians(shower.spread!) + 1e-9);
      const speed = Math.hypot(a.vx, a.vy);
      assert.ok(speed >= shower.speed[0] && speed <= shower.speed[1]);
    }
    const first = new Set(w.asteroids.map((a) => a.id));
    // Long enough for every rock to cross the arena and wrap: nearly all are new ones by then.
    // Rocks that hit the planet stay gone (respawn is off here); the rest are replaced as they leave.
    let destroyed = 0;
    w.onEvent = (e) => { if (e.type === 'explosion' && e.what === 'asteroid') destroyed++; };
    for (let i = 0; i < 60 / w.dt; i++) {
      const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
      stepWatched(w);
      for (const a of w.asteroids) {
        if (!a.leaving || going.has(a.id)) continue;
        left++;
        assert.ok(a.lapped, `rock ${a.id} left before it wrapped round`);
        assert.ok(unseen(w, a), `rock ${a.id} started to leave at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}, in sight of the ships`);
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

test('a shower rock that wraps in sight of a ship keeps flying, whole, until it is out of sight', () => {
  // The ships watch from just inside the right edge, so the seam there is on screen.
  const w = watched(field('shower', 8, { count: [1, 1], respawn: false }), { x: game.arena.width / 2 - 300, y: 0 });
  const a = w.asteroids[0];
  // Just short of the right edge, beside the ships, heading out through it.
  w.arena.place(a, w.arena.width / 2 - 1, 300);
  a.vx = 250; a.vy = 0;
  stepWatched(w);
  assert.ok(a.x < 0, 'wrapped to the left edge');
  assert.ok(a.lapped && !a.leaving && a.presence === undefined, 'still whole and in play');
  assert.ok(!unseen(w, a), 'the test means it to be in sight');
  assert.equal(w.solidAsteroids().length, 1);
  let steps = 0;
  while (!a.leaving && steps++ < 20 / w.dt) stepWatched(w);
  assert.ok(a.leaving, 'it leaves once out of sight');
  assert.ok(unseen(w, a));
  assert.equal(w.asteroids.filter((r) => !r.leaving).length, 1, 'and a new one comes in for it');
});

test('no shower rock starts to leave on a player\'s screen when a ship dies and the camera swings to the other', () => {
  const w = watched(field('shower', 9, { count: [30, 30], respawn: false }));
  // Far apart, so the cameras are zoomed out over both; then one dies and they close in on the other.
  w.ships[0].x = -1500; w.ships[1].x = 300; w.ships[1].y = -400;
  w.sight = newSight(w.arena, w.ships, w.camera);
  const cameras = playerCameras(w);
  const step = () => stepWatched(w);
  for (let i = 0; i < 20 / w.dt; i++) assert.deepEqual(seenLeaving(w, step, cameras), [], 'before');
  w.ships[1].alive = false;
  const step1 = () => { const at = [w.ships[0].x, w.ships[0].y]; w.step([]); [w.ships[0].x, w.ships[0].y] = at; w.ships[0].vx = w.ships[0].vy = 0; };
  let left = 0;
  w.onEvent = () => {};
  for (let i = 0; i < 20 / w.dt; i++) {
    const before = w.asteroids.filter((a) => a.leaving).length;
    assert.deepEqual(seenLeaving(w, step1, cameras), [], `${(i * w.dt).toFixed(2)} s after the death`);
    if (w.asteroids.filter((a) => a.leaving).length > before) left++;
  }
  assert.ok(left > 5, `only ${left} steps had rocks leave once the camera settled on the survivor`);
});

test('in AI fights no shower rock starts to leave on any player\'s screen, however the ships fly, teleport or die', () => {
  const showers = { ...game, asteroids: { ...game.asteroids, layout: 'shower' as const, count: [20, 20] as [number, number] } };
  let left = 0;
  for (const [a, b] of [['chrome_raider', 'fold_navigator'], ['umbral_weaver', 'teardrop_probe'], ['polite_disagreement', 'talon_interceptor']]) {
    const w = new World(showers, [byId(a), byId(b)], { seed: 3 });
    const ai = w.ships.map((s) => new AIPilot(w, s));
    const cameras = playerCameras(w);
    for (let i = 0; i < 90 / w.dt && !w.over; i++) {
      const going = w.asteroids.filter((r) => r.leaving).length;
      assert.deepEqual(seenLeaving(w, () => w.step(ai.map((p) => p.update())), cameras), [], `${a} vs ${b} at ${w.time.toFixed(2)} s`);
      left += Math.max(0, w.asteroids.filter((r) => r.leaving).length - going);
    }
  }
  assert.ok(left > 20, `only ${left} rocks left`);
});

test('with no ships to frame, the camera shows the whole arena, so shower rocks wrap and stay', () => {
  const w = field('shower', 5, { respawn: false });
  let destroyed = 0;
  w.onEvent = (e) => { if (e.type === 'explosion' && e.what === 'asteroid') destroyed++; };
  run(w, 20);
  assert.ok(w.asteroids.some((a) => a.lapped), 'some rocks wrapped');
  assert.ok(w.asteroids.every((a) => !a.leaving));
  assert.equal(w.asteroids.length, w.theme.asteroidCount - destroyed);
});

test('destroyed rocks respawn after the delay, by default and in a shower too', () => {
  assert.equal(config.asteroids.respawn, true, 'game.json respawns asteroids');
  for (const layout of ['belt', 'shower'] as const) {
    const w = field(layout, 7);
    const target = w.asteroids[0];
    w.damageAsteroid(target, 999);
    w.step([]);
    const short = w.asteroids.filter((a) => !a.leaving).length;
    assert.equal(short, w.theme.asteroidCount - 1, `${layout}: the shot rock is gone`);
    run(w, game.asteroids.respawnDelay - 0.5);
    assert.ok(w.asteroids.filter((a) => !a.leaving).length <= w.theme.asteroidCount - 1, `${layout}: back too soon`);
    const full = () => w.asteroids.filter((a) => !a.leaving).length === w.theme.asteroidCount;
    for (let i = 0; i < 1 / w.dt && !full(); i++) w.step([]);
    assert.ok(full(), `${layout}: not back after the delay`);
    const back: Asteroid = w.asteroids.at(-1)!; // the newest rock
    assert.ok((back.presence ?? 1) < 0.1, `${layout}: popped up at full size`);
    for (const a of w.asteroids) if (a !== back && a.alive) assert.ok(!w.arena.touching(back, a), `${layout}: came back on top of another rock`);
  }
});

test('a shower rock shot as it crosses the far edge is not counted as passing through', () => {
  const w = field('shower', 8, { respawn: false });
  const a = w.asteroids[0];
  // Just short of the edge it is heading for, then shot.
  w.arena.place(a, a.vx > 0 ? w.arena.width / 2 - 0.1 : -w.arena.width / 2 + 0.1, a.y);
  a.vy = 0;
  w.damageAsteroid(a, 999);
  w.step([]);
  assert.equal(w.asteroids.filter((r) => !r.leaving).length, w.theme.asteroidCount - 1, 'no replacement for a shot rock with respawn off');
});

test('a meteor shower comes in at the upwind edge, out of sight', () => {
  const w = watched(field('shower', 6));
  const f = w.theme.asteroidField;
  const heading = f.layout === 'shower' ? f.heading : radians(0);
  const seen = new Set(w.asteroids.map((a) => a.id));
  let arrivals = 0;
  for (let i = 0; i < 20 / w.dt; i++) {
    stepWatched(w);
    for (const a of w.asteroids) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      arrivals++;
      assert.ok(unseen(w, a), `arrived in sight, at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}`);
      assert.ok((a.presence ?? 1) < 0.1, 'a new rock grows in rather than popping up');
      const atSide = Math.abs(Math.abs(a.x) - w.arena.width / 2) < 10, atEnd = Math.abs(Math.abs(a.y) - w.arena.height / 2) < 10;
      assert.ok(atSide || atEnd, `arrived at ${a.x}, ${a.y}, not at an edge`);
      // Upwind: moving into the arena from that edge.
      if (atSide) assert.equal(Math.sign(a.vx), -Math.sign(a.x));
      else assert.equal(Math.sign(a.vy), -Math.sign(a.y));
      assert.ok(Math.cos(angleOf(a.vx, a.vy) - heading) > 0.9, 'flying the shower\'s way');
    }
  }
  assert.ok(arrivals > 5, `only ${arrivals} new rocks in 20 s`);
  // A rock that wrapped and went out of sight shrinks away over a few steps rather than vanishing.
  let leaving: Asteroid | undefined;
  for (let i = 0; i < 10 / w.dt && !(leaving = w.asteroids.find((a) => a.leaving)); i++) stepWatched(w);
  assert.ok(leaving, 'a rock on its way out');
  const before = leaving.presence!;
  stepWatched(w);
  assert.ok(!leaving.alive || leaving.presence! < before);
});

test('an asteroid hurts by the force of the knock: light ships and small rocks less', () => {
  /** Crew lost when `id` flies at `speed` straight into a still rock of radius `r`. */
  const crash = (id: string, r: number, speed = 300) => {
    const w = new World(calm, [byId(id), byId('talon_interceptor')], { seed: 1 });
    const s = w.ships[0];
    s.x = 600; s.y = 0; s.vx = speed; s.vy = 0;
    w.spawnAsteroid({ x: 600 + s.r + r - 1, y: 0, vx: 0, vy: 0, r });
    const before = s.crew;
    w.step([]);
    return before - s.crew;
  };
  const light = crash('iron_swarm', 34), heavy = crash('dominion_wedge', 34);
  assert.ok(light < heavy, `a light ship is hurt less (${light} vs ${heavy})`);
  assert.ok(crash('dominion_wedge', 12) < heavy, 'a small rock hurts less than a big one');
  assert.ok(crash('iron_swarm', 34, 500) >= 1, 'a light ship slamming into a boulder still loses crew');
  assert.equal(crash('iron_swarm', 12), 0, 'a light ship bounces off a pebble unhurt: no 1-crew minimum');
});

test('a rock growing in or shrinking away is drawn smaller, so nothing touches it until it is whole', () => {
  const w = new World(calm, [byId('dominion_wedge'), byId('talon_interceptor')], { seed: 1 });
  const s = w.ships[0];
  s.x = 600; s.y = 0; s.vx = 300; s.vy = 0;
  const rock = w.spawnAsteroid({ x: 600 + s.r + 30, y: 0, vx: 0, vy: 0, r: 34 });
  rock.hp = 100; // enough to outlast the crash once it is whole
  rock.presence = 0.5;
  assert.ok(!w.solidAsteroids().includes(rock));
  const crew = s.crew, hp = rock.hp;
  w.step([]);
  assert.equal(s.crew, crew, 'flies through a fading rock unhurt');
  assert.equal(rock.hp, hp);
  assert.ok(Math.abs(s.vx - 300) < 1, 'and keeps going');
  // Once whole it is solid again.
  while (rock.presence !== undefined) w.step([]);
  assert.ok(w.solidAsteroids().includes(rock));
});

test('a shower\'s rock does not leave near a ship that the view of everyone is still on its way to', () => {
  const leaves = (n: number, x: number) => {
    const w = new World({ ...game, asteroids: { ...game.asteroids, layout: 'shower', count: [1, 1], splitMinRadius: 999 } }, ships.slice(0, n), { seed: 5 });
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

/** A shower with this storm and no pull, ships that only watch, and ten rocks to begin with. */
function stormy(storm: StormConfig | undefined, { asteroids = {}, seed = 3 }: { asteroids?: Partial<GameConfig['asteroids']>; seed?: number } = {}) {
  const base = { ...game, powerUps: { ...game.powerUps, enabled: false }, physics: { ...game.physics, gravitationalConstant: 0 }, asteroids: { ...game.asteroids, count: [10, 10] as [number, number], ...asteroids } };
  const w = new World(base, [ships[0], ships[1]], { seed, theme: battleTheme(base, 'normal', seed, storm ? { storm } : { shower: true }) });
  /** The rocks that fly in within so many seconds, as they came. */
  const came = (seconds: number) => {
    const had = new Set(w.asteroids.map((a) => a.id)), seen = new Map<number, Asteroid>();
    for (let i = 0; i < seconds / w.dt; i++) {
      for (const s of w.ships) s.crew = s.cfg.crew;
      w.step([]);
      for (const a of w.asteroids) if (a.presence !== undefined && !a.leaving && !had.has(a.id) && !seen.has(a.id)) seen.set(a.id, { ...a });
    }
    return [...seen.values()];
  };
  return { w, came };
}
const STORM: StormConfig = { seconds: 20, asteroids: 4, speed: 2, boulders: { share: 0.5, radius: [50, 75] } };

test('a storm brings more rocks, faster ones and boulders, evenly until it is at its worst', () => {
  const { w, came } = stormy(STORM), plain = stormy(undefined), { minRadius, maxRadius, layouts } = game.asteroids, [slow, fast] = layouts.shower!.speed;
  assert.equal(w.theme.asteroidField.layout, 'shower', 'a storm is a shower, whether or not it says so');
  assert.deepEqual(w.asteroids, plain.w.asteroids, 'it starts like any other');
  const early = came(8), share = (all: Asteroid[]) => all.filter((a) => a.r > maxRadius).length / all.length;
  assert.ok(early.length > 5 && early.every((a) => speedOf(a) <= fast * 1.41), 'not at full speed at once');
  came(2);
  assert.ok(w.asteroids.length >= 20 && w.asteroids.length <= 32, `half way there, ${w.asteroids.length} rocks`);
  came(14);
  const late = came(12), speeds = late.map(speedOf);
  assert.ok(late.length > 10 && share(early) < share(late) * 0.7, `boulders: ${share(early)}, then ${share(late)}`);
  assert.ok(speeds.every((v) => v >= slow * 2 - 0.01 && v <= fast * 2 + 0.01), 'twice as fast');
  assert.ok(share(late) > 0.2 && share(late) < 0.8);
  assert.ok(late.every((a) => (a.r >= minRadius && a.r <= maxRadius) || (a.r >= 50 && a.r <= 75)));
  const whole = w.asteroids.filter((a) => !a.leaving).length;
  assert.ok(whole >= 34 && whole <= 60, `four times as many, and pieces: ${whole}`);
  plain.came(24);
  assert.ok(plain.came(12).every((a) => a.r <= maxRadius && speedOf(a) <= fast + 0.01), 'none of that without a storm');
});

test('a storm has as many rocks at its worst whatever else brings more of them, and never more than the game takes', () => {
  const worst = (hazards: HazardLevel, asteroids: number, storm = STORM) => { const t = battleTheme(game, hazards, 3, { asteroids, storm })!; return t.asteroidCount * t.storm!.asteroids; };
  const usual = worst('normal', 1);
  for (const [hazards, times] of [['normal', 2], ['high', 1], ['high', 2]] as const) assert.ok(Math.abs(worst(hazards, times) / usual - 1) < 0.1, `${hazards}, ${times} times: ${worst(hazards, times)} against ${usual}`);
  assert.equal(battleTheme(game, 'high', 3, { asteroids: 5, storm: STORM })!.storm!.asteroids, 1, 'and never fewer than it began with');
  const { w } = stormy({ ...STORM, asteroids: 100, seconds: 0.001 });
  run(w, 0.05);
  assert.ok(w.asteroids.length + w.asteroidRespawnTimers.length <= 500);
});

test('in a storm rocks that flew through are replaced at once, and those that are due never wait for others', () => {
  const { w, came } = stormy(STORM, { asteroids: { respawnDelay: 1e6 } }), [s, t] = w.ships;
  Object.assign(t, { x: s.x + 200, y: s.y, vx: s.vx, vy: s.vy }); // (side by side, they see only part of the arena)
  assert.ok(came(60).length > 3, 'though those that the storm adds are not due yet');
  const quick = stormy({ ...STORM, seconds: 1 });
  let late = 0;
  for (let i = 0; i < 6 / quick.w.dt; i++) { quick.w.step([]); late = Math.min(late, ...quick.w.asteroidRespawnTimers); }
  assert.equal(late, 0);
});

test('a fast boulder that comes in where a player sees it keeps clear of their ship until it is whole', () => {
  const { w } = stormy({ seconds: 0.001, asteroids: 1, speed: 2.2, boulders: { share: 1, radius: [75, 75] } }), [s] = w.ships, { heading } = w.theme.asteroidField as { heading: Radians };
  w.time = 1;
  // (Ships all along the edge that the rocks come in at, so that they are seen there and hardly fit in between.)
  const edge = [0.2, 0.4, 0.6, 0.8].map((at) => w.arena.entryPoint(Math.cos(heading), Math.sin(heading), 0.5, at));
  w.ships = edge.map((p, i) => ({ ...s, id: 1000 + i, ...p }));
  let near = Infinity;
  for (let i = 0; i < 300; i++) {
    w.asteroids = [];
    const a = w.spawnAsteroid(), room = Math.min(...w.ships.map((o) => w.arena.distance(o, a) - o.r - a.r - speedOf(a) * 0.4));
    near = Math.min(near, room);
  }
  assert.ok(near > 0, `${near} to spare`);
});
