// How the model gallery's stage (src/pages/tools/model-stage.ts) divides its room among its models, in pixels.

import { clamp } from '../../maths/util.ts';

/** The rows that models stand in. */
export interface Rows {
  /** How many pixels across a model may be. */
  size: number;
  /** The size of the names' letters, and the room that two lines of them take under each model. */
  font: number;
  names: number;
  /** The middle of each model's place, from the upper left corner. */
  spots: { x: number; y: number }[];
  /** How wide and high a place is, with its name. */
  width: number;
  height: number;
}

/** Room for `count` models, as large as they can be in this many pixels. `named`: with names under them. What is left over in the last row is at both its ends. */
export function rowsFor(count: number, width: number, height: number, { named }: { named: boolean }): Rows {
  const into = (cols: number): Omit<Rows, 'spots'> => {
    const cell = { width: width / cols, height: height / Math.ceil(count / cols) },
      font = fontFor(cell.width),
      names = named ? font * 2.6 : 0;
    return { ...cell, font, names, size: Math.max(1, Math.min(cell.width, cell.height - names)) };
  };
  let cols = 1;
  for (let more = 2; more <= count; more++) if (into(more).size > into(cols).size) cols = more;
  const best = into(cols),
    spots = Array.from({ length: count }, (_, i) => {
      const row = Math.floor(i / cols),
        inRow = Math.min(cols, count - row * cols);
      return {
        x: width / 2 + ((i % cols) - (inRow - 1) / 2) * best.width,
        y: (row + 0.5) * best.height - best.names / 2,
      };
    });
  return { ...best, spots };
}

/** The size of names' letters in places this wide. */
const fontFor = (width: number): number => clamp(width / 11, 7, 15);
