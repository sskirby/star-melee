// What the points of the last win in a gauntlet were made of, for the screen between two fights: the pilot, how the two
// ships' scores compare and the crew left. The sum itself is in src/gauntlet/gauntlet.ts (worthOf), which these must add up to.

import type { GauntletRun } from './gauntlet.ts';
import { SKILL_NAMES } from '../config/skill.ts';

/** "Normal pilot 200, stronger ship +54, crew left +31", or '' if the last stop brought no points. */
export function pointsParts(run: GauntletRun): string {
  const { points } = run.gained;
  if (!points) return '';
  const { skill, number } = run.fight,
    { win, skill: worth } = run.rules.points;
  const pilot = Math.round(win * worth[skill]);
  // (The same sum as worthOf does without any crew left. What is on top of that is the crew's share.)
  const withoutCrew = run.worthOf(number - 1, run.stop),
    odds = withoutCrew - pilot,
    crew = points - withoutCrew;
  return [
    `${SKILL_NAMES[skill]} pilot ${pilot.toLocaleString('en')}`,
    odds && `${oddsOf(run)} ${signed(odds)}`,
    crew && `crew left ${signed(crew)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** What made the last stop worth more or less than its pilot. */
function oddsOf({ fight: { ship, stop }, base }: GauntletRun): string {
  if (stop.kind === 'boss') return 'boss';
  if (stop.mission) return 'mission';
  return ship.score > base.score ? 'stronger ship' : 'weaker ship';
}

const signed = (n: number): string => `${n < 0 ? '−' : '+'}${Math.abs(n).toLocaleString('en')}`;
