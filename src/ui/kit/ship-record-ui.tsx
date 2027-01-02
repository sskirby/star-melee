// What the gauntlet's menu says of each ship's record (src/gauntlet/ship-records.ts): a line on its card, and how many are cleared.

import type { Game } from '../../app/main.ts';
import { lookUp } from '../../maths/util.ts';
import { cx } from './ui-kit.tsx';

/** The records are of runs for one, so only that gauntlet's menu shows them. */
export const recordsCount = (g: Game): boolean => g.mode === 'gauntlet' && !g.coop.isPicked && !g.online;

/** On a ship's card: its best points, and that it got past every stop. Nothing for a ship without a run. */
export function RecordLine({ g, ship }: { g: Game; ship: string }) {
  const record = recordsCount(g) ? lookUp(g.gauntlet.shipRecords, ship) : undefined;
  if (!record) return null;
  return (
    <span
      className={cx(
        'record ml-auto text-xs whitespace-nowrap tabular-nums phone:text-2xs',
        record.cleared ? 'font-semibold text-gold' : 'opacity-70',
      )}
    >
      {record.cleared ? '✓ Cleared · ' : ''}Best {record.points.toLocaleString('en')}
    </span>
  );
}

/** "7 of 36 cleared", once there is a record at all. */
export function ClearedCount({ g, className }: { g: Game; className?: string }) {
  if (!Object.keys(g.gauntlet.shipRecords).length) return null;
  const cleared = g.config.ships.filter((s) => lookUp(g.gauntlet.shipRecords, s.id)?.cleared).length;
  return (
    <p className={cx('cleared-count text-xs whitespace-nowrap text-gold', className)}>
      {cleared} of {g.config.ships.length} cleared
    </p>
  );
}
