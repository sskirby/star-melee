// How ships' scores go with how often they win. The scores are set by hand (config/ships/), by what the computer's fights say (tools/fights/simulate.ts).

import { clamp01 } from '../../maths/curves.ts';

export interface ScoreLine {
  base: number;
  perWin: number;
}

/** How scores went with win rates over the whole roster the last time the scores were set. `tools/fights/simulate.ts` prints a new one when it flies the whole roster. */
export const ROSTER_LINE: ScoreLine = { base: 12.8, perWin: 19.6 };

/** The score that goes with this win rate (0 to 1). */
export const scoreAt = (line: ScoreLine, winRate: number): number => line.base + line.perWin * winRate;

/** The win rate (0 to 1) of a ship of this score against one of that. */
export const winRateAgainst = (line: ScoreLine, score: number, opponent: number): number =>
  clamp01(0.5 + (score - opponent) / line.perWin);

/** The win rate that goes with this score. */
export const winRateAt = (line: ScoreLine, score: number): number => clamp01((score - line.base) / line.perWin);
