// What is drawn between two steps of the simulation (src/render/between-steps.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, duel, run, weightless } from '../sim/arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { BetweenSteps } from '../../../src/render/between-steps.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { radians } from '../../../src/maths/angles.ts';
import { World } from '../../../src/sim/sim.ts';
import { speedOf } from '../../../src/sim/motion.ts';

const {
  campaign: { platforms },
} = loadConfig(readJson);

/** What `read` says of the world as it is drawn a `share` of the way through its last step. */
function drawn<T>(between: BetweenSteps, share: number, read: () => T): T {
  let seen: T | undefined;
  between.withWorldAt(share, () => {
    seen = read();
  });
  return seen!;
}

const setup = () => {
  const d = duel('talon_interceptor', 'bastion_carrier', { rules: weightless });
  return { ...d, between: new BetweenSteps(d.w) };
};

test('a fast ship moves as far in every frame on screens of any speed', () => {
  for (const hz of [60, 75, 90, 144, 165]) {
    const { w, s, between } = setup();
    // (clear of the other ship)
    s.y = 900;
    s.vx = 500;
    w.step();
    const places: number[] = [],
      times: number[] = [];
    let left = 0;
    for (let frame = 0; frame < 60; frame++) {
      for (left += 1 / hz; left >= w.dt; left -= w.dt) w.step();
      places.push(drawn(between, left / w.dt, () => s.x));
      times.push(drawn(between, left / w.dt, () => w.time));
    }
    for (let i = 1; i < places.length; i++) {
      assert.ok(
        Math.abs(places[i] - places[i - 1] - 500 / hz) < 1e-6,
        `${hz} Hz, frame ${i}: ${places[i] - places[i - 1]}`,
      );
      assert.ok(Math.abs(times[i] - times[i - 1] - 1 / hz) < 1e-9, `${hz} Hz, frame ${i}: the clock`);
    }
  }
});

/** A flare, a turning ship, a held beam that bounces, a chain and a charge, as they were and then one step on. */
function stepOn() {
  const { w, s, t, between } = setup();
  w.hazards.push({
    id: 900,
    kind: 'hazard',
    type: 'flare',
    phase: 'firing',
    x: 0,
    y: 0,
    t: 1,
    duration: 1,
    angle: radians(0),
    front: 100,
    caught: [],
    color: '#ffffff',
    alive: true,
  });
  s.angle = radians(Math.PI - 0.01);
  s.channelLength = 200;
  s.channelAim = radians(0.1);
  s.channelBounce = { angle: radians(2), length: 60, on: null };
  s.tether = { target: t, t: 1, reel: 0, minLength: 0, length: 80 };
  s.charging = { ab: { ...ability(byId('veiled_crescent'), 'primary', 'beam') }, slot: 'primary', t: 0.4 };
  between.remember();
  s.charging.t = 0.3;
  s.angle = radians(-Math.PI + 0.01);
  s.channelLength = 204;
  s.channelAim = radians(0.2);
  Object.assign(s.channelBounce, { angle: 2.1, length: 64 });
  s.tether.length = 78;
  w.hazards[0].front = 102;
  w.hazards[0].t = 0.5;
  const half = <T>(read: () => T) => drawn(between, 0.5, read);
  return { w, s, half };
}

test('a charge is drawn part-way', () => {
  const { s, half } = stepOn();
  assert.ok(Math.abs(half(() => s.charging!.t) - 0.35) < 1e-9);
});

test('a turn is drawn part-way, the short way round', () => {
  const { s, half } = stepOn();
  assert.ok(Math.abs(Math.cos(half(() => s.angle)) + 1) < 1e-9);
});

test('a held beam and its bounce are drawn part-way', () => {
  const { s, half } = stepOn();
  assert.equal(
    half(() => s.channelLength),
    202,
  );
  assert.ok(Math.abs(half(() => s.channelAim) - 0.15) < 1e-9);
  assert.deepEqual(
    half(() => [Math.round(s.channelBounce!.angle * 1000), s.channelBounce!.length]),
    [2050, 62],
  );
});

test('a chain is drawn part-way', () => {
  const { s, half } = stepOn();
  assert.equal(
    half(() => s.tether!.length),
    79,
  );
});

test('a flare is drawn part-way', () => {
  const { w, half } = stepOn();
  assert.deepEqual(
    half(() => [w.hazards[0].front, w.hazards[0].t]),
    [101, 0.75],
  );
});

test('a flare is drawn part-way however fast the config has it go', () => {
  const { w, half } = stepOn();
  w.hazards[0].front = 500;
  assert.equal(
    half(() => w.hazards[0].front),
    300,
  );
});

test('the next flare is drawn afresh, not on from the last', () => {
  const { w, half } = stepOn();
  Object.assign(w.hazards[0], { front: 0, t: 8 });
  assert.deepEqual(
    half(() => [w.hazards[0].front, w.hazards[0].t]),
    [0, 8],
  );
});

