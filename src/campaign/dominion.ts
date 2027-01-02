// The ships of the Dominion that go about the campaign's map, and others that do: patrols, convoys, raiders, those who are after
// a quest's cargo, and the flagship once it hunts the ark. Which way they go, how long that takes them, and their part of a
// turn (`dominionMoves`). Where they are is in the campaign's state, and `Campaign` (src/campaign/campaign.ts) has the map with what is on it.

import { hexDistance, sameHex, type Hex } from '../maths/hex.ts';
import { guardsFor } from './guards.ts';
import { type Campaign, type Outcome, type Place } from './campaign.ts';
import { workingOf } from './ark-mods.ts';
import { foeName } from './campaign-fight.ts';
import { lostHome } from './factions.ts';
import { both, cardOf, fail, loseTo, nothing, questsOf, sendChasers } from './quests.ts';
import { shuffled } from '../maths/util.ts';

/** The flagship once it has left home, and where it is headed. */
export type Hunter = Hex & { goal: Hex };
/** Whatever of the Dominion's goes about the map. */
export type Mover = Place | Hunter;
const isPatrol = (ships: Hex): ships is Place => 'kind' in ships;

/** What the Dominion did at the end of a turn, as far as the player can know. */
export interface DominionNews {
  /** The names of the places that it took back. */
  taken: string[];
  /** Raiders that came into sight: the name of the place they are headed for, and in how many turns they get there. */
  raids: { place: string; turns: number }[];
  /** Ships of the Dominion have caught the ark: a fight is on. With their name, if they aren't the Dominion's or it is the flagship. */
  caught: boolean | string;
  /** The flagship has left home. */
  hunt?: boolean;
  /** The names of those who have come up to go after the ark, for a quest. */
  chasers?: string[];
  /** What came of quests. */
  came?: Outcome;
}

/** Sets the draws of where patrols go, and of raiders, apart from the campaign's others. */
const PATROL_SEED = 0x9a7;
/** The least number of hexes that a patrol goes before it turns. */
const PATROL_LEG = 3;

/** The hexes beside this one, and those beside the far end of a gate that the Dominion still holds. A gate takes nobody anywhere once the ark's people hold one of a pair. */
function stepsFrom(c: Campaign, at: Hex): Hex[] {
  const gates = c.state.places.filter((p) => c.kindOf(p).gate),
    beside = gates.filter((g) => hexDistance(g, at) === 1);
  return !beside.length || gates.some((g) => g.ours)
    ? c.near(at)
    : [...c.near(at), ...gates.filter((g) => !beside.includes(g)).flatMap((g) => c.near(g))];
}

/** How many hexes a turn these ships go. */
export function movesOf(c: Campaign, ships: Hex): number {
  return (isPatrol(ships) ? c.kindOf(ships).moves : c.rules.flagship.moves) ?? 1;
}

/** The hexes these ships still have to go to where they are headed, around everything that is in the way, and through gates. The last is where they are headed. */
export function wayOf(c: Campaign, patrol: Mover): Hex[] {
  const { goal } = patrol,
    bold = !isPatrol(patrol) || patrol.raid;
  if (!goal || sameHex(goal, patrol)) return [];
  // (Raiders and the flagship let no storm stop them. Others go up to one that is over their goal.)
  const near = c.keepsOut(goal),
    steps = stepsToGoal(c, goal, patrol, (h) => bold || near || !c.keepsOut(h));
  const way: Hex[] = [];
  for (let at: Hex = patrol; ; ) {
    const next = stepsFrom(c, at)
      .filter((h) => steps.has(h))
      .sort((a, b) => steps.get(a)! - steps.get(b)!)[0];
    if (!next || (way.length && steps.get(next)! >= steps.get(way.at(-1)!)!) || (near && !bold && c.keepsOut(next)))
      return way;
    way.push((at = next));
  }
}

