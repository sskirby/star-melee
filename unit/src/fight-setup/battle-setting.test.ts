// Arenas with rocks of their own (src/fight-setup/battle-setting.ts): belts, meteor showers and storms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { speedOf, courseOf } from '../../../src/sim/space/motion.ts';
import type { GameConfig, StormConfig, HazardLevel } from '../../../src/config/types.ts';
import { rollTheme } from '../../../src/sim/world/theme.ts';
import { beltReach } from '../../../src/sim/asteroid/supply.ts';
import { newSight, outOfSight } from '../../../src/sim/world/framing.ts';
import { config, ships, game, byId, hold, run } from '../sim/arena.ts';
import type { Asteroid } from '../../../src/sim/world/world.ts';
import { normAngle, type Radians } from '../../../src/maths/angles.ts';
import { playerCameras } from '../sim/world/cameras.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';
import { field, watched, stepWatched, belted, showered } from '../sim/asteroid/supply.set-up.ts';
import { near } from '../../support/helpers.ts';

/** Whether a rock is out of sight of both ships on every screen shape. */
const unseen = (w: Fight, a: Asteroid) => outOfSight(w.arena, w.sight, a);

/** How many rocks are on their way out. */
const leaving = (w: Fight) => w.asteroids.filter((a) => a.leaving).length;
/** Rocks that started to leave in sight of a player this step, with the window shape that saw each go. */
function seenLeaving(w: Fight, step: () => void, cameras: ReturnType<typeof playerCameras>): string[] {
  const going = new Set(w.asteroids.filter((a) => a.leaving).map((a) => a.id));
  step();
  cameras.follow();
  return w.asteroids
    .filter((a) => a.leaving && !going.has(a.id) && cameras.seeing(a) !== undefined)
    .map(
      (a) => `rock ${a.id} at ${a.x.toFixed(0)}, ${a.y.toFixed(0)} (seen on a ${cameras.seeing(a)!.toFixed(2)} window)`,
    );
}
/** Every rock is in the ring, give or take `slack`, and going its way round. */
function assertRinged({ w, f }: ReturnType<typeof belted>, slack: number, seed: number) {
  const { width } = game.asteroids.layouts.belt!;
  assert.ok(w.asteroids.length >= 15, `seed ${seed}: only ${w.asteroids.length} rocks`);
  for (const a of w.asteroids) {
    const d = w.arena.distance(a, w.centralBody);
    assert.ok(Math.abs(d - f.radius) <= width / 2 + slack, `seed ${seed}: rock ${d} from the planet`);
    // Which way round it goes: the sign of the cross product of position and velocity.
    const turn = Math.sign(w.arena.dx(w.centralBody, a) * a.vy - w.arena.dy(w.centralBody, a) * a.vx);
    assert.equal(turn, f.turn, `seed ${seed}: a rock going the wrong way round`);
  }
}

test('an asteroid belt is a ring round the planet, its rocks all orbiting the same way', () => {
  const { radius } = game.asteroids.layouts.belt!;
  for (const seed of [1, 2, 3]) {
    const belt = belted(seed);
    assert.ok(belt.f.radius >= radius[0] && belt.f.radius <= radius[1], `seed ${seed}: belt radius ${belt.f.radius}`);
    assertRinged(belt, 0, seed);
  }
});

test('an asteroid belt stays a ring', () => {
  for (const seed of [1, 2, 3]) {
    const belt = belted(seed);
    run(belt.w, 20);
    assertRinged(belt, 120, seed); // collisions nudge a few, but the ring holds
  }
});

