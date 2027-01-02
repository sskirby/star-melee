// What the camera shows, which the simulation also uses to tell what is out of sight (src/sim/world/framing.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { Arena } from '../../../../src/sim/space/arena.ts';
import {
  follow,
  followSight,
  followWorld,
  followedBy,
  newSight,
  outOfSight,
  OwnView,
  screenSpots,
  wayOut,
  type View,
} from '../../../../src/sim/world/framing.ts';
import type { Elapsed } from '../../../../src/sim/world/framing.ts';
import { config, destroy, ships, weightless } from '../arena.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { CameraConfig } from '../../../../src/config/types.ts';
import { makeRng } from '../../../../src/maths/util.ts';
import { edgeMiddles, playerCameras } from './cameras.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

/** An arena of the size the game has. */
const gameArena = () => new Arena(config.arena.width, config.arena.height);

/** A ship as far as a camera cares: where it is, how big, and that it lives. */
const shipAt = (id: number, x: number, y: number, r = 30) => ({ id, x, y, r, alive: true });

/** A fight of as many ships as there are places, each at its own (at rest unless that says how it flies), with the sight that the simulation has of them. */
function fight(places: readonly (Point & { vx?: number; vy?: number })[]): Fight {
  const w = new Fight(weightless, ships.slice(0, places.length), { seed: 1 });
  w.ships.forEach((s, i) => Object.assign(s, { vx: 0, vy: 0 }, places[i]));
  w.sight = newSight(w.arena, w.ships, w.camera);
  return w;
}

/** Plays on, `follow` after every step as the screen does, and then `check` with how long it has been. */
function playOn(w: Fight, seconds: number, follow: () => void, check: (gone: number) => void = () => {}) {
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([]);
    follow();
    check(i * w.dt);
  }
}

/** Where this shows on an 800 x 200 window that looks at 400 of an arena's height near its right edge: half a pixel a unit. */
const spotsOf = (thing: Point & { r: number }) =>
  screenSpots(new Arena(1600, 1000), { x: 700, y: 0, h: 400 }, 800, 200, [thing]);

test("screen spots show things on the window with the arena's y up the screen", () => {
  assert.deepEqual(spotsOf({ x: 700, y: 100, r: 20 }), [{ x: 400, y: 50, r: 10 }]);
});

test('what is just past a wrapped edge of the arena has its screen spot across the edge, on the near side', () => {
  assert.deepEqual(spotsOf({ x: -750, y: 0, r: 20 }), [{ x: 475, y: 100, r: 10 }]);
});

test('what is out of sight above the window has no screen spot', () => {
  assert.deepEqual(spotsOf({ x: 700, y: 230, r: 20 }), []);
});

test('what only reaches into the window with its edge has a screen spot', () => {
  assert.equal(spotsOf({ x: 700, y: 210, r: 20 }).length, 1);
});

test('a view as wide as the arena shows a thing at its edge at both sides of the screen', () => {
  const wide = { x: 0, y: 0, h: 500 };
  const both = screenSpots(new Arena(1600, 1000), wide, 1600, 500, [{ x: 790, y: 0, r: 20 }])
    .map((s) => s.x)
    .sort((a, b) => a - b);
  assert.deepEqual(both, [-10, 1590]);
});

test('the way to what is out of view is the short way round the arena, down the screen', () => {
  const arena = new Arena(4800, 2700),
    view = { x: 2000, y: 0, h: 800 };
  const way = (x: number, y: number) => {
    const w = wayOut(arena, view, 1600, 800, { x, y, r: 20 });
    return w && [w.x, w.y + 0];
  };
  assert.equal(way(2700, 300), null, 'in view');
  assert.deepEqual(way(-1600, 0), [1200, 0], 'across the edge of the arena: it is nearer that way');
  assert.deepEqual(way(600, 0), [-1400, 0]);
  assert.deepEqual(way(2000, 900), [0, -900]);
});

/** One ship just destroyed at `wreck`, the other at `from` flying off at `vx`, `vy`, and the players' cameras on them. */
function kill(wreck: Point, from: Point, vx: number, vy: number) {
  const w = fight([{ ...from, vx, vy }, wreck]);
  const [winner, loser] = w.ships;
  const cameras = playerCameras(w);
  destroy(w, loser);
  /** Play on until the result, checking after every step. */
  const untilResult = (check: (when: string) => void) => {
    for (let i = 0; i < 10 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      if (w.over) return;
      check(`${w.time.toFixed(2)} s after the death`);
    }
    assert.fail('no result');
  };
  return { w, winner, loser, cameras, untilResult };
}

test('the place a ship died stays on screen until the result, and so does the survivor', () => {
  // Along the arena, and up it from one side of the wreck to the other, where the short way between them flips.
  for (const [from, vx, vy] of [
    [{ x: -1000, y: 1000 }, -400, 0],
    [{ x: -1000, y: -200 }, 0, -300],
  ] as const) {
    const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, from, vx, vy);
    untilResult((when) => {
      assert.deepEqual(
        cameras.missing(loser).filter((a) => a < 3),
        [],
        `the wreck, ${when}`,
      ); // (a 32:9 window is too low to hold the second)
      assert.deepEqual(cameras.missing(winner), [], `the survivor, ${when}`);
      assert.ok(!outOfSight(w.arena, w.sight, loser), `the simulation follows the same cameras, ${when}`);
    });
  }
});

