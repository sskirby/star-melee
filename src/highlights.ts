// The moments of a fight worth seeing again: crashes with their roasts, ships that took each other out, one that outlasted several,
// a narrow win and the blow that decided it. A Recording (src/replay.ts) notes each lost ship as the fight goes, and this picks
// from those once it is over. Game (src/main.ts) plays them before the result. The numbers and lines: "highlights" in config/game.json.
// No DOM in here.

import type { World } from './sim.ts';
import { isRoasted, lossOf, pickLine, roast, type Loss } from './roast.ts';
import type { GameConfig, HighlightsConfig } from './types.ts';

/** A ship that was still flying as another was lost. */
interface Survivor { id: number; side: number; ship: string }

/** A ship lost in a fight, after this many steps of it. `rival`: the id of the enemy nearest to it just then. (A fight doesn't know whose hits they were.) */
export interface FightLoss extends Loss { step: number; id: number; side: number; rival: number | undefined; survivors: Survivor[] }

/** The best kinds first: which are kept if there are too many. */
const KINDS = ['crash', 'close', 'trade', 'streak', 'final'] as const;
export type HighlightKind = (typeof KINDS)[number];

/** What to play again: the steps from `start` to `end`. The ship of `seat` is lost at step `at`, which is when the `lines` are told. */
export interface Highlight { kind: HighlightKind; start: number; at: number; end: number; seat: number; lines: string[] }

/** A fight, as far as its highlights go. */
export interface FightStory { losses: readonly FightLoss[]; steps: number; world: World }

/** Add the ships that have been lost since the last look. (One that is back, as the host of an online match had it alive, was never lost.) */
export function noteLosses(losses: FightLoss[], world: World, step: number): void {
  if (world.ships.every((s) => s.alive) && !losses.length) return; // (nearly every step)
  const back = losses.findIndex((l) => world.ships.some((s) => s.alive && s.id === l.id));
  if (back >= 0) losses.splice(back, 1);
  const known = new Set(losses.map((l) => l.id));
  world.ships.forEach((s, seat) => {
    if (s.alive || s.onCall || s.left || known.has(s.id)) return;
    const enemies = world.ships.filter((o) => o.side !== s.side && !known.has(o.id)); // (with one lost on the same step)
    const rival = enemies.toSorted((a, b) => world.arena.distance(s, a) - world.arena.distance(s, b))[0]?.id;
    const survivors = world.ships.filter((o) => o.alive).map((o) => ({ id: o.id, side: o.side, ship: o.cfg.name }));
    losses.push({ ...lossOf(world, seat, s), step, id: s.id, side: s.side, rival, survivors });
  });
}

/** Every roast that a fight has earned, in the order its ships were lost. */
export function fightRoasts({ losses, world }: FightStory, { roasts }: GameConfig): string[] {
  const said = new Set<string>();
  return losses.flatMap((l) => roast(l, roasts, world.seed, said) ?? []);
}

interface Moment { kind: HighlightKind; loss: FightLoss; from: number; words: Record<string, string | number> }

/** The one ship that its side has left. */
const lastOf = (loss: FightLoss, side: number): Survivor | null => {
  const left = loss.survivors.filter((s) => s.side === side);
  return left.length === 1 ? left[0] : null;
};

/** The ships that took each other out: rivals lost within `tradeSeconds`. */
function trades(losses: readonly FightLoss[], within: number): Moment[] {
  return losses.flatMap((loss, i): Moment[] => {
    const other = losses.slice(0, i).findLast((l) => l.rival === loss.id && loss.step - l.step <= within);
    return other ? [{ kind: 'trade', loss, from: other.step, words: { ship: other.ship, other: loss.ship === other.ship ? `the other ${loss.ship}` : loss.ship } }] : [];
  });
}

/** The ships that saw `least` rivals go or more while they flew without a partner, each as the last of those went. */
function streaks(losses: readonly FightLoss[], least: number): Moment[] {
  const best = new Map<number, Moment & { count: number }>();
  for (const loss of losses) {
    for (const side of new Set(loss.survivors.map((s) => s.side))) {
      const hero = lastOf(loss, side);
      if (!hero || hero.id !== loss.rival) continue;
      const count = (best.get(hero.id)?.count ?? 0) + 1;
      best.set(hero.id, { kind: 'streak', loss, from: loss.step, count, words: { ship: hero.ship, count } });
    }
  }
  return [...best.values()].filter((m) => m.count >= least);
}

/** The loss that ended the fight, if one did: a narrow win, or just the last blow of several. */
function ending({ losses, steps, world }: FightStory, { closeCrewShare }: HighlightsConfig): Moment[] {
  const loss = losses.at(-1);
  if (!loss || (steps - loss.step) * world.dt > world.game.match.endDelay + 0.5) return [];
  const last = world.winner !== null && world.winner !== loss.side ? lastOf(loss, world.winner) : null, winner = world.ships.find((s) => s.alive && s.id === last?.id);
  if (winner && winner.crew <= closeCrewShare * winner.crewMax) return [{ kind: 'close', loss, from: loss.step, words: { ship: winner.cfg.name, crew: winner.crew } }];
  return losses.length > 1 ? [{ kind: 'final', loss, from: loss.step, words: { ship: loss.ship } }] : [];
}

/** What to play again of a fight that is over, in the order it happened. Nothing if there is only the last blow. */
export function highlightsOf(story: FightStory, { roasts, highlights: cfg }: GameConfig): Highlight[] {
  const { losses, steps, world } = story, inSteps = (seconds: number) => Math.round(seconds / world.dt), said = new Set<string>();
  const crashes = losses.filter((l) => isRoasted(l, roasts)).map((loss): Moment => ({ kind: 'crash', loss, from: loss.step, words: {} }));
  const all = [...crashes, ...trades(losses, inSteps(cfg.tradeSeconds)), ...streaks(losses, cfg.streak), ...ending(story, cfg)];
  if (all.every((m) => m.kind === 'final')) return [];
  const rank = (m: { kind: HighlightKind }) => KINDS.indexOf(m.kind);
  // One for each loss at most: what is best about it.
  const best = all.toSorted((a, b) => rank(a) - rank(b)).filter((m, i, sorted) => i === sorted.findIndex((o) => o.loss === m.loss)).slice(0, cfg.most);
  const clips: Highlight[] = [];
  for (const { kind, loss, from, words } of best.toSorted((a, b) => a.loss.step - b.loss.step)) {
    const line = kind === 'crash' ? roast(loss, roasts, world.seed, said) : lineFor(cfg.lines[kind], loss, world.seed, words);
    const clip: Highlight = { kind, start: Math.max(0, from - inSteps(cfg.secondsBefore)), at: loss.step, end: Math.min(steps, loss.step + inSteps(cfg.secondsAfter)), seat: loss.seat, lines: line ? [line] : [] };
    const before = clips.at(-1);
    // Two that overlap are played as one.
    if (before && clip.start < before.end) Object.assign(before, { kind: rank(clip) < rank(before) ? kind : before.kind, end: clip.end, lines: [...before.lines, ...clip.lines] });
    else clips.push(clip);
  }
  return clips;
}

function lineFor(lines: readonly string[], loss: FightLoss, seed: number, words: Moment['words']): string {
  return Object.entries(words).reduce((line, [name, word]) => line.replaceAll(`{${name}}`, String(word)), pickLine(lines, loss, seed) ?? '');
}
