// Whether the game got going the last time this tab tried to start it with saved tweaks. Extreme tweaks
// can hang or crash the page before any button shows, so each start with tweaks leaves a mark in the
// tab, and takes it off once the game runs. A mark still there on the next load says it never did.
//
// sessionStorage may be blocked: then nothing is remembered, and nothing is offered.

import { keep } from '../browser/storage.ts';

const KEY = 'starMelee.starting';

/** The page may hang from here on. */
export function markStarting(): void {
  keep(KEY, '1', 'sessionStorage');
}

/** It did not hang, or there is no start under way any more. */
export function clearStarting(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* blocked */
  }
}

/** The last start in this tab neither got the game running nor said what went wrong. */
export function neverStarted(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}