/** Matches with belts of every radius, with big and small hulls together, on small and big planets. */
let belts: { radius: number; w: Fight; reach: NonNullable<ReturnType<typeof beltReach>> }[] | undefined;
function everyBelt() {
  const belt = config.asteroids.layouts.belt!;
  const radii = Array.from({ length: 13 }, (_, i) => belt.radius[0] + ((belt.radius[1] - belt.radius[0]) * i) / 12);
  return (belts ??= radii
    .flatMap(
      (r) =>
        [
          [r, ['basilica_dreadnought', 'iron_swarm'], 1],
          [r, ['iron_swarm', 'dominion_wedge'], 2],
          [r, ['iron_swarm', 'iron_swarm'], 3],
        ] as const,
    )
    .map(([radius, pair, seed]) => {
      const theme = structuredClone(rollTheme(config, seed));
      theme.asteroidField = { layout: 'belt', turn: 1, radius };
      const w = new Fight(config, [...pair, ...pair].map(byId), { seed, theme });
      return { radius, w, reach: beltReach(w)! };
    }));
}

test('the belt stays well off the arena edges, so that a bump sends no rock over the seam', () => {
  const { width } = config.asteroids.layouts.belt!;
  for (const { radius, reach } of everyBelt()) {
    assert.ok(reach.outer > radius + width / 2 && reach.inner < radius - width / 2);
    assert.ok(
      reach.outer + 100 < Math.min(config.arena.width, config.arena.height) / 2,
      `a belt at ${radius} comes near the arena edge (${reach.outer})`,
    );
  }
});

test('ships start clear of the belt, and not too close to the planet', () => {
  for (const { radius, w, reach } of everyBelt()) {
    config.match.startPositions.forEach((_, i) => {
      const s = w.ships[i],
        d = w.arena.distance(w.centralBody, s);
      assert.ok(
        d - s.r > reach.outer || d + s.r < reach.inner,
        `belt at ${radius}: ship ${i} starts ${d} from the planet, in the belt's reach ${reach.inner}-${reach.outer}`,
      );
      assert.ok(d > w.centralBody.r * 3, `belt at ${radius}: ship ${i} starts ${d} from the planet, too close`);
    });
  }
});

test('ships start on the line from the planet to their configured spots', () => {
  for (const { w } of everyBelt()) {
    config.match.startPositions.forEach((p, i) => {
      const off = normAngle(w.arena.bearing(w.centralBody, w.ships[i]) - w.arena.bearing(w.centralBody, p));
      near(off, 0, 1e-9, `ship ${i} off the line`);
    });
  }
});

test('a ship starts on its configured spot when the belt leaves that clear', () => {
  for (const { w, reach } of everyBelt()) {
    const big = Math.max(...w.ships.map((x) => x.r)); // by the biggest hull's size
    config.match.startPositions.forEach((p, i) => {
      const s = w.ships[i],
        pd = Math.hypot(p.x, p.y);
      if (pd - big >= reach.outer + 100 || pd + big <= reach.inner - 100) {
        near(s.x, p.x, 1e-9, `ship ${i}`);
        near(s.y, p.y, 1e-9, `ship ${i}`);
      }
    });
  }
});

test("ships start on the same side of the belt, nearer each other through the middle than round the arena's edges", () => {
  for (const { radius, w, reach } of everyBelt()) {
    const [a, b] = w.ships;
    assert.equal(
      w.arena.distance(w.centralBody, a) < reach.inner,
      w.arena.distance(w.centralBody, b) < reach.inner,
      `belt at ${radius}: ships start on opposite sides of it`,
    );
    assert.ok(
      Math.hypot(a.x - b.x, a.y - b.y) <= w.arena.distance(a, b) + 1e-6,
      `belt at ${radius}: ships start nearer round the edges`,
    );
  }
});

/** A watched shower with its ships far apart, so that the cameras are zoomed out over both. */
function zoomedOut() {
  const w = watched(field('shower', 9, { count: [30, 30], respawn: false }));
  w.ships[0].x = -1500;
  w.ships[1].x = 300;
  w.ships[1].y = -400;
  w.sight = newSight(w.arena, w.ships, w.camera);
  return { w, cameras: playerCameras(w) };
}

