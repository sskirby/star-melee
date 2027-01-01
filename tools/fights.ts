// Headless computer-vs-computer fights and what they add up to, for the balance
// tool (tools/simulate.ts). Flying many at once: tools/fight-worker.ts.

import type { ScoreLine } from '../src/pages/shared/score-line.ts';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config/config.ts';
import { Fight } from '../src/sim/fight.ts';
import { AIPilot } from '../src/ai/ai.ts';
import type { CentralBodyKind, GameConfig, ShipConfig } from '../src/config/types.ts';

/** The game's config and ships, as this checkout has them. */
export const loadRoster = () =>
  loadConfig((path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')));

/** A fight nobody has won by now is a draw. */
const MAX_SECONDS = 180;

/** What killed a ship: flying into the central body, a singularity or an asteroid, or the fighting (shots, its own included, and ramming). */
export type Killer = 'centralBody' | 'singularity' | 'asteroid' | 'combat';

/** One ship's side of a fight. */
export interface Side {
  ship: string;
  won: boolean;
  /** What killed it, or null if it lived. */
  killer: Killer | null;
  /** It used its special at least once. */
  usedSpecial: boolean;
}

export interface FightResult {
  sides: [Side, Side];
  body: CentralBodyKind;
  seconds: number;
}

/**
 * The seed of the `k`th fight between two ships, whichever is named first. It is made from
 * their names, so a pairing's fights stay the same whatever else is played and whichever
 * ships are added, and no other pairing or `base` plays the same few central bodies and
 * asteroid fields.
 */
export function fightSeed(base: number, a: string, b: string, k: number): number {
  let hash = 0x811c9dc5; // FNV-1a
  for (const char of [base, ...[a, b].sort()].join(' ')) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return (hash + k) >>> 0;
}

/** Fly fights number `from` up to `to` between two ships. They take turns at each side, so that where a ship starts doesn't favour it. */
export function flyPairing(
  game: GameConfig,
  a: ShipConfig,
  b: ShipConfig,
  seed: number,
  from: number,
  to: number,
): FightResult[] {
  const flown: FightResult[] = [];
  for (let k = from; k < to; k++)
    flown.push(fly(game, ...(k % 2 ? ([b, a] as const) : ([a, b] as const)), fightSeed(seed, a.id, b.id, k)));
  return flown;
}

/** Mark the seats that used their special in this step. */
function noteSpecials(world: Fight, used: boolean[]): void {
  for (const e of world.events) {
    if (e.type === 'ability' && e.slot === 'secondary') used[world.ships.findIndex((s) => s.id === e.id)] = true;
  }
  // Held abilities report no event: they show as the ship's channel while they run.
  world.ships.forEach((s, n) => {
    if (s.channel && s.channel === s.cfg.secondary) used[n] = true;
  });
}

/** Fly one fight to its end. */
export function fly(game: GameConfig, a: ShipConfig, b: ShipConfig, seed: number): FightResult {
  const world = new Fight(game, [a, b], { seed });
  const pilots = world.ships.map((s) => new AIPilot(world, s));
  const usedSpecial = [false, false];
  const steps = Math.round(MAX_SECONDS / world.dt);
  // The world is over a moment after a ship dies, so a kill at the last moment gets to finish.
  for (let i = 0; !world.over && (i < steps || world.ships.some((s) => !s.alive)); i++) {
    world.step(pilots.map((p) => p.update()));
    noteSpecials(world, usedSpecial);
    world.events.length = 0;
  }
  const side = (n: number): Side => {
    const s = world.ships[n];
    return {
      ship: s.cfg.id,
      won: world.winners().includes(n),
      killer: s.alive ? null : (s.crashedInto?.what ?? 'combat'),
      usedSpecial: usedSpecial[n],
    };
  };
  return { sides: [side(0), side(1)], body: world.theme.centralBody.kind, seconds: world.time };
}

/** What one ship's fights add up to. Every share is of the fights it played, from 0 to 1. */
export interface ShipRecord {
  ship: string;
  fights: number;
  winRate: number;
  /** One standard error of the win rate: the true rate is within this of it about two times in three. Two runs differ by about 1.4 times this. */
  error: number;
  draws: number;
  killedBy: { [K in Killer]: number };
  /** Win rate round each kind of central body; null if it never fought there. */
  winRateAt: { [K in CentralBodyKind]: number | null };
  specialUnused: number;
  /** Mean length of a fight. */
  seconds: number;
}

/** Add up the fights `ship` was in. */
export function recordOf(ship: string, all: readonly FightResult[]): ShipRecord {
  const mine = all.flatMap((f) => {
    const n = f.sides.findIndex((s) => s.ship === ship);
    return n < 0 ? [] : [{ fight: f, me: f.sides[n], foe: f.sides[1 - n] }];
  });
  const share = (test: (m: (typeof mine)[number]) => boolean, of = mine) =>
    of.filter(test).length / Math.max(1, of.length);
  const winRateAt = (body: CentralBodyKind) => {
    const there = mine.filter((m) => m.fight.body === body);
    return there.length ? share((m) => m.me.won, there) : null;
  };
  const byFoe = Map.groupBy(mine, (m) => m.foe.ship);
  return {
    ship,
    fights: mine.length,
    winRate: share((m) => m.me.won),
    error: standardError(
      [...byFoe.values()].map((fights) => ({ wins: fights.filter((m) => m.me.won).length, fights: fights.length })),
    ),
    draws: share((m) => !m.me.won && !m.foe.won),
    killedBy: {
      centralBody: share((m) => m.me.killer === 'centralBody'),
      singularity: share((m) => m.me.killer === 'singularity'),
      asteroid: share((m) => m.me.killer === 'asteroid'),
      combat: share((m) => m.me.killer === 'combat'),
    },
    winRateAt: { planet: winRateAt('planet'), star: winRateAt('star'), blackHole: winRateAt('blackHole') },
    specialUnused: share((m) => !m.me.usedSpecial),
    seconds: mine.reduce((t, m) => t + m.fight.seconds, 0) / Math.max(1, mine.length),
  };
}

/**
 * The standard error of a win rate over several opponents. Which opponents are easy is not
 * chance, so only the luck within each pairing counts. A win and a loss are added to each
 * pairing when judging its luck, or a few fights that all went one way would look certain.
 * (It overstates the error of a ship that nearly always wins or loses, most with few fights.)
 */
export function standardError(pairings: readonly { wins: number; fights: number }[]): number {
  const total = pairings.reduce((n, p) => n + p.fights, 0);
  const variance = pairings.reduce((v, { wins, fights }) => {
    const rate = (wins + 1) / (fights + 2);
    return v + fights * rate * (1 - rate);
  }, 0);
  return Math.sqrt(variance) / Math.max(1, total);
}

/** The straight line that fits these ships' scores best (least squares), or null if they all win equally often. */
export function fitScores(ships: readonly { score: number; winRate: number }[]): ScoreLine | null {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const rate = mean(ships.map((s) => s.winRate)),
    score = mean(ships.map((s) => s.score));
  const spread = ships.reduce((n, s) => n + (s.winRate - rate) ** 2, 0);
  if (!(spread > 0)) return null;
  const perWin = ships.reduce((n, s) => n + (s.winRate - rate) * (s.score - score), 0) / spread;
  return { base: score - perWin * rate, perWin };
}
