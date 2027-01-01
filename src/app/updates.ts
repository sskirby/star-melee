// A tab left open goes on with the release it was opened with. So once nobody has touched it for a while and the main menu
// is up, with nothing open on it, it asks the site which release is there now, and reloads if that is a newer one. For a
// tab that comes back into view that is at once. One out of sight plays no frames, so it does nothing until then.
//
// Most of what the menu was set to is saved (src/match/choices.ts), so a reload keeps it. The running score, a melee's teams and a newcomer's
// pointer to How to play are not, which is one reason for the wait. Whatever else a reload would lose belongs in `losesNothing`.

import { countEvent } from '../telemetry/telemetry.ts';
import { invitedTo } from '../online/online-lobby.ts';
import { otherRelease, releaseIn } from '../browser/release.ts';
import { allKept, browserStorage, keep } from '../browser/storage.ts';
import type { Game } from './main.ts';

/** How long nobody has touched the game before it may reload, and how long until it asks again, in milliseconds. */
export const LEFT_ALONE_MS = 10 * 60_000;
/** ...or, if the site could not be reached, as when a phone wakes before its connection is back, and how often in a row it is tried like that. */
const TRY_AGAIN_MS = 10_000,
  MOST_TRIES = 3;
/** How long moving the mouse doesn't count, once the tab is back in view. */
const COMING_BACK_MS = 5000;
/** The release that this tab last reloaded for, in the tab's own storage. */
const TRIED_KEY = 'starMelee.updatedTo';

export class Updates {
  private readonly game: Game;
  private touchedAt = Date.now();
  /** When it may ask next. */
  private asksAt = 0;
  /** How often in a row the site could not be reached. */
  private failed = 0;
  /** When the tab last came into view, or left it. */
  private backAt = 0;
  /** This page has had its first frame. */
  private begun = false;

  constructor(game: Game) {
    this.game = game;
    const touched = () => {
      this.touchedAt = Date.now();
    };
    for (const type of ['pointerdown', 'keydown', 'wheel'])
      window.addEventListener(type, touched, { capture: true, passive: true });
    // (Whoever comes back moves the mouse first: that alone doesn't put the reload off.)
    window.addEventListener(
      'pointermove',
      () => {
        if (Date.now() - this.backAt >= COMING_BACK_MS) touched();
      },
      { capture: true, passive: true },
    );
    document.addEventListener('visibilitychange', () => {
      this.backAt = Date.now();
      this.asksAt = this.failed = 0;
    });
  }

  private get tried(): string | null {
    return browserStorage('sessionStorage')?.getItem(TRIED_KEY) ?? null;
  }

  private get leftAlone(): boolean {
    return Date.now() - this.touchedAt >= LEFT_ALONE_MS;
  }

  /** Is all that the player has here saved, but for what is named at the top? */
  private get losesNothing(): boolean {
    const { game } = this,
      { tweaksOff, saved } = game.tweaks;
    return (
      allKept() &&
      !game.leavingLoses &&
      !game.editor?.edits.drafts.size &&
      !game.campaign.holdsUnsaved &&
      !(tweaksOff && saved)
    ); // (what is picked then isn't saved: MatchFlow.rememberChoices)
  }

  /** Only on the main menu with nothing open, and nobody there. (A reload would leave full screen, and follow an invite that is still in the address.) */
  private get mayReload(): boolean {
    const { game } = this;
    return (
      this.leftAlone &&
      game.overlay === 'menu' &&
      !game.sidePage &&
      !game.optionsOpen &&
      !game.toastText &&
      !game.hidden &&
      !game.onUp /* (it is still starting) */ &&
      !document.fullscreenElement &&
      invitedTo() === null &&
      this.losesNothing
    );
  }

  /** Every frame: ask for a newer release if it is time to. */
  look(): void {
    if (!this.begun) this.begin();
    if (this.game.release.id === 'dev' || Date.now() < this.asksAt || !this.mayReload) return;
    this.asksAt = Date.now() + LEFT_ALONE_MS;
    void this.update();
  }

  /** Count it if this page is what the one before reloaded for. */
  private begin(): void {
    this.begun = true;
    if (this.tried !== this.game.release.id) return;
    browserStorage('sessionStorage')?.removeItem(TRIED_KEY);
    countEvent('updated-by-itself');
  }

  private async update(): Promise<void> {
    const ours = this.game.release;
    let page: string;
    try {
      const answer = await fetch(location.href, { cache: 'no-cache' }); // (what a reload would get, not the browser's own copy)
      if (!answer.ok) return;
      page = await answer.text();
      this.failed = 0;
    } catch {
      if (++this.failed < MOST_TRIES) this.asksAt = Date.now() + TRY_AGAIN_MS;
      return;
    }
    const there = releaseIn(page);
    // GitHub's servers may hand out the old page for a while after a new one: never go back to an older release, nor reload twice for the same.
    if (!there || !otherRelease(ours, there) || there.at <= ours.at || there.id === this.tried) return;
    if (!this.mayReload) return; // somebody came meanwhile
    // (A browser that keeps nothing would lose what the menu is set to, and could reload again and again.)
    if (keep(TRIED_KEY, there.id, 'sessionStorage')) location.reload();
  }
}
