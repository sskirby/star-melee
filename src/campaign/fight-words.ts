// What the campaign says of a fight: what stands over it while it is on (also over the missions outside the campaign, and the gauntlet's),
// and the headline of its result. Each kind of task (src/sim/tasks/tasks.ts) has its words in TO_DO and taskHeadline.

import { counted } from '../maths/util.ts';
import { stillHere, wayOutOf } from '../sim/gates/way-out.ts';
import { underWay } from '../sim/tasks/convoy.ts';
import { type TaskKind, taskKindOf } from '../sim/tasks/tasks.ts';
import { towerOf } from '../sim/tasks/wreck.ts';
import { escortsLeft } from '../sim/world/bodies.ts';
import { secondsToHold } from '../sim/world/task.ts';
import type { World } from '../sim/world/world.ts';
import type { Campaign } from './campaign.ts';
import { shipsLeft } from './campaign-words.ts';
import type { CrewLoss, FightResult, TaskResult, Who } from './fight-result.ts';
import { OURS } from '../sim/world/sides.ts';

/** What stands over a fight that is about more than beating the others, or that ours are leaving, on a line each. '' in any other, or once it is decided. `here`: who plays on this screen. */
export const holdText = (world: World | null | undefined, here: readonly number[] = [0]): string =>
  world ? [world.leaving !== null && wayOutText(world), toDoText(world, here)].filter(Boolean).join('\n') : '';

/** How long it is until the way out opens, and then how many ships still have to fly into it. (Short, for the room between a phone's buttons.) */
function wayOutText(world: World): string {
  const gate = wayOutOf(world, world.leaving!),
    here = stillHere(world);
  if (!gate || !here || world.endTimer !== null) return '';
  return gate.t > 0 ? `Gate opens in ${Math.ceil(gate.t)} s` : `Into the gate: ${here} to go`;
}

/** What there is to do in a fight and how that stands: its task, or else what to do about the flagship. (Also as ours leave: those that stay can still do it.) */
function toDoText(world: World, here: readonly number[]): string {
  const kind = taskKindOf(world);
  return kind ? TO_DO[kind](world, here) : flagshipText(world);
}

/** ...for each kind of task. '' once it is decided. */
const TO_DO: Readonly<Record<TaskKind, (world: World, here: readonly number[]) => string>> = {
  ward: (world) => {
    const left = secondsToHold(world);
    return left === null ? '' : `Jump drive ready in ${Math.ceil(left)} s`;
  },
  tugOfWar: (world, here) => wreckText(world, here, 'Fly to the wreck to hook it'),
  towJob: (world, here) => wreckText(world, here, 'Hook the ship before it falls'),
  convoy: ({ convoys: [convoy], decided, endTimer }) => (decided || endTimer !== null ? '' : convoyText(convoy)),
  holdOut: (world) => {
    const left = secondsToHold(world);
    return left === null || (left === 0 && world.holdOut!.exit) ? '' : `Hold out: ${Math.ceil(left)} s`;
  },
};

/** How many transports there are left to stop, and how the others fared. (Short: small screens have little room.) */
const convoyText = (convoy: World['convoys'][number]): string =>
  [
    convoy.caught || convoy.away ? `${underWay(convoy)} to stop` : `${counted(convoy.count, 'transport')} to stop`,
    convoy.caught && `${convoy.caught} stopped`,
    convoy.away && `${convoy.away} got away`,
  ]
    .filter(Boolean)
    .join(', ');

/** Who has the wreck, and what to do about it: `loose` while nobody has. (Short, as above.) */
function wreckText(world: World, here: readonly number[], loose: string): string {
  const [wreck] = world.wrecks;
  if (!wreck || world.endTimer !== null) return '';
  const tower = towerOf(world, wreck);
  if (!tower) return loose;
  if (tower.side !== OURS) return 'They have the wreck: stop them';
  return here.includes(tower.player) ? 'Tow it into your gate' : 'Your side tows it: cover them';
}