test("no shower rock starts to leave on a player's screen when a ship dies and the camera swings to the other", () => {
  const { w, cameras } = zoomedOut();
  for (let i = 0; i < 20 / w.dt; i++)
    assert.deepEqual(
      seenLeaving(w, () => stepWatched(w), cameras),
      [],
      'before',
    );
  w.ships[1].alive = false;
  let left = 0;
  w.onEvent = () => {};
  for (let i = 0; i < 20 / w.dt; i++) {
    const before = leaving(w);
    // The survivor stays where it is.
    const seen = seenLeaving(w, () => hold(w, w.dt, [], w.ships[0]), cameras);
    assert.deepEqual(seen, [], `${(i * w.dt).toFixed(2)} s after the death`);
    if (leaving(w) > before) left++;
  }
  assert.ok(left > 5, `only ${left} steps had rocks leave once the camera settled on the survivor`);
});

test("in AI fights no shower rock starts to leave on any player's screen, however the ships fly, teleport or die", () => {
  const showers = {
    ...game,
    asteroids: { ...game.asteroids, layout: 'shower' as const, count: [20, 20] as [number, number] },
  };
  let left = 0;
  for (const [a, b] of [
    ['chrome_raider', 'fold_navigator'],
    ['umbral_weaver', 'teardrop_probe'],
    ['polite_disagreement', 'talon_interceptor'],
  ]) {
    const w = new Fight(showers, [byId(a), byId(b)], { seed: 3 });
    const ai = w.ships.map((s) => new AIPilot(w, s));
    const cameras = playerCameras(w);
    for (let i = 0; i < 90 / w.dt && !w.over; i++) {
      const going = leaving(w);
      assert.deepEqual(
        seenLeaving(w, () => w.step(ai.map((p) => p.update())), cameras),
        [],
        `${a} vs ${b} at ${w.time.toFixed(2)} s`,
      );
      left += Math.max(0, leaving(w) - going);
    }
  }
  assert.ok(left > 20, `only ${left} rocks left`);
});

/** Twenty seconds of a watched shower, with each new rock as it was first seen. */
let arrived: ReturnType<typeof flyShower> | undefined;
const showerArrivals = () => (arrived ??= flyShower());
function flyShower() {
  const { w, heading } = showered(6);
  const seen = new Set(w.asteroids.map((a) => a.id)),
    arrivals: { rock: Asteroid; unseen: boolean }[] = [];
  for (let i = 0; i < 20 / w.dt; i++) {
    stepWatched(w);
    for (const a of w.asteroids) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      arrivals.push({ rock: { ...a }, unseen: unseen(w, a) });
    }
  }
  assert.ok(arrivals.length > 5, `only ${arrivals.length} new rocks in 20 s`);
  return { w, heading, arrivals };
}

test('the new rocks of a meteor shower come in out of sight', () => {
  for (const { rock: a, unseen: hidden } of showerArrivals().arrivals)
    assert.ok(hidden, `arrived in sight, at ${a.x.toFixed(0)}, ${a.y.toFixed(0)}`);
});

test('a new shower rock grows in rather than popping up', () => {
  for (const { rock } of showerArrivals().arrivals) assert.ok(rock.presence < 0.1);
});

test('a meteor shower comes in at the upwind edges', () => {
  const { w, arrivals } = showerArrivals();
  for (const { rock: a } of arrivals) {
    const atSide = Math.abs(Math.abs(a.x) - w.arena.width / 2) < 10,
      atEnd = Math.abs(Math.abs(a.y) - w.arena.height / 2) < 10;
    assert.ok(atSide || atEnd, `arrived at ${a.x}, ${a.y}, not at an edge`);
    // Upwind: moving into the arena from that edge.
    if (atSide) assert.equal(Math.sign(a.vx), -Math.sign(a.x));
    else assert.equal(Math.sign(a.vy), -Math.sign(a.y));
  }
});

test("new shower rocks fly the shower's way", () => {
  const { heading, arrivals } = showerArrivals();
  for (const { rock: a } of arrivals) assert.ok(Math.cos(courseOf(a) - heading) > 0.9);
});