test('once the result shows, the camera closes in on the survivor', () => {
  const { w, winner, loser, cameras, untilResult } = kill({ x: -1000, y: 1000 }, { x: -1000, y: 1000 }, -400, 0);
  untilResult(() => {});
  playOn(w, 2, cameras.follow);
  assert.deepEqual(cameras.missing(winner), []);
  assert.ok(cameras.missing(loser).length === 5 && outOfSight(w.arena, w.sight, loser), 'the wreck is out of view');
});

test("where a window can't hold a wreck and the survivor, the survivor stays on screen", () => {
  // Too far apart for a 3:4 window, then for a 32:9 one.
  for (const from of [
    { x: 1200, y: 500 },
    { x: -1000, y: -750 },
  ]) {
    const { winner, cameras, untilResult } = kill({ x: -1000, y: 500 }, from, 0, 0);
    let steps = 0;
    untilResult((when) => {
      if (steps++ > 60) assert.deepEqual(cameras.missing(winner), [], when);
    }); // (the camera has a second to reach it: no window showed it while both lived)
  }
});

/** Where a survivor may be when the other ship dies at the middle, and how it flies. */
const FLYING_OFF = [
  [{ x: 0, y: 1200 }, 0, 300],
  [{ x: 0, y: 1200 }, 0, 420],
  [{ x: 0, y: 1340 }, 0, 500],
  [{ x: 0, y: 1200 }, 0, 550],
  [{ x: 2300, y: 0 }, 500, 0],
] as const;

test('a survivor flying far from a wreck stays on screen', () => {
  for (const [from, vx, vy] of FLYING_OFF) {
    const { winner, cameras, untilResult } = kill({ x: 0, y: 0 }, from, vx, vy);
    let steps = 0;
    untilResult((when) => {
      if (steps++ > 60)
        assert.deepEqual(cameras.missing(winner), [], `the survivor from ${from.x}, ${from.y}, ${when}`);
    });
  }
});

