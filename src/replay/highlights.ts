// The moments of a fight worth seeing again: crashes with their jokes, kills from afar, ships that took each other out, one that destroyed
// several, one that never got to hit back, a narrow win and the blow that decided it. A Recording (src/replay/replay.ts) has a FightLog
// that notes who hit whom and each lost ship as the fight goes, and `highlightsOf` picks from that once it is over.
// Rewatch (src/app/rewatch.ts) plays them before the result. The numbers and lines: "highlights" in config/game.json. No DOM in here.

import type { HitRecord, HurtBy, Ship } from '../sim/entities.ts';
import type { World } from '../sim/sim.ts';
import { shipsToCome } from '../sim/gates.ts';
import { bareName, earnsJoke, filled, joke, lossOf, pickLine, type Loss } from './joke.ts';
import { resultOf } from '../fight-setup/teams.ts';
import type { GameConfig, HighlightsConfig } from '../config/types.ts';

/** The ship that struck the last blow, and from how far away. */
interface Killer {
  id: number;
  ship: string;
  distance: number;
}

/** A ship lost in a fight, after this many steps of it. `killer`: null if nobody's hit did it. `dealt`, `taken`: the crew it cost its enemies, and they it. */
export interface FightLoss extends Loss {
  seat: number;
  step: number;
  id: number;
  side: number;
  crewMax: number;
  killer: Killer | null;
  dealt: number;
  taken: number;
}

/** What the highlights of a fight are picked from: every lost ship, and who hit it. */
export class FightLog implements HitRecord {
  readonly losses: FightLoss[] = [];
  private readonly world: World;
  /** By the id of a ship. */
  private readonly dealt = new Map<number, number>();
  private readonly taken = new Map<number, number>();
  /** Who took the last of each ship's crew so far: null if nobody did. */
  private readonly last = new Map<number, Killer | null>();
  /** Whose corrosion each ship has on it. */
  private readonly corroders = new Map<number, Ship>();

  constructor(world: World) {
    this.world = world;
    world.record = this;
  }

  corrode(s: Ship, from: Ship): void {
    this.corroders.set(s.id, from);
  }

  hurt(s: Ship, lost: number, from: HurtBy): void {
    if (!lost) return; // (of two hits on the same step, the first may have left nothing)
    const by = from === 'corrosion' ? this.corroders.get(s.id) : from;
    if (!by || by.side === s.side) {
      this.last.set(s.id, null);
      return;
    }
    this.last.set(s.id, { id: by.id, ship: by.cfg.name, distance: this.world.arena.distance(by, s) });
    this.dealt.set(by.id, (this.dealt.get(by.id) ?? 0) + lost);
    this.taken.set(s.id, (this.taken.get(s.id) ?? 0) + lost);
  }

  /** The ship that struck the last blow at this one so far, if that was a ship's. */
  killerOf(id: number): Killer | null {
    return this.last.get(id) ?? null;
  }

  /** Add the ships that have been lost since the last look, `step` steps into the fight. (One that is back, as the host of an online match had it alive, was never lost.) */
  look(step: number): void {
    const { losses, world } = this;
    if (world.ships.every((s) => s.alive) && !losses.length) return; // (nearly every step)
    world.ships.forEach((s, seat) => {
      const known = losses.findIndex((l) => l.id === s.id);
      if (s.alive) {
        if (known >= 0) losses.splice(known, 1);
        return;
      }
      if (s.onCall || s.left || s.turned) return;
      const how = { crash: s.crashedInto, killer: s.crashedInto ? null : (this.last.get(s.id) ?? null) }; // (the host may have it lost in another way than we did)
      if (known >= 0) Object.assign(losses[known], how);
      else
        losses.push({
          ...lossOf(world, s),
          ...how,
          seat,
          step,
          id: s.id,
          side: s.side,
          crewMax: s.crewMax,
          dealt: 0,
          taken: this.taken.get(s.id) ?? 0,
        });
    });
    for (const l of losses) l.dealt = this.dealt.get(l.id) ?? 0; // (what it fired may still hit)
  }
}

/** The best kinds first: which are kept if there are too many. */
const KINDS = ['crash', 'close', 'snipe', 'trade', 'streak', 'mismatch', 'final'] as const;
export type HighlightKind = (typeof KINDS)[number];

/** One thing to tell of a fight, once the ship of `seat` is lost at step `at`. */
export interface Moment {
  kind: HighlightKind;
  at: number;
  seat: number;
  line: string;
}

/** What to play again: the steps from `start` to `end`, with one moment in it or, where they are close together, more. */
export interface Highlight {
  start: number;
  end: number;
  moments: Moment[];
}

/** A fight that is over, as far as its highlights go. */
export interface FightStory {
  losses: readonly FightLoss[];
  steps: number;
  world: World;
}

/** How long the line of a moment is up at least before that of the next, in seconds: of two that come sooner after each other only the better is told. */
const LINE_SECONDS = 1.5;

