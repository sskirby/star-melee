// The crew of a ship that is changed between two fights, in the gauntlet (src/gauntlet/gauntlet.ts) and in the campaign (src/campaign/refits.ts).

/**
 * How many are aboard a ship after a change, of so many before it: new bunks come with crew in them, and who has no place any more leaves, but never the last one.
 * `bunks`: how many it has now. `before`: how many it had. `most`: how many it holds, if that is more than its bunks.
 */
export function crewAfterRefit(
  crew: number,
  { bunks, before, most = bunks }: { bunks: number; before: number; most?: number },
): number {
  return Math.max(1, Math.min(most, crew + Math.max(0, bunks - before)));
}