test('round a survivor flying far from a wreck, no window shows anything the simulation takes to be out of sight', () => {
  for (const [from, vx, vy] of FLYING_OFF) {
    const { w, cameras, untilResult } = kill({ x: 0, y: 0 }, from, vx, vy);
    const nothingBeyond = (when: string) =>
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${when}`);
    untilResult(nothingBeyond);
    playOn(w, 2, cameras.follow, (gone) => nothingBeyond(`${gone.toFixed(2)} s after the result`));
  }
});

/** A ship that has died at the middle `flown` steps into the other's flight, before the screen showed that step. */
function killedInFlight(other: Point & { vx: number; vy: number }, flown: number) {
  const w = fight([other, { x: 0, y: 0 }]);
  const cameras = playerCameras(w);
  for (let i = 1; i < flown; i++) {
    w.step([]);
    cameras.follow();
  }
  w.step([]);
  destroy(w, w.ships[1]);
  cameras.follow();
  return { w, cameras };
}

test('a ship dying just as the short way between the two flips: every camera still swings the same way round', () => {
  // The short way flips in the last step before the death, or in the one before.
  for (const [x, y, vx, vy] of [
    [0, 1347, 0, 300],
    [2397, 0, 300, 0],
  ])
    for (const flown of [2, 3]) {
      const { w, cameras } = killedInFlight({ x, y, vx, vy }, flown);
      playOn(w, 4, cameras.follow, (gone) =>
        assert.deepEqual(
          cameras.beyondSight(),
          [],
          `from ${x}, ${y}, killed after ${flown} steps, ${gone.toFixed(2)} s on`,
        ),
      );
    }
});

/** Ships that fly apart until the other way round is shorter: across the arena, then up it. */
const FLYING_APART = [
  { x: 2250, y: 0, vx: 300, vy: 0 },
  { x: 0, y: 1250, vx: 0, vy: 300 },
];

/**
 * A ship at the middle and one flying apart from it, which stops after a second, followed for 12 s: the height of a 16:9
 * view at the start and after every step, for how long a ship was off that screen, and the windows that ever showed past
 * the simulation's sight.
 */
function flyApart(other: (typeof FLYING_APART)[number]) {
  const w = fight([{ x: 0, y: 0 }, other]),
    cameras = playerCameras(w),
    height = () => cameras.heightOn(16 / 9);
  const heights = [height()],
    beyond: number[] = [];
  let lost = 0;
  for (let i = 0; i < 12 / w.dt; i++) {
    if (i * w.dt > 1) Object.assign(w.ships[1], { vx: 0, vy: 0 });
    w.step([]);
    cameras.follow();
    heights.push(height());
    if (w.ships.some((s) => cameras.missing(s).includes(16 / 9))) lost += w.dt;
    beyond.push(...cameras.beyondSight());
  }
  return { start: heights[0], heights, lost, beyond };
}

test('when the short way between the ships flips, the camera zooms out to hold both', () => {
  for (const other of FLYING_APART) {
    const { start, heights, lost, beyond } = flyApart(other);
    const tallest = Math.max(...heights.slice(1));
    assert.ok(tallest > start * 1.2, `zoomed out from ${start} to ${tallest}`);
    assert.ok(lost < 0.3, `a ship was off screen for ${lost.toFixed(2)} s`);
    assert.deepEqual(beyond, []);
  }
});

test('when the short way between the ships flips, the camera zooms without a jump', () => {
  for (const other of FLYING_APART) {
    const { heights } = flyApart(other);
    assert.ok(
      heights.slice(1).every((h, i) => h < heights[i] * 1.02),
      'no jump',
    );
  }
});

test('after the short way between the ships has flipped, the camera settles', () => {
  for (const other of FLYING_APART) {
    const { start, heights } = flyApart(other);
    assert.ok(heights.at(-1)! < start * 1.02, `settled at ${heights.at(-1)}, from ${start}`);
  }
});

/** A camera for each shape of window, from a narrow one to a wide one, each on the pair. */
function windowsOn(arena: Arena, pair: ReturnType<typeof shipAt>[], cam: typeof config.render.camera) {
  return [3 / 4, 4 / 3, 16 / 9, 21 / 9, 2.8, 32 / 9].map((aspect) => {
    const view = { x: 0, y: 0, h: 0 };
    follow(view, arena, pair, cam, aspect, 'at once');
    return { aspect, view };
  });
}

/**
 * Ships thrown about the arena, one of them teleporting after half a second, and a window of every shape that draws every
 * `every`th step of 120 a second: checks that the middle of no edge of it is where something of radius `r` is out of sight.
 */
function teleportAbout(every: number, r: number) {
  const { width, height } = config.arena,
    arena = gameArena(),
    cam = config.render.camera,
    rng = makeRng(5);
  const somewhere = () => ({ x: (rng() - 0.5) * width, y: (rng() - 0.5) * height });
  for (let n = 0; n < 60; n++) {
    const pair = [0, 1].map((id) => ({
      ...shipAt(id, 0, 0),
      ...somewhere(),
      vx: (rng() - 0.5) * 900,
      vy: (rng() - 0.5) * 900,
    }));
    const sight = newSight(arena, pair, cam);
    const views = windowsOn(arena, pair, cam);
    for (let i = 1; i <= 3 * 120; i++) {
      for (const s of pair) arena.place(s, s.x + s.vx / 120, s.y + s.vy / 120);
      if (i === 60) Object.assign(pair[0], somewhere());
      followSight(sight, arena, pair, cam, 1 / 120);
      if (i % every) continue;
      for (const { aspect, view } of views) {
        follow(view, arena, pair, cam, aspect, every / 120);
        const when = `teleport ${n}, step ${i}, a ${aspect.toFixed(2)} window drawn every ${every}`;
        for (const edge of edgeMiddles(view, aspect)) assert.ok(!outOfSight(arena, sight, { ...edge, r }), when);
      }
    }
  }
}

test("whatever a ship teleports to, no window sees past the simulation's two", () => teleportAbout(1, -249));

// (A slow screen has the slack of 250.)
test("whatever a ship teleports to, a window drawn at 30 frames a second hardly sees past the simulation's two", () =>
  teleportAbout(4, 0));

test('when one of four is lost, the camera keeps all of the others in view', () => {
  const w = fight([
      { x: -1488, y: -1090 },
      { x: 2201, y: 874 },
      { x: -1042, y: 805 },
      { x: 702, y: 256 },
    ]),
    view = { x: 0, y: 0, h: 0 },
    aspect = 2.17;
  followWorld(view, w, w.camera, aspect, 'at once');
  const outOfView = () =>
    w.ships.filter((s) => s.alive && !screenSpots(w.arena, view, 1085, 500, [s]).length).map((s) => s.player);
  assert.deepEqual(outOfView(), []);
  destroy(w, w.ships[0]);
  playOn(
    w,
    1.4,
    () => followWorld(view, w, w.camera, aspect, w.dt),
    () => assert.deepEqual(outOfView(), [], `${w.time.toFixed(2)} s after`),
  );
});

/** Ships along a line: `look` has the camera follow these, and returns the way it takes to each from the first. */
function ways() {
  const arena = new Arena(4800, 2700),
    cam = config.render.camera,
    view: View = { x: 0, y: 0, h: 0 };
  const at = (id: number, x: number, alive = true) => ({ id, x, y: 0, r: 30, alive });
  const look = (...things: ReturnType<typeof at>[]) => {
    follow(view, arena, things, cam, 2, 1 / 60);
    return view.ways!.map((w) => Math.round(w.x));
  };
  return { at, look };
}
/** Three ships, of which the second is then lost, while the third flies on past half the arena's width. */
function pastAWreck() {
  const { at, look } = ways();
  assert.deepEqual(look(at(1, 0), at(2, 500), at(3, 2300)), [0, 500, 2300]);
  const after = look(at(1, 0), at(2, 500, false), at(3, -2400));
  return { at, look, after };
}
/** A wreck is in view when a gate comes, and then another wreck, and another gate. */
function gatesBesideWrecks() {
  const { at, look } = ways();
  const first = look(at(1, 0), at(2, 1900), at(3, -2300), at(4, 2300));
  const then = look(at(1, 0), at(2, 1900), at(3, -2300), at(4, 2300, false), at(5, -1800));
  return { at, look, first, then };
}

test("with a wreck in view, the way to a ship that flies on past half the arena's width stays the one it was", () => {
  assert.deepEqual(pastAWreck().after, [0, 500, 2400]);
});

test("the ways to the ships stay the ones they were when a gate takes a wreck's place", () => {
  const { at, look } = pastAWreck();
  assert.deepEqual(look(at(1, 0), at(3, -2300), at(4, -2200), at(5, 0, false)), [0, 2500, 2600, 0]);
});

test('a gate that comes while there is a wreck is put beside the others, though it is nearer the first ship the other way', () => {
  const { first, then } = gatesBesideWrecks();
  assert.deepEqual(first, [0, 1900, 2500, 2300]);
  assert.deepEqual(then, [0, 1900, 2500, 2300, 3000]);
});

test('from another first ship the ways are other ways altogether', () => {
  const { at, look } = gatesBesideWrecks();
  assert.deepEqual(look(at(4, -2200), at(3, -2300), at(5, 0, false)), [0, -100, 2200]);
});

/** Lets the view follow these on a 16:9 window for five seconds. */
function settle(view: View, things: ReturnType<typeof shipAt>[], cam: CameraConfig) {
  for (let i = 0; i < 5 * 60; i++) follow(view, gameArena(), things, cam, 16 / 9, 1 / 60);
}
/** Two ships, one straight above the other. */
const oneAboveAnother = () => [0, 1].map((i) => shipAt(i, 0, i * 900));

test('the camera keeps whatever margin it is set to round still ships', () => {
  const pair = oneAboveAnother();
  for (const margin of [0, 100, 200]) {
    const cam = { ...config.render.camera, margin },
      view = { x: 0, y: 0, h: 0 };
    follow(view, gameArena(), pair, cam, 16 / 9, 'at once');
    settle(view, pair, cam);
    assert.ok(Math.abs(view.h - (960 + 2 * margin)) < 1e-6, `margin ${margin}: ${view.h}`);
  }
});

test('with a follow speed of 0 the camera does not zoom at all', () => {
  const pair = oneAboveAnother(),
    fixed = { ...config.render.camera, followSpeed: 0 },
    view = { x: 0, y: 0, h: 0 };
  follow(view, gameArena(), pair, fixed, 16 / 9, 'at once');
  const { h } = view;
  pair[1].x = 2000;
  settle(view, pair, fixed);
  assert.equal(view.h, h);
});

/** Four ships at rest at these places, with all that a player's camera is made from. */
function crowd(places: Point[], aspect = 16 / 9) {
  const w = fight(places);
  const all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView();
  let seat = 0;
  /** Let the cameras follow for a frame. */
  const look = (dt: Elapsed = w.dt) => {
    followSight(w.sight, w.arena, w.ships, w.camera, dt);
    followWorld(all, w, w.camera, aspect, dt);
    own.update({ all, own: followedBy(w, shipNumber(seat)) }, w.arena, w.camera, aspect, dt);
  };
  look('at once');
  /** How far this ship is out of the player's view (below 0: in it). */
  const out = (s: Point) =>
    Math.max(Math.abs(w.arena.dx(own, s)) - (own.h * aspect) / 2, Math.abs(w.arena.dy(own, s)) - own.h / 2);
  return {
    w,
    all,
    own,
    look,
    out,
    watch: (i: number) => {
      seat = i;
    },
  };
}

type Crowd = ReturnType<typeof crowd>;

/** Follows for some seconds, `move` before every frame and `check` after it: the furthest the player's view moved in one. */
function followFrames(
  { w, own, look }: Crowd,
  seconds: number,
  move: () => void = () => {},
  check: (gone: number) => void = () => {},
): number {
  let most = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    move();
    const was = { x: own.x, y: own.y };
    look();
    most = Math.max(most, w.arena.distance(was, own));
    check(i * w.dt);
  }
  return most;
}

test("three ships that are nearest one another across the arena's edge are framed there, not from the first one out", () => {
  // The short way from the first goes 1,900 right to one and 1,900 left to the other, which are 1,000 apart across the edge.
  const { all } = crowd([
    { x: 0, y: 0 },
    { x: 1900, y: 0 },
    { x: -1900, y: 0 },
  ]);
  assert.ok(all.h < 1900, `${all.h} high`);
  assert.ok(Math.abs(all.x) > 1300, 'the middle of the two shorter gaps');
});

test('with everyone near, a player in a crowd sees them all', () => {
  const near = crowd([
    { x: 0, y: 0 },
    { x: 900, y: 0 },
    { x: 0, y: 600 },
    { x: 900, y: 600 },
  ]);
  assert.deepEqual([near.own.x, near.own.y, near.own.h], [near.all.x, near.all.y, near.all.h]);
});

/** A crowd too far apart for one player's view to hold. */
const farApart = () =>
  crowd([
    { x: -200, y: -850 },
    { x: 100, y: 50 },
    { x: 0, y: -700 },
    { x: 200, y: 850 },
  ]);

for (const i of [0, 3])
  test(`with the crowd far apart, the player of ship ${i + 1} sees no more than the limit, where their own ship is`, () => {
    const { w, all, own, look, out, watch } = farApart(),
      { maxViewHeight, margin } = w.camera;
    assert.ok(all.h > maxViewHeight + 100);
    watch(i);
    look('at once');
    assert.equal(own.h, maxViewHeight);
    assert.ok(out(w.ships[i]) <= -margin, 'their own is in view');
    assert.ok(out(w.ships[3 - i]) > 0, 'the one furthest off is not');
  });

test("a window of no size leaves a player's view as it was", () => {
  const { w, all, own, look, watch } = farApart();
  watch(3);
  look('at once');
  const before = { x: own.x, y: own.y, h: own.h };
  own.update({ all, own: w.ships[0] }, w.arena, w.camera, NaN, w.dt);
  assert.deepEqual({ x: own.x, y: own.y, h: own.h }, before);
});

test('someone who only watches a crowd, or whose ships are all lost, sees all that the view of everyone does', () => {
  const { all, own, look, watch } = farApart();
  watch(-1);
  look('at once');
  assert.equal(own.h, all.h);
});

/** A player in a crowd has lost their ship. `watch` follows for some seconds, `most` being the furthest the view moved in a step. */
function lostInCrowd() {
  const player = crowd([
      { x: -1000, y: -1000 },
      { x: 1000, y: 200 },
      { x: 0, y: -900 },
      { x: 1000, y: 1000 },
    ]),
    { w, own, look } = player;
  const moved = { most: 0 };
  const watch = (seconds: number) => {
    for (let i = 0; i < seconds / w.dt; i++) {
      const was = { x: own.x, y: own.y, h: own.h };
      look();
      moved.most = Math.max(moved.most, w.arena.distance(was, own), Math.abs(own.h - was.h));
    }
  };
  const [lost] = w.ships;
  Object.assign(lost, { alive: false, crew: 0, lostFor: 0.1 });
  return { ...player, lost, watch, moved };
}
/** Some seconds on, the wreck has been looked at for long enough. */
function lostAWhileAgo() {
  const player = lostInCrowd();
  player.watch(1);
  player.lost.lostFor = 2;
  player.watch(3);
  return player;
}
/** The gate of their next ship has opened. */
function nextGateOpen() {
  const player = lostAWhileAgo(),
    gate = { id: 99, kind: 'gate', player: shipNumber(0), x: 1000, y: -1000, r: 60, t: 1.5 } as const;
  player.w.gates.push(gate);
  player.watch(2);
  return { ...player, gate };
}

test('a player in a crowd whose own ship is lost keeps its wreck in view', () => {
  const { watch, out, lost } = lostInCrowd();
  watch(1);
  assert.ok(out(lost) < 0);
});

test('a while after losing their ship, a player in a crowd sees everyone', () => {
  const { own, all } = lostAWhileAgo();
  assert.ok(Math.abs(own.h - all.h) < 5, `${own.h} of ${all.h}`);
});

test('once the gate of their next ship opens, a player in a crowd has it in view, and the view stays with it', () => {
  const { w, out, gate } = nextGateOpen();
  assert.ok(out(gate) < 0);
  assert.equal(followedBy(w, shipNumber(0))?.id, 99);
  assert.equal(followedBy(w, shipNumber(1))?.id, w.ships[1].id, "another player's view stays with their ship");
});

test("a player's view in a crowd never jumps on the way from their wreck to their next ship's gate", () => {
  const { moved } = nextGateOpen();
  assert.ok(moved.most < 60, `at most ${moved.most} in a step`);
});

/** Four ships round a player's own, which is at the bottom. */
const ringed = () =>
  crowd([
    { x: 0, y: -900 },
    { x: -700, y: 900 },
    { x: 0, y: 500 },
    { x: 700, y: 900 },
  ]);

/** The player's ship has teleported, and their view has had two seconds to go after it, moving at most `most` in a frame. */
function teleported() {
  const player = ringed();
  player.w.ships[0].x = 1600;
  return { ...player, most: followFrames(player, 2) };
}

test("a player's view in a crowd goes smoothly after a ship that teleports", () => {
  const { most } = teleported();
  assert.ok(most < 60, `${most} in a step after a teleport`);
});

test("a player's view in a crowd goes smoothly after a ship that flies round behind the middle of the others", () => {
  const player = teleported(),
    { w, out } = player,
    [s] = w.ships;
  // Round the arena, both ways at once.
  const most = followFrames(
    player,
    12,
    () => {
      s.x = w.arena.shortX(s.x + 450 * w.dt);
      s.y = w.arena.shortY(s.y - 300 * w.dt);
    },
    (gone) => assert.ok(out(s) < 0, `in view, after ${gone.toFixed(1)} s`),
  );
  assert.ok(most < 90, `${most} in a step on its way round`);
});

test("a player's view keeps up with a fast ship on a screen that draws five frames a second", () => {
  const { w, look, out } = ringed(),
    [s] = w.ships;
  for (let i = 0; i < 40; i++) {
    w.arena.shift(s, 800 * 0.2, 0);
    look(0.2);
    assert.ok(out(s) < 0, `in view, after ${(i * 0.2).toFixed(1)} s`);
  }
});

/** Whether this is out of sight in a crowd with these ships, of which a player's view holds 200 all round, while the view of everyone is still small and at the middle. */
const outOfCrowdSight = (x: number, y: number, ships: ReturnType<typeof shipAt>[]) => {
  const sight = { wide: { x: 0, y: 0, h: 300 }, square: { x: 0, y: 0, h: 600 } };
  return outOfSight(new Arena(4800, 2700), sight, { x, y, r: 20 }, ships, 200);
};

test('in a crowd with no ship to watch, what the view of everyone has not caught up with is out of sight', () => {
  assert.ok(outOfCrowdSight(2300, 1200, []));
});

test('in a crowd nothing near a ship that the view of everyone has not caught up with counts as out of sight', () => {
  const ship = shipAt(1, 2300, 1200);
  for (const [x, y] of [
    [2300, 1200],
    [-2300, 1200],
    [2300, -1300],
    [1500, 700],
  ])
    assert.ok(!outOfCrowdSight(x, y, [ship]), `${x}, ${y}`);
});

test('in a crowd what is beyond the room round a ship is out of sight, to the side of it and up and down', () => {
  assert.ok(outOfCrowdSight(-1200, 0, [shipAt(1, 2300, 1200)]), 'beyond');
  const near = [shipAt(1, 0, 200)];
  assert.ok(outOfCrowdSight(0, -1150, near) && outOfCrowdSight(0, 1345, near), 'beyond it, up and down');
});

test('in a crowd what a view can still pass on its way round to a ship is in sight', () => {
  assert.ok(!outOfCrowdSight(0, 1100, [shipAt(1, 0, 200)]));
});

/** How far the first ship slides over a 16:9 screen in any one second of this, as a share of its height, and how far the view zooms. */
function calmness(places: Point[], move: (ships: Fight['ships'], w: Fight) => void, seconds = 6) {
  const { w, all, own, look } = crowd(places),
    view = places.length > 2 ? own : all,
    [me] = w.ships,
    seen: (Point & { h: number })[] = [];
  let slide = 0,
    zoom = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    move(w.ships, w);
    look();
    seen.push({ x: w.arena.dx(view, me) / view.h, y: w.arena.dy(view, me) / view.h, h: view.h });
    const now = seen.at(-1)!,
      before = seen.at(-1 - Math.round(1 / w.dt)) ?? seen[0];
    slide = Math.max(slide, Math.hypot(now.x - before.x, now.y - before.y));
    zoom = Math.max(zoom, now.h / before.h, before.h / now.h);
    assert.ok(
      Math.abs(now.x) < 16 / 9 / 2 && Math.abs(now.y) < 1 / 2,
      `the player's own ship is in view after ${(i * w.dt).toFixed(1)} s`,
    );
  }
  return { slide, zoom };
}

