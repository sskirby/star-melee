// The fights that rate pilots: who meets whom, in which ships, and flying one of them.
//
// Each arena is flown twice, with the pilots in each other's places and ships, so that neither a good place to start nor a
// strong ship is mistaken for a good pilot. The two ships are of the same kind, or of two kinds in mixed fights.

import { loadRoster, type Killer } from '../tools/fights.ts';
import { AIPilot } from '../src/ai/ai.ts';
import { Fight } from '../src/sim/fight.ts';
import { packInput } from '../src/replay/packed-input.ts';
import { LONGEST_FIGHT, packKeys } from '../src/replay/saved-fight.ts';
import { GuestPilot, type Faults } from './guest-pilot.ts';
import type { Ship } from '../src/sim/world/entities.ts';
import type { CentralBodyKind, GameConfig, Input, ShipConfig, Slot, Skill } from '../src/config/types.ts';

/** Somebody who flies: a guest pilot's code, or the game's own computer pilot. */
export interface Entrant {
  name: string;
  code?: string;
  skill?: Skill;
  /** Never presses the key of this ability, whatever its pilot says: to see what the ability is worth to it. */
  without?: Slot;
}

/** The computer pilots, which take part so that a rating means something. */
export const COMPUTERS: readonly Entrant[] = (['easy', 'normal', 'hard'] as const).map((skill) => ({
  name: `computer: ${skill}`,
  skill,
}));

/**
 * The ships that pilots are tried out in while they are written, and the ones they are rated in. Every kind of ability of
 * the second list is in the first, but no ship is in both: a pilot has to read what its ship does, not know it by heart.
 */
export const PRACTICE_SHIPS = [
  'talon_interceptor',
  'iron_swarm',
  'tomb_scythe',
  'shard_lattice',
  'umbral_weaver',
  'concord_explorer',
] as const;
export const RATED_SHIPS = [
  'torch_corvette',
  'wraithsong_corsair',
  'hive_kraken',
  'teardrop_probe',
  'polite_disagreement',
  'psion_arbiter',
] as const;

/** A fight nobody has won by now is a draw. */
export const MAX_SECONDS = LONGEST_FIGHT;

/** The crew a ship had left, and what destroyed it, if anything did. */
export interface End {
  crew: number;
  killer: Killer | null;
}

/** One fight to fly: the entrants (their places in the list) in the order of their seats. Fights with the same `arena` are the same but for who sits where. */
export interface Bout {
  seats: [number, number];
  ship: string;
  /** What the second seat flies, if not the same. */
  otherShip?: string;
  seed: number;
  arena: number;
  /** Keep what each pilot pressed. */
  record?: boolean;
}

export interface Result extends Bout {
  /** What the first seat got: 1 for a win, 0 for a loss, a half for a draw. */
  points: number;
  seconds: number;
  /** What was in the middle, and how each ship came out of it. */
  body: CentralBodyKind;
  ends: [End, End];
  /** What went wrong with each pilot, and what it logged. */
  faults: [Faults, Faults];
  logs: [string[], string[]];
  /** What each pressed, if that was asked for: see packKeys in src/replay/saved-fight.ts. */
  keys?: [number[], number[]];
}

/** Every two of these ships, for mixed fights: in an order in which each ship comes up about as often as the others, however few are flown. */
export function pairsOf(ships: readonly string[]): [string, string][] {
  // As in a round robin: in each round every ship meets one other (or nobody, once, if there is an odd one), and for the
  // next round all but the first move up a place.
  const [first, ...others] = ships.length % 2 ? [null, ...ships] : ships,
    pairs: [string, string][] = [];
  for (let round = 0; round < others.length; round++) {
    const circle = [first, ...others.slice(round), ...others.slice(0, round)];
    for (let n = 0; n < circle.length / 2; n++) {
      const one = circle[n],
        other = circle.at(-1 - n)!;
      if (one !== null) pairs.push([one, other]);
    }
  }
  return pairs;
}

