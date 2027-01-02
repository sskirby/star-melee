// The gauntlet's screens, put together: what the menu, the choice between two fights and the result screen ask of the mode, and what of it a run for two shares.
// What is on them is in files of their own here: gauntlet-menu.tsx, run-lists.tsx, gauntlet-between.tsx, gauntlet-result.tsx and send-run.tsx.
// The rules are in src/gauntlet/gauntlet.ts, and src/match/modes/gauntlet.ts runs it.

import { runNote } from '../../ui/kit/between-ui.tsx';
import type { ModeScreens } from '../../ui/kit/mode-ui.ts';
import { pickNews, SHIP_TAP_HINT } from '../../ui/kit/picker-ui.tsx';
import { DAILY_HELP, gauntletIntro } from '../gauntlet-words.ts';
import { RunOptions, BoardButton, columns, todaysNews } from './gauntlet-menu.tsx';
import { RunScore, runScoreNews, gauntletResult } from './gauntlet-result.tsx';
import { GauntletBetween, gauntletNews } from './gauntlet-between.tsx';
import { PLAYER_1 } from '../../config/players.ts';

/** What a run for one and one for two have in common. */
export const RUN_SCREENS = {
  introClass: 'min-[960px]:max-w-[calc(100*var(--vw)-338px)] short:min-[1280px]:max-w-[724px]', // between the picked ships' cards, which reach up beside it in a low window
  Options: RunOptions,
  picked: (g) => (g.runMode.today ? "Today's run" : 'Custom run'),
  Beside: BoardButton,
  quit: 'End the run',
  betweenNote: runNote,
  Score: RunScore,
  scoreNews: runScoreNews,
  dense: true,
  lastFight: 'the last fight',
} satisfies Partial<ModeScreens>;

export const GAUNTLET_SCREENS: ModeScreens = {
  ...RUN_SCREENS,
  intro: (g) => (g.gauntlet.today ? DAILY_HELP : gauntletIntro(g.config.gauntlet.fights.length)),
  columns,
  menuNews: (g) => ({ 'player 0': g.gauntlet.today ? todaysNews(g) : pickNews(g, PLAYER_1), 'row 0': '' }),
  notYet: (g) => g.gauntlet.today && !g.gauntlet.todays,
  cards: (g) => [g.gauntlet.today ? (g.gauntlet.todays?.ships[0].id ?? '') : g.picks[0].ship],
  tapHint: (g) => (g.gauntlet.today ? 'Tap a ship to see its stats.' : SHIP_TAP_HINT),
  Between: GauntletBetween,
  betweenNews: gauntletNews,
  result: gauntletResult,
  again: (g) => (g.runMode.runOf ? 'Try again' : 'New run'),
  back: (g) => (g.runMode.runOf ? 'To the menu' : 'Change ship'),
};
