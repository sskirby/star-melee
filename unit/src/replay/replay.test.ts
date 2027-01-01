// What a recording of a fight holds, and which part of it a replay shows (src/replay/replay.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config, still, byId, seated } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { assertPlaysOnAs, jumpTo, playToEnd, stepRecorded } from './replay.set-up.ts';
import { near } from '../../support/helpers.ts';
import { Recording, Replay } from '../../../src/replay/replay.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Seat } from '../../../src/sim/world/seats.ts';

/** A fight in which player 1 thrusts for `seconds` and then player 2's ship is lost. */
function fight(seconds: number) {
  const setup = {
    game: still,
    seats: seated([byId('bastion_carrier'), byId('talon_interceptor')], { humans: [true, true] }),
    options: {},
  };
  const world = new Fight(still, setup.seats, { seed: 2 });
  const recording = new Recording(setup, world);
  const step = () => stepRecorded(recording, world, [{ thrust: true }, {}]);
  for (let i = 0; i < Math.round(seconds / world.dt); i++) step();
  return { world, recording, step };
}

/** A fight that player 2 has just lost. */
function decided() {
  const f = fight(1);
  f.world.damageShip(f.world.ships[1], 999);
  while (!f.world.over) f.step();
  return f;
}

test('a replay starts the asked time before the end', () => {
  const { recording } = fight(6);
  const last = new Replay(recording, 2);
  near((recording.steps - last.position * recording.steps) * last.world.dt, 2, 0.01, 'seconds before the end');
});

test('a replay of the whole fight, or of more than there was, starts at its start', () => {
  const { recording } = fight(6);
  assert.equal(new Replay(recording, 60).position, 0);
  assert.equal(new Replay(recording).position, 0);
});

/** A replay of the last second of a fight of 6, caught up a little at a time: how often it had to is `calls`. */
function lastSecond() {
  const { recording, world } = fight(6);
  const replay = new Replay(recording, 1);
  let calls = 0;
  for (; !replay.ready; calls++) replay.catchUp(1);
  replay.land();
  return { replay, world, calls };
}

test('catching up leads to the part to show and leaves no events to draw or hear', () => {
  const { replay, calls } = lastSecond();
  assert.ok(calls > 0);
  assert.equal(replay.world.events.length, 0);
  near(replay.world.time, 5, 0.02);
});

test('from the part it caught up to, a replay plays on to the end of the fight', () => {
  const { replay, world } = lastSecond();
  assert.equal(playToEnd(replay), hashWorld(world));
});

test('a replay goes no further than the fight went', () => {
  const { replay } = lastSecond();
  playToEnd(replay);
  const at = replay.world.time;
  replay.advance();
  assert.equal(replay.world.time, at);
});

/** What a test looks at as a replay is sent about. */
interface Looks {
  /** As soon as it has been told where to go. */
  asked?: (at: number, replay: Replay) => void;
  /** Once it has caught up, with how many seconds of the fight it showed the picture. */
  there?: (at: number, replay: Replay, shown: number) => void;
}

/** A replay is sent here and there along a fight, back and forth, past both ends too. */
function goAbout({ asked, there }: Looks = {}) {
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
    asked?.(at, replay);
    while (!replay.ready) replay.catchUp(1000);
    let shown = 0;
    replay.land((dt) => {
      shown += dt;
    });
    there?.(at, replay, shown);
  }
  return { replay, seen };
}

test('a replay is where it was asked to be at once, before it has caught up', () => {
  goAbout({ asked: (at, replay) => near(replay.position, at, 1e-3, `sent to ${at}`) });
});

test('a replay that is sent to another moment gets there', () => {
  goAbout({
    there: (at, replay) => {
      near(replay.position, at, 1e-3, `gone to ${at}`);
      near(replay.world.time, at * replay.length, 0.01, 'the time');
    },
  });
});

test('going to another moment shows the picture the second before it', () => {
  goAbout({ there: (at, replay, shown) => near(shown, Math.min(1, at * replay.length), 0.01, `before ${at}`) });
});

