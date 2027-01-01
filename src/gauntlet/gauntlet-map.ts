// The map of a gauntlet run: a column of stops for each step on the way, with ways from each to some of the next
// (config/gauntlet.json, `fights[].stops`). The player picks a way after each stop. It follows from the run's seed alone, so
// that all of it can be shown from the start and a run can be played again. How a run goes along it is in src/gauntlet/gauntlet.ts.
//
// Pure TypeScript with no DOM, so the tests and tools run it in Node.

import type { GauntletConfig, GauntletFight, GauntletMission, ShipConfig, StopKind } from '../config/types.ts';
import { makeRng, shuffled, type Rng, hashText } from '../maths/util.ts';

/** One place on the map. */
export interface Stop {
  kind: StopKind;
  /** What there is to do at a mission or a boss. */
  mission?: GauntletMission;
  /** How high in its column it lies, from 0 at the top to 1. */
  y: number;
  /** The stops of the next column that a way leads to, by their place in it. */
  to: number[];
}

/** The stops of each column, from the top down. */
export type GauntletMap = readonly (readonly Stop[])[];

/** Sets the draws of the map apart from those of the ships that come. */
const MAP_SEED = 0x3a97;
/** A way leads to a stop at most this much higher or lower, if there is a choice. */
const STEEPEST = 0.5;

/** The map of a run: which kinds there are in each column is in the config, and where they lie, the ways and the missions are rolled. */
export function rollMap({ fights, missions }: Pick<GauntletConfig, 'fights' | 'missions'>, seed: number): GauntletMap {
  const rng = makeRng((seed ^ MAP_SEED) >>> 0),
    nextMission = missionsInTurn(missions, rng);
  const map = fights.map(({ stops = ['ship'], boss }, i) => {
    const isEnd = i === 0 || i === fights.length - 1,
      kinds = i ? shuffled(stops, rng) : stops.slice(0, 1); // (a run begins with a fight, not with a choice)
    const takeMissionFor = (kind: StopKind) => {
      if (kind === 'boss') return boss;
      return kind === 'mission' ? nextMission() : undefined;
    };
    return kinds.map((kind, k): Stop => {
      const mission = takeMissionFor(kind);
      return {
        kind: isPossible(kind, mission, isEnd) ? kind : 'ship',
        ...(mission && { mission }),
        y: (k + 0.5) / kinds.length,
        to: [],
      };
    });
  });
  map.slice(0, -1).forEach((column, i) => lay(column, map[i + 1], rng));
  return map;
}

/** Rolls one mission after the other. Each comes once before any comes again. */
function missionsInTurn(missions: readonly GauntletMission[], rng: Rng): () => GauntletMission | undefined {
  let left: GauntletMission[] = [];
  return () => {
    if (!left.length) left = shuffled(missions, rng);
    return left.pop();
  };
}

/** A mod may have a mission or a boss without saying which, or begin or end at a dock. */
function isPossible(kind: StopKind, mission: GauntletMission | undefined, isEnd: boolean): boolean {
  if (kind === 'boss' || kind === 'mission') return !!mission;
  return kind !== 'dock' || !isEnd;
}

/**
 * Lay the ways from one column to the next. From the top down: after each way, the next one leaves the stop below or leads to the
 * one below, which of the two is rolled unless one is too steep. So each stop has a way to it and one that leads on, and none cross.
 */
function lay(from: readonly Stop[], to: readonly Stop[], rng: Rng): void {
  const steep = (i: number, k: number) => Math.abs(from[i].y - to[k].y);
  from[0].to.push(0);
  for (let i = 0, k = 0; i < from.length - 1 || k < to.length - 1; ) {
    const leaves = i < from.length - 1 ? steep(i + 1, k) : Infinity,
      leads = k < to.length - 1 ? steep(i, k + 1) : Infinity;
    if (Math.max(leaves, leads) > STEEPEST ? leaves < leads : rng() < 0.5) i++;
    else k++;
    from[i].to.push(k);
  }
}

/** The stops of column `at` that can still be reached from place `from` of column `since`. */
export function reachable(map: GauntletMap, since: number, from: number, at: number): number[] {
  let places = [from];
  for (let i = since; i < at; i++) places = [...new Set(places.flatMap((p) => map[i][p].to))];
  return places;
}

/**
 * The ships of the aces, `each` of them for every column: with the scores of what comes there, but none that comes in
 * another fight or is a player's own, while there are others. Rolled ship by ship, so that a new one in the game changes few of them.
 */
export function rollAces(
  ships: readonly ShipConfig[],
  { fights }: { fights: readonly Pick<GauntletFight, 'score'>[] },
  taken: readonly ShipConfig[],
  seed: number,
  each = 1,
): ShipConfig[][] {
  const used = new Set(taken.map((s) => s.id));
  return fights.map(({ score }, i) =>
    Array.from({ length: each }, () => {
      const others = ships.filter((s) => !used.has(s.id)),
        draw = (s: ShipConfig) => hashText(`${seed} ace ${i} ${s.id}`);
      const [ace] = nearestTo(score, others.length ? others : ships).sort((a, b) => (draw(a) < draw(b) ? -1 : 1));
      used.add(ace.id);
      return ace;
    }),
  );
}

/** The ships with a score in this range, or if there are none, those that are the least outside it. */
function nearestTo([min, max]: GauntletFight['score'], ships: readonly ShipConfig[]): ShipConfig[] {
  const off = (s: ShipConfig) => Math.max(0, min - s.score, s.score - max),
    nearest = Math.min(...ships.map(off));
  return ships.filter((s) => off(s) === nearest);
}
