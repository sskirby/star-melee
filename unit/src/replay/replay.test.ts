// What a recording of a fight holds, and which part of it a replay shows (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, still, byId, seated } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { World } from '../../../src/sim/sim.ts';
import type { Seat } from '../../../src/sim/seats.ts';

/** A fight in which player 1 thrusts for `seconds` and then player 2's ship is lost. */
function fight(seconds: number) {
  const setup = {
    game: still,
    seats: seated([byId('bastion_carrier'), byId('talon_interceptor')], { humans: [true, true] }),
    options: {},
  };
  const world = new World(still, setup.seats, { seed: 2 });
  const recording = new Recording(setup, world);
  const step = () => {
    const keys = [{ thrust: true }, {}];
    recording.addInputs(keys);
    world.step(keys);
  };
  for (let i = 0; i < Math.round(seconds / world.dt); i++) step();
  return { world, recording, step };
}

test('a replay starts the asked time before the end, or with a shorter fight at its start', () => {
  const { recording } = fight(6);
  const last = new Replay(recording, 2);
  assert.ok(Math.abs((recording.steps - last.position * recording.steps) * last.world.dt - 2) < 0.01);
  assert.equal(new Replay(recording, 60).position, 0);
  assert.equal(new Replay(recording).position, 0);
});

test('catching up leads to the part to show and leaves no events to draw or hear', () => {
  const { recording, world } = fight(6);
  const replay = new Replay(recording, 1);
  let calls = 0;
  for (; !replay.ready; calls++) replay.catchUp(1);
  replay.land();
  assert.ok(calls > 0);
  assert.equal(replay.world.events.length, 0);
  assert.ok(Math.abs(replay.world.time - 5) < 0.02);
  while (!replay.over) replay.advance();
  assert.equal(hashWorld(replay.world), hashWorld(world));
  const at = replay.world.time;
  replay.advance();
  assert.equal(replay.world.time, at, 'no further than the fight went');
});

/**
 * A replay is sent here and there along a fight, back and forth, past both ends too. `asked` is looked at as soon as it has
 * been told where to go, and `there` once it has caught up, with how many seconds of the fight it showed the picture.
 */
function goAbout(
  asked: (at: number, replay: Replay) => void,
  there: (at: number, replay: Replay, shown: number) => void,
) {
  const { recording } = fight(6);
  const replay = new Replay(recording, 1);
  const seen = { heard: 0 };
  replay.world.onEvent = () => {
    seen.heard++;
  };
  for (const [to, at] of [
    [0.5, 0.5],
    [0.1, 0.1],
    [1, 1],
    [-1, 0],
    [2, 1],
  ]) {
    replay.seek(to);
    asked(at, replay);
    while (!replay.ready) replay.catchUp(1000);
    let shown = 0;
    replay.land((dt) => {
      shown += dt;
    });
    there(at, replay, shown);
  }
  return { replay, seen };
}

test('a replay is where it was asked to be at once, before it has caught up', () => {
  goAbout(
    (at, replay) => assert.ok(Math.abs(replay.position - at) < 1e-3, `sent to ${at}`),
    () => {},
  );
});

test('a replay that is sent to another moment gets there', () => {
  goAbout(
    () => {},
    (at, replay) => {
      assert.ok(Math.abs(replay.position - at) < 1e-3, `gone to ${at}`);
      assert.ok(Math.abs(replay.world.time - at * replay.length) < 0.01);
    },
  );
});

test('going to another moment shows the picture the second before it', () => {
  goAbout(
    () => {},
    (at, replay, shown) =>
      assert.ok(Math.abs(shown - Math.min(1, at * replay.length)) < 0.01, `before ${at}: ${shown}`),
  );
});

test('going to another moment is unheard and leaves no events', () => {
  const { seen } = goAbout(
    () => {},
    (_, replay) => assert.equal(replay.world.events.length, 0),
  );
  assert.equal(seen.heard, 0);
});

test('a replay sent past its end is over, and what plays on is heard again', () => {
  const { replay } = goAbout(
    () => {},
    () => {},
  );
  assert.ok(replay.over);
  assert.ok(replay.world.onEvent);
});

test('what a computer pilot carries from step to step is all in its memory, which leads a long fight the same way', () => {
  // (With a second ship each, which their pilots take over: the first one's has a gun that points backwards.)
  const seats: Seat[] = [
    { ship: byId('talon_interceptor'), skill: 'easy', reserves: [byId('ravager_hulk')] },
    { ship: byId('bastion_carrier'), skill: 'easy', reserves: [byId('talon_interceptor')] },
  ];
  const setup = { game: config, seats, options: {} };
  const world = new World(config, seats, { seed: 3 });
  const pilots = world.ships.map((s) => new AIPilot(world, s, 'easy'));
  const recording = new Recording(setup, world);
  const fields = () =>
    Object.fromEntries(
      Object.entries(pilots[0])
        .filter(([, v]) => typeof v !== 'object' || v === pilots[0].decision)
        .map(([k, v]) => [k, JSON.stringify(v)]),
    );
  const first = fields(),
    changed = new Set<string>(),
    hashes: number[] = [];
  while (!world.over && hashes.length < 90 / world.dt) {
    const inputs = pilots.map((p) => p.update());
    recording.addInputs(inputs);
    world.step(inputs);
    hashes.push(hashWorld(world));
    for (const [k, v] of Object.entries(fields())) if (v !== first[k]) changed.add(k);
  }
  assert.ok(
    world.ships.some((s) => s.nth === 1),
    'a second ship came',
  );
  assert.deepEqual([...changed].sort(), Object.keys(pilots[0].memory()).sort());
  const replay = new Replay(recording);
  replay.seek(1);
  for (const to of [1, 0.9, 0.7, 0.5, 0.3, 0.1]) {
    replay.seek(to);
    while (!replay.ready) replay.catchUp(1000);
    replay.land();
    for (let i = Math.round(to * hashes.length); i < Math.min(hashes.length, to * hashes.length + 600); i++) {
      replay.advance();
      assert.equal(hashWorld(replay.world), hashes[i], `step ${i + 1}, after going to ${to}`);
    }
  }
});

test('steps after the end are not part of the fight, and a fight nobody has lost is not complete', () => {
  const { recording, world, step } = fight(1);
  assert.equal(recording.complete, false);
  world.damageShip(world.ships[1], 999);
  while (!world.over) step();
  assert.equal(recording.complete, true);
  const { steps } = recording;
  for (let i = 0; i < 5; i++) step();
  assert.equal(recording.steps, steps);
  world.loads++; // another world was loaded over it
  assert.equal(recording.complete, false);
});

test("the host's ending confirms a recording if ours went the same way, even if we played on past it", () => {
  for (const [late, off] of [
    [0, 0],
    [8, 0],
    [8, 1e-6],
  ]) {
    const { recording, world, step } = fight(1);
    world.damageShip(world.ships[1], 999);
    while (!world.over) step();
    step(); // the host may play a step or two past the end itself
    const ending = JSON.parse(JSON.stringify(saveWorld(world))) as WorldState;
    ending.ships[0].x += off;
    for (let i = 0; i < late; i++) step();
    recording.hostEnding(ending);
    loadWorld(world, ending);
    assert.equal(recording.complete, off === 0, `${late} steps late, ${off} off`);
  }
});
