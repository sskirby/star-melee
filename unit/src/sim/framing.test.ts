// What the camera shows, which the simulation also uses to tell what is out of sight (src/sim/framing.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { Arena } from '../../../src/sim/arena.ts';
import {
  follow,
  followSight,
  followWorld,
  heldBy,
  newSight,
  outOfSight,
  OwnView,
  screenSpots,
  wayOut,
  type View,
} from '../../../src/sim/framing.ts';
import { config, ships, weightless } from './arena.ts';
import type { Point } from '../../../src/sim/entities.ts';
import type { CameraConfig } from '../../../src/config/types.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { playerCameras } from './cameras.ts';

test("screen spots: where things show on a window, the arena's y up the screen, and a copy across each wrapped edge in sight", () => {
  const arena = new Arena(1600, 1000);
  // 400 arena units tall on a 800 x 200 window: half a pixel a unit, 800 units across.
  const view = { x: 700, y: 0, h: 400 };
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 100, r: 20 }]), [{ x: 400, y: 50, r: 10 }]);
  // Just past the right edge of the arena: its copy shows to the right of the middle.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: -750, y: 0, r: 20 }]), [{ x: 475, y: 100, r: 10 }]);
  // Out of sight above the window: no spot, unless its edge reaches in.
  assert.deepEqual(screenSpots(arena, view, 800, 200, [{ x: 700, y: 230, r: 20 }]), []);
  assert.equal(screenSpots(arena, view, 800, 200, [{ x: 700, y: 210, r: 20 }]).length, 1);
  // A view as wide as the arena sees a thing at its edge at both sides of the screen.
  const wide = { x: 0, y: 0, h: 500 };
  const both = screenSpots(arena, wide, 1600, 500, [{ x: 790, y: 0, r: 20 }])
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
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
  const [winner, loser] = w.ships;
  Object.assign(winner, from, { vx, vy });
  Object.assign(loser, wreck, { vx: 0, vy: 0 });
  w.sight = newSight(w.arena, w.ships, w.camera);
  const cameras = playerCameras(w);
  w.damageShip(loser, 999);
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
  for (let i = 0; i < 2 / w.dt; i++) {
    w.step([]);
    cameras.follow();
  }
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

test('a survivor flying far from a wreck: it stays on screen, and no window shows anything the simulation takes to be out of sight', () => {
  for (const [from, vx, vy] of [
    [{ x: 0, y: 1200 }, 0, 300],
    [{ x: 0, y: 1200 }, 0, 420],
    [{ x: 0, y: 1340 }, 0, 500],
    [{ x: 0, y: 1200 }, 0, 550],
    [{ x: 2300, y: 0 }, 500, 0],
  ] as const) {
    const { w, winner, cameras, untilResult } = kill({ x: 0, y: 0 }, from, vx, vy);
    let steps = 0;
    untilResult((when) => {
      assert.deepEqual(cameras.beyondSight(), [], `from ${from.x}, ${from.y}, ${when}`);
      if (steps++ > 60)
        assert.deepEqual(cameras.missing(winner), [], `the survivor from ${from.x}, ${from.y}, ${when}`);
    });
    for (let i = 0; i < 2 / w.dt; i++) {
      w.step([]);
      cameras.follow();
      assert.deepEqual(
        cameras.beyondSight(),
        [],
        `from ${from.x}, ${from.y}, ${(i * w.dt).toFixed(2)} s after the result`,
      );
    }
  }
});

test('a ship dying just as the short way between the two flips: every camera still swings the same way round', () => {
  // `flown`: steps before the death. The short way flips in the last of them, or in the one before.
  for (const [x, y, vx, vy] of [
    [0, 1347, 0, 300],
    [2397, 0, 300, 0],
  ])
    for (const flown of [2, 3]) {
      const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
      const [winner, loser] = w.ships;
      Object.assign(winner, { x, y, vx, vy });
      Object.assign(loser, { x: 0, y: 0, vx: 0, vy: 0 });
      w.sight = newSight(w.arena, w.ships, w.camera);
      const cameras = playerCameras(w);
      for (let i = 1; i < flown; i++) {
        w.step([]);
        cameras.follow();
      }
      w.step([]);
      w.damageShip(loser, 999); // before the screen shows this step
      cameras.follow();
      for (let i = 0; i < 4 / w.dt; i++) {
        w.step([]);
        cameras.follow();
        assert.deepEqual(
          cameras.beyondSight(),
          [],
          `from ${x}, ${y}, killed after ${flown} steps, ${(i * w.dt).toFixed(2)} s on`,
        );
      }
    }
});

