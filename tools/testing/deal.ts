// Shares work out over CI's machines so that they finish together, as CI waits for the last: the slowest goes first, each
// piece to the machine with the least to do. For the browser tests (tools/testing/e2e-part.ts) and the unit tests (tools/testing/unit-part.ts).

/** What part `part` (from 1) of `parts` does of `work`, slowest first, given how long each piece takes. Every machine deals alike, so each piece is done once. */
export function shareOf<T>(work: readonly T[], seconds: (piece: T) => number, part: number, parts: number): T[] {
  const load = Array<number>(parts).fill(0),
    mine: T[] = [];
  for (const piece of work.toSorted((a, b) => seconds(b) - seconds(a))) {
    // (equals keep their order)
    const to = load.indexOf(Math.min(...load));
    load[to] += seconds(piece);
    if (to === part - 1) mine.push(piece);
  }
  return mine;
}

/** How long a piece takes by a list of the slow ones. Anything there but a number of seconds is ignored, and what isn't there is ordinary. */
export const noted = (slow: Record<string, unknown>, name: string, ordinary: number): number => {
  const seconds = slow[name];
  return typeof seconds === 'number' && seconds > 0 && seconds < Infinity ? seconds : ordinary;
};