/** How many steps each hex is from the goal, from there outwards until the patrol is beside one. `open`: the hexes that it may go to. */
function stepsToGoal(c: Campaign, goal: Hex, patrol: Hex, open: (h: Hex) => boolean): ReadonlyMap<Hex, number> {
  const steps = new Map<Hex, number>(),
    start = c.hexes.find((h) => sameHex(h, goal));
  let edge = start ? [start] : [];
  for (let n = 0; edge.length; n++) {
    for (const h of edge) steps.set(h, n);
    if (edge.some((h) => stepsFrom(c, h).some((o) => sameHex(o, patrol)))) break;
    edge = [...new Set(edge.flatMap((h) => stepsFrom(c, h)))].filter((h) => !steps.has(h) && !c.isTaken(h) && open(h));
  }
  return steps;
}

/** As much of that way as the map may show: not where it goes through a gate, if one of the two ends is still to be found. */
export function wayShown(c: Campaign, patrol: Mover): Hex[] {
  const way = wayOf(c, patrol),
    jump = way.findIndex((h, i) => hexDistance(h, way[i - 1] ?? patrol) > 1);
  return jump < 0 || c.state.places.every((p) => !c.kindOf(p).gate || c.isNoticed(p)) ? way : way.slice(0, jump);
}

/** In how many turns these ships get to where they are headed. 0 if there is no way now. */
export function turnsOf(c: Campaign, patrol: Mover): number {
  return Math.ceil(wayOf(c, patrol).length / movesOf(c, patrol));
}

/** The raiders on their way to this place that the player can see, the first to come first. */
export function raidersOf(c: Campaign, place: Place): Place[] {
  return c.patrols
    .filter((p) => p.raid && c.isSeen(p) && sameHex(p.goal!, place) && turnsOf(c, p) > 0)
    .sort((a, b) => turnsOf(c, a) - turnsOf(c, b));
}

/** The Dominion's part of a turn: its ships go where they were headed, raiders set out, and all of them get their next goal. */
export function dominionMoves(c: Campaign): DominionNews {
  const { state } = c,
    news: DominionNews = { taken: [], raids: [], caught: false },
    known = c.patrols.filter((p) => c.isSeen(p));
  let came: Outcome | null = null;
  for (const p of c.patrols) if (state.places.includes(p)) came = both(came, patrolMoves(c, p, news.taken)); // (not if it was called off by what another did)
  came = both(came, flagshipMoves(c));
  if (!state.fight) came = both(came, c.drift()); // (a fight is fought where it began)
  sendRaiders(c);
  const chasers = state.fight ? [] : sendChasers(c);
  if (chasers.length) news.chasers = chasers;
  if (came) news.came = came;
  if (c.hunted && !state.hunt) news.hunt = true;
  aim(c);
  news.caught = state.fight === 'flagship' ? 'flagship' : !!state.fight && foeName(c);
  news.raids = raidsInSight(c, known);
  return news;
}

/** Ships that go about take their moves of a turn, up to the ark or the place that they are to raid. Returns what came of quests. `taken`: the names of the places that were taken back, to add to. */
function patrolMoves(c: Campaign, p: Place, taken: string[]): Outcome | null {
  const { state } = c,
    { moves, peaceful } = c.kindOf(p);
  for (let left = moves!; left > 0; left--) {
    const next: Hex | undefined = wayOf(c, p)[0],
      meets = meetsArk(c, p, next);
    if (peaceful && next && sameHex(next, state.ark)) return null; // (they wait for it to go away)
    if (meets && !peaceful && state.fleet.length) {
      if (!state.fight) c.begin({ caughtBy: { row: p.row, col: p.col } });
      return null;
    }
    // (An ark without ships gets out of their way, and nobody is there to stop them.)
    if (meets && p.after) return loseTo(c, p);
    if (!next) return null;
    const there = c.placeAt(next);
    if (p.raid && there?.ours && sameHex(next, p.goal!)) return retakePlace(c, there, p, taken);
    if (c.isTaken(next)) return null; // (the ark was there when it was seen)
    Object.assign(p, { row: next.row, col: next.col });
    if (p.after) c.uncover(p);
  }
  return null;
}