test('a shower rock that wrapped and went out of sight shrinks away rather than vanishing', () => {
  const { w } = showerArrivals();
  let leaving: Asteroid | undefined;
  for (let i = 0; i < 10 / w.dt && !(leaving = w.asteroids.find((a) => a.leaving)); i++) stepWatched(w);
  assert.ok(leaving, 'a rock on its way out');
  const before = leaving.presence;
  stepWatched(w);
  assert.ok(!leaving.alive || leaving.presence < before);
});

/** A shower with this storm and no pull, ships that only watch, and ten rocks to begin with. */
function stormy(
  storm: StormConfig | undefined,
  { asteroids = {}, seed = 3 }: { asteroids?: Partial<GameConfig['asteroids']>; seed?: number } = {},
) {
  const base = {
    ...game,
    powerUps: { ...game.powerUps, enabled: false },
    physics: { ...game.physics, gravitationalConstant: 0 },
    asteroids: { ...game.asteroids, count: [10, 10] as [number, number], ...asteroids },
  };
  const w = new Fight(base, [ships[0], ships[1]], {
    seed,
    theme: battleTheme(base, 'normal', seed, storm ? { storm } : { shower: true }),
  });
  /** The rocks that fly in within so many seconds, as they came. */
  const came = (seconds: number) => {
    const had = new Set(w.asteroids.map((a) => a.id)),
      seen = new Map<number, Asteroid>();
    for (let i = 0; i < seconds / w.dt; i++) {
      for (const s of w.ships) s.crew = s.cfg.crew;
      w.step([]);
      for (const a of w.asteroids)
        if (a.presence < 1 && !a.leaving && !had.has(a.id) && !seen.has(a.id)) seen.set(a.id, { ...a });
    }
    return [...seen.values()];
  };
  return { w, came };
}
const STORM: StormConfig = { seconds: 20, asteroids: 4, speed: 2, boulders: { share: 0.5, radius: [50, 75] } };

/** A storm flown until it is at its worst: the rocks that came early and late in it, and how many there were half way and at the end. */
let storm: ReturnType<typeof flyStorm> | undefined;
const stormFlown = () => (storm ??= flyStorm());
function flyStorm() {
  const { w, came } = stormy(STORM);
  const early = came(8);
  came(2);
  const halfWay = w.asteroids.length;
  came(14);
  const late = came(12);
  return { early, halfWay, late, whole: w.asteroids.filter((a) => !a.leaving).length };
}
const boulderShare = (all: Asteroid[]) => all.filter((a) => a.r > game.asteroids.maxRadius).length / all.length;
const [slowest, fastest] = game.asteroids.layouts.shower!.speed;

test('a storm is a shower, whether or not it says so', () =>
  assert.equal(stormy(STORM).w.theme.asteroidField.layout, 'shower'));

test('a storm starts like any other shower', () =>
  assert.deepEqual(stormy(STORM).w.asteroids, stormy(undefined).w.asteroids));

test('a storm is not at full speed at once', () => {
  const { early } = stormFlown();
  assert.ok(early.length > 5 && early.every((a) => speedOf(a) <= fastest * 1.41));
});

test('a storm has more rocks by half way', () => {
  const { halfWay } = stormFlown();
  assert.ok(halfWay >= 20 && halfWay <= 32, `${halfWay} rocks`);
});

test('a storm at its worst has four times as many rocks, and pieces', () => {
  const { whole } = stormFlown();
  assert.ok(whole >= 34 && whole <= 60, `${whole}`);
});

test('a storm at its worst has rocks twice as fast', () => {
  const { late } = stormFlown(),
    speeds = late.map(speedOf);
  assert.ok(late.length > 10 && speeds.every((v) => v >= slowest * 2 - 0.01 && v <= fastest * 2 + 0.01));
});

test('a storm brings more boulders the longer it has gone on', () => {
  const { early, late } = stormFlown();
  assert.ok(
    late.length > 10 && boulderShare(early) < boulderShare(late) * 0.7,
    `${boulderShare(early)}, then ${boulderShare(late)}`,
  );
  assert.ok(boulderShare(late) > 0.2 && boulderShare(late) < 0.8);
});

