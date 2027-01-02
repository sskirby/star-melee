// What the authors are told: the brief, the same for them all, and after each round how their pilot fought.

import { counted } from '../../src/maths/util.ts';
import { readFile } from 'node:fs/promises';
import { Fight } from '../../src/sim/fight.ts';
import { matchInfo, pilotView } from '../pilot-view.ts';
import { MAX_CODE, STEPS_PER_DECISION } from '../guest-pilot.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readShipped } from '../../src/config/shipped-config.ts';
import { MAX_SECONDS, PRACTICE_SHIPS, type End, type Result } from '../bouts.ts';
import { MOST_WRITTEN, PRACTICE_ARENAS, ROUNDS } from './contestants.ts';
import { isTooLong, type Round } from './entries.ts';

const HOW_TO_ANSWER = 'Answer with the whole program in one ```js block, every time: it replaces the one before.';

/** The guide for pilots and all that it refers to: what the fields mean, these ships, and examples of what a pilot is told. */
export async function documents(shipIds: readonly string[]): Promise<string> {
  const { game, ships } = loadConfig(readShipped),
    config = (id: string) => ships.find((s) => s.id === id)!;
  const world = new Fight(game, [config(shipIds[0]), config(shipIds[0])], { seed: 1 });
  const {
    ship,
    enemyShip: _same,
    ...match
  } = matchInfo(world, 0, { stepsPerDecision: STEPS_PER_DECISION, seconds: MAX_SECONDS });
  const reference = await read('docs/config-reference.md');
  const section = (title: string) => new RegExp(`^## ${title}\\n[\\s\\S]*?(?=^## )`, 'm').exec(reference)![0].trim();
  // (A pilot isn't told these.)
  const shipFields = section('Ship fields')
    .split('\n')
    .filter((line) => !/^\| `(ai|model|signature)\b/.test(line))
    .join('\n');
  const others = shipIds.slice(1).map((id) => {
    const s = config(id);
    return JSON.stringify(
      matchInfo(new Fight(game, [s, s], { seed: 1 }), 0, { stepsPerDecision: STEPS_PER_DECISION, seconds: MAX_SECONDS })
        .ship,
    );
  });
  return `${(await read('pilots/PILOTS.md')).replace('[the config reference](../docs/config-reference.md#abilities)', 'the reference below').trim()}

${shipFields}

${section('Abilities')}

The values of the settings named there, the same for every ship: ${JSON.stringify(game.combat)}

## The practice ships, as in \`match.ship\`

\`\`\`json
${[JSON.stringify(ship), ...others].join('\n')}
\`\`\`

## An example of the rest of \`match\`

\`\`\`json
${JSON.stringify(match)}
\`\`\`

## An example of \`view\`, at the start of a fight

\`\`\`json
${JSON.stringify(pilotView(world, 0))}
\`\`\``;
}

const read = (file: string) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');

export async function brief(): Promise<string> {
  return `You are taking part in a contest between AI models. Each writes a pilot, a JavaScript program that flies a spaceship in the game Star Melee, and the pilots fight each other for a rating.

Both ships of a fight are of the same kind. You get ${ROUNDS} rounds. In each you send a version of your pilot. After each but the last we fly it against the game's own three computer pilots (easy, normal and hard) in the practice ships: ${PRACTICE_ARENAS} arenas against each of the three, new ones every round, and each flown from both places, which makes ${PRACTICE_ARENAS * 6} fights. Then we tell you how it went, with what your pilot logged. The version you send last is the one that counts, or, if it can't be loaded or is disqualified, the last one before it that can fly. It is rated in fights against the pilots of all the other models and the computer pilots, in ships you haven't seen. Their abilities are of the same types as those of the practice ships, but may use other fields.

${HOW_TO_ANSWER} An answer may have ${MOST_WRITTEN} tokens, your thinking included, so leave enough of them for the program. If it has no program in it, the round is lost and an earlier program stays.

Below are the guide for pilots, what the fields of ships and abilities mean, the practice ships, and an example of what a pilot is told.

${await documents(PRACTICE_SHIPS)}`;
}

export const KILLERS = {
  centralBody: 'flew into the body in the middle',
  singularity: 'flew into a singularity',
  asteroid: 'flew into an asteroid',
  combat: 'was shot down or rammed',
};

/** How a pilot did in the fights of a round. */
interface Flown {
  results: readonly Result[];
  /** Which of the entrants it was. */
  pilot: number;
  /** Who another entrant was. */
  foe: (entrant: number) => string;
  disqualified: boolean;
  /** Which version of it flew: the one just sent, if left out. */
  flown?: number;
}

/** What its author hears of a round. */
export function report(
  last: Round,
  version: number,
  { results, pilot, foe, disqualified, flown = version }: Flown,
): string {
  const left = ROUNDS - version;
  const next =
    left === 1
      ? 'Now send your last version, the one that counts.'
      : `Now send your next version. After it you have ${counted(left - 1, 'round')} left.`;
  const lost = whyNoProgram(last);
  const parts = [
    lost === null
      ? `Your program has ${last.code!.length} characters. It can't be loaded with more than ${MAX_CODE}.`
      : `${lost} The round is lost.`,
  ];
  if (results.length && flown !== version) parts.push(`The fights below are of your version from round ${flown}.`);
  if (disqualified)
    parts.push(
      `${flown === version ? 'Your pilot' : `Your version from round ${flown}`} was disqualified: its code ran for far too long.`,
    );
  if (results.length) parts.push(...fights(results, pilot, foe));
  return [`# After round ${version} of ${ROUNDS}`, ...parts, `${next} ${HOW_TO_ANSWER}`].join('\n\n');
}

/** Why a round's answer left its author without a program that can be loaded, or null if it didn't. */
function whyNoProgram({ code, cut, written }: Round): string | null {
  if (code !== null)
    return isTooLong(code)
      ? `Your program has ${code.length} characters. One with more than ${MAX_CODE} can't be loaded.`
      : null;
  if (cut === 'length')
    return `Your last answer was cut off after ${written} tokens, so there was no whole program in it.`;
  return cut === 'refused' ? 'Your last answer was refused.' : 'Your last answer had no program in a ```js block.';
}

/** How many of some fights were won, drawn and lost, by something about them. */
export function table<T extends { points: number }>(fought: readonly T[], what: string, by: (m: T) => string): string {
  const score = (some: T[]) => [1, 0.5, 0].map((p) => some.filter((m) => m.points === p).length).join(' | ');
  return [
    `| ${what} | won | drawn | lost |`,
    '|---|---|---|---|',
    ...[...Map.groupBy(fought, by)].map(([name, some]) => `| ${name} | ${score(some)} |`),
  ].join('\n');
}

/** How a ship came to be lost, in fights that ended so for it. */
export const deathsIn = (ends: readonly End[]): string =>
  [
    ...Map.groupBy(
      ends.filter((e) => e.killer),
      (e) => KILLERS[e.killer!],
    ),
  ]
    .map(([how, some]) => `${counted(some.length, 'time')} it ${how}`)
    .join(', ') || 'never';

function fights(results: readonly Result[], pilot: number, foe: (entrant: number) => string): string[] {
  const mine = asSeenBy(results, pilot, foe);
  const faults = mine.reduce((t, m) => t + m.fault.count, 0),
    grounded = mine.filter((m) => m.fault.grounded).length,
    broke = mine.find((m) => m.fault.first);
  // One fight against each of the others, one that it didn't win if there is any.
  const shown = [...Map.groupBy(mine, (m) => m.foe).values()].map((some) => some.find((m) => m.points < 1) ?? some[0]);
  return [
    table(mine, 'against', (m) => m.foe),
    table(mine, 'in the ship', (m) => m.ship),
    table(mine, 'round a', (m) => (m.body === 'blackHole' ? 'black hole' : m.body)),
    `How your ship was lost: ${deathsIn(mine.map((m) => m.me))}.`,
    ...(grounded
      ? [
          `In ${counted(grounded, 'fight')} your code couldn't be loaded, or \`start\` failed, so your ship did nothing at all.`,
        ]
      : []),
    broke
      ? `Your code went wrong ${counted(faults, 'time')}. The first, ${broke.fault.first}`
      : 'Your code never went wrong.',
    ...shown.map(oneFight),
  ];
}

/** Fights as the pilot in them saw them: its points, whom it met, and how each of the two came out. */
const asSeenBy = (results: readonly Result[], pilot: number, foe: (entrant: number) => string) =>
  results.map((r) => {
    const seat = r.seats.indexOf(pilot),
      points = seat ? 1 - r.points : r.points;
    return {
      ...r,
      points,
      foe: foe(r.seats[1 - seat]),
      me: r.ends[seat],
      enemy: r.ends[1 - seat],
      fault: r.faults[seat],
      log: r.logs[seat],
    };
  });

/** What is told of one fight. */
const oneFight = (m: ReturnType<typeof asSeenBy>[number]): string =>
  [
    `## One fight: against ${m.foe}, in ${m.ship}`,
    `${{ 1: 'Won', 0.5: 'Drawn', 0: 'Lost' }[m.points]} after ${m.seconds.toFixed(1)} s. Your ship ${howItEnded(m.me)}. The enemy ${howItEnded(m.enemy)}.`,
    m.log.length ? `What your pilot logged:\n\n\`\`\`\n${m.log.join('\n')}\n\`\`\`` : 'Your pilot logged nothing.',
  ].join('\n\n');

const howItEnded = ({ crew, killer }: End): string =>
  killer ? KILLERS[killer] : `lived, with ${Number(crew.toFixed(1))} crew left`;
