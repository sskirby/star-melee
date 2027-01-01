// Runs a fast-check property: one rule, tried on many random cases (not a test file itself).
//
// CI must not go red by luck, so every run tries the same cases: a fixed seed, a fixed number of
// them. To look for new ones, `mise run explore` picks a random seed and tries 50 times as many
// (PROPS_SEED and PROPS_TIMES choose others). A failure is cut down to a small case and printed
// with its seed and path. To run just that case again:
//   PROPS_SEED=<seed> PROPS_PATH=<path> mise exec -- node --test --test-name-pattern '<test>' unit/<path>.test.ts
// The path only fits the property as it was, so keep the case itself as an ordinary test.
import * as fc from 'fast-check';

const { PROPS_SEED = '20260101', PROPS_TIMES = '1', PROPS_PATH } = process.env;
const seed = PROPS_SEED === 'random' ? Date.now() | 0 : Number(PROPS_SEED || NaN);
const times = Number(PROPS_TIMES);
if (!Number.isInteger(seed) || !(times > 0 && times < Infinity))
  throw new Error(
    `PROPS_SEED=${PROPS_SEED} PROPS_TIMES=${PROPS_TIMES}: want a whole number (or random), and a number above 0`,
  );

interface Options {
  /** How many random cases to try. */
  runs?: number;
  /**
   * How long cutting a failing case down may take, as it can take minutes: this stops there with the
   * smallest so far. Trying the cases has no limit, or a busy machine would fail a rule that holds.
   */
  seconds?: number;
}

/** The real time, in seconds. (unit/src/online/room.ts replaces performance.now with a clock of its own.) */
const realTime = () => Number(process.hrtime.bigint()) / 1e9;

/**
 * Check that `rule` holds (throws nothing) for every case `cases` makes. Return this from the test:
 * fast-check checks asynchronously, and a test that doesn't wait for it passes whatever it finds.
 */
export async function check<T>(
  cases: fc.Arbitrary<T>,
  rule: (x: T) => void,
  { runs = 100, seconds = 20 }: Options = {},
): Promise<void> {
  let tried = 0,
    stopAt = Infinity;
  await fc.assert(
    fc.property(cases, (x) => {
      if (PROPS_PATH && tried) return; // (fast-check goes on to others once the case at the path passes)
      if (realTime() > stopAt) return; // (no smaller case fails, as far as fast-check knows, so it stops)
      tried++;
      try {
        rule(x);
      } catch (e) {
        // (fc.pre throws too, to skip a case)
        if (stopAt === Infinity && !fc.PreconditionFailure.isFailure(e)) stopAt = realTime() + seconds;
        throw e;
      }
    }),
    {
      seed,
      ...(PROPS_PATH ? { path: PROPS_PATH, numRuns: 1, endOnFailure: true } : { numRuns: Math.ceil(runs * times) }),
    },
  );
  if (!tried) throw new Error(`PROPS_PATH=${PROPS_PATH} leads to no case`);
}

/** `arb` in one case of `n`, and undefined in the rest. (fc.option's `freq` is the other way round: how seldom it gives nothing.) */
export function seldom<T>(arb: fc.Arbitrary<T>, n: number): fc.Arbitrary<T | undefined> {
  return fc.oneof(
    { withCrossShrink: true },
    { weight: n - 1, arbitrary: fc.constant(undefined) },
    { weight: 1, arbitrary: arb },
  );
}
