// Benches to work on, for the tests of the workshop.
import { flyAll } from '../../../pilots/pool.ts';
import type { Bout, Entrant, Result } from '../../../pilots/bouts.ts';
import { Workbench } from '../../../pilots/workshop/bench.ts';
import '../../support/chance.ts';
import { withFolder } from '../authors.ts';
export const strengthOf = ({ code }: Entrant) => Number(/^\/\/ strength (\d)/.exec(code ?? '')?.[1] ?? 1);
/**
 * Stands in for the fights, for tests of what the bench does with their results: the stronger of two wins, and equals draw.
 * `strength` can say who is how strong, against whom and where, and `hangs` who runs for far too long.
 */
export const madeUp =
  (
    strength: (e: Entrant, foe: Entrant, bout: Bout) => number = strengthOf,
    hangs: (e: Entrant) => boolean = () => false,
  ): typeof flyAll =>
  async (entrants, bouts) => {
    const out = new Set(bouts.flatMap((b) => b.seats).filter((n) => hangs(entrants[n])));
    const results = bouts
      .filter((b) => !b.seats.some((n) => out.has(n)))
      .map((bout): Result => {
        const [a, b] = bout.seats.map((n) => entrants[n]),
          points = (Math.sign(strength(a, b, bout) - strength(b, a, bout)) + 1) / 2;
        const end = (lost: boolean) => (lost ? { crew: 0, killer: 'combat' as const } : { crew: 5, killer: null }),
          fine = () => ({ count: 0, first: null, grounded: false });
        return {
          ...bout,
          points,
          seconds: 20 + bout.arena,
          body: 'planet',
          ends: [end(points === 0), end(points === 1)],
          faults: [fine(), fine()],
          logs: [[], []],
        };
      });
    return { results, disqualified: [...out].sort((a, b) => a - b) };
  };

/** Uses tools one after the other, and gives what each answered. */
let asked = 0;
export const use = (b: Workbench, ...calls: [string, unknown][]) =>
  b.answer(calls.map(([tool, input]) => ({ id: `call-${asked++}`, tool, input })));
export const withBench = (what: (b: Workbench, folder: string) => Promise<void>, fly = madeUp()) =>
  withFolder(async (folder) => what(await Workbench.open(folder, 'one', {}, fly), folder));
