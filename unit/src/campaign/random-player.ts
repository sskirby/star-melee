// A player of the campaign who does anything that there is to do, sensible or not, and also tries what the ark can't pay for (not a test file itself): for campaign.property.test.ts.
// (One who plays to win: campaign-player.ts.)
import * as fc from 'fast-check';
import { modChoices, modsAboard, pickMod, raiseMod, skipMods, takeOutMod } from '../../../src/campaign/ark-mods.ts';
import { Campaign, type Place } from '../../../src/campaign/campaign.ts';
import { pickShip, shipPick } from '../../../src/campaign/factions.ts';
import type { TaskResult } from '../../../src/campaign/fight-result.ts';
import { buy, marketOf, onTheTable, swapGoods, swapPlans } from '../../../src/campaign/market.ts';
import {
  canHear,
  choose,
  giveFor,
  handsFull,
  hasSpot,
  lend,
  lookAt,
  mayFight,
  mayLend,
  questsHere,
  stepOf,
  takeReading,
  walkAway,
} from '../../../src/campaign/quests.ts';
import { shipTrade, tradeShip } from '../../../src/campaign/rival.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import { type Hex, WAY_COUNT } from '../../../src/maths/hex.ts';
import { shipped, shippedShips, upgrades } from './campaign.set-up.ts';
import { convoyLeft, convoyOver, endFight, foesWith } from './fight-result.set-up.ts';
import { boardWaitingAces, choosePerk, newAce } from '../../../src/campaign/aces.ts';
import {
  canJump,
  exitHere,
  goThrough,
  jumpTo,
  jumpWait,
  moveArk,
  waysInReach,
} from '../../../src/campaign/ark-moves.ts';
import { canImprove, improvementChoices } from '../../../src/campaign/blueprints.ts';
import { improveBlueprint } from '../../../src/campaign/refits.ts';
import { assignTo, buildShip, fillAllCrews, fillCrew, putFirst, shortOf } from '../../../src/campaign/fleet.ts';
import { canProbe, sendProbe } from '../../../src/campaign/probes.ts';
import { questsOf } from '../../../src/campaign/quest-state.ts';

/** One thing that the player can do now. */
type Deed = () => unknown;

/** What the player picks: a kind of thing to do, of those that there are then, and which one of that kind. */
type Choice = readonly [kind: number, one: number];
const picks = fc.array(fc.tuple(fc.nat(999), fc.nat(999)), { minLength: 30, maxLength: 60 });

const RARE_MODS = shipped.arkMods.list.filter((mod) => mod.rare).map((mod) => mod.id);

type CampaignToPlay = typeof anyCampaign extends fc.Arbitrary<infer T> ? T : never;
/** A new campaign of any kind, and what the player picks in it. */
export const anyCampaign = fc.record({
  seed: fc.nat(1e6),
  from: fc.constantFrom(...shipped.starts),
  difficulty: fc.constantFrom(...SKILLS),
  /** A mod that the ark has from the start, or none: hardly any campaign comes by a rare one. */
  rare: fc.constantFrom(undefined, ...RARE_MODS),
  picks,
});

/** That campaign as it begins, with metal and crew for whatever there is to buy and build. */
export function begin({ seed, from, difficulty, rare }: CampaignToPlay): Campaign {
  const c = Campaign.start(shipped, shippedShips, seed, upgrades, { from, difficulty });
  Object.assign(c.state, { metal: 300, crew: 150 });
  if (rare) {
    c.changeMods(() => c.state.mods!.push({ id: rare, level: 1 }));
    c.state.rareOffered = true; // (a campaign has one at most)
  }
  return c;
}

/** Does what this pick comes to. Returns what kind of thing that was, or undefined if there is nothing left to do. */
export function doOne(c: Campaign, [kind, one]: Choice): string | undefined {
  const kinds = Object.entries(deeds(c)).filter(([, all]) => all.length);
  if (!kinds.length) return undefined;
  const [name, all] = kinds[kind % kinds.length];
  all[one % all.length]();
  if (!c.fight) boardWaitingAces(c); // (as the game does after each)
  return name;
}