/** What to do about the flagship in this phase of its fight, if it is there. */
function flagshipText(world: World): string {
  const boss = world.ships.find((s) => s.flagship);
  if (!boss?.alive || world.endTimer !== null) return '';
  const { phase } = boss.flagship!,
    escorts = escortsLeft(world, boss);
  return [
    '',
    `Shielded: beat its ${escorts === 1 ? 'last escort' : `${escorts} escorts`}`,
    'Shield down: shoot it apart',
    "Desperate: don't get rammed",
  ][phase === 1 && !escorts ? 2 : phase]; // (the last escort can go before the flagship has noticed)
}

/** The headline of a result, and the line below it. */
interface Headline {
  title: string;
  sub: string;
}

/** How a trial went, for the headline of its result. */
export const trialHeadline = (passed: boolean): Headline => ({
  title: passed ? 'Trial passed' : 'Trial failed',
  sub: 'None of your ships was at stake.',
});

/** How a campaign that is over ended, for the headline of the result. */
export const overHeadline = (over: 'won' | 'lost'): Headline =>
  over === 'won'
    ? { title: 'The galaxy is free!', sub: 'The flagship is beaten.' }
    : { title: 'The ark is lost', sub: 'The flagship finished it.' };

/** What a fight cost a ship, beside its name. */
export const crewLossText = ({ before, after }: CrewLoss): string => `${before} to ${after}`;

/** What the fight of a quest did for it, if it was one. */
export type QuestResult = 'won' | 'failed' | undefined;

/** How a fight went, for the headline of its result. */
export function fightHeadline(c: Campaign, result: FightResult, quest?: QuestResult): Headline {
  const { winner, gotAway, task } = result,
    won = wasWon(result, quest),
    left = `${counted(shipsLeft(c), 'ship')} left.`;
  if (gotAway && !won) return { title: 'You got away', sub: `${left} ${FALLS_BACK}` };
  const byTask = taskHeadline(c, task, won, left);
  if (byTask) return byTask;
  if (won) return { title: 'Fight won', sub: left };
  if (winner === 'nobody' && c.state.fleet.length && task.kind !== 'convoy' && quest !== 'failed')
    return { title: 'Neither came home', sub: left }; // (a duel for a place: nobody guards it any more)
  return {
    title: winner === 'nobody' ? 'Nobody is left' : 'Fight lost',
    sub: shipsLeft(c) ? FALLS_BACK : NONE_LEFT,
  };
}

/** The headline that what became of the task makes, or null if that isn't what decided the fight. `left`: how many ships are, in words. */
function taskHeadline(c: Campaign, task: TaskResult, won: boolean, left: string): Headline | null {
  switch (task.kind) {
    case 'none':
      return null;
    case 'lasted':
      return { title: 'You held out', sub: left };
    case 'ward':
      return task.safe
        ? { title: 'It got away safely', sub: left }
        : { title: 'The ship was destroyed', sub: shipsLeft(c) ? `${left} ${FALLS_BACK}` : NONE_LEFT };
    case 'wreck':
      return { title: WRECK_TITLES[task.to], sub: task.to === 'nobody' ? `${left} ${FALLS_BACK}` : left };
    case 'convoy':
      return task.over ? { title: won ? 'Convoy stopped' : 'The convoy got away', sub: left } : null;
  }
}
const FALLS_BACK = 'The ark falls back.',
  NONE_LEFT = 'The ark falls back, without a ship left. Build more.';
/** What became of a wreck that both sides were after, by who got it. */
const WRECK_TITLES: Record<Who, string> = {
  us: 'Towed away',
  them: 'They got the wreck',
  nobody: 'It burned up',
};

/** Is this a fight that the player won? (A quest may ask for something else than to beat the others.) */
export const wasWon = ({ winner }: FightResult, quest?: QuestResult): boolean => quest === 'won' || winner === 'us';
