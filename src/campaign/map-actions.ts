// What the ark can do at a hex of the map, as the buttons there: moving, jumping, a place's options, fights, and the steps of quests
// (src/campaign/ui/map-panel.tsx draws them, and Space presses the first of them).

import { canJump, canMove, exitHere, goThrough, jumpTo, moveArk } from './ark-moves.ts';
import { patrolThatCaught } from './campaign-fight.ts';
import { goodsText, nothingToTell, shipName, theShip } from './campaign-words.ts';
import type { Campaign, Place } from './campaign.ts';
import { surelyGuarded } from './guards.ts';
import { lastArkRulesOut } from './last-ark.ts';
import { marketOf } from './market.ts';
import { canProbe, probeWayToward, sendProbe } from './probes.ts';
import {
  type QuestState,
  canHear,
  cardOf,
  choose,
  giveFor,
  handsFull,
  hasFoes,
  lend,
  mayFight,
  mayGive,
  mayLend,
  questText,
  questsHere,
  questsOf,
  stepOf,
  takeReading,
  toLend,
  walkAway,
} from './quests.ts';
import { shipTrade } from './rival.ts';
import { type StepKind, kindsOf } from '../config/campaign-rules.ts';
import type { CampaignOption } from '../config/campaign-types.ts';
import { type Hex, sameHex } from '../maths/hex.ts';

/** A button of the map: `run` is what it does to the campaign (CampaignMode.onMap). */
export interface MapAction {
  id: string;
  label: string;
  /** Leads to a fight, at once. */
  fights?: boolean;
  /** Opens this list, and does nothing to the campaign (CampaignMode.doOnMap). */
  opens?: 'market' | 'rival';
  run: (c: Campaign) => unknown;
}

/** The fight that was just lost is on again (CampaignMode.takeBack). */
export const TAKE_BACK: MapAction = {
  id: 'take-back',
  label: 'Take back the lost fight',
  fights: true,
  run: (c) => c.takeBack(),
};

const ATTACK: MapAction = {
  id: 'flagship',
  label: 'Attack the flagship',
  fights: true,
  run: (c) => c.attackFlagship(),
};

/** What can be done about this hex now. The first is what Space does. `probing`: the player is picking a way for a probe. */
export function actionsAt(c: Campaign, at: Hex, { probing = false }: { probing?: boolean } = {}): MapAction[] {
  const { state } = c,
    here = sameHex(at, state.ark);
  if (state.over) return [];
  if (state.fight)
    return [
      { id: 'fight', label: patrolThatCaught(c) ? 'Fight them off' : 'Start the fight', fights: true, run: () => null },
    ];
  if (probing)
    return here || !canProbe(c)
      ? []
      : [{ id: 'probe', label: 'Send it this way', run: (x) => sendProbe(x, probeWayToward(x, at)) }];
  const foes = c.knownFoesAt(at);
  if (canMove(c, at)) return [moveAction(c, at, foes)];
  if (canJump(c, at)) return [jumpAction(at, foes)];
  if (!here) return [];
  return [
    ...questsHere(c).flatMap((q) => questActions(c, q)),
    ...(c.canAttackFlagship && state.fleet.length ? [ATTACK] : []),
    ...c.options.flatMap((o, i) => optionActions(c, o, i)),
    ...marketActions(c),
    ...wayThroughActions(c),
    ...readingActions(c), // (after the way through, which it would close: it is the ark's work for the turn)
    ...(c.canTakeBack ? [TAKE_BACK] : []),
  ];
}

/** The ark moves to a hex. `foes`: who the player knows it meets there. */
function moveAction(c: Campaign, at: Hex, foes: Place | 'flagship' | undefined): MapAction {
  return { id: 'move', label: moveLabel(c, foes), fights: !!foes, run: (x) => moveArk(x, at) };
}

function moveLabel(c: Campaign, foes: Place | 'flagship' | undefined): string {
  if (foes === 'flagship') return ATTACK.label;
  return foes ? c.kindOf(foes).options.find((_, i) => foes.guards[i].length)!.name : 'Move here';
}

/** The ark jumps to a hex. */
function jumpAction(at: Hex, foes: Place | 'flagship' | undefined): MapAction {
  return { id: 'jump', label: jumpLabel(foes), fights: !!foes, run: (x) => jumpTo(x, at) };
}

function jumpLabel(foes: Place | 'flagship' | undefined): string {
  if (foes === 'flagship') return 'Jump in and attack the flagship';
  return foes ? 'Jump in and fight' : 'Jump here';
}

