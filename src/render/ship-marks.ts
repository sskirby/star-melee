// The mark each player's ship carries, so that people can call a ship out ("get the star!") without going by colour: under the
// ship (src/render/views/ship.ts) and beside the name in the player's HUD box (src/ui/hud-ui.tsx). By seat, as the colours are, so it is the same on
// every screen of an online match and stays with a player's later ships. None is a circle or a diamond, which the player rings are.

import { FULL_TURN } from '../maths/angles.ts';
import type { ShipNumber } from '../sim/world/seats.ts';

export type MarkPoint = readonly [x: number, y: number];

export interface ShipMark {
  name: string;
  /** Its outlines, within -1 to 1 each way, y up. */
  parts: readonly (readonly MarkPoint[])[];
}

const TURN = FULL_TURN;
const round = (n: number, of: (t: number) => MarkPoint): MarkPoint[] => Array.from({ length: n }, (_, i) => of(i / n));
const box = (left: number, bottom: number, right: number, top: number): MarkPoint[] => [
  [left, bottom],
  [right, bottom],
  [right, top],
  [left, top],
];

const STAR = round(10, (t) => {
  const r = Math.round(t * 10) % 2 ? 0.48 : 1.1,
    a = TURN * (t + 0.25);
  return [r * Math.cos(a), r * Math.sin(a)];
});
const HEART = round(32, (t) => {
  const a = TURN * t;
  return [
    Math.sin(a) ** 3,
    (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2.5) / 15,
  ];
});
/** The back of a circle, closed by a flatter curve from tip to tip. */
const MOON: MarkPoint[] = [
  ...Array.from({ length: 17 }, (_, i): MarkPoint => {
    const a = TURN * (1 / 6 + (i / 16) * (2 / 3));
    return [Math.cos(a) + 0.25, Math.sin(a)];
  }),
  ...Array.from({ length: 7 }, (_, i): MarkPoint => {
    const t = (i + 1) / 8,
      u = 1 - t,
      y = Math.sin(TURN / 6);
    return [(u * u + t * t) * 0.5 - 2 * u * t * 0.9 + 0.25, (t * t - u * u) * y];
  }),
];

export const SHIP_MARKS: readonly ShipMark[] = [
  { name: 'star', parts: [STAR] },
  {
    name: 'triangle',
    parts: [
      [
        [-1, -0.8],
        [1, -0.8],
        [0, 0.95],
      ],
    ],
  },
  { name: 'square', parts: [box(-0.82, -0.82, 0.82, 0.82)] },
  {
    name: 'plus',
    parts: [
      [
        [-0.33, -1],
        [0.33, -1],
        [0.33, -0.33],
        [1, -0.33],
        [1, 0.33],
        [0.33, 0.33],
        [0.33, 1],
        [-0.33, 1],
        [-0.33, 0.33],
        [-1, 0.33],
        [-1, -0.33],
        [-0.33, -0.33],
      ],
    ],
  },
  { name: 'heart', parts: [HEART] },
  { name: 'moon', parts: [MOON] },
  {
    name: 'bolt',
    parts: [
      [
        [0.25, 1.1],
        [-0.75, -0.15],
        [-0.05, -0.15],
        [-0.35, -1.1],
        [0.8, 0.25],
        [0.1, 0.25],
      ],
    ],
  },
  { name: 'two bars', parts: [box(-0.95, 0.22, 0.95, 0.82), box(-0.95, -0.82, 0.95, -0.22)] },
  {
    name: 'hourglass',
    parts: [
      [
        [-0.8, -1],
        [0.8, -1],
        [0.14, 0],
        [0.8, 1],
        [-0.8, 1],
        [-0.14, 0],
      ],
    ],
  },
];

/** The mark of the player in this seat. */
export const shipMark = (ship: ShipNumber): ShipMark => SHIP_MARKS[ship % SHIP_MARKS.length];

/** The same as an SVG path, where y goes down. */
export const markPath = ({ parts }: ShipMark): string =>
  parts.map((part) => `M${part.map(([x, y]) => `${+x.toFixed(3)} ${+(0 - y).toFixed(3)}`).join('L')}Z`).join('');
