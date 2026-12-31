// A tab left open goes on with the release it was opened with. So once nobody has touched it for a while and the main menu
// is up, with nothing open on it, it asks the site which release is there now, and reloads if that is a newer one. For a
// tab that comes back into view that is at once. One out of sight plays no frames, so it does nothing until then.
//
// What the menu was set to is saved (src/choices.ts), so a reload keeps it. The running score and a melee's teams are not, which is
// one reason for the wait. Whatever else a reload would lose belongs in `mayReload`.

import { countEvent } from './telemetry.ts';
import { invitedTo } from './online-lobby.ts';
import { otherRelease, releaseIn } from './release.ts';
import { browserStorage, keep } from './storage.ts';
import type { Game } from './main.ts';

/** How long nobody has touched the game before it may reload, and how long until it asks again, in milliseconds. */
export const LEFT_ALONE_MS = 10 * 60_000;
/** The release that this tab last reloaded for, in the tab's own storage. */
const TRIED_KEY = 'kirbyMelee.updatedTo';

export class Updates {
  private readonly game: Game;
  private touchedAt = Date.now();
  private askedAt = -Infinity;
  /** This page has had its first frame. */
  private begun = false;

  constructor(game: Game) {
    this.game = game;
    for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => { this.touchedAt = Date.now(); }, { capture: true, passive: true });
  }

  private get tried(): string | null { return browserStorage('sessionStorage')?.getItem(TRIED_KEY) ?? null; }

  /** Only on the main menu with nothing open, and nobody there. (A reload would leave full screen, and follow an invite that is still in the address.) */
  private get mayReload(): boolean {
    const { game } = this;
    return game.overlay === 'menu' && !game.leavingLoses && !game.sidePage && !game.optionsOpen && !game.hidden
      && !document.fullscreenElement && invitedTo() === null && Date.now() - this.touchedAt >= LEFT_ALONE_MS;
  }

  /** Every frame: ask for a newer release if it is time to. */
  look(): void {
    if (!this.begun) this.begin();
    if (this.game.release.id === 'dev' || Date.now() - this.askedAt < LEFT_ALONE_MS || !this.mayReload) return;
    this.askedAt = Date.now();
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
    } catch { return; } // no connection: it asks again later
    const there = releaseIn(page);
    // GitHub's servers may hand out the old page for a while after a new one: never go back to an older release, nor reload twice for the same.
    if (!there || !otherRelease(ours, there) || there.at <= ours.at || there.id === this.tried) return;
    if (!this.mayReload) return; // somebody came meanwhile
    // (A browser that keeps nothing would lose what the menu is set to, and could reload again and again.)
    if (keep(TRIED_KEY, there.id, 'sessionStorage')) location.reload();
  }
}