test('a ship crossing the edge is drawn at the edge, not half the arena away', () => {
  const { w, s, between } = setup();
  s.x = w.arena.width / 2 - 1;
  s.vx = 480;
  w.step();
  assert.ok(s.x < 0, 'it came in at the other side');
  assert.ok(Math.abs(Math.abs(drawn(between, 0.5, () => s.x)) - w.arena.width / 2) < 2);
});

test('what jumps is drawn where it went, never in between', () => {
  const { w, s, between } = setup();
  w.game = { ...w.game, physics: { ...w.game.physics, absoluteMaxSpeed: 20_000 } }; // (whatever the config's top speed)
  between.remember();
  const from = s.x;
  s.x = from + 300;
  s.angle = radians(Math.PI * 0.9);
  s.channelLength = 400;
  for (const share of [0, 0.5])
    assert.deepEqual(
      drawn(between, share, () => [s.x, s.angle, s.channelLength]),
      [from + 300, Math.PI * 0.9, 400],
    );
  // A flip on the spot too, and a beam's new length and target.
  s.x = from;
  s.channelAim = radians(0.3);
  assert.equal(
    drawn(between, 0.5, () => s.channelAim),
    0.3,
  );
  assert.deepEqual(
    drawn(between, 0.5, () => [s.angle, s.channelLength]),
    [Math.PI * 0.9, 400],
  );
});

test('drawing between steps leaves the world exactly as it was, even when it fails', () => {
  const { w, between } = setup();
  const state = (w: World) => JSON.stringify(saveWorld(w));
  run(w, 0.5, [{ thrust: true, left: true, primary: true }, { right: true }]);
  const before = state(w),
    hash = hashWorld(w);
  between.withWorldAt(0.3, () => assert.notEqual(state(w), before));
  assert.throws(
    () =>
      between.withWorldAt(0.3, () => {
        throw new Error('lost the GPU');
      }),
    /lost the GPU/,
  );
  assert.equal(state(w), before);
  assert.equal(hashWorld(w), hash);
});

test('a world replaced by a saved one is drawn as it is, until its next step', () => {
  const { w, s, between } = setup();
  s.vx = 500;
  w.step();
  const saved = saveWorld(w);
  w.step();
  w.step(); // (so what came before the last step isn't what is loaded)
  loadWorld(w, saved);
  const x = w.ships[0].x;
  assert.equal(
    drawn(between, 0, () => w.ships[0].x),
    x,
  );
  w.step();
  assert.equal(
    drawn(between, 0, () => w.ships[0].x),
    x,
  );
});

test('a new shot is drawn as far behind as the ship that fired it, and flies on from there', () => {
  const { w, s, between } = setup();
  w.step();
  while (!w.projectiles.length) w.step([{ primary: true }]);
  const [shot] = w.projectiles,
    step = speedOf(shot) * w.dt,
    live = shot.x;
  const at = (share: number) => drawn(between, share, () => shot.x);
  assert.ok(Math.abs(live - at(0.25) - 0.75 * step) < 1e-9, `${live - at(0.25)} of ${step}`);
  assert.equal(shot.x, live);
  const last = at(0.9);
  w.step();
  assert.ok(Math.abs(at(0.1) - last - 0.2 * step) < 0.01, `${at(0.1) - last}`);
  assert.ok(s.alive);
});

test('a ship that is to be drawn aside from its place is, and nothing of that stays', () => {
  const { w, s, t, between } = setup();
  s.vx = 240;
  w.step();
  const before = JSON.stringify(saveWorld(w)),
    drift = new Map([[s.id, { x: 30, y: -20, angle: radians(0.5) }]]);
  for (const share of [0, 0.5, 1]) {
    const plain = drawn(between, share, () => [s.x, s.y, s.angle, t.x]);
    let seen: number[] = [];
    between.withWorldAt(
      share,
      () => {
        seen = [s.x, s.y, s.angle, t.x];
      },
      drift,
    );
    assert.deepEqual(seen, [plain[0] + 30, plain[1] - 20, plain[2] + 0.5, plain[3]]);
    assert.equal(JSON.stringify(saveWorld(w)), before);
  }
});

test('the time that a platform still aims for runs down smoothly, but starts and ends at once', () => {
  const w = new World(weightless, [byId('iron_swarm'), byId('chrome_raider')], {
      seed: 2,
      platforms: { side: 1, count: 1, spec: platforms },
    }),
    [p] = w.platforms,
    between = new BetweenSteps(w);
  for (const [was, is, half] of [
    [1, 0.5, 0.75],
    [0, 1, 1],
    [0.5, 0, 0],
  ]) {
    p.aim = was;
    between.remember();
    p.aim = is;
    assert.equal(
      drawn(between, 0.5, () => p.aim),
      half,
    );
  }
});