/** Sets the ship flying to the right this fast, for one step. */
function flyOn(w: Fight, s: Fight['ships'][number], vx: number) {
  s.vx = vx;
  s.x = w.arena.shortX(s.x + vx * w.dt);
}

test("in a crowd a player's ship never darts across the screen when the others are suddenly on its other side", () => {
  // They are all to its right, and then all to its left.
  const { slide, zoom } = calmness(
    [
      { x: 0, y: 0 },
      { x: 1500, y: 300 },
      { x: 1700, y: -300 },
      { x: 1900, y: 0 },
    ],
    ([, ...others]) => {
      for (const s of others) s.x = -Math.abs(s.x);
    },
  );
  assert.ok(slide < 0.45, `${slide.toFixed(2)} of the screen's height in a second`);
  assert.ok(zoom < 1.3, `zoomed ${zoom.toFixed(2)} times in a second`);
});

test("in a duel a player's ship never darts across the screen when the enemy is suddenly on its other side", () => {
  // The enemy flies on until the way round the back of the arena is the shorter one.
  const { slide } = calmness(
    [
      { x: 0, y: 0 },
      { x: 2300, y: 0 },
    ],
    ([, enemy], w) => flyOn(w, enemy, 200),
  );
  assert.ok(slide < 0.45, `${slide.toFixed(2)} in a duel`);
});