test('when the short way between the ships flips, the camera zooms out to hold both, smoothly, then settles', () => {
  // Flying apart until the other way round is shorter: across the arena, then up it.
  for (const [x, y, vx, vy] of [
    [2250, 0, 300, 0],
    [0, 1250, 0, 300],
  ]) {
    const w = new World(weightless, [ships[0], ships[1]], { seed: 1 });
    Object.assign(w.ships[0], { x: 0, y: 0, vx: 0, vy: 0 });
    Object.assign(w.ships[1], { x, y, vx, vy });
    w.sight = newSight(w.arena, w.ships, w.camera);
    const cameras = playerCameras(w),
      height = () => cameras.heightOn(16 / 9);
    const start = height();
    let lost = 0,
      tallest = 0;
    for (let i = 0; i < 12 / w.dt; i++) {
      if (i * w.dt > 1) Object.assign(w.ships[1], { vx: 0, vy: 0 });
      const before = height();
      w.step([]);
      cameras.follow();
      assert.ok(height() < before * 1.02, 'no jump');
      tallest = Math.max(tallest, height());
      if (w.ships.some((s) => cameras.missing(s).includes(16 / 9))) lost += w.dt;
      assert.deepEqual(cameras.beyondSight(), []);
    }
    assert.ok(tallest > start * 1.2, `zoomed out from ${start} to ${tallest}`);
    assert.ok(lost < 0.3, `a ship was off screen for ${lost.toFixed(2)} s`);
    assert.ok(height() < start * 1.02, `settled at ${height()}, from ${start}`);
  }
});

test("whatever a ship jumps to, no window sees past the simulation's two, and one drawn at 30 frames a second hardly", () => {
  const { width, height } = config.arena,
    arena = new Arena(width, height),
    cam = config.render.camera,
    rng = makeRng(5);
  const somewhere = () => ({ x: (rng() - 0.5) * width, y: (rng() - 0.5) * height });
  for (let n = 0; n < 60; n++) {
    const pair = [0, 1].map((id) => ({
      id,
      ...somewhere(),
      r: 30,
      alive: true,
      vx: (rng() - 0.5) * 900,
      vy: (rng() - 0.5) * 900,
    }));
    const sight = newSight(arena, pair, cam);
    const views = [3 / 4, 4 / 3, 16 / 9, 21 / 9, 2.8, 32 / 9].flatMap((aspect) =>
      [1, 4].map((every) => {
        const view = { x: 0, y: 0, h: 0 };
        follow(view, arena, pair, cam, aspect, 0, true);
        return { aspect, every, view };
      }),
    );
    for (let i = 1; i <= 3 * 120; i++) {
      for (const s of pair) arena.place(s, s.x + s.vx / 120, s.y + s.vy / 120);
      if (i === 60) Object.assign(pair[0], somewhere());
      followSight(sight, arena, pair, cam, 1 / 120);
      for (const { aspect, every, view } of views) {
        if (i % every) continue;
        follow(view, arena, pair, cam, aspect, every / 120);
        const { x, y, h } = view,
          w = h * aspect;
        const when = `jump ${n}, step ${i}, a ${aspect.toFixed(2)} window drawn every ${every}`;
        for (const edge of [
          { x: x - w / 2, y },
          { x: x + w / 2, y },
          { x, y: y - h / 2 },
          { x, y: y + h / 2 },
        ])
          assert.ok(!outOfSight(arena, sight, { ...edge, r: every === 1 ? -249 : 0 }), when); // (a slow screen has the slack of 250)
      }
    }
  }
});

