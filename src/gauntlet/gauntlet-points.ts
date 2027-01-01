// What the points of the last win in a gauntlet were made of, for the screen between two fights: the pilot, how the two
// ships' scores compare and the crew left. The sum itself is in src/gauntlet/gauntlet.ts (worthOf), which these must add up to.

import type { GauntletRun } from './gauntlet.ts';
import { SKILL_NAMES } from '../config/skill.ts';

const signed = (n: number): string => `${n < 0 ? '−' : '+'}${Math.abs(n).toLocaleString('en')}`;

/** "Normal pilot 200, stronger ship +54, crew left +31", or '' if the last stop brought no points. */
export function pointsParts(run: GauntletRun): string {
  const { points } = run.gained;
  if (!points) return '';
  const {
      ship,
      skill,
      stop: { kind, mission },
      number,
    } = run.fight,
    { win, skill: worth } = run.rules.points;
  const pilot = Math.round(win * worth[skill]);
  // (The same sum as worthOf does without any crew left. What is on top of that is the crew's share.)
  const unhurt = run.worthOf(number - 1, run.stop),
    odds = unhurt - pilot,
    crew = points - unhurt;
  const what =
    kind === 'boss' ? 'boss' : mission ? 'mission' : ship.score > run.base.score ? 'stronger ship' : 'weaker ship';
  return [
    `${SKILL_NAMES[skill]} pilot ${pilot.toLocaleString('en')}`,
    odds && `${what} ${signed(odds)}`,
    crew && `crew left ${signed(crew)}`,
  ]
    .filter(Boolean)
    .join(', ');
}
