// How the ark goes about the map: which hexes it can reach this turn and what stops it on the way, black holes, gates and jumps, and the fight with whoever it runs into.

import { foeName } from './campaign-fight.ts';
import type { Campaign, Outcome } from './campaign.ts';
import { fightOf } from './guards.ts';
import { both, nothing } from './quests.ts';
import { isSolid } from '../config/campaign-rules.ts';
import { type Hex, sameHex } from '../maths/hex.ts';

/** How many hexes the ark can still go this turn. */
export function movesLeft(c: Campaign): number {
  return !c.free || (c.state.acted && !c.powers.movesOn) || c.state.stuck ? 0 : movesUnused(c);
}

/** The same, whatever else may keep it where it is. */
export function movesUnused(c: Campaign): number {
  return Math.max(0, Math.min(c.ark.moves, slowedNow(c)?.moves ?? Infinity) + (c.state.swung ?? 0) - c.state.moved);
}

/** What slows the ark down now, and for how many turns it still does, this one too. */
export function slowedNow(c: Campaign): { moves: number; turns: number } | null {
  const { slowed, turn } = c.state;
  return slowed && turn <= slowed.until && slowed.moves < c.ark.moves
    ? { moves: slowed.moves, turns: slowed.until - turn + 1 }
    : null;
}

/** The hexes that the ark can go to this turn, by their number on the map, each with the shortest way there around what the player knows to be in the way: of two as short, the one with less unexplored on it, and fewer signals. */
export function waysInReach(c: Campaign): Map<number, Hex[]> {
  const { ark } = c.state,
    ways = new Map<number, Hex[]>([[c.indexOf(ark), []]]);
  for (let n = 1, edge = [ark]; n <= movesLeft(c) && edge.length; n++) {
    const from = n === 1 ? edge : edge.filter((h) => !c.knows(h) || !endsMove(c, h));
    const next = new Map<Hex, Hex[]>();
    for (const h of from)
      for (const o of c.near(h)) {
        if (ways.has(c.indexOf(o)) || (c.knows(o) && keepsOff(c, o))) continue;
        const way = [...ways.get(c.indexOf(h))!, o],
          other = next.get(o);
        if (!other || darknessOf(c, way) < darknessOf(c, other)) next.set(o, way);
      }
    for (const [h, way] of next) ways.set(c.indexOf(h), way);
    edge = [...next.keys()];
  }
  ways.delete(c.indexOf(ark));
  return ways;
}

/** How much of a way is unexplored: each such hex counts, and one with a signal a little more. */
function darknessOf(c: Campaign, way: readonly Hex[]): number {
  const hasSignal = (h: Hex) => {
    const place = c.placeAt(h);
    return !!place && c.isNoticed(place);
  };
  return way.filter((h) => !c.isSeen(h)).reduce((n, h) => n + (hasSignal(h) ? 1.1 : 1), 0);
}

export function canMove(c: Campaign, to: Hex): boolean {
  return waysInReach(c).has(c.indexOf(to));
}

/**
 * Move the ark, as far as nothing unexplored is in its way. Returns whether it could, or what came of it: the end of a
 * quest, or what the terrain does with it. Where ships of the Dominion are, a fight begins (`fight`).
 */
export function moveArk(c: Campaign, to: Hex): boolean | Outcome {
  const way = waysInReach(c).get(c.indexOf(to)),
    { state } = c,
    from = state.ark;
  if (!way) return false;
  const { steps, wall } = stopOn(c, way),
    at = way[steps - 1] ?? from,
    out = steps ? otherHole(c, at) : undefined;
  let blocked: Outcome | null = null;
  if (wall) {
    c.uncover(wall);
    blocked = { ...nothing(), blocked: keepsOff(c, wall)! };
  }
  state.moved += steps;
  if (!steps) return blocked!;
  const known = c.knows(at);
  return runInto(c, known, both(blocked, out ? comeOut(c, out, 'hole', at) : comeTo(c, at, from))) ?? true;
}

/** Jump there. Where ships of the Dominion are, a fight begins. Returns whether it could, or what came of it, as `moveArk` does. */
export function jumpTo(c: Campaign, to: Hex): boolean | Outcome {
  const { state } = c,
    known = c.knows(to);
  if (!canJump(c, to)) return false;
  state.jumped = state.turn;
  state.busy = true; // (it isn't lying low)
  delete state.stuck;
  return runInto(c, known, comeOut(c, to, 'jump', state.ark))!;
}

/** Can the ark jump to this hex now? Only where the map is uncovered, and not into a star or a black hole. It takes none of its moves, but it can't once its work for the turn is done. */
export function canJump(c: Campaign, to: Hex): boolean {
  return (
    c.free &&
    jumpWait(c) === null &&
    (!c.state.acted || c.powers.movesOn) &&
    c.isSeen(to) &&
    !sameHex(to, c.state.ark) &&
    !c.terrainAt(to).some(isSolid) &&
    !keepsOff(c, to)
  );
}

/** Why the ark can't jump: null if it can, how many turns it takes until it can again, or false if it has nothing for that. */
export function jumpWait(c: Campaign): number | false | null {
  return c.waitFor(c.powers.jumpsEvery, c.state.jumped);
}