test('going to another moment is unheard and leaves no events', () => {
  const { seen } = goAbout({ there: (_, replay) => assert.equal(replay.world.events.length, 0) });
  assert.equal(seen.heard, 0);
});

test('a replay sent past its end is over, and what plays on is heard again', () => {
  const { replay } = goAbout();
  assert.ok(replay.over);
  assert.ok(replay.world.onEvent);
});

/** What is plain in a pilot's own fields, and its decision, as text. */
const plainFields = (pilot: AIPilot) =>
  Object.fromEntries(
    Object.entries(pilot)
      .filter(([, v]) => typeof v !== 'object' || v === pilot.decision)
      .map(([k, v]) => [k, JSON.stringify(v)]),
  );

/**
 * A recorded fight of up to 90 s between easy computer pilots, each with a second ship that they take over: the first one's
 * has a gun that points backwards. `changed`: the fields of the first pilot that were ever other than at the start.
 */
function flownByPilots() {
  const seats: Seat[] = [
    { ship: byId('talon_interceptor'), skill: 'easy', reserves: [byId('ravager_hulk')] },
    { ship: byId('bastion_carrier'), skill: 'easy', reserves: [byId('talon_interceptor')] },
  ];
  const setup = { game: config, seats, options: {} };
  const world = new Fight(config, seats, { seed: 3 });
  const pilots = world.ships.map((s) => new AIPilot(world, s, 'easy'));
  const recording = new Recording(setup, world);
  const first = plainFields(pilots[0]),
    changed = new Set<string>(),
    hashes: number[] = [];
  while (!world.over && hashes.length < 90 / world.dt) {
    stepRecorded(
      recording,
      world,
      pilots.map((p) => p.update()),
    );
    hashes.push(hashWorld(world));
    for (const [k, v] of Object.entries(plainFields(pilots[0]))) if (v !== first[k]) changed.add(k);
  }
  return { world, recording, hashes, changed, pilot: pilots[0] };
}

// One test, as the long fight takes a while to fly.
test('what a computer pilot carries from step to step is all in its memory, which leads a long fight the same way', () => {
  const { world, recording, hashes, changed, pilot } = flownByPilots();
  assert.ok(
    world.ships.some((s) => s.nth === 1),
    'a second ship came',
  );
  assert.deepEqual([...changed].sort(), Object.keys(pilot.memory()).sort());
  const replay = new Replay(recording);
  replay.seek(1);
  for (const to of [1, 0.9, 0.7, 0.5, 0.3, 0.1]) {
    jumpTo(replay, to);
    assertPlaysOnAs(replay, hashes, to, 600);
  }
});

test('a fight that nobody has lost is not complete', () => {
  assert.equal(fight(1).recording.complete, false);
});

test('a fight that somebody has lost is complete', () => {
  assert.equal(decided().recording.complete, true);
});

test('steps after the end are not part of the fight', () => {
  const { recording, step } = decided();
  const { steps } = recording;
  for (let i = 0; i < 5; i++) step();
  assert.equal(recording.steps, steps);
});

test('a recording is no longer complete once another world was loaded over its own', () => {
  const { world, recording } = decided();
  world.loads++;
  assert.equal(recording.complete, false);
});

for (const [what, late, off, confirmed] of [
  ['that is ours confirms a recording', 0, 0, true],
  ['that is ours confirms a recording, even if we played on past it', 8, 0, true],
  ['that went another way than ours does not confirm a recording', 8, 1e-6, false],
] as const)
  test(`an ending from the host ${what}`, () => {
    const { world, recording, step } = decided();
    step(); // the host may play a step or two past the end itself
    const ending = JSON.parse(JSON.stringify(saveWorld(world))) as WorldState;
    ending.ships[0].x += off;
    for (let i = 0; i < late; i++) step();
    recording.hostEnding(ending);
    loadWorld(world, ending);
    assert.equal(recording.complete, confirmed);
  });