test('when one of four is lost, the camera keeps all of the others in view', () => {
  const w = new World(weightless, ships.slice(0, 4), { seed: 1 }),
    view = { x: 0, y: 0, h: 0 },
    aspect = 2.17;
  const at = [
    [-1488, -1090],
    [2201, 874],
    [-1042, 805],
    [702, 256],
  ];
  w.ships.forEach((s, i) => Object.assign(s, { x: at[i][0], y: at[i][1], vx: 0, vy: 0 }));
  w.sight = newSight(w.arena, w.ships, w.camera);
  followWorld(view, w, w.camera, aspect, 0, true);
  const outOfView = () =>
    w.ships.filter((s) => s.alive && !screenSpots(w.arena, view, 1085, 500, [s]).length).map((s) => s.player);
  assert.deepEqual(outOfView(), []);
  w.damageShip(w.ships[0], 999);
  for (let i = 0; i < 1.4 / w.dt; i++) {
    w.step([]);
    followWorld(view, w, w.camera, aspect, w.dt);
    assert.deepEqual(outOfView(), [], `${w.time.toFixed(2)} s after`);
  }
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

test('the camera keeps to its settings: any margin round still ships, and no zoom at all with a follow speed of 0', () => {
  const arena = new Arena(config.arena.width, config.arena.height),
    aspect = 16 / 9;
  const pair = [0, 1].map((i) => ({ id: i, x: 0, y: i * 900, r: 30, alive: true }));
  const settle = (view: View, cam: CameraConfig) => {
    for (let i = 0; i < 5 * 60; i++) follow(view, arena, pair, cam, aspect, 1 / 60);
  };
  for (const margin of [0, 100, 200]) {
    const cam = { ...config.render.camera, margin },
      view = { x: 0, y: 0, h: 0 };
    follow(view, arena, pair, cam, aspect, 0, true);
    settle(view, cam);
    assert.ok(Math.abs(view.h - (960 + 2 * margin)) < 1e-6, `margin ${margin}: ${view.h}`);
  }
  const fixed = { ...config.render.camera, followSpeed: 0 },
    view = { x: 0, y: 0, h: 0 };
  follow(view, arena, pair, fixed, aspect, 0, true);
  const { h } = view;
  pair[1].x = 2000;
  settle(view, fixed);
  assert.equal(view.h, h);
});

/** Four ships at rest at these places, with all that a player's camera is made from. */
function crowd(places: Point[], aspect = 16 / 9) {
  const w = new World(weightless, [ships[0], ships[1], ships[2], ships[3]].slice(0, places.length), { seed: 1 });
  w.ships.forEach((s, i) => Object.assign(s, places[i], { vx: 0, vy: 0 }));
  w.sight = newSight(w.arena, w.ships, w.camera);
  const all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView();
  let seat = 0;
  /** Let the cameras follow for a frame. */
  const look = (dt = w.dt, snap = false) => {
    followSight(w.sight, w.arena, w.ships, w.camera, dt, snap);
    followWorld(all, w, w.camera, aspect, dt, snap);
    own.update(all, w.arena, heldBy(w, seat), w.camera, aspect, dt, snap);
  };
  look(0, true);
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
    look(0, true);
    assert.equal(own.h, maxViewHeight);
    assert.ok(out(w.ships[i]) <= -margin, 'their own is in view');
    assert.ok(out(w.ships[3 - i]) > 0, 'the one furthest off is not');
  });

test("a window of no size leaves a player's view as it was", () => {
  const { w, all, own, look, watch } = farApart();
  watch(3);
  look(0, true);
  const before = { x: own.x, y: own.y, h: own.h };
  own.update(all, w.arena, w.ships[0], w.camera, NaN, w.dt);
  assert.deepEqual({ x: own.x, y: own.y, h: own.h }, before);
});

test('someone who only watches a crowd, or whose ships are all lost, sees all that the view of everyone does', () => {
  const { all, own, look, watch } = farApart();
  watch(-1);
  look(0, true);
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
    gate = { id: 99, kind: 'gate', player: 0, x: 1000, y: -1000, r: 60, t: 1.5 } as const;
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
  assert.equal(heldBy(w, 0)?.id, 99);
  assert.equal(heldBy(w, 1)?.id, w.ships[1].id, "another player's view stays with their ship");
});

test("a player's view in a crowd never jumps on the way from their wreck to their next ship's gate", () => {
  const { moved } = nextGateOpen();
  assert.ok(moved.most < 60, `at most ${moved.most} in a step`);
});

test("a player's view in a crowd goes smoothly after a ship that jumps, or that flies round behind the middle of the others", () => {
  const { w, own, look, out } = crowd([
      { x: 0, y: -900 },
      { x: -700, y: 900 },
      { x: 0, y: 500 },
      { x: 700, y: 900 },
    ]),
    [s] = w.ships;
  let most = 0;
  const follow = () => {
    const was = { x: own.x, y: own.y };
    look();
    most = Math.max(most, w.arena.distance(was, own));
  };
  s.x = 1600;
  for (let i = 0; i < 2 / w.dt; i++) follow();
  assert.ok(most < 60, `${most} in a step after a jump`);
  most = 0;
  // Round the arena, both ways at once.
  for (let i = 0; i < 12 / w.dt; i++) {
    s.x = w.arena.shortX(s.x + 450 * w.dt);
    s.y = w.arena.shortY(s.y - 300 * w.dt);
    follow();
    assert.ok(out(s) < 0, `in view, after ${(i * w.dt).toFixed(1)} s`);
  }
  assert.ok(most < 90, `${most} in a step on its way round`);
});

test("a player's view keeps up with a fast ship on a screen that draws five frames a second", () => {
  const { w, look, out } = crowd([
      { x: 0, y: -900 },
      { x: -700, y: 900 },
      { x: 0, y: 500 },
      { x: 700, y: 900 },
    ]),
    [s] = w.ships;
  for (let i = 0; i < 40; i++) {
    w.arena.shift(s, 800 * 0.2, 0);
    look(0.2);
    assert.ok(out(s) < 0, `in view, after ${(i * 0.2).toFixed(1)} s`);
  }
});

test('in a crowd nothing near a ship that the view of everyone has not caught up with counts as out of sight, nor on the way there', () => {
  const arena = new Arena(4800, 2700),
    sight = { wide: { x: 0, y: 0, h: 300 }, square: { x: 0, y: 0, h: 600 } },
    ship = { id: 1, x: 2300, y: 1200, r: 30, alive: true };
  const hidden = (x: number, y: number, crowd = [ship]) => outOfSight(arena, sight, { x, y, r: 20 }, crowd, 200);
  assert.ok(hidden(2300, 1200, []));
  for (const [x, y] of [
    [2300, 1200],
    [-2300, 1200],
    [2300, -1300],
    [1500, 700],
  ])
    assert.ok(!hidden(x, y), `${x}, ${y}`);
  assert.ok(hidden(-1200, 0), 'beyond');
  const near = { ...ship, x: 0, y: 200 };
  assert.ok(hidden(0, -1150, [near]) && hidden(0, 1345, [near]), 'beyond it, up and down');
  assert.ok(!hidden(0, 1100, [near]), 'a view can still be on its way round to the ship');
});

/** How far the first ship slides over a 16:9 screen in any one second of this, as a share of its height, and how far the view zooms. */
function calmness(places: Point[], move: (ships: World['ships'], w: World) => void, seconds = 6) {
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

test("a player's ship never darts across the screen when the others are suddenly on its other side, in a crowd or a duel", () => {
  // In a crowd: they are all to its right, and then all to its left.
  const flipped = calmness(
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
  assert.ok(flipped.slide < 0.45, `${flipped.slide.toFixed(2)} of the screen's height in a second`);
  assert.ok(flipped.zoom < 1.3, `zoomed ${flipped.zoom.toFixed(2)} times in a second`);
  // In a duel: the enemy flies on until the way round the back of the arena is the shorter one.
  const duel = calmness(
    [
      { x: 0, y: 0 },
      { x: 2300, y: 0 },
    ],
    ([, enemy], w) => {
      enemy.vx = 200;
      enemy.x = w.arena.shortX(enemy.x + 200 * w.dt);
    },
  );
  assert.ok(duel.slide < 0.45, `${duel.slide.toFixed(2)} in a duel`);
});

test('the camera keeps up with ships that fly along together, however fast', () => {
  const { w, own, look } = crowd([
      { x: 0, y: 0 },
      { x: 600, y: 0 },
      { x: 0, y: 500 },
    ]),
    [me] = w.ships,
    { h } = own,
    ahead: number[] = [];
  for (let i = 0; i < 5 / w.dt; i++) {
    for (const s of w.ships) {
      s.vx = 1200;
      s.x = w.arena.shortX(s.x + 1200 * w.dt);
    }
    look();
    ahead.push(w.arena.dx(own, me));
  }
  assert.ok(Math.max(...ahead) < 150, `at most ${Math.max(...ahead)} ahead of the middle`);
  assert.ok(Math.abs(ahead.at(-1)! - ahead.at(-1 - 2 / w.dt)!) < 5, 'it holds still on the screen');
  assert.ok(Math.abs(own.h - h) < 1, 'without zooming');
});

test('the camera holds still on ships that stand still, whatever speed they had, as behind the choice of an upgrade', () => {
  const w = new World(weightless, [ships[0], ships[1]], { seed: 1 }),
    view: View = { x: 0, y: 0, h: 0 };
  for (const s of w.ships) Object.assign(s, { vx: 900, vy: 0 });
  followWorld(view, w, w.camera, 16 / 9, 0, true);
  const { x, y, h } = view;
  for (let i = 0; i < 5 * 60; i++) followWorld(view, w, w.camera, 16 / 9, 1 / 60);
  assert.ok(
    w.arena.distance(view, { x, y }) < 1 && Math.abs(view.h - h) < 1,
    `from ${x}, ${y} to ${view.x}, ${view.y}`,
  );
});

test('whoever watches a crowd sees all of the view of everyone, as fast as it zooms out for ships flying apart', () => {
  const { w, all, own, look, watch } = crowd([
    { x: -100, y: 0 },
    { x: 100, y: 0 },
    { x: 0, y: 100 },
  ]);
  watch(-1);
  look(0, true);
  for (let i = 0; i < 3 / w.dt; i++) {
    w.arena.shift(w.ships[0], -700 * w.dt, 0);
    w.arena.shift(w.ships[1], 700 * w.dt, 0);
    look();
    assert.ok(Math.abs(own.h - all.h) < 1e-6 && w.arena.distance(own, all) < 1e-6, `${own.h} of ${all.h}`);
  }
  assert.ok(all.h > 2000);
});

test('a window that had no size when the fight began, or that changes shape in it, shows the fight, and the arena only once', () => {
  const arena = new Arena(config.arena.width, config.arena.height),
    cam = config.render.camera,
    all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView();
  const pair = [0, 1].map((id) => ({ id, x: id * 400, y: 0, r: 30, alive: true }));
  const look = (aspect: number, snap = false) => {
    follow(all, arena, pair, cam, aspect, 1 / 60, snap);
    own.update(all, arena, pair[0], cam, aspect, 1 / 60, snap);
  };
  look(Infinity, true);
  look(16 / 9);
  assert.ok(all.h >= cam.minViewHeight && own.h >= cam.minViewHeight, `${all.h}, ${own.h}`);
  pair[1].x = 2300;
  look(3 / 4, true);
  look(32 / 9);
  assert.ok((Math.max(all.h, own.h) * 32) / 9 <= arena.width + 1e-6, `${all.h}, ${own.h}`);
});

test("a player's view does not lurch when their ship jumps a short way, nor when it turns to their next ship", () => {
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

test("after a long jump in a duel a player's own ship is soon back in view", () => {
  const arena = new Arena(config.arena.width, config.arena.height),
    cam = config.render.camera;
  for (const [aspect, to] of [
    [4 / 3, { x: -2000, y: 0 }],
    [16 / 9, { x: -2000, y: 900 }],
    [2.17, { x: -300, y: -1100 }],
  ] as const) {
    const me = { id: 0, x: 0, y: 0, r: 35, alive: true },
      enemy = { id: 1, x: 500, y: 100, r: 35, alive: true },
      all: View = { x: 0, y: 0, h: 0 },
      own = new OwnView();
    let lost = 0;
    for (let i = 0; i < 4 * 60; i++) {
      if (i === 30) Object.assign(me, to);
      follow(all, arena, [me, enemy], cam, aspect, 1 / 60, !i);
      own.update(all, arena, me, cam, aspect, 1 / 60, !i, false);
      if (Math.abs(arena.dx(own, me)) > (own.h * aspect) / 2 + me.r || Math.abs(arena.dy(own, me)) > own.h / 2 + me.r)
        lost += 1 / 60;
    }
    assert.ok(lost < 0.55, `a ${aspect.toFixed(2)} window: ${lost.toFixed(2)} s`);
  }
});

test('a short jump in a duel, within the view, does not have the view chase it', () => {
  const arena = new Arena(config.arena.width, config.arena.height),
    cam = config.render.camera,
    all: View = { x: 0, y: 0, h: 0 },
    own = new OwnView();
  const me = { id: 0, x: -700, y: 0, r: 35, alive: true },
    enemy = { id: 1, x: 700, y: 0, r: 35, alive: true },
    seen: number[] = [];
  for (let i = 0; i < 3 * 60; i++) {
    if (i === 30) me.x -= 360;
    follow(all, arena, [me, enemy], cam, 16 / 9, 1 / 60, !i);
    own.update(all, arena, me, cam, 16 / 9, 1 / 60, !i, false);
    seen.push(own.x);
  }
  const steps = seen.map((x, i) => x - seen[Math.max(0, i - 1)]);
  assert.ok(Math.min(...seen) > seen.at(-1)! - 1, 'it never goes further than where it ends up');
  assert.ok(Math.max(...steps.map(Math.abs)) < 25, 'nor does it lurch');
});

test("after a long jump a player's own ship is soon back in view", () => {
  const { w, look, out } = crowd([
    { x: -200, y: -850 },
    { x: 100, y: 850 },
    { x: 0, y: 0 },
  ]);
  w.ships[0].x = 2300;
  let lost = 0;
  for (let i = 0; i < 3 / w.dt; i++) {
    look();
    if (out(w.ships[0]) > 0) lost += w.dt;
  }
  assert.ok(lost < 0.5, `${lost.toFixed(2)} s`);
});

test("in a duel, when the short way between the ships flips, the player's view swings as the view of everyone does, with their own ship in it but for a moment", () => {
  for (const aspect of [4 / 3, 16 / 10, 16 / 9, 2.17, 21 / 9])
    for (const [x, y, vx, vy] of [
      [2250, 0, 200, 0],
      [0, 1200, 0, 200],
    ])
      for (const mine of [0, 1]) {
        const arena = new Arena(config.arena.width, config.arena.height),
          cam = config.render.camera,
          all: View = { x: 0, y: 0, h: 0 },
          own = new OwnView();
        const pair = [
            { id: 0, x: 0, y: 0, r: 30, alive: true },
            { id: 1, x, y, r: 30, alive: true },
          ],
          me = pair[mine],
          when = `ship ${mine}, a ${aspect.toFixed(2)} window`;
        let gone = 0,
          back = 0;
        for (let i = 0; i < 8 * 60; i++) {
          if (i < 3 * 60) arena.shift(pair[1], vx / 60, vy / 60);
          const was = { x: own.x, y: own.y },
            wasAll = { x: all.x, y: all.y };
          follow(all, arena, pair, cam, aspect, 1 / 60, !i);
          own.update(all, arena, me, cam, aspect, 1 / 60, !i, false);
          if (
            Math.abs(arena.dx(own, me)) > (own.h * aspect) / 2 + me.r ||
            Math.abs(arena.dy(own, me)) > own.h / 2 + me.r
          )
            gone += 1 / 60;
          if (i && arena.dx(was, own) * arena.dx(wasAll, all) + arena.dy(was, own) * arena.dy(wasAll, all) < 0)
            back += arena.distance(was, own);
          if (aspect === 16 / 9) assert.ok(arena.distance(own, all) < 70, `${when}: it is the view of everyone`);
        }
        // (Where a window shows half the arena, the ship goes out at one side and comes in at the other.)
        assert.ok(gone < 0.9, `${when}: its own ship was gone for ${gone.toFixed(2)} s`);
        assert.ok(back < 700, `${when}: it went ${back.toFixed(0)} the wrong way`);
      }
});

test('a wreck does not hold the camera back from the ship that flies on', () => {
  const arena = new Arena(config.arena.width, config.arena.height),
    cam = config.render.camera,
    view: View = { x: 0, y: 0, h: 0 };
  const wreck = { id: 0, x: 0, y: 0, r: 30, alive: false },
    me = { id: 1, x: 300, y: 0, r: 30, alive: true };
  follow(view, arena, [wreck, me], cam, 16 / 9, 0, true);
  const { x } = view;
  arena.shift(me, 20, 0);
  follow(view, arena, [wreck, me], cam, 16 / 9, 1 / 60);
  assert.ok(view.x - x > 14, `it moved ${view.x - x} with a ship that flew 20`);
});

test("in a crowd the room beyond a player's ship is in sight while their view can still be on its way round it", () => {
  const arena = new Arena(4800, 2700),
    sight = { wide: { x: 0, y: 0, h: 300 }, square: { x: 0, y: 0, h: 600 } },
    ship = { id: 1, x: 200, y: 0, r: 30, alive: true };
  assert.ok(!outOfSight(arena, sight, { x: 1100, y: 900, r: 20 }, [ship], 200));
  assert.ok(outOfSight(arena, sight, { x: 1400, y: 900, r: 20 }, [ship], 200));
});
