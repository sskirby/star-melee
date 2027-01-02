// How a fight of the campaign ended, read off its world in one place: what the campaign settles its losses and gains by
// (`Campaign.settle`), and what the headline of its result says (`fightHeadline` in src/campaign/fight-words.ts).

import { returningCrew } from '../sim/gates/phoenix.ts';
import { type TaskKind, taskKindOf } from '../sim/tasks/tasks.ts';
import { wardLost } from '../sim/tasks/ward.ts';
import type { FittedShip } from '../config/types.ts';
import type { Ship } from '../sim/world/entities.ts';
import { lastFlown, partnersOf } from '../sim/world/fleets.ts';
import { isGuest } from '../sim/world/seats.ts';
import type { World } from '../sim/world/world.ts';
import { NO_SIDE, OURS, type Side, THEIRS } from '../sim/world/sides.ts';

export type Who = 'us' | 'them' | 'nobody';

/** What became of what there was to do in a fight besides beating the others. */
export type TaskResult =
  /** There was nothing else to do, or the fight was decided without it. */
  | { kind: 'none' }
  /** Ours lasted until the time was up. */
  | { kind: 'lasted' }
  /** So many of the transports were stopped. `over`: each of them was, or is through. Otherwise none of ours was left to see to that. */
  | { kind: 'convoy'; stopped: number; over: boolean }
  /** Who has the wreck: nobody if it burned up. */
  | { kind: 'wreck'; to: Who }
  /** Whether the ship to protect is safe. */
  | { kind: 'ward'; safe: boolean };

export interface FightResult {
  /** The crew left in each ship of both sides: see `crewLeft`. */
  crew: { ours: readonly number[]; theirs: readonly number[] };
  /** How many of our ships came in. */
  flew: number;
  /** The rebels (ids) who are left. */
  rebels: string[];
  winner: Who;
  /** Ships of ours, not only of those who joined in, flew out through the way out. */
  gotAway: boolean;
  task: TaskResult;
}

export const fightResultOf = (world: World): FightResult => ({
  crew: { ours: crewLeft(world, OURS), theirs: crewLeft(world, THEIRS) },
  flew: flewIn(world, OURS),
  rebels: rebelsLeft(world),
  winner: winnerOf(world),
  gotAway: ownShipsGotAway(world),
  task: taskResultOf(world),
});

/**
 * How much crew each ship of a side has left after a fight, in the order of its fleet: 0 for those that were lost, and
 * all they came with for those that never flew. Crew still out in drones fly home.
 */
export function crewLeft(world: World, side: Side): number[] {
  if (!world.sides.includes(side)) return []; // (nobody was there)
  const flown = fleetOf(world, side),
    flew = flewIn(world, side);
  const fleet: readonly FittedShip[] = world.fleets[world.ships.indexOf(flown[0])];
  return fleet.map((cfg, nth) => {
    if (nth >= flew) return cfg.aboard ?? cfg.crew;
    if (world.phoenix && flown.some((s) => s.nth === nth && s.returns)) return returningCrew(cfg, world.phoenix); // (it was still on its way back)
    const ship = flown.find((s) => s.nth === nth && (s.alive || s.flewOff));
    if (!ship) return 0;
    const out = world.drones
      .filter((d) => d.alive && d.owner === ship && d.ab.crewFromShip)
      .reduce((sum, d) => sum + Math.max(0, Math.round(d.crew)), 0);
    return Math.min(ship.crewMax, Math.max(1, ship.crew + out));
  });
}

/** The crew of a ship before a fight that cost it some, and after. */
export interface CrewLoss {
  before: number;
  after: number;
}

/** What a fight cost each of our ships in crew, in the order of the fleet: null for those that lost nobody, or were lost themselves. */
export function crewLosses(world: World): (CrewLoss | null)[] {
  const fleet: readonly FittedShip[] = world.fleets[world.ships.indexOf(fleetOf(world, OURS)[0])];
  return crewLeft(world, OURS).map((after, nth) => {
    const before = fleet[nth].aboard ?? fleet[nth].crew;
    return after > 0 && after < before ? { before, after } : null;
  });
}

/** How many ships of a side came into a fight: one that is lost only brings in the next after a while. */
export const flewIn = (world: World, side: Side): number => 1 + lastFlown(fleetOf(world, side));

/** The ships of a side in this fight, but for those of rebels who joined in. */
const fleetOf = (world: World, side: Side): Ship[] => partnersOf(world, world.ships.find((s) => s.side === side)!);

/** The rebels (ids) that weren't destroyed in this fight. */
export const rebelsLeft = (world: World): string[] =>
  world.ships
    .flatMap((s, i) =>
      world.seats[i].joins
        ? world.fleets[i].filter((_, k) => k > s.nth || (k === s.nth && (s.alive || s.flewOff || s.onCall)))
        : [],
    )
    .map((s) => s.id);

/** Who won. (To lose the ship that ours were to protect is no draw, though nobody else was there.) */
function winnerOf({ winner, ward }: World): Who {
  if (winner === OURS) return 'us';
  return winner === THEIRS || ward ? 'them' : 'nobody';
}

/** (Once the task is done, it is the ships of the others that were sent off.) */
const ownShipsGotAway = (world: World): boolean =>
  !world.decided && world.ships.some((s, i) => s.side === OURS && s.flewOff && !isGuest(world.seats[i]));

function taskResultOf(world: World): TaskResult {
  const kind = taskKindOf(world);
  return (kind && TASK_RESULTS[kind](world)) ?? { kind: 'none' };
}

/** What became of each kind of task, or null if the fight was decided without it. */
const TASK_RESULTS: Readonly<Record<TaskKind, (world: World) => TaskResult | null>> = {
  ward: (world) => (world.decided || wardLost(world) ? { kind: 'ward', safe: world.decided } : null),
  tugOfWar: wreckResult,
  towJob: wreckResult,
  convoy: ({ convoys: [{ caught }], decided }) => ({ kind: 'convoy', stopped: caught, over: decided }),
  holdOut: ({ decided }) => (decided ? { kind: 'lasted' } : null),
};

/** Who has the wreck, or null if nobody has brought it in and it hasn't burned up either. */
function wreckResult({ towedBy }: World): TaskResult | null {
  return towedBy === null ? null : { kind: 'wreck', to: whoGotIt(towedBy) };
}

/** Who a wreck went to, by `World.towedBy`. */
function whoGotIt(towedBy: Side): Who {
  if (towedBy === NO_SIDE) return 'nobody';
  return towedBy === OURS ? 'us' : 'them';
}

/** Have ours done what there was to do? Of a convoy, some have to be stopped, and the rest be through. */
export function isTaskDone(task: TaskResult): boolean {
  switch (task.kind) {
    case 'none':
      return false;
    case 'lasted':
      return true;
    case 'convoy':
      return task.over && task.stopped > 0;
    case 'wreck':
      return task.to === 'us';
    case 'ward':
      return task.safe;
  }
}
