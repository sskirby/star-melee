// Which release of the game this page runs. Two players need the same one, as any update may change how
// a fight goes: each names its own in its hello (protocol.ts), and OnlineSession compares them.
// The build stamps both values in (vite.config.ts).

declare const __RELEASE__: string;
declare const __BUILT__: number;
declare const __RULES__: string;
declare const __BALANCE__: number | null;

/**
 * `id`: the commit it was built from, or 'dev' for a copy not built by GitHub Actions. `at`: when it was built (ms since 1970), which
 * tells which of two is older. `rules`: the rulesHash (src/gauntlet.ts) of its config files.
 */
export interface Release { id: string; at: number; rules?: string }

/** (Node, which runs the tests, has no build.) */
export const RELEASE: Release = typeof __RELEASE__ === 'string' ? { id: __RELEASE__, at: __BUILT__, rules: __RULES__ } : { id: 'dev', at: 0 };

/** The balance version of this copy (tools/balance.ts), which the leaderboard compares its runs with. Null if it isn't known. */
export const BALANCE: number | null = typeof __BALANCE__ === 'undefined' ? null : __BALANCE__;

/** Is what another browser says it runs (unchecked) another release than `ours`? A copy that doesn't know its own can't tell, and a protocol version has to do. */
export function otherRelease(ours: Release, theirs: unknown): boolean {
  const id = (theirs as Partial<Release> | null | undefined)?.id;
  return typeof id === 'string' && id !== ours.id && id !== 'dev' && ours.id !== 'dev';
}