test('the camera keeps up with ships that fly along together, however fast', () => {
  const player = crowd([
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 0, y: 500 },
    ]),
    { w, own } = player,
    [me] = w.ships,
    { h } = own,
    ahead: number[] = [];
  followFrames(
    player,
    5,
    () => {
      for (const s of w.ships) flyOn(w, s, 1200);
    },
    () => ahead.push(w.arena.dx(own, me)),
  );
  assert.ok(Math.max(...ahead) < 150, `at most ${Math.max(...ahead)} ahead of the middle`);
  assert.ok(Math.abs(ahead.at(-1)! - ahead.at(-1 - 2 / w.dt)!) < 5, 'it holds still on the screen');
  assert.ok(Math.abs(own.h - h) < 1, 'without zooming');
});

test('the camera holds still on ships that stand still, whatever speed they had, as behind the choice of an upgrade', () => {
  const w = new Fight(weightless, [ships[0], ships[1]], { seed: 1 }),
    view: View = { x: 0, y: 0, h: 0 };
  for (const s of w.ships) Object.assign(s, { vx: 900, vy: 0 });
  followWorld(view, w, w.camera, 16 / 9, 'at once');
  const { x, y, h } = view;
  for (let i = 0; i < 5 * 60; i++) followWorld(view, w, w.camera, 16 / 9, 1 / 60);
  assert.ok(
    w.arena.distance(view, { x, y }) < 1 && Math.abs(view.h - h) < 1,
    `from ${x}, ${y} to ${view.x}, ${view.y}`,
  );
});

