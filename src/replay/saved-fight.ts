// A fight of the pilot arena as it is kept in a file: its seed, its ships and what was pressed, from which the game plays it
// again (src/replay/replay.ts). Once the game's rules have changed it may go another way than it did, and the page shows it as it goes now.
// pilots/arena-fights.ts flies them anew, and tells how many still go as they did.

import { AIPilot } from '../ai/ai.ts';
import { unpackInput } from './packed-input.ts';
import { Recording } from './replay.ts';
import type { Seat } from '../sim/world/seats.ts';
import { Fight } from '../sim/fight.ts';
import type { GameConfig, ShipConfig, Skill } from '../config/types.ts';

/** After this many seconds a fight that nobody has won is a draw. */
export const LONGEST_FIGHT = 180;

/** The file that the arena's page fetches. */
export interface SavedFights {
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
  for (const keys of steps)
    if (packed.length && packed.at(-2) === keys) packed[packed.length - 1]++;
    else packed.push(keys, 1);
  return packed;
}

export function unpackKeys(packed: readonly number[]): number[] {
  const steps: number[] = [];
  for (let n = 0; n < packed.length; n += 2) for (let i = 0; i < packed[n + 1]; i++) steps.push(packed[n]);
  return steps;
}

/**
 * The fight, to play again with a Replay. `skills`: how well each seat's computer pilot flies, if one flew there.
 *
 * It is flown here once, unseen, to find its end by today's rules. That may come before the keys run out. If they run out between
 * the deciding blow and the end, it goes on without them. Who won: winnerOf.
 */
export function recordingOf(
  game: GameConfig,
  ships: readonly ShipConfig[],
  fight: SavedFight,
  skills: readonly (Skill | undefined)[],
): Recording {
  const ship = ships.find((s) => s.id === fight.ship);
  if (!ship) throw new Error(`No such ship: ${fight.ship}`);
  // (A computer pilot flies again: it draws from the world's random numbers.)
  const seats = skills.map((skill): Seat => (skill ? { ship, skill } : { ship, human: true }));
  const world = new Fight(game, seats, { seed: fight.seed }),
    recording = new Recording({ game, seats, options: {} }, world);
  const pilots = skills.map((skill, n) => (skill ? new AIPilot(world, world.ships[n], skill) : null));
  flyUnseen(world, recording, pilots, fight.keys);
  return recording;
}

/** Fly the fight to its end by these keys and the computer pilots, taking down what was pressed. */
function flyUnseen(
  world: Fight,
  recording: Recording,
  pilots: readonly (AIPilot | null)[],
  packed: SavedFight['keys'],
): void {
  const [one, two] = packed.map(unpackKeys);
  for (let step = 0; !world.over && (step < one.length || world.endTimer !== null); step++) {
    const keys = [one[step] ?? 0, two[step] ?? 0];
    recording.add(keys);
    world.step(pilots.map((p, n) => p?.update() ?? unpackInput(keys[n])));
    world.events.length = 0;
  }
}

/** The seat that won a fight of recordingOf. Unknown: by today's rules both still fly when the keys run out. */
export function winnerOf({ world }: Recording): number | 'nobody' | 'unknown' {
  if (!world.over && world.time < LONGEST_FIGHT - world.dt) return 'unknown';
  return world.winners()[0] ?? 'nobody';
}