/** The button for an option of the place where the ark is, if there is one to press. */
function optionActions(c: Campaign, o: CampaignOption, i: number): MapAction[] {
  if (o.trades) return shipTrade(c) ? [{ id: 'trade-ships', label: o.name, opens: 'rival', run: () => null }] : [];
  if (isShut(c, o, i)) return [];
  const fights = surelyGuarded(c.options, i) && c.here!.guards[i].length > 0;
  return [{ id: `option-${i}`, label: o.name, fights, run: (x) => x.act(i) }];
}

/** Is an option of the place where the ark is out of the question? (The market has a button of its own.) */
const isShut = (c: Campaign, o: CampaignOption, i: number) =>
  c.needsShips(i) ||
  lastArkRulesOut(c, c.here!, i) ||
  nothingToTell(c, o) ||
  o.market ||
  (o.quest && (!c.here!.quest || handsFull(c)));

/** The button that opens the market where the ark is. */
function marketActions(c: Campaign): MapAction[] {
  if (!marketOf(c)) return [];
  const { name } = c.kindOf(c.here!).options.find((o) => o.market)!;
  return [{ id: 'trade', label: name, opens: 'market', run: () => null }];
}

/** The button for the gate or the black hole where the ark is. */
function wayThroughActions(c: Campaign): MapAction[] {
  const exit = exitHere(c);
  if (!exit) return [];
  const label = exit.through === 'gate' ? 'Go through the gate' : 'Go back through';
  return [{ id: 'through', label, run: (x) => goThrough(x) }];
}

/** The buttons for the signals that the ark can take a reading of where it is. */
function readingActions(c: Campaign): MapAction[] {
  const several = questsOf(c).filter((one) => one.signal).length > 1;
  return canHear(c).map(
    (q): MapAction => ({
      id: `read-${q.id}`,
      label: several ? `Take a reading: ${cardOf(c, q.id).name}` : 'Take a reading',
      run: (x) => takeReading(x, q),
    }),
  );
}

/** What can be done for a quest where the ark is. (A tweak may have given its step a second kind since it was called for: only the first of STEP_ACTIONS counts then.) */
function questActions(c: Campaign, q: QuestState): MapAction[] {
  const kinds = kindsOf(stepOf(c, q)),
    kind = (Object.keys(STEP_ACTIONS) as StepKind[]).find((one) => kinds.includes(one));
  return kind ? STEP_ACTIONS[kind](c, q) : [];
}

/** ...in each kind of step. None in those that are done by going somewhere, or by waiting. */
const STEP_ACTIONS: Readonly<Record<StepKind, (c: Campaign, q: QuestState) => MapAction[]>> = {
  fight: fightActions,
  give: giveActions,
  lend: lendActions,
  choose: endingActions,
  go: () => [],
  track: () => [],
  hold: () => [],
};

/** To fight for a quest, and to walk away from its rounds. */
function fightActions(c: Campaign, q: QuestState): MapAction[] {
  return [
    ...(mayFight(c, q)
      ? [
          {
            id: `quest-${q.id}`,
            label: questText(c, q, stepOf(c, q).fight!.name),
            fights: hasFoes(c, q),
            run: (x: Campaign) => x.fightFor(q),
          },
        ]
      : []),
    ...(q.entered && c.canDoQuests
      ? [{ id: `leave-${q.id}`, label: 'Walk away with your ship', run: (x: Campaign) => walkAway(x, q) }]
      : []),
  ];
}

/** To hand over what a quest asks for. */
function giveActions(c: Campaign, q: QuestState): MapAction[] {
  if (!mayGive(c, q)) return [];
  const give = stepOf(c, q).give!;
  const label = `${questText(c, q, give.name)}${goodsText(give) && ` (${goodsText(give)})`}`;
  return [{ id: `quest-${q.id}`, label, run: (x) => giveFor(x, q) ?? true }];
}

/** To lend a quest one of the kinds of ship in the fleet. */
function lendActions(c: Campaign, q: QuestState): MapAction[] {
  if (!mayLend(c)) return [];
  return [...new Set(c.state.fleet.map((s) => s.id))].reverse().map((id) => ({
    id: `lend-${id}`,
    label: `Lend ${theShip(toLend(c, id)?.name, shipName(c, id))}`,
    run: (x) => lend(x, q, id),
  }));
}

/** To choose how a quest ends. */
function endingActions(c: Campaign, q: QuestState): MapAction[] {
  return stepOf(c, q).choose!.map((e, i) => ({
    id: `quest-${q.id}-${i}`,
    label: questText(c, q, e.name),
    run: (x) => choose(x, q, i),
  }));
}