/** Where the black hole or the gate that the ark is on leads: null if nowhere. A gate works for the ark once it holds it. */
export function exitHere(c: Campaign): { to: Hex; through: 'hole' | 'gate' } | null {
  if (!movesLeft(c)) return null;
  const { ark, places } = c.state,
    hole = otherHole(c, ark),
    here = c.placeAt(ark);
  if (hole) return { to: hole, through: 'hole' };
  const gate = here?.ours && c.kindOf(here).gate ? places.find((p) => p !== here && c.kindOf(p).gate) : undefined;
  return gate ? { to: gate, through: 'gate' } : null;
}

/** Go through to where it leads. That takes one hex of the turn's. */
export function goThrough(c: Campaign): Outcome | null {
  const { state } = c,
    exit = exitHere(c);
  if (!exit) return null;
  state.moved++;
  const came = comeOut(c, exit.to, exit.through, state.ark);
  // (An ark that has done something can't attack who is there, but can still move, so they fight now.)
  return state.acted && beginFightHere(c) ? { ...(came ?? nothing()), met: foeName(c) } : came;
}

/** Is it known where the black hole at this hex leads? */
export function isCharted(c: Campaign, hole: Hex): boolean {
  return !!c.state.charted?.includes(c.indexOf(hole));
}

/** How many hexes of a way the ark gets, and the `wall`: the hex it finds that it can't go on to, if it stops short of one. */
function stopOn(c: Campaign, way: readonly Hex[]): { steps: number; wall?: Hex } {
  const wall = way.findIndex((h) => keepsOff(c, h)),
    end = way.findIndex((h) => endsMove(c, h));
  if (wall >= 0 && (end < 0 || wall <= end)) return { steps: wall, wall: way[wall] };
  return { steps: end < 0 ? way.length : end + 1 };
}

/** The name of what keeps the ark off a hex, known to the player or not: also ships of the Dominion, while it has none to fight them with. */
function keepsOff(c: Campaign, at: Hex): string | undefined {
  const terrain = c.terrainAt(at).find((t) => t.blocks)?.name,
    foes = c.state.fleet.length ? undefined : c.foesAt(at);
  return terrain ?? (foes === 'flagship' ? 'the flagship' : foes?.name);
}

/** Does the ark go no further than this hex, once it is on it? Rocks stop it, a black hole takes it elsewhere, and ships of the Dominion have to be fought. */
function endsMove(c: Campaign, at: Hex): boolean {
  return c.terrainAt(at).some((t) => t.stops || t.leads) || !!c.foesAt(at);
}

/** The fight with whoever is where the ark has just come, if anyone is. `known`: the player knew. Returns what came of the way there, or true if there is only the fight to go on with. */
function runInto(c: Campaign, known: boolean, came: Outcome | null): true | Outcome | null {
  if (!beginFightHere(c)) return came;
  // (The fight takes the rest of the turn, so there is no swinging round a star.)
  if (came?.swung) {
    delete c.state.swung;
    delete came.swung;
  }
  // (The player sees first who they have run into, and what came of a quest.)
  return !known || came?.quests ? { ...(came ?? nothing()), met: foeName(c) } : true;
}

/** Begin the fight with the ships of the Dominion that are where the ark has come to. Returns whether there are any. */
function beginFightHere(c: Campaign): boolean {
  const { state } = c,
    foes = c.foesAt(state.ark);
  if (!foes || !state.fleet.length) return false;
  state.acted = false; // (an ark that can still move after it has done something fights whoever it runs into)
  return foes === 'flagship' ? c.attackFlagship() : c.act(fightOf(foes)) === 'fight';
}

function comeOut(c: Campaign, out: Hex, through: 'hole' | 'gate' | 'jump', entered: Hex): Outcome {
  const { state } = c;
  c.uncover(entered);
  if (through === 'hole') state.charted = [...new Set([...(state.charted ?? []), c.indexOf(entered), c.indexOf(out)])];
  return both({ ...nothing(), through }, comeTo(c, out, state.ark))!;
}

/** The ark comes to a hex. Returns what came of that. */
function comeTo(c: Campaign, { row, col }: Hex, from: Hex): Outcome | null {
  const { state } = c;
  state.from = from;
  state.ark = { row, col };
  if (c.terrainAt(state.ark).some((t) => t.stops)) state.stuck = true;
  const swing = state.swung || state.stuck ? 0 : swingHere(c);
  if (swing) state.swung = swing;
  return both(swing ? { ...nothing(), swung: swing } : null, c.look());
}

/** How many more hexes the ark can go for swinging past a star where it is. */
function swingHere(c: Campaign): number {
  const { ark } = c.state,
    around = [ark, ...c.near(ark)].flatMap((h) => c.terrainAt(h));
  return Math.max(0, ...around.map((t) => t.swing ?? 0));
}

/** The black hole that the one at this hex leads to. */
function otherHole(c: Campaign, at: Hex): Hex | undefined {
  const pair = c.terrain.find((t) => c.terrainOf(t).leads && t.hexes.some((h) => sameHex(h, at)));
  return pair?.hexes.find((h) => !sameHex(h, at));
}