test("a storm's boulders are of the size it gives, and its other rocks of the usual size", () => {
  const { minRadius, maxRadius } = game.asteroids;
  const { late } = stormFlown();
  assert.ok(late.length > 10 && late.every((a) => (a.r >= minRadius && a.r <= maxRadius) || (a.r >= 50 && a.r <= 75)));
});

test('without a storm a shower gets no faster and has no boulders', () => {
  const plain = stormy(undefined);
  plain.came(24);
  assert.ok(plain.came(12).every((a) => a.r <= game.asteroids.maxRadius && speedOf(a) <= fastest + 0.01));
});

/** The rocks of a storm at its worst, in times the usual ones, with so much else that brings more of them. */
function rocksAtWorst(hazards: HazardLevel, asteroids: number) {
  const t = battleTheme(game, hazards, 3, { asteroids, storm: STORM })!;
  return t.asteroidCount * t.storm!.asteroids;
}

test('a storm has as many rocks at its worst whatever else brings more of them', () => {
  const usual = rocksAtWorst('normal', 1);
  for (const [hazards, times] of [
    ['normal', 2],
    ['high', 1],
    ['high', 2],
  ] as const)
    near(rocksAtWorst(hazards, times) / usual, 1, 0.1, `${hazards}, ${times} times: the rocks, as a share`);
});

test('a storm never has fewer rocks at its worst than it began with', () => {
  assert.equal(battleTheme(game, 'high', 3, { asteroids: 5, storm: STORM })!.storm!.asteroids, 1);
});

test('a storm never has more rocks than the game takes', () => {
  const { w } = stormy({ ...STORM, asteroids: 100, seconds: 0.001 });
  run(w, 0.05);
  assert.ok(w.asteroids.length + w.asteroidRespawnTimers.length <= 500);
});

test('in a storm rocks that flew through are replaced at once', () => {
  const { w, came } = stormy(STORM, { asteroids: { respawnDelay: 1e6 } }),
    [s, t] = w.ships;
  Object.assign(t, { x: s.x + 200, y: s.y, vx: s.vx, vy: s.vy }); // (side by side, they see only part of the arena)
  assert.ok(came(60).length > 3, 'though those that the storm adds are not due yet');
});

test('in a storm rocks that are due never wait for others', () => {
  const { w } = stormy({ ...STORM, seconds: 1 });
  let late = 0;
  for (let i = 0; i < 6 / w.dt; i++) {
    w.step([]);
    late = Math.min(late, ...w.asteroidRespawnTimers);
  }
  assert.equal(late, 0);
});

/** Lines ships like the first one up all along the edge that the rocks come in at: they are seen there, and hardly fit in between. */
function lineTheUpwindEdge(w: Fight) {
  const [s] = w.ships,
    { heading } = w.theme.asteroidField as { heading: Radians };
  const edge = [0.2, 0.4, 0.6, 0.8].map((at) => w.arena.entryPoint(Math.cos(heading), Math.sin(heading), 0.5, at));
  w.ships = edge.map((p, i) => ({ ...s, id: 1000 + i, ...p }));
}

/** The least room that any of so many new rocks leaves a ship, for all the way it flies while it grows. */
function leastRoom(w: Fight, rocks: number) {
  let least = Infinity;
  for (let i = 0; i < rocks; i++) {
    w.asteroids = [];
    const a = w.spawnAsteroid(),
      room = Math.min(...w.ships.map((o) => w.arena.distance(o, a) - o.r - a.r - speedOf(a) * 0.4));
    least = Math.min(least, room);
  }
  return least;
}

test('a fast boulder that comes in where a player sees it keeps clear of their ship until it is whole', () => {
  const { w } = stormy({ seconds: 0.001, asteroids: 1, speed: 2.2, boulders: { share: 1, radius: [75, 75] } });
  w.time = 1;
  lineTheUpwindEdge(w);
  const room = leastRoom(w, 300);
  assert.ok(room > 0, `${room} to spare`);
});