/** Do these ships come upon the ark, which is on the `next` hex of their way, or where they have been looking for it? They pass it by if they don't see it, but not if it is where they are to raid. */
function meetsArk(c: Campaign, p: Place, next: Hex | undefined): boolean {
  const { ark } = c.state,
    hidden = c.hidden && !p.after;
  if (next) return sameHex(next, ark) && (!hidden || (!!p.raid && sameHex(next, p.goal!)));
  return !p.raid && !hidden && sameHex(p, ark) && sameHex(p.goal ?? p, ark);
}

/** Raiders take a place back from the ark, and its name is added to those `taken`. Returns what its faction makes of that. */
function retakePlace(c: Campaign, place: Place, raiders: Place, taken: string[]): Outcome | null {
  c.retake(place, raiders);
  taken.push(place.name);
  return lostHome(c, place);
}

/** The raiders that the player sees now, but for those already `known`. */
function raidsInSight(c: Campaign, known: readonly Place[]): DominionNews['raids'] {
  return c.patrols
    .filter((p) => p.raid && c.isSeen(p) && !known.includes(p) && turnsOf(c, p))
    .map((p) => ({ place: c.placeAt(p.goal!)!.name, turns: turnsOf(c, p) }));
}

/** The flagship goes after the ark. If it catches it, that is the final fight, or the end. Returns what came of quests. */
function flagshipMoves(c: Campaign): Outcome | null {
  const { state, hidden } = c;
  for (let left = c.rules.flagship.moves; left > 0 && c.hunter; left--) {
    const next = wayOf(c, c.hunter)[0],
      meets = [state.flagship, next].some((h) => h && sameHex(h, state.ark));
    if (meets && !hidden) return state.fight ? null : flagshipCatchesArk(c); // (it waits its turn)
    if (!next || c.isTaken(next)) return null;
    Object.assign(state.flagship, { row: next.row, col: next.col });
  }
  return null;
}

/** The final fight begins, or it is the end if there is no ship left to fly it. Returns what came of quests: ships that are away for them come back if there is no other. */
function flagshipCatchesArk(c: Campaign): Outcome | null {
  const { state } = c,
    quests = state.fleet.length
      ? []
      : questsOf(c)
          .filter((q) => q.entered || q.lent)
          .map((q) => fail(c, q, 'off'));
  if (state.fleet.length) c.begin('flagship');
  else state.over = 'lost';
  return quests.length ? { ...nothing(), quests } : null;
}

/** Raiders set out from the flagship now and then, once the Dominion is alarmed enough. */
function sendRaiders(c: Campaign): void {
  const {
      state,
      rules: { raids, alarm, places },
    } = c,
    kind = places.find((p) => p.id === raids.by),
    target = targets(c)[0];
  if (state.alarm < raids.from || state.turn % raids.every || !target || !kind?.moves) return;
  const from = c.near(state.flagship).find((h) => !c.isTaken(h) && !sameHex(h, state.ark)),
    rng = c.turnRng(PATROL_SEED);
  const guards = guardsFor(kind, state.alarm / alarm.max, c.rules, c.ships, rng);
  if (!from || !guards.some((g) => g.length)) return;
  state.places.push({
    ...from,
    kind: kind.id,
    name: kind.names[0],
    ours: false,
    guards,
    goal: { row: target.row, col: target.col },
    raid: true,
  });
}

/** The places of ours that nobody is on the way to, the nearest to the flagship first. */
function targets(c: Campaign): Place[] {
  const { places, flagship } = c.state;
  return places
    .filter((p) => p.ours && !c.patrols.some((q) => q.raid && q.goal && sameHex(q.goal, p)))
    .sort((a, b) => hexDistance(a, flagship) - hexDistance(b, flagship));
}

