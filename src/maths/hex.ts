// A map of hexes with a point at the top, in rows, every second row half a hex to the right. A hex is named by its row
// and column. Used by the campaign (src/campaign/campaign.ts). Plain sums only, no DOM.

export interface Hex {
  row: number;
  col: number;
}

export const sameHex = (a: Hex, b: Hex): boolean => a.row === b.row && a.col === b.col;

/** The column on slanted axes, where each step between neighbours changes the coordinates by the same everywhere. */
const slanted = ({ row, col }: Hex): number => col - (row - (row & 1)) / 2;

/** How many steps it is from one hex to another. */
export function hexDistance(a: Hex, b: Hex): number {
  const across = slanted(a) - slanted(b),
    down = a.row - b.row;
  return Math.max(Math.abs(across), Math.abs(down), Math.abs(across + down));
}

/** Every hex of a map, row by row. */
export const hexesOf = ({ width, height }: { width: number; height: number }): Hex[] =>
  Array.from({ length: width * height }, (_, i) => ({ row: Math.floor(i / width), col: i % width }));

/** Where a hex's middle is, for hexes whose corners are 1 from it. y points down. */
export const hexCentre = ({ row, col }: Hex): { x: number; y: number } => ({
  x: Math.sqrt(3) * (col + (row & 1) / 2),
  y: 1.5 * row,
});

/** The six ways from a hex to its neighbours, on slanted axes: east first, then on clockwise. */
const WAYS = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
] as const;
export const WAY_COUNT = WAYS.length;

/** The hex `steps` further on one of the six ways. It may be off the map. */
export function hexToward(from: Hex, way: number, steps = 1): Hex {
  const [across, down] = WAYS[way],
    row = from.row + down * steps;
  return { row, col: slanted(from) + across * steps + (row - (row & 1)) / 2 };
}

/** Which of the six ways goes closest to another hex, of those that are `open`. */
export function wayTo(from: Hex, to: Hex, open: (way: number) => boolean = () => true): number {
  const a = hexCentre(from),
    b = hexCentre(to),
    along = WAYS.map((_, way) => {
      if (!open(way)) return -Infinity;
      const c = hexCentre(hexToward(from, way));
      return (c.x - a.x) * (b.x - a.x) + (c.y - a.y) * (b.y - a.y);
    });
  return along.indexOf(Math.max(...along));
}
