// A fight of the pilot arena as it is kept in a file: its seed, its ships and what was pressed, from which the game plays it
// again (src/replay.ts). It holds for the release whose rules it was flown by and no other, so each release flies its own
// (tools/arena-fights.ts).

import { Recording } from './replay.ts';
import type { Seat } from './seats.ts';
import type { Skill } from './skill.ts';
import { World } from './sim.ts';
import type { GameConfig, ShipConfig } from './types.ts';

/** The file that the arena's page fetches. */
export interface SavedFights {
  /** The release whose rules they were flown by (src/release.ts). */
  release: string;
  fights: SavedFight[];
}

export interface SavedFight {
  /** Who flies, by their ids in pilots/arena/results.json. */
  seats: [string, string];
  /** The kind of ship that both fly. */
  ship: string;
  seed: number;
  /** What each pressed, packed (packKeys). */
  keys: [number[], number[]];
  /** What the first seat got: 1 for a win, 0 for a loss, a half for a draw. */
  points: number;
  seconds: number;
}

/** Keys are held for many steps: each change of them, followed by for how many steps it stays. */
export function packKeys(steps: readonly number[]): number[] {
  const packed: number[] = [];
  for (const keys of steps) if (packed.length && packed.at(-2) === keys) packed[packed.length - 1]++; else packed.push(keys, 1);
  return packed;
}

export function unpackKeys(packed: readonly number[]): number[] {
  const steps: number[] = [];
  for (let n = 0; n < packed.length; n += 2) for (let i = 0; i < packed[n + 1]; i++) steps.push(packed[n]);
  return steps;
}

/** The fight, to play again with a Replay. `skills`: how well each seat's computer pilot flies, if one flew there. */
export function recordingOf(game: GameConfig, ships: readonly ShipConfig[], fight: SavedFight, skills: readonly (Skill | undefined)[]): Recording {
  const ship = ships.find((s) => s.id === fight.ship);
  if (!ship) throw new Error(`No such ship: ${fight.ship}`);
  // (A computer pilot flies again: it draws from the world's random numbers.)
  const seats = skills.map((skill): Seat => (skill ? { ship, skill } : { ship, human: true }));
  const recording = new Recording({ game, seats, options: {} }, new World(game, seats, { seed: fight.seed }));
  const [one, two] = fight.keys.map(unpackKeys);
  one.forEach((keys, step) => { recording.add([keys, two[step]]); });
  return recording;
}
