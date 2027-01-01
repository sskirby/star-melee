// Saving in this browser, for everything that the game keeps between visits (localStorage) or over a reload
// (sessionStorage). A browser may refuse: it can be set to block saved data, or the storage may be full. The game then
// goes on with what it has, and we hear of it (reportNotKept, src/telemetry/telemetry.ts). So save with `keep`, never with
// `setItem`: a refusal that is only caught goes unnoticed.
//
// It imports nothing that reports: that is told to it (whenNotKept), as src/telemetry/telemetry.ts itself needs the saved settings.

import { hashText } from '../maths/util.ts';

export type Where = 'localStorage' | 'sessionStorage';

/** Something that the browser didn't keep. */
export interface NotKept {
  /** What it was to be saved under. */
  key: string;
  where: Where;
  /** What the browser said, or null if it is set to block saved data. */
  refusal: unknown;
  /** How many characters the storage holds, and how many of them are this game's. (Others at the same address share it.) */
  held: number;
  ours: number;
}

/** What was refused before anybody listened: as the page loads, that comes first. */
let early: NotKept[] = [];
let tell: (what: NotKept) => void = (what) => {
  early.push(what);
};
/** What was told of already: each thing once, as a campaign is saved again at every step. */
const told = new Set<string>();

/** What the browser refused to keep in localStorage, and has not taken since: it is only in this page. */
const refused = new Set<string>();
/** Is all that this page saved really kept, so that it can close without losing any? */
export const allKept = (): boolean => !refused.size;

/** What to do the first time from now on that the browser refuses to keep a thing. */
export function whenNotKept(report: (what: NotKept) => void): void {
  tell = report;
  told.clear();
  for (const what of early) report(what);
  early = [];
}

function notKept(
  key: string,
  where: Where,
  { refusal = null, storage = {} }: { refusal?: unknown; storage?: object } = {},
): void {
  const what = refusal === null ? 'blocked' : `${where} ${key}`; // (a browser that blocks saved data takes nothing at all: one word is enough)
  if (told.has(what)) return;
  told.add(what);
  tell({ key, where, refusal, ...sizeOf(storage) });
}

/** The browser's storage, or null if it is set to block saved data (then even reading `localStorage` throws). */
export function browserStorage(where: Where = 'localStorage'): Storage | null {
  try {
    return globalThis[where] ?? null;
  } catch {
    return null;
  }
}

