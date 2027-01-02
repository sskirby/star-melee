// What a guest's screen shows of the match while its own keys run ahead of the host's word (screens.test.ts): what is
// drawn, heard and steered by.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { TALON, goesOnAlone } from '../../unit/src/online/online-room.ts';
import { radians, turned } from '../../src/maths/angles.ts';
import { Fight } from '../../src/sim/fight.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { joined, type Duel, dueling } from './screens.set-up.ts';
import { asInABrowser } from '../support/bare-game.ts';
import { PLAYER_1 } from '../../src/config/players.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

/** The guest's page draws rocks that the host has none of, with the ids that the host's next shots get. */
function driftWithRocks(k: Game): number[] {
  const w = k.world!,
    s = w.ships[1];
  const rocks = [0, 1, 2].map((i) => w.spawnAsteroid({ x: s.x + 300 + i * 100, y: s.y, vx: 0, vy: 0, r: 40 }).id);
  w.loads++; // (so that what it shows of the match, src/online/foresight.ts, has them too)
  k.tick(1 / 60);
  return rocks;
}

/** The host shoots until this guest has found the two out of step, and taken the host's world. */
function shootUntilResync(r: Duel, them: FakeGame, k: Game): void {
  const { held } = them;
  them.held = { ...held, primary: true };
  r.runUntil(() => k.online!.fight.hostTicks!.resyncs > 0, 'the two are out of step');
  them.held = held;
}

test("after a resync the guest draws the host's things as what they are, whatever had their ids", async () => {
  // No rocks, and shots that fly long enough.
  const tweaks: TweakFiles = {
    'config/game.json': { asteroids: { count: [0, 0] } },
    [TALON]: { primary: { lifetime: 3 } },
  };
  const { p, r, them } = await joined({ host: tweaks, guest: tweaks }),
    k = p.game,
    { views } = k.renderer;
  them.choose(PLAYER_1, 'talon_interceptor');
  r.ready();
  r.run(5);
  k.setRendering(true);
  const rocks = driftWithRocks(k),
    before = new Map(views);
  assert.ok(rocks.every((id) => before.has(id)));
  k.setRendering(false); // (what happens until the resync needs no drawing)
  shootUntilResync(r, them, k);
  k.setRendering(true);
  k.tick(1 / 60);
  const shots = k.shown!.projectiles.filter((shot) => rocks.includes(shot.id));
  assert.ok(shots.length > 0);
  for (const shot of shots) assert.notEqual(views.get(shot.id), before.get(shot.id), 'not drawn as a rock');
  for (const ship of k.world!.ships) assert.equal(views.get(ship.id), before.get(ship.id), 'a ship keeps its look');
});

/** The page's own loop runs the game, as for players, from its first frame on. Until the test ends. */
function runByItsOwnLoop(t: TestContext, game: Game): void {
  asInABrowser(t);
  game.manual = false;
  loopFrames(game, 1000 / 60);
}

/** The browser asks the loop for a frame so many milliseconds after the one before, for each in turn. */
function loopFrames(game: Game, ...ms: number[]): void {
  for (const passed of ms) game.frame(game.last + passed);
}

test('a guest whose page stood still for a moment plays what it missed at once', async (t) => {
  const {
    p: { game },
    r,
  } = await dueling(joined);
  r.run(30);
  const hostTicks = game.online!.fight.hostTicks!;
  runByItsOwnLoop(t, game);
  // (The host plays on, and its word waits for our page.)
  goesOnAlone(r.host as FakeGame, 30);
  r.settle();
  const { tick, backlog } = hostTicks;
  assert.ok(backlog >= 55, `${backlog}`);
  loopFrames(game, 500, 1000 / 60, 1000 / 60);
  assert.ok(hostTicks.tick - tick >= 55, `${hostTicks.tick - tick} ticks in three frames`);
});

/** A guest's duel, drawn, with the host flying forward, played for half a second with the network in between. */
async function hostThrusting(seen: (k: Game) => void = () => {}) {
  const { p, r, them } = await dueling(joined),
    k = p.game,
    { ahead, hostTicks } = k.online!.fight;
  k.setRendering(true);
  them.held = { ...them.held, thrust: true };
  r.play(0.5, 60, 0.05, () => seen(k));
  return { k, ahead: ahead!, hostTicks: hostTicks! };
}

/** Draw the frame as it is, and say where each ship was put for its picture. */
function drawnSpots(k: Game): { x: number; y: number }[] {
  const drawn: { x: number; y: number }[] = [],
    { sync } = k.renderer;
  k.renderer.sync = function (this: typeof k.renderer, w, dt) {
    drawn.push(...w.ships.map((s) => ({ x: s.x, y: s.y })));
    sync.call(this, w, dt);
  };
  k.renderer.render(k.shown, 0, 0, 1, k.online!.fight.ahead!.drift);
  k.renderer.sync = sync;
  return drawn;
}

