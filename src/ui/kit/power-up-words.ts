// What a power-up does, in words, for the How to play screen: read from its settings (game.json powerUps.kinds),
// so a tweaked or modded one is told right, too.

import { listed } from '../../maths/util.ts';
import type { PowerUpKind } from '../../config/types.ts';

/** "1.5", with no more decimals than it needs. */
const short = (n: number): string => String(Math.round(n * 100) / 100);

/** What each multiplier multiplies. */
const MULTIPLIED = [
  ['regenMultiplier', 'energy refill'],
  ['thrustMultiplier', 'thrust'],
  ['maxSpeedMultiplier', 'top speed'],
  ['turnMultiplier', 'turning'],
  ['damageMultiplier', 'damage from shots and beams (not drones)'],
] as const satisfies [keyof PowerUpKind, string][];

/** What a power-up does for the ship that takes it, in a sentence or two (`take`, src/sim/hazards/power-up.ts). */
export function powerUpEffect(what: PowerUpKind): string {
  const { crewShare, energyShare, shieldSeconds } = what,
    lasts = what.seconds || shieldSeconds;
  const more = MULTIPLIED.flatMap(([key, of]) =>
    short(what[key] ?? 1) === '1' ? [] : [`${short(what[key] ?? 1)}× ${of}`],
  );
  return (
    [
      crewShare && `Gives back ${percent(crewShare)} of a full crew.`,
      energyShare && (energyShare >= 1 ? 'Fills your battery.' : `Gives ${percent(energyShare)} of a full battery.`),
      shieldSeconds && `Stops all damage and solar flares for ${seconds(shieldSeconds)}.`,
      lasts && more.length > 0 && `${listed(more)} for ${seconds(lasts)}.`,
    ]
      .filter(Boolean)
      .join(' ') || 'Does nothing.'
  );
}

const percent = (share: number): string => `${short(share * 100)}%`;

const seconds = (n: number): string => `${short(n)}\u00a0second${short(n) === '1' ? '' : 's'}`;
