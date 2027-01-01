// The seats of a melee, for the tests of any game that has them.
import type { MeleeSeating } from '../../../src/melee/melee-seating.ts';

type Seated = { seating: Pick<MeleeSeating, 'crowd'> };

/** The side of each seat of the melee. */
export const sides = ({ seating }: Seated) => seating.crowd.map((c) => c.side);
/** The budget of each seat of the melee. */
export const budgets = ({ seating }: Seated) => seating.crowd.map((c) => c.budget);
