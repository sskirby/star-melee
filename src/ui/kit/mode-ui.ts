// What a way to play (src/match/modes/) looks like: its part of the menu, its result, and what is up between two of its fights.
// Each mode's are in its own *-ui.tsx, and src/ui/mode-screens.ts has the list. The menu and the result screen themselves, which
// are the same for all, are in src/ui/menu-ui.tsx and src/ui/result-ui.tsx.

import type { ComponentType, ReactElement, ReactNode } from 'react';
import type { Game } from '../../app/main.ts';
import type { Color } from '../../config/types.ts';

/** The result screen's headline. */
export interface Result {
  title: string;
  sub: string;
  color?: Color;
}

/** The same for a screen reader. */
export const headline = (r: Result | null): string => (r ? `${r.title}${/\W$/.test(r.title) ? '' : '.'} ${r.sub}` : '');

type Screen = ComponentType<{ g: Game }>;

export interface ModeScreens {
  // ---------------------------------------------------------------- the menu

  /** What it is, in a line or two over the columns. `introClass`: how wide, if not as the others. */
  intro: (g: Game) => string;
  introClass?: string;
  /**
   * What there is to choose about it as a whole, a row (SwitchRow) for each: its tab opens them. And what is picked, in the few words that fit under the tab's name: '' if there is nothing to choose for now.
   * `about` is what `intro` says, which the open options lie over: each puts it right under the rows that change it.
   */
  Options?: ComponentType<{ g: Game; about: ReactNode }>;
  picked?: (g: Game) => string;
  /**
   * What there is to pick, side by side, each with a key. A player's own (PlayerColumn) has their number for one in every mode, so that it stays the same
   * one when the mode changes, with the place their list is at and what they are typing. `columnsClass`: for more of them than two.
   */
  columns: (g: Game) => ReactElement[];
  columnsClass?: string;
  /** What of that a screen reader reads out as it changes. The keys are any names. */
  menuNews: (g: Game) => Record<string, string>;
  /** A button of its own beside the big one. */
  Beside?: Screen;
  /** The big button. (Default: Fight!) */
  go?: (g: Game) => string;
  /** It can't start yet. */
  notYet?: (g: Game) => boolean;
  /** The ships whose cards stand beside the columns, player 1's first. (Default: none.) */
  cards?: (g: Game) => string[];
  /** By touch, how to pick. (Default: there is nothing to.) */
  tapHint?: (g: Game) => string;

  // ---------------------------------------------------------------- a match

  /** The pause menu's way out. (Default: Quit to menu.) */
  quit?: string;
  /** Between two of its fights. */
  Between?: Screen;
  /** The same for a screen reader, and the line there that comes and goes. */
  betweenNews?: (g: Game) => string;
  betweenNote?: (g: Game) => string;
  /** How the match ended. Null while it hasn't. */
  result: (g: Game) => Result | null;
  /** What it was worth, beside that. */
  Score: Screen;
  scoreNews: (g: Game) => string;
  /** Who fought in it. */
  Sides?: Screen;
  /** Its result screen has a lot on it, so everything is smaller. */
  dense?: boolean;
  /** The buttons for another match, and back to the menu. */
  again: (g: Game) => string;
  back: (g: Game) => string;
  /** Which fight the replay shows, if there were several. */
  lastFight?: string;
}