/** All fights of everybody against everybody else: `arenas` for each pair, each flown twice. The ships, or pairs of two kinds, take turns. */
export function schedule(
  entrants: number,
  ships: readonly (string | readonly [string, string])[],
  arenas: number,
  seed: number,
): Bout[] {
  const bouts: Bout[] = [];
  for (let a = 0; a < entrants; a++)
    for (let b = a + 1; b < entrants; b++) {
      // Every pair meets in the same arenas, so nobody gets easier ones.
      for (let n = 0; n < arenas; n++)
        for (const seats of [
          [a, b],
          [b, a],
        ] as const) {
          const flown = ships[n % ships.length],
            [ship, otherShip] = typeof flown === 'string' ? [flown] : flown;
          bouts.push({
            seats: [...seats],
            ship,
            ...(otherShip === undefined ? {} : { otherShip }),
            seed: (seed + n) >>> 0,
            arena: n,
          });
        }
    }
  return bouts;
}

type Roster = Awaited<ReturnType<typeof loadRoster>>;

export async function flyBout(
  { game, ships }: Roster,
  entrants: readonly Entrant[],
  bout: Bout,
  onThinking?: (seat: number | null) => void,
  seconds = MAX_SECONDS,
): Promise<Result> {
  const [ship, otherShip] = [bout.ship, bout.otherShip ?? bout.ship].map((id) => {
    const found = ships.find((s) => s.id === id);
    if (!found) throw new Error(`No such ship: ${id}`);
    return found;
  });
  return {
    ...bout,
    ...(await duel(
      game,
      [ship, otherShip],
      bout.seats.map((n) => entrants[n]),
      bout,
      seconds,
      onThinking,
    )),
  };
}

const endOf = (s: Ship): End => ({
  crew: Math.max(0, s.crew),
  killer: s.alive ? null : (s.crashedInto?.what ?? 'combat'),
});

/** Who presses the keys of each seat: its guest pilot, boarded, or the game's own computer pilot. */
async function boardPilots(
  world: Fight,
  seats: readonly Entrant[],
  most: number,
  onThinking?: (seat: number | null) => void,
) {
  const guests: (GuestPilot | null)[] = [],
    pilots: { update(): Input }[] = [];
  for (const [n, { code, skill }] of seats.entries()) {
    const guest =
      code === undefined
        ? null
        : await GuestPilot.board(world, n, code, { seconds: most, onThinking: (at) => onThinking?.(at ? n : null) });
    guests.push(guest);
    pilots.push(guest ?? new AIPilot(world, world.ships[n], skill));
  }
  return { guests, pilots };
}

/** Fly the fight to its end, or to `most` seconds. Returns what each seat pressed, if that is to be kept. */
function flyToEnd(
  world: Fight,
  pilots: readonly { update(): Input }[],
  seats: readonly Entrant[],
  most: number,
  record: boolean | undefined,
): [number[], number[]] {
  const steps = Math.round(most / world.dt);
  const pressed: [number[], number[]] = [[], []];
  // The world is over a moment after a ship dies, so a kill at the last moment gets to finish.
  for (let i = 0; !world.over && (i < steps || world.ships.some((s) => !s.alive)); i++) {
    const inputs = pilots.map((p, n) => (seats[n].without ? { ...p.update(), [seats[n].without]: false } : p.update()));
    if (record) for (const seat of [0, 1]) pressed[seat].push(packInput(inputs[seat]));
    world.step(inputs);
    world.events.length = 0;
  }
  return pressed;
}

async function duel(
  game: GameConfig,
  ships: readonly ShipConfig[],
  seats: readonly Entrant[],
  { seed, record }: Bout,
  most: number,
  onThinking?: (seat: number | null) => void,
): Promise<Omit<Result, keyof Bout>> {
  const world = new Fight(game, ships, { seed });
  const { guests, pilots } = await boardPilots(world, seats, most, onThinking);
  const pressed = flyToEnd(world, pilots, seats, most, record);
  const won = world.winners(),
    both = <T>(of: (g: GuestPilot | null) => T): [T, T] => [of(guests[0]), of(guests[1])];
  return {
    points: pointsOf(won),
    seconds: world.time,
    body: world.theme.centralBody.kind,
    ends: [endOf(world.ships[0]), endOf(world.ships[1])],
    faults: both((g) => g?.faults ?? { count: 0, first: null, grounded: false }),
    logs: both((g) => g?.log() ?? []),
    ...(record ? { keys: [packKeys(pressed[0]), packKeys(pressed[1])] } : {}),
  };
}

/** What the pilot in the first seat gets for a fight that these seats won: half for a draw. */
function pointsOf(won: readonly number[]): number {
  if (!won.length) return 0.5;
  return won.includes(0) ? 1 : 0;
}