/** What is saved under this key, or null if there is nothing or the browser is set to block saved data. */
export function readKept(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Save this. False if the browser didn't: it blocks saved data, or its storage is full. */
export function keep(key: string, value: string, where?: Where): boolean {
  try {
    keepIn(browserStorage(where), key, value, where);
    return true;
  } catch {
    return false;
  }
}

/** Save this in `storage`. Throws what the browser said if it didn't, or a BlockedError if there is no storage. */
export function keepIn(
  storage: Pick<Storage, 'setItem'> | null,
  key: string,
  value: string,
  where: Where = 'localStorage',
): void {
  if (where === 'localStorage') refused.add(key);
  if (!storage) {
    notKept(key, where);
    throw new BlockedError('This browser is set to block saved data');
  }
  try {
    storage.setItem(key, value);
  } catch (refusal) {
    try {
      if (where !== 'localStorage' || !dropOldCopies(storage as Storage)) throw refusal;
      storage.setItem(key, value); // (there may be room now)
    } catch {
      notKept(key, where, { refusal, storage });
      throw refusal;
    }
  }
  if (where === 'localStorage') refused.delete(key);
}

/** Keep nothing under this key any more. (Even a full storage does that.) */
export function forget(key: string): void {
  refused.delete(key);
  try {
    const storage = browserStorage();
    storage?.removeItem(key);
    // (Its old copy too, or a tab that is still on the release before could send runs that were deleted here.)
    if (storage) for (const old of oldNames(storage)) if (newName(old) === key) storage.removeItem(old);
  } catch {
    /* nothing is lost by it */
  }
}

export class BlockedError extends Error {}

/** How every key of the game's begins. */
const OURS = 'starMelee.';
/** ...and how they began until 2026-12-31, when the game had been called Star Melee for a week: `kirbyMelee.name`, and `kirby-melee.tweaks`. */
const OLD_NAME = /^kirby-?melee\./i;
/** Is this one of the game's keys, by either name? (Other games may share the address.) */
export const isOurs = (key: string): boolean => key.startsWith(OURS) || OLD_NAME.test(key);

function sizeOf(storage: object): { held: number; ours: number } {
  const size = { held: 0, ours: 0 };
  try {
    for (const [key, value] of Object.entries(storage)) {
      if (typeof value !== 'string') continue;
      size.held += key.length + value.length;
      if (isOurs(key)) size.ours += key.length + value.length;
    }
  } catch {
    /* it won't be read either */
  }
  return size;
}

/** What the old copies held when they were taken over: the hash of each, by its old name. It is empty for one that was given up since. */
const TAKEN_KEY = `${OURS}takenOver`;

const oldNames = (storage: object): string[] => Object.keys(storage).filter((key) => OLD_NAME.test(key));
const newName = (old: string): string => old.replace(OLD_NAME, OURS);

function takenOver(storage: Pick<Storage, 'getItem'>): Record<string, string> {
  try {
    return JSON.parse(storage.getItem(TAKEN_KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

/**
 * What was saved under the game's old name, under its new one.
 *
 * In localStorage the old copies stay, so that the release before this one still finds them if the site has to go back to it. A tab
 * may still play on that release, too: what it saved since is taken as well, unless this release has changed the same thing.
 * What was cleared since stays cleared. The tab's own storage only has to outlast a reload, and what is in it counts once, so that is moved.
 */
export function takeOldNames(storage: Storage | null, where: Where): void {
  if (!storage) return;
  try {
    const move = where === 'sessionStorage',
      taken = takenOver(storage),
      before = JSON.stringify(taken);
    for (const old of oldNames(storage)) {
      const value = storage.getItem(old)!,
        key = newName(old),
        now = storage.getItem(key),
        hash = hashText(value);
      if (taken[old] === hash || (now !== null && now !== value && hashText(now) !== taken[old])) continue;
      if (rename(storage, old, key, value, move, where) && !move)
        taken[old] = storage.getItem(old) === null ? '' : hash;
    }
    if (JSON.stringify(taken) !== before)
      try {
        storage.setItem(TAKEN_KEY, JSON.stringify(taken));
      } catch (refusal) {
        if (!dropOldCopies(storage, taken)) notKept(TAKEN_KEY, where, { refusal, storage });
      }
  } catch {
    /* blocked, or reported */
  }
}

/** Save `value` under its new name too, or instead if it is to `move` or there is no room for both. If the browser refuses even that, all stays as it was. */
function rename(storage: Storage, old: string, key: string, value: string, move: boolean, where: Where): boolean {
  if (!move)
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      /* no room for both */
    }
  storage.removeItem(old);
  try {
    storage.setItem(key, value);
    return true;
  } catch (refusal) {
    notKept(key, where, { refusal, storage });
    storage.setItem(old, value);
    return false;
  }
}

/**
 * Give up the old copies of what has been taken over, and note it: a tab on the release before then begins its lists afresh, which must not
 * take the place of the whole ones. False if there are none.
 */
function dropOldCopies(storage: Storage, taken = takenOver(storage)): boolean {
  const copies = oldNames(storage).filter((old) => taken[old] === hashText(storage.getItem(old)!));
  for (const old of copies) {
    storage.removeItem(old);
    taken[old] = '';
  }
  if (copies.length) storage.setItem(TAKEN_KEY, JSON.stringify(taken));
  return !!copies.length;
}

// Here, as some files read what is saved as soon as they load, and all of them import this one first.
// (Not in Node, which warns whoever looks at its localStorage.)
if ('document' in globalThis)
  for (const where of ['localStorage', 'sessionStorage'] as const) takeOldNames(browserStorage(where), where);