/** What the player can do now, by kind. */
function deeds(c: Campaign): Record<string, Deed[]> {
  if (c.state.fight) return { 'end the fight': waysToEnd(c) };
  if (c.canTakeBack) return afterDefeat(c);
  return c.state.over ? {} : onTheMap(c);
}

/** (There is more that the player could do then, but a fight would hardly ever be taken back.) */
const afterDefeat = (c: Campaign): Record<string, Deed[]> => ({
  'take the fight back': [() => c.takeBack()],
  'end the turn': c.state.over ? [] : [() => c.endTurn()],
});

const onTheMap = (c: Campaign): Record<string, Deed[]> => ({
  ...travels(c),
  ...work(c),
  ...purchases(c),
  ...fleetOrders(c),
  ...questSteps(c),
});

function travels(c: Campaign): Record<string, Deed[]> {
  const { state } = c;
  return {
    move: [...waysInReach(c).keys()].map((i) => () => moveArk(c, c.hexes[i])),
    // (A player would take turns to get there. This one has just come near, or it would hardly see a quest to its end.)
    'come to a place': state.places.map((p) => () => comeTo(c, p)),
    'answer a call': handsFull(c) ? [] : state.places.filter((p) => asksForHelp(c, p)).map((p) => () => answer(c, p)),
    'come to a quest': questsOf(c)
      .filter(hasSpot)
      .map((q) => () => comeTo(c, q.at)),
    'look into a signal': questsOf(c)
      .filter((q) => q.signal)
      .map((q) => () => comeTo(c, lookAt(c, q))),
    jump: jumpWait(c) === null ? c.hexes.filter((h) => canJump(c, h)).map((h) => () => jumpTo(c, h)) : [],
    'go through': exitHere(c) ? [() => goThrough(c)] : [],
    probe: canProbe(c) ? Array.from({ length: WAY_COUNT }, (_, way) => () => sendProbe(c, way)) : [],
    'end the turn': [() => c.endTurn()],
  };
}

/** The ark moves there from a free hex beside it, as the first thing in its turn. */
function comeTo(c: Campaign, to: Hex): void {
  const [beside] = c.near(to).filter((h) => !c.isTaken(h) && !c.terrainAt(h).length);
  if (!beside) return;
  Object.assign(c.state, { ark: beside, moved: 0, acted: false });
  moveArk(c, to);
}

const asksForHelp = (c: Campaign, place: Place): boolean => c.kindOf(place).options.some((o) => o.quest);

/** The ark comes to somebody who calls for help, and takes on the quest, if nothing has happened on the way. */
function answer(c: Campaign, place: Place): void {
  comeTo(c, place);
  c.act(c.options.findIndex((o) => o.quest));
}

const work = (c: Campaign): Record<string, Deed[]> => ({
  'do something at the place': c.options.map((_, i) => () => c.act(i)),
  'attack the flagship': c.canAttackFlagship ? [() => c.attackFlagship()] : [],
});

function purchases(c: Campaign): Record<string, Deed[]> {
  const { rules, stalls } = marketOf(c) ?? {},
    lots = stalls ? [...stalls.shop, ...(stalls.deal ? [stalls.deal] : [])] : [];
  return {
    'swap goods': (rules?.swaps ?? []).map((_, i) => () => swapGoods(c, i)),
    buy: lots.map((lot) => () => buy(c, lot)),
    'swap blueprints': onTheTable(c).flatMap((wanted) =>
      c.state.blueprints.map((mine) => () => swapPlans(c, wanted, mine)),
    ),
    'trade a ship': shipTrade(c) ? c.state.fleet.map((ship) => () => tradeShip(c, ship)) : [],
    'pick a mod or none': modChoices(c).length
      ? [() => skipMods(c), ...modChoices(c).map((mod) => () => pickMod(c, mod.id))]
      : [],
    'raise a mod': modsAboard(c).map(
      ({ mod }) =>
        () =>
          raiseMod(c, mod.id),
    ),
    'take out a mod': modsAboard(c).map(
      ({ mod }) =>
        () =>
          takeOutMod(c, mod.id),
    ),
  };
}