/** Say where each patrol goes next: on to its goal, where the ark was seen if they hunt it, or somewhere else once it is there. */
export function aim(c: Campaign): void {
  const { state } = c,
    wanted = questsOf(c).some((q) => cardOf(c, q.id).hunted),
    hunters = c.patrols.filter((p) => !c.kindOf(p).peaceful && !p.after);
  lookForArk(c, hunters, wanted);
  if (c.hunted) aimFlagship(c);
  const hunt = wanted || c.hunted || state.alarm >= c.rules.patrols.huntFrom;
  for (const p of c.patrols) {
    if (p.after) continue; // (they know, see `look` in src/campaign/campaign.ts)
    if (p.raid && c.placeAt(p.goal!)?.ours) continue;
    if (p.raid) {
      p.raid = false;
      p.goal = undefined;
    }
    const isHunter = hunters.includes(p);
    if (isHunter && hunt && state.trail && canReach(c, p, state.trail)) p.goal = { ...state.trail };
    else if (!canGoOn(c, p, isHunter)) p.goal = somewhere(c, p, (h) => isInTheWay(c, h, isHunter));
  }
}

/** The Dominion sees the ark if one of these, or the flagship once it hunts, is near enough, or if it is `wanted`. Those who are where it was last seen find it gone. */
function lookForArk(c: Campaign, hunters: readonly Place[], wanted: boolean): void {
  const { state } = c,
    eyes: Hex[] = [...hunters, ...(state.hunt ? [state.flagship] : [])],
    sight = sightOf(c);
  if (!c.hidden && (wanted || eyes.some((h) => hexDistance(h, state.ark) <= sight))) c.spot();
  else if (state.trail && eyes.some((h) => hexDistance(h, state.trail!) <= 1)) state.trail = null;
}

/** How many hexes away the Dominion's ships see the ark: less far with some of its mods, but always beside them. */
function sightOf(c: Campaign): number {
  const { sight } = c.rules.patrols;
  return Math.max(
    Math.min(1, sight),
    workingOf(c).reduce((n, m) => n - (m.unseen ?? 0), sight),
  );
}

/** Can this patrol still go on to its goal? */
const canGoOn = (c: Campaign, p: Place, isHunter: boolean): boolean =>
  !!p.goal && !isInTheWay(c, p.goal, isHunter) && !c.isTaken(p.goal) && !c.keepsOut(p.goal) && wayOf(c, p).length > 0;
/** Is the ark on this hex, for a patrol that waits until it is gone? */
const isInTheWay = (c: Campaign, at: Hex, isHunter: boolean): boolean => !isHunter && sameHex(at, c.state.ark);

/** The flagship goes where the ark was last seen. If nobody finds it there, it looks elsewhere. */
function aimFlagship(c: Campaign): void {
  const { state } = c;
  // (As it sets out, all go to where the ark was seen last, however long ago that was.)
  if (!state.hunt) {
    state.trail ??= state.spotted;
    state.home = { ...state.flagship };
  }
  if (state.trail && canReach(c, { ...state.flagship, goal: state.trail }, state.trail)) {
    state.hunt = { goal: { ...state.trail } };
    return;
  }
  if (!state.hunt || c.isTaken(state.hunt.goal) || !wayOf(c, c.hunter!).length)
    state.hunt = { goal: somewhere(c, state.flagship) };
}

/** Is there a way for these ships to this hex? (Places and stars can shut one in, where only the ark gets to. At a storm they wait.) */
function canReach(c: Campaign, ships: Mover, goal: Hex): boolean {
  return sameHex(ships, goal) || wayOf(c, { ...ships, goal, raid: true }).length > 0;
}

/** A free hex, not too near, for ships that have nowhere to go. */
function somewhere(c: Campaign, from: Hex, not: (h: Hex) => boolean = () => false): Hex {
  const rng = c.turnRng(from.row * 101 + from.col + PATROL_SEED);
  return (
    shuffled(
      c.hexes.filter((h) => hexDistance(h, from) >= PATROL_LEG && !not(h) && !c.isTaken(h) && !c.keepsOut(h)),
      rng,
    )[0] ?? { row: from.row, col: from.col }
  );
}
