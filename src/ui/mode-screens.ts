// The screens of every way to play (src/match/modes/), each from its own *-ui.tsx. A mode that isn't here doesn't compile.

import { CAMPAIGN_SCREENS } from '../campaign/ui/campaign-ui.tsx';
import { COOP_SCREENS } from '../gauntlet/ui/coop-ui.tsx';
import { DUEL_SCREENS, PRACTICE_SCREENS } from '../melee/ui/duel-ui.tsx';
import { GAUNTLET_SCREENS } from '../gauntlet/ui/gauntlet-ui.tsx';
import type { Game } from '../app/main.ts';
import { MELEE_SCREENS } from '../melee/ui/melee-ui.tsx';
import type { ModeId } from '../match/modes/mode.ts';
import type { ModeScreens } from './kit/mode-ui.ts';

const SCREENS: Readonly<Record<ModeId, ModeScreens>> = {
  duel: DUEL_SCREENS,
  practice: PRACTICE_SCREENS,
  melee: MELEE_SCREENS,
  gauntlet: GAUNTLET_SCREENS,
  coop: COOP_SCREENS,
  campaign: CAMPAIGN_SCREENS,
};

/** Of the mode on the menu. */
export const menuScreens = (g: Game): ModeScreens => SCREENS[g.picked.id];

/** Of the one that is on. */
export const matchScreens = (g: Game): ModeScreens => SCREENS[(g.current ?? g.picked).id];
