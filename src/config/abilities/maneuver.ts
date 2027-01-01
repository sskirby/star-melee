// Instant turns, such as a 180° flip, and instant course reversals.

import { degrees, type Degrees } from '../../maths/angles.ts';
import { defineAbility, type CardRow } from './kind.ts';
import type { AbilityBase, Color, Count, Positive } from '../types.ts';

/** What a maneuver leaves behind: a tear in spacetime that enemy ships, shots and drones move through at this `pace` (1 is as fast as ever). */
export interface TearConfig {
  radius: Positive;
  duration: Positive;
  /** @minimum 1 */
  most: Count;
  /**
   * @exclusiveMinimum 0
   * @maximum 1
   */
  pace: number;
  color: Color;
}

export interface ManeuverAbility extends AbilityBase {
  type: 'maneuver';
  rotate: Degrees;
  velocity: 'keep' | 'rotate' | 'reverse' | 'stop';
  tear?: TearConfig;
}

/** How the stat card says what becomes of the ship's course. */
const COURSE_WORDS: Record<ManeuverAbility['velocity'], string> = {
  keep: 'drifts on',
  rotate: 'turns with the ship',
  reverse: 'reversed',
  stop: 'stops dead',
};

export const maneuver = defineAbility<ManeuverAbility>({
  type: 'maneuver',
  doc: 'An instant turn, such as a 180° flip, or an instant reversal of course.',
  defaults: { energyCost: 2, rotate: degrees(180), velocity: 'keep', color: '#ffffff' },
  fields: {
    rotate: { doc: 'Degrees it turns the ship (counterclockwise).', label: 'Turns', unit: '°' },
    velocity: {
      doc: '"keep" drifts on as before, "rotate" turns the velocity with the ship (a 180 reverses course), "reverse" flies back the way it came whatever the ship\'s turn (with a turn of 0 the nose stays put), "stop" stops dead.',
      card: (v) => [['Course', COURSE_WORDS[v]]],
    },
    tear: {
      doc: 'What it leaves where it was used: a tear in spacetime, { radius, duration, most, pace, color }. Enemy ships, shots and drones in it move at `pace` times their speed, for `duration` seconds. With `most` of them open, the oldest closes as another opens. Leave out for none.',
      card: (t) =>
        t
          ? ([
              ['Tears slow enemies', `${Math.round((1 - t.pace) * 100)}%`],
              ['Tears last', t.duration, 's'],
              ['Most tears', t.most],
            ] satisfies CardRow[])
          : [],
    },
  },
});