test('whoever watches a crowd sees all of the view of everyone, as fast as it zooms out for ships flying apart', () => {
  const player = crowd([
      { x: -100, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ]),
    { w, all, own, look, watch } = player;
  watch(-1);
  look('at once');
  followFrames(
    player,
    3,
    () => {
      w.arena.shift(w.ships[0], -700 * w.dt, 0);
      w.arena.shift(w.ships[1], 700 * w.dt, 0);
    },
    () => assert.ok(Math.abs(own.h - all.h) < 1e-6 && w.arena.distance(own, all) < 1e-6, `${own.h} of ${all.h}`),
  );
  assert.ok(all.h > 2000);
});

test('a window that had no size when the fight began, or that changes shape in it, shows the fight, and the arena only once', () => {
  const arena = gameArena(),
    cam = config.render.camera,
    all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView();
  const pair = [0, 1].map((id) => shipAt(id, id * 400, 0));
  const look = (aspect: number, dt: Elapsed = 1 / 60) => {
    follow(all, arena, pair, cam, aspect, dt);
    own.update({ all, own: pair[0] }, arena, cam, aspect, dt);
  };
  look(Infinity, 'at once');
  look(16 / 9);
  assert.ok(all.h >= cam.minViewHeight && own.h >= cam.minViewHeight, `${all.h}, ${own.h}`);
  pair[1].x = 2300;
  look(3 / 4, 'at once');
  look(32 / 9);
  assert.ok((Math.max(all.h, own.h) * 32) / 9 <= arena.width + 1e-6, `${all.h}, ${own.h}`);
});

test("a player's view does not lurch when their ship teleports a short way, nor when it turns to their next ship", () => {
  const { w, own, look, watch } = crowd([
    { x: 0, y: 0 },
    { x: 900, y: 0 },
    { x: 0, y: 600 },
    { x: 60, y: 0 },
  ]);
  const moved = (change: () => void) => {
    const was = { x: own.x, y: own.y };
    change();
    look(1 / 60);
    return w.arena.distance(was, own);
  };
  assert.ok(
    moved(() => {
      w.ships[0].x += 100;
    }) < 10,
  );
  assert.ok(moved(() => watch(3)) < 10, 'to a ship right beside it');
});

/** The view of everyone in a duel and the own view of the player of `pair[mine]`, on a window of this shape at 60 frames a second. */
function duelViews(pair: ReturnType<typeof shipAt>[], mine: number, aspect: number) {
  const arena = gameArena(),
    cam = config.render.camera,
    all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView(),
    me = pair[mine];
  const gone = () =>
    Math.abs(arena.dx(own, me)) > (own.h * aspect) / 2 + me.r || Math.abs(arena.dy(own, me)) > own.h / 2 + me.r;
  /** Follows for some seconds, `move` before each frame and `check` after it: for how long the player's own ship was off their screen. */
  const play = (seconds: number, move: (frame: number) => void, check: (frame: number) => void = () => {}) => {
    let lost = 0;
    for (let i = 0; i < seconds * 60; i++) {
      move(i);
      const dt = i ? 1 / 60 : 'at once';
      follow(all, arena, pair, cam, aspect, dt);
      own.update({ all, own: me, crowd: false }, arena, cam, aspect, dt);
      check(i);
      if (gone()) lost += 1 / 60;
    }
    return lost;
  };
  return { arena, all, own, play };
}

test("after a long teleport in a duel a player's own ship is soon back in view", () => {
  for (const [aspect, to] of [
    [4 / 3, { x: -2000, y: 0 }],
    [16 / 9, { x: -2000, y: 900 }],
    [2.17, { x: -300, y: -1100 }],
  ] as const) {
    const me = shipAt(0, 0, 0, 35);
    const lost = duelViews([me, shipAt(1, 500, 100, 35)], 0, aspect).play(4, (frame) => {
      if (frame === 30) Object.assign(me, to);
    });
    assert.ok(lost < 0.55, `a ${aspect.toFixed(2)} window: ${lost.toFixed(2)} s`);
  }
});

test('a short teleport in a duel, within the view, does not have the view chase it', () => {
  const me = shipAt(0, -700, 0, 35),
    { own, play } = duelViews([me, shipAt(1, 700, 0, 35)], 0, 16 / 9),
    seen: number[] = [];
  play(
    3,
    (frame) => {
      if (frame === 30) me.x -= 360;
    },
    () => seen.push(own.x),
  );
  const steps = seen.map((x, i) => x - seen[Math.max(0, i - 1)]);
  assert.ok(Math.min(...seen) > seen.at(-1)! - 1, 'it never goes further than where it ends up');
  assert.ok(Math.max(...steps.map(Math.abs)) < 25, 'nor does it lurch');
});

test("after a long teleport a player's own ship is soon back in view", () => {
  const player = crowd([
      { x: -200, y: -850 },
      { x: 100, y: 850 },
      { x: 0, y: 0 },
    ]),
    { w, out } = player;
  w.ships[0].x = 2300;
  let lost = 0;
  followFrames(player, 3, undefined, () => {
    if (out(w.ships[0]) > 0) lost += w.dt;
  });
  assert.ok(lost < 0.5, `${lost.toFixed(2)} s`);
});

/** Every window shape, both ways of flying apart (across the arena, and up it) and the player of either ship. */
const DUEL_FLIPS = [4 / 3, 16 / 10, 16 / 9, 2.17, 21 / 9].flatMap((aspect) =>
  [
    { x: 2250, y: 0, vx: 200, vy: 0 },
    { x: 0, y: 1200, vx: 0, vy: 200 },
  ].flatMap((enemy) =>
    [0, 1].map((mine) => ({ aspect, enemy, mine, when: `ship ${mine}, a ${aspect.toFixed(2)} window` })),
  ),
);

/** Whether the two moves, each from one place to another, head against each other. */
const opposed = (arena: Arena, [a, b]: [Point, Point], [c, d]: [Point, Point]) =>
  arena.dx(a, b) * arena.dx(c, d) + arena.dy(a, b) * arena.dy(c, d) < 0;

/**
 * A duel in which the short way between the ships flips, as one player sees it for 8 s: for how long their own ship was
 * gone, how far their view went against the view of everyone, and the furthest the two views were apart.
 */
function flipInDuel({ aspect, enemy, mine }: (typeof DUEL_FLIPS)[number]) {
  const pair = [shipAt(0, 0, 0), shipAt(1, enemy.x, enemy.y)],
    { arena, all, own, play } = duelViews(pair, mine, aspect);
  let back = 0,
    apart = 0,
    was = { x: 0, y: 0 },
    wasAll = { x: 0, y: 0 };
  const gone = play(
    8,
    (frame) => {
      if (frame < 3 * 60) arena.shift(pair[1], enemy.vx / 60, enemy.vy / 60);
      was = { x: own.x, y: own.y };
      wasAll = { x: all.x, y: all.y };
    },
    (frame) => {
      if (frame && opposed(arena, [was, own], [wasAll, all])) back += arena.distance(was, own);
      apart = Math.max(apart, arena.distance(own, all));
    },
  );
  return { gone, back, apart };
}

test("in a duel, when the short way between the ships flips, the player's view swings as the view of everyone does", () => {
  for (const flip of DUEL_FLIPS) {
    const { back, apart } = flipInDuel(flip);
    if (flip.aspect === 16 / 9) assert.ok(apart < 70, `${flip.when}: it is the view of everyone`);
    assert.ok(back < 700, `${flip.when}: it went ${back.toFixed(0)} the wrong way`);
  }
});

test("in a duel, when the short way between the ships flips, the player's own ship is out of their view for only a moment", () => {
  for (const flip of DUEL_FLIPS) {
    const { gone } = flipInDuel(flip);
    // (Where a window shows half the arena, the ship goes out at one side and comes in at the other.)
    assert.ok(gone < 0.9, `${flip.when}: its own ship was gone for ${gone.toFixed(2)} s`);
  }
});

test('a wreck does not hold the camera back from the ship that flies on', () => {
  const arena = gameArena(),
    cam = config.render.camera,
    view: View = { x: 0, y: 0, h: 0 };
  const wreck = { ...shipAt(0, 0, 0), alive: false },
    me = shipAt(1, 300, 0);
  follow(view, arena, [wreck, me], cam, 16 / 9, 'at once');
  const { x } = view;
  arena.shift(me, 20, 0);
  follow(view, arena, [wreck, me], cam, 16 / 9, 1 / 60);
  assert.ok(view.x - x > 14, `it moved ${view.x - x} with a ship that flew 20`);
});

test("in a crowd the room beyond a player's ship is in sight while their view can still be on its way round it", () => {
  const ship = shipAt(1, 200, 0);
  assert.ok(!outOfCrowdSight(1100, 900, [ship]));
  assert.ok(outOfCrowdSight(1400, 900, [ship]));
});
