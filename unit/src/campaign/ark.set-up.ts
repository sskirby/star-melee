// Where the ark is, in the tests of the campaign.
import type { Campaign } from '../../../src/campaign/campaign.ts';
import type { Hex } from '../../../src/maths/hex.ts';

/** The ark is there, as if it had come there on an earlier turn. */
export function arkAt(c: Campaign, { row, col }: Hex): Campaign {
  c.state.ark = { row, col };
  return c;
}

/** The ark is next to it (to the left), with all its moves: one move takes it there. */
export function arkBeside(c: Campaign, { row, col }: Hex): Campaign {
  c.state.moved = 0;
  return arkAt(c, { row, col: col - 1 });
}
