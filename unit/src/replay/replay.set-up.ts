// Recording a fight a step at a time, going about in a replay of it, and ships about to be lost (not a test file itself).
import assert from 'node:assert/strict';
import type { Input } from '../../../src/config/types.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import type { Recording, Replay } from '../../../src/replay/replay.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';

/** One step of a fight with these keys, which its recording takes down. */
export function stepRecorded(recording: Recording, world: Fight, keys: Input[] | Partial<Input>[]): void {
  recording.addInputs(keys as Input[]);
  world.step(keys);
}

/** Plays a replay to its end, and gives back the fight it then shows, as its hash. */
export function playToEnd(replay: Replay): number {
  while (!replay.over) replay.advance();
  return hashWorld(replay.world);
}

/** Sends a replay to this share of its fight, and waits there until it shows it. */
export function jumpTo(replay: Replay, to: number): void {
  replay.seek(to);
  while (!replay.ready) replay.catchUp(1000);
  replay.land();
}

/** From this share of the fight on, the replay plays so many steps as the fight went: `hashes` has it after each step. */
export function assertPlaysOnAs(replay: Replay, hashes: readonly number[], from: number, steps: number): void {
  for (let i = Math.round(from * hashes.length); i < hashes.length && i < from * hashes.length + steps; i++) {
    replay.advance();
    if (hashWorld(replay.world) !== hashes[i])
      assert.fail(`differs from step ${i + 1} of ${hashes.length}, after going to ${from}`);
  }
}

/** Down to one crew, right at the planet and flying into it at this speed. */
export function aboutToCrash(w: Fight, s: Ship, speed: number): void {
  const { x, y, r } = w.centralBody;
  Object.assign(s, { crew: 1, x: x - r - s.r - 2, y, vx: speed, vy: 0 });
}