function fleetOrders(c: Campaign): Record<string, Deed[]> {
  const { fleet, blueprints } = c.state;
  return {
    build: blueprints.map((id) => () => buildShip(c, id)),
    'fill the ships': fleet.some((ship) => shortOf(c, ship))
      ? [() => fillAllCrews(c), ...fleet.map((ship) => () => fillCrew(c, ship))]
      : [],
    'change who flies': [
      () => changePilots(c),
      ...fleet.flatMap((ship) =>
        c.pilots === 2 ? ([0, 1] as const).map((player) => () => assignTo(c, ship, player)) : [() => putFirst(c, ship)],
      ),
    ],
    improve: improvementChoices(c).flatMap(({ id }) =>
      blueprints.filter((ship) => canImprove(c, ship, id)).map((ship) => () => improveBlueprint(c, ship, id)),
    ),
    'choose a perk': (newAce(c)?.perks ?? []).map((perk) => () => choosePerk(c, perk.id)),
    'pick a shared ship': (shipPick(c)?.ships ?? []).map((ship) => () => pickShip(c, ship.id)),
  };
}

/** One player flies the fights from now on, or two if it was one. */
function changePilots(c: Campaign): void {
  c.pilots = 3 - c.pilots;
}

function questSteps(c: Campaign): Record<string, Deed[]> {
  const here = questsHere(c);
  return {
    "fight a quest's fight": here.filter((q) => mayFight(c, q)).map((q) => () => c.fightFor(q)),
    'walk away from its fight': here.filter((q) => q.entered).map((q) => () => walkAway(c, q)),
    'choose how it ends': here.flatMap((q) => (stepOf(c, q).choose ?? []).map((_, i) => () => choose(c, q, i))),
    'give what it asks': here.filter((q) => stepOf(c, q).give).map((q) => () => giveFor(c, q)),
    'lend it a ship': here
      .filter((q) => stepOf(c, q).lend && mayLend(c))
      .flatMap((q) =>
        c.state.fleet.map(
          ({ id }) =>
            () =>
              lend(c, q, id),
        ),
      ),
    'take a reading': canHear(c).map((q) => () => takeReading(c, q)),
  };
}

/** How the fight that is on may end: won, lost, left or with its task done. The flagship always lives, as the campaign would be over. */
function waysToEnd(c: Campaign): Deed[] {
  const { teamFleets, wayOut } = c.fight!,
    all = teamFleets[0].map((ship) => ship.aboard ?? ship.crew),
    few = all.map((crew, i) => (i % 2 ? 0 : Math.min(crew, 2))),
    someOfOurs = [...few.slice(0, c.launches), ...all.slice(c.launches)], // (the rest wait until these are lost)
    none = all.map(() => 0);
  const theirsGone = foesWith(c, 0),
    oneOfTheirs = theirsGone.map((_, i) => (i ? 0 : 1)),
    isFinal = c.state.fight === 'flagship';
  return [
    ...(isFinal ? [] : [all, someOfOurs].map((ours) => () => endFight(c, { ours, theirs: theirsGone }))),
    ...tasksDone(c).map((task) => () => endFight(c, { ours: someOfOurs, theirs: oneOfTheirs, task })),
    ...(wayOut ? [() => endFight(c, { ours: someOfOurs, theirs: oneOfTheirs })] : []),
    () => endFight(c, { ours: none, theirs: oneOfTheirs }),
  ];
}

/** How what there is to do in the fight besides beating the others may go. */
function tasksDone(c: Campaign): TaskResult[] {
  const { convoy, tug, ward, holdOut } = c.fight!;
  return [
    ...(convoy ? [convoyOver(0), convoyOver(1), convoyLeft(0), convoyLeft(1)] : []),
    ...(tug ? (['us', 'them', 'nobody'] as const).map((to) => ({ kind: 'wreck' as const, to })) : []),
    ...(ward ? [true, false].map((safe) => ({ kind: 'ward' as const, safe })) : []),
    ...(holdOut ? [{ kind: 'lasted' as const }] : []),
  ];
}