test("the guest's ship is drawn where its own keys have it, not where the host last said, and gliding there after a wrong guess", async () => {
  let glided = 0;
  await hostThrusting((k) => {
    const { ahead, hostTicks } = k.online!.fight;
    k.renderer.sync(ahead!.world, 0); // (as at a whole step)
    const drawn = drawnSpots(k);
    ahead!.world.ships.forEach((s, i) => {
      const d = ahead!.drift.get(s.id) ?? { x: 0, y: 0 };
      assert.ok(Math.hypot(drawn[i].x - s.x - d.x, drawn[i].y - s.y - d.y) < 1e-9);
      if (d.x || d.y) glided++;
    });
    assert.ok(ahead!.world.time > hostTicks!.world.time);
  });
  assert.ok(glided > 0);
});

test('a world that a guest switches to, such as that of a replay, is shown as it is', async () => {
  const { k, ahead } = await hostThrusting();
  assert.equal(k.shown, ahead.world);
  const { game, seats, options } = k.setup!,
    another = new Fight(game, seats, options);
  k.switchWorld(another);
  assert.equal(k.shown, another);
});

/** In which world the ships were looked for, each time from here on. */
function worldsSearchedForShips(k: Game): unknown[] {
  const worlds: unknown[] = [];
  k.renderer.shipSpots = (w) => {
    worlds.push(w);
    return [];
  };
  return worlds;
}

/** The worlds drawn from here on. */
function worldsDrawn(k: Game): Set<unknown> {
  const { render } = k.renderer,
    drawn = new Set<unknown>();
  k.renderer.render = function (this: typeof k.renderer, w, ...rest) {
    drawn.add(w);
    render.call(this, w, ...rest);
  };
  return drawn;
}

/** A guest who has paused their own duel, and seen nothing of the host since. `drawn` and `spots`: the worlds drawn, and where the ships were looked for. */
async function guestsOwnPause() {
  const { p, r } = await dueling(joined),
    k = p.game,
    { ahead, hostTicks } = k.online!.fight,
    spots = worldsSearchedForShips(k),
    drawn = worldsDrawn(k);
  const frames = (seconds: number) => r.play(seconds, 60, 0.1);
  k.setRendering(true);
  frames(0.1);
  k.setRendering(false);
  frames(1);
  k.togglePause();
  frames(0.05);
  return { p, k, ahead: ahead!, hostTicks: hostTicks!, frames, drawn, spots };
}

test('a guest is shown the world that their own keys run ahead in', async () => {
  const { drawn, ahead } = await guestsOwnPause();
  assert.deepEqual([...drawn], [ahead.world]);
});

test("the guest's own pause brings up its screen at once, with the ships where the guest saw them", async () => {
  const { p, k, hostTicks, spots, ahead } = await guestsOwnPause();
  assert.ok(k.onlinePaused && !hostTicks.paused);
  p.assertSays('pause', 'You paused the game');
  assert.ok(spots.length > 0 && spots.every((w) => w === ahead.world));
});

test('a guest who goes on before the host has heard of the pause sees the ships flying', async () => {
  const { k, ahead, hostTicks, frames } = await guestsOwnPause();
  k.togglePause();
  frames(0.05);
  assert.ok(!k.onlinePaused);
  const { time } = ahead.world;
  frames(1);
  assert.ok(!hostTicks.paused && !k.onlinePaused);
  assert.ok(ahead.world.time > time + 0.8);
});

test("the guest's low-crew alarm goes by the host's word, like its crew bar", async (t) => {
  const { p } = await dueling(joined),
    k = p.game,
    { ahead } = k.online!.fight,
    { mock: sounds } = t.mock.method(k.sound, 'update', () => {});
  ahead!.world.ships[1].crew = 1;
  k.tick(1 / 60);
  const told = sounds.calls.at(-1)!.arguments[2]!.map((s) => s.crew);
  assert.deepEqual(
    told,
    k.world!.ships.map((s) => s.crew),
  );
  assert.ok(told[1] > 1);
});

test('a guest steers by touch from where it sees its ship', async () => {
  const { p } = await dueling(joined),
    k = p.game,
    mine = k.online!.fight.ahead!.world.ships[1];
  k.keys.touch[0] = { aim: radians(0.3), thrust: false };
  const off = () => k.touchAim(PLAYER_1, shipNumber(1))?.off;
  const was = off();
  mine.angle = turned(mine.angle, radians(1));
  assert.notEqual(off(), was);
});
