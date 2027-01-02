// What draws the menus and the HUD for the Game (main.ts), as src/ui/ does it. The page hands them over as it makes a Game (src/pages/index.ts),
// so that the Game never needs to know how they look, and the unit tests can put something else in their place.

import type { Game } from './main.ts';
import type { ShipNumber } from '../sim/world/seats.ts';

/** The menus, overlays and what the HUD is made of. */
export interface Ui {
  /** Something they show has changed. */
  render(): void;
}

/** What changes on the HUD every frame (HudUpdates, src/ui/hud.ts). */
export interface Hud {
  /** A thumb has been on the aiming stick. Until then its hint moves out from under a ship, rather than hide. */
  stickUsed: boolean;
  update(): void;
  updateTouch(): void;
  updateLabels(): void;
  updatePointers(): void;
  updateRocks(): void;
  pointerName(ship: ShipNumber): string;
}

/** Makes both for a game that is about to start. */
export interface Screens {
  menus(game: Game): Ui;
  hud(game: Game): Hud;
}
