// An `Outcome` (src/campaign/campaign.ts) of which nothing came yet, to add to, and two of them as one.

import type { Outcome } from './campaign.ts';

export const nothing = (): Outcome => ({ metal: 0, crew: 0, blueprints: [], lost: [] });

/** Two things that came of one step, as one. */
export function both(a: Outcome | null, b: Outcome | null): Outcome | null {
  if (!a || !b) return a ?? b;
  const lists = ['scanned', 'joined', 'quests', 'aces', 'gone', 'gotOut', 'boarded', 'trust', 'toPick'] as const;
  return {
    ...a,
    ...b,
    metal: a.metal + b.metal,
    crew: a.crew + b.crew,
    blueprints: [...a.blueprints, ...b.blueprints],
    lost: [...a.lost, ...b.lost],
    ...Object.fromEntries(lists.flatMap((k) => (a[k] || b[k] ? [[k, [...(a[k] ?? []), ...(b[k] ?? [])]]] : []))),
  };
}