/** What may be told of a loss. `from`: the step that it began with. */
interface Tale {
  kind: HighlightKind;
  loss: FightLoss;
  from: number;
  words: Record<string, string | number>;
}
const tale = (kind: HighlightKind, loss: FightLoss, words: Tale['words'] = {}, from = loss.step): Tale => ({
  kind,
  loss,
  from,
  words: { ship: loss.ship, ...words },
});

/** A ship's name, told apart from another's that is the same. */
const beside = (ship: string, other: string): string => (ship === other ? `other ${bareName(ship)}` : ship);

/** The ships that took each other out, no more than this many steps apart. */
function trades(losses: readonly FightLoss[], within: number): Tale[] {
  return losses.flatMap((loss, i) => {
    const other = losses
      .slice(0, i)
      .find((l) => l.killer?.id === loss.id && loss.killer?.id === l.id && loss.step - l.step <= within);
    return other
      ? [
          tale(
            'trade',
            loss,
            { ship: other.ship, other: loss.ship === other.ship ? `the ${beside(loss.ship, other.ship)}` : loss.ship },
            other.step,
          ),
        ]
      : [];
  });
}

/** The ships that destroyed `least` enemies or more, each as the last of those went. */
function streaks(losses: readonly FightLoss[], least: number): Tale[] {
  const by = (id: number) => losses.filter((l) => l.killer?.id === id);
  return losses.flatMap((l) => {
    const kills = l.killer ? by(l.killer.id) : [];
    return kills.length >= least && kills.at(-1) === l
      ? [tale('streak', l, { ship: l.killer!.ship, count: kills.length })]
      : [];
  });
}

/** The loss that ended the fight, if one did: a narrow win, or just the last blow of several. */
function ending({ losses, steps, world }: FightStory, { closeCrewShare }: HighlightsConfig): Tale[] {
  const { winner } = world,
    loss = losses.findLast((l) => l.side !== winner); // (a winner's partner may be lost in the seconds after it)
  if (!loss || (steps - loss.step) * world.dt > world.game.match.endDelay + 0.5) return [];
  const won = world.ships.filter((s) => s.side === winner),
    left = won.filter((s) => s.alive),
    crew = resultOf(world).crew[world.ships.indexOf(left[0])];
  if (left.length === 1 && won.every((s) => !shipsToCome(world, s)) && crew <= closeCrewShare * left[0].crewMax)
    return [tale('close', loss, { ship: left[0].cfg.name, crew })];
  return losses.length > 1 ? [tale('final', loss)] : [];
}

/** What to play again of a fight that is over, in the order it happened. Nothing if there is only the last blow. */
export function highlightsOf(story: FightStory, { jokes, highlights: cfg }: GameConfig): Highlight[] {
  const { losses, steps, world } = story,
    inSteps = (seconds: number) => Math.round(seconds / world.dt);
  const all = [
    ...losses.filter((l) => earnsJoke(l, jokes)).map((l) => tale('crash', l)),
    ...losses
      .filter((l) => l.killer && l.killer.distance >= cfg.snipeDistance)
      .map((l) =>
        tale('snipe', l, {
          ship: beside(l.ship, l.killer!.ship),
          killer: l.killer!.ship,
          distance: Math.round(l.killer!.distance),
        }),
      ),
    ...trades(losses, inSteps(cfg.tradeSeconds)),
    ...streaks(losses, cfg.streak),
    ...losses
      .filter(
        (l) =>
          l.killer && l.taken >= cfg.mismatch.takenShare * l.crewMax && l.dealt <= cfg.mismatch.dealtShare * l.taken,
      )
      .map((l) =>
        tale('mismatch', l, {
          ship: beside(l.ship, l.killer!.ship),
          killer: l.killer!.ship,
          dealt: l.dealt,
          taken: l.taken,
        }),
      ),
    ...ending(story, cfg),
  ];
  if (all.every((t) => t.kind === 'final')) return [];
  const best: Tale[] = [];
  for (const t of all.toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))) {
    if (best.length < cfg.most && best.every((b) => Math.abs(b.loss.step - t.loss.step) >= inSteps(LINE_SECONDS)))
      best.push(t);
  }
  const clips: Highlight[] = [],
    told = new Map<HighlightKind, number>();
  for (const { kind, loss, from, words } of best.toSorted((a, b) => a.loss.step - b.loss.step)) {
    const before = told.get(kind) ?? 0; // (so that no line comes twice, while there are others)
    told.set(kind, before + 1);
    const line =
      kind === 'crash'
        ? joke(loss, jokes, world.seed, before)
        : filled(pickLine(cfg.lines[kind], before, world.seed) ?? '', words);
    const moment = { kind, at: loss.step, seat: loss.seat, line: line ?? '' },
      start = Math.max(0, from - inSteps(cfg.secondsBefore)),
      end = Math.min(steps, loss.step + inSteps(cfg.secondsAfter));
    const last = clips.at(-1);
    // Two that overlap are played as one.
    if (last && start < last.end) {
      last.end = end;
      last.moments.push(moment);
    } else clips.push({ start, end, moments: [moment] });
  }
  return clips;
}
