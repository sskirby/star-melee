// A phone in the browser tests by touch (touch.*.spec.ts): what its controls do, and the screens that several of them need.
import type { Page } from '@playwright/test';

// Touch moves reach the page with the next animation frame, so poll.
export const held = (page: Page) => page.evaluate(() => window.starMelee.keys.player(0));
export const openLobby = (page: Page) => page.evaluate(() => window.starMelee.lobby.open());

/** The dialog shows the code of a room, or with null none. */
export const showRoomCode = (page: Page, code: string | null) =>
  page.evaluate((code) => {
    const { lobby } = window.starMelee;
    lobby.code = code;
    lobby.setStatus('');
  }, code);
